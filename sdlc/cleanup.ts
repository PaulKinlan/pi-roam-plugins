// Private, restart-safe cleanup tickets. Never discover deletion targets by scanning /tmp or clones.
import { lstat, mkdir, readdir, readFile, readlink, realpath, rm, rmdir, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { cleanupIsolatedWorktree } from "./isolation.ts";

const ROOT = join(homedir(), ".cache", "paul-sdlc-runs");
const ID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
export const GRACE = 60 * 60_000;
type Ticket = {
	session: string;
	pipeline: string;
	created: number;
	dev: string;
	ino: string;
	tree?: { source: string; path: string };
};
async function privateDir(path: string) {
	const info = await lstat(path);
	return (
		info.isDirectory() && info.uid === process.getuid?.() && !(info.mode & 0o077) && (await realpath(path)) === path
	);
}
/** The ticket stays outside the directory which the reviewer is told to use. */
export async function registerRun(pipeline: string, session: string, tree?: Ticket["tree"], root = ROOT) {
	if (!ID.test(session) || !ID.test(pipeline)) throw Error("Invalid SDLC run");
	await mkdir(root, { recursive: true, mode: 0o700 });
	if (!(await privateDir(root))) throw Error("Unsafe SDLC cleanup root");
	// Keep Chromium’s SingletonSocket under the Unix socket path limit. Exclusive mkdir fails closed on collision.
	const dir = join(root, session.slice(-12));
	await mkdir(dir, { mode: 0o700 });
	const scratch = join(dir, "s");
	await mkdir(scratch, { mode: 0o700 });
	const st = await lstat(scratch, { bigint: true });
	const ticket: Ticket = {
		session,
		pipeline,
		created: Date.now(),
		dev: String(st.dev),
		ino: String(st.ino),
		...(tree ? { tree } : {}),
	};
	await writeFile(join(dir, "owner.json"), JSON.stringify(ticket), { flag: "wx", mode: 0o600 });
	return scratch;
}
export function scratchInstructions(scratch: string) {
	const quoted = `'${scratch.replaceAll("'", "'\\''")}'`;
	return `Disposable scratch for this session only: ${JSON.stringify(scratch)}. In EVERY shell set export TMPDIR=${quoted} TMP=${quoted} TEMP=${quoted}. Pass the exact path and rules to all specialists and verifiers. Never use hard-coded /tmp paths. Use unique subdirectories here for throwaway dependency installs, git archive exports, probes and build caches. No git clones, worktrees, tracked edits, credentials or deliverables in scratch. Use the supplied checkout for source; never install in a shared checkout. Stop any servers you started before reporting. Scratch is automatically deleted after the session goes idle; include durable evidence in your report.`;
}
// Refuse a repository or mount nested in disposable data. Symlinks are unlinked, never traversed.
async function disposable(dir: string, dev: string, cutoff: number): Promise<boolean> {
	const entries = await readdir(dir, { withFileTypes: true });
	if (
		entries.some((e) => e.name === ".git" || e.name === ".keep") ||
		(entries.some((e) => e.name === "HEAD") && entries.some((e) => e.name === "objects"))
	)
		return false;
	for (const e of entries) {
		if (e.isSymbolicLink()) continue;
		if (e.isDirectory()) {
			const path = join(dir, e.name);
			const info = await lstat(path, { bigint: true });
			if (
				!info.isDirectory() ||
				String(info.dev) !== dev ||
				Number(info.mtimeMs) > cutoff ||
				!(await disposable(path, dev, cutoff))
			)
				return false;
		} else if (!e.isFile() || (await lstat(join(dir, e.name))).mtimeMs > cutoff) return false;
	}
	return true;
}
/** Linux: protect running tools, child servers, open files and bind mounts. */
export async function inUse(paths: string[]) {
	if (process.platform !== "linux") return true;
	const under = (x: string) => paths.some((p) => x === p || x.startsWith(`${p}/`));
	for (const line of (await readFile("/proc/self/mountinfo", "utf8")).split("\n")) {
		const mount = line.split(" ")[4];
		if (mount && under(mount.replace(/\\([0-7]{3})/g, (_, n) => String.fromCharCode(Number.parseInt(n, 8)))))
			return true;
	}
	for (const pid of await readdir("/proc")) {
		if (!/^\d+$/.test(pid)) continue;
		const proc = `/proc/${pid}`;
		const info = await lstat(proc).catch(() => undefined);
		if (info?.uid !== process.getuid?.()) continue;
		const args = await readFile(`${proc}/cmdline`, "utf8").catch(() => "");
		if (paths.some((p) => args.includes(p))) return true;
		const mapped = await readFile(`${proc}/maps`, "utf8").catch(() => "");
		if (paths.some((p) => mapped.includes(p))) return true;
		const cwd = await readlink(`${proc}/cwd`).catch(() => "");
		if (under(cwd)) return true;
		const fds = await readdir(`${proc}/fd`).catch(() => []);
		const opened = await Promise.all(fds.map((fd) => readlink(`${proc}/fd/${fd}`).catch(() => "")));
		if (opened.some(under)) return true;
	}
	return false;
}
type Checks = {
	idle: (pipeline: string, session: string, checkout?: string) => Promise<boolean>;
	busy?: (paths: string[]) => Promise<boolean>;
	now?: number;
	root?: string;
	signal?: AbortSignal;
};
export async function sweepRuns({ idle, busy = inUse, now = Date.now(), root = ROOT, signal }: Checks) {
	const cutoff = now - GRACE;
	const results = { removed: 0, kept: 0, errors: 0 };
	if (!(await privateDir(root).catch(() => false))) return results;
	for (const name of await readdir(root)) {
		if (signal?.aborted) break;
		const legacy = ID.test(name);
		if (!legacy && !/^[0-9a-f]{12}$/i.test(name)) continue;
		const dir = join(root, name),
			file = join(dir, "owner.json"),
			scratch = join(dir, legacy ? "scratch" : "s");
		try {
			if (!(await privateDir(dir))) continue;
			const meta = await lstat(file);
			if (
				!meta.isFile() ||
				meta.uid !== process.getuid?.() ||
				meta.nlink !== 1 ||
				meta.mode & 0o077 ||
				meta.size > 8192 ||
				meta.mtimeMs > cutoff
			)
				continue;
			const t: Ticket = JSON.parse(await readFile(file, "utf8"));
			if (
				typeof t.session !== "string" ||
				!ID.test(t.session) ||
				(legacy ? t.session : t.session.slice(-12)) !== name ||
				typeof t.pipeline !== "string" ||
				!ID.test(t.pipeline) ||
				!(t.created <= cutoff) ||
				!(await privateDir(scratch))
			)
				continue;
			const info = await lstat(scratch, { bigint: true });
			if (String(info.dev) !== t.dev || String(info.ino) !== t.ino || Number(info.mtimeMs) > cutoff) continue;
			const paths = [dir];
			if (t.tree) {
				if (resolve(t.tree.path) !== t.tree.path || dirname(dirname(t.tree.path)) !== dirname(t.tree.source))
					continue;
				paths.push(t.tree.path);
			}
			if (
				!(await disposable(scratch, t.dev, cutoff)) ||
				(await busy(paths)) ||
				!(await idle(t.pipeline, t.session, t.tree?.path)) ||
				signal?.aborted
			) {
				results.kept++;
				continue;
			}
			const check = await lstat(scratch, { bigint: true });
			if (
				check.ino !== info.ino ||
				check.dev !== info.dev ||
				check.mtimeNs !== info.mtimeNs ||
				!(await privateDir(scratch))
			)
				continue;
			await rm(scratch, { recursive: true });
			if (
				t.tree &&
				(signal?.aborted ||
					(await busy(paths)) ||
					!(await idle(t.pipeline, t.session, t.tree.path)) ||
					!(await cleanupIsolatedWorktree(t.tree.source, t.tree.path)))
			)
				results.kept++;
			await unlink(file);
			await rmdir(dir);
			results.removed++;
		} catch {
			results.errors++;
		}
	}
	return results;
}
