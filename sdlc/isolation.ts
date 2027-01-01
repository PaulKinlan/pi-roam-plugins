// Implementation sessions get private checkouts. Git refs and objects are shared; this is not a sandbox.
import { execFile } from "node:child_process";
import { mkdtemp, readFile, realpath, rmdir, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

async function git(cwd: string, ...args: string[]): Promise<string> {
	// Never inherit a caller's GIT_DIR, GIT_INDEX_FILE, config overrides or worktree.
	const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
	const { stdout } = await run("git", ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", ...args], {
		cwd,
		env: { ...env, GIT_TERMINAL_PROMPT: "0", GIT_NO_LAZY_FETCH: "1" },
	});
	return stdout.replace(/\n$/, "");
}

function label(value: string): string {
	return value.replace(/[^A-Za-z0-9_-]+/g, "-").slice(0, 40);
}

/** Start at the source HEAD, never its outstanding edits. A private sibling keeps the checkout outside the original clone and out of clone discovery. */
export async function isolatedWorktree(folder: string, itemId: string, attempt: string): Promise<string> {
	const source = await realpath(folder);
	if ((await git(source, "rev-parse", "--show-toplevel")) !== source)
		throw new Error("SDLC requires the root of a Git checkout");
	const base = await git(source, "rev-parse", "--verify", "HEAD^{commit}");
	const parent = await mkdtemp(join(dirname(source), `.sdlc-${label(itemId)}-${label(attempt)}-`));
	const path = join(parent, "checkout");
	try {
		await git(source, "worktree", "add", "--detach", "--", path, base);
		const metadata = await git(path, "rev-parse", "--absolute-git-dir");
		await writeFile(join(metadata, "sdlc-owner"), JSON.stringify({ source, path, base }), {
			flag: "wx",
			mode: 0o600,
		});
		return path;
	} catch (error) {
		// Never delete a partially populated directory or fall back to the user's checkout.
		await rmdir(parent).catch(() => {});
		throw error;
	}
}

/** Call only after the session has stopped. Preserve unknown, branched, committed, locked or dirty checkouts for manual inspection. */
export async function cleanupIsolatedWorktree(folder: string, worktree: string): Promise<boolean> {
	try {
		const source = await realpath(folder);
		const path = await realpath(worktree);
		const parent = dirname(path);
		if (
			path !== resolve(worktree) ||
			path === source ||
			dirname(parent) !== dirname(source) ||
			!basename(parent).startsWith(".sdlc-") ||
			basename(path) !== "checkout"
		)
			return false;
		const metadata = await git(path, "rev-parse", "--absolute-git-dir");
		const common = await git(source, "rev-parse", "--path-format=absolute", "--git-common-dir");
		if (dirname(metadata) !== join(common, "worktrees")) return false;
		const base = await git(path, "rev-parse", "--verify", "HEAD");
		if ((await readFile(join(metadata, "sdlc-owner"), "utf8")) !== JSON.stringify({ source, path, base }))
			return false;
		if ((await git(path, "rev-parse", "--abbrev-ref", "HEAD")) !== "HEAD") return false;
		// A reset can leave an otherwise-unreachable commit in this worktree's reflog.
		if ((await git(path, "reflog", "show", "--format=%H", "HEAD")).split("\n").some((hash) => hash && hash !== base))
			return false;
		// Git status can omit modified paths marked assume-unchanged or skip-worktree.
		const files = await git(path, "ls-files", "-v", "-z");
		if (files.split("\0").some((entry) => entry && !entry.startsWith("H "))) return false;
		if (await git(path, "status", "--porcelain=v1", "--untracked-files=all", "--ignored", "--ignore-submodules=none"))
			return false;
		await git(source, "worktree", "remove", "--", path);
		await rmdir(parent).catch(() => {});
		return true;
	} catch {
		return false;
	}
}
