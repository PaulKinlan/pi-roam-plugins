import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { it, type TestContext } from "node:test";
import { cleanupIsolatedWorktree, isolatedWorktree } from "../isolation.ts";

function git(cwd: string, ...args: string[]) {
	return execFileSync(
		"git",
		[
			"-c",
			"user.name=Test",
			"-c",
			"user.email=test@example.invalid",
			"-c",
			"core.hooksPath=/dev/null",
			"-c",
			"commit.gpgSign=false",
			...args,
		],
		{
			cwd,
			encoding: "utf8",
			env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
		},
	).trim();
}
async function repo(t: TestContext) {
	const root = await mkdtemp(join(import.meta.dirname, "sdlc-test-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	const source = join(root, "user clone");
	await mkdir(source);
	git(source, "init", "-q", "-b", "main");
	await writeFile(join(source, "tracked"), "baseline");
	await writeFile(join(source, ".gitignore"), "ignored\n");
	git(source, "add", ".");
	git(source, "commit", "-qm", "initial");
	return source;
}
it("parallel attempts isolate edits and indexes even for repeated or unsafe identifiers", async (t) => {
	const source = await repo(t);
	await writeFile(join(source, "tracked"), "staged");
	git(source, "add", "tracked");
	await writeFile(join(source, "tracked"), "local");
	const create = () => isolatedWorktree(source, "../../owner/repo#23", "--../$(false)");
	const [a, b] = await Promise.all([create(), create()]);
	assert.notEqual(a, b);
	assert.equal(dirname(dirname(a)), dirname(source));
	assert.equal(git(a, "branch", "--show-current"), "");
	await writeFile(join(a, "tracked"), "implementation");
	git(a, "add", ".");
	assert.equal(await readFile(join(b, "tracked"), "utf8"), "baseline");
	assert.equal(git(source, "branch", "--show-current"), "main");
	assert.equal(git(source, "show", ":tracked"), "staged");
	assert.equal(await readFile(join(source, "tracked"), "utf8"), "local");
	assert.equal(await cleanupIsolatedWorktree(source, a), false);
	assert.equal(await cleanupIsolatedWorktree(source, b), true);
	assert.equal(await cleanupIsolatedWorktree(source, b), false);
	assert.equal(git(a, "show", ":tracked"), "implementation");
});
it("refuses user checkouts and non-root inputs", async (t) => {
	const source = await repo(t);
	const parent = join(dirname(source), ".sdlc-user");
	await mkdir(parent);
	const other = join(parent, "checkout");
	git(source, "worktree", "add", "-q", "--detach", other);
	assert.equal(await cleanupIsolatedWorktree(source, source), false);
	assert.equal(await cleanupIsolatedWorktree(source, other), false);
	const nested = join(source, "nested");
	await mkdir(nested);
	await assert.rejects(isolatedWorktree(nested, "a", "b"), /root/);
});
for (const kind of ["ignored", "untracked", "tracked", "branch", "commit", "reset", "lock"])
	it(`preserves ${kind} work`, async (t) => {
		const source = await repo(t);
		const path = await isolatedWorktree(source, "item", "attempt");
		if (kind === "branch") git(path, "switch", "-qc", "user");
		else if (kind === "lock") git(source, "worktree", "lock", path);
		else if (kind === "commit" || kind === "reset") {
			git(path, "commit", "--allow-empty", "-qm", "local");
			if (kind === "reset") git(path, "reset", "--soft", "HEAD^");
		} else await writeFile(join(path, kind), "mine");
		assert.equal(await cleanupIsolatedWorktree(source, path), false);
		assert.equal(git(path, "rev-parse", "--show-toplevel"), path);
	});

it("does not discard hidden tracked edits", async (t) => {
	const source = await repo(t);
	const path = await isolatedWorktree(source, "item", "attempt");
	git(path, "update-index", "--assume-unchanged", "tracked");
	await writeFile(join(path, "tracked"), "private");
	assert.equal(git(path, "status", "--porcelain"), "");
	assert.equal(await cleanupIsolatedWorktree(source, path), false);
	assert.equal(await readFile(join(path, "tracked"), "utf8"), "private");
});

it("sweeps registered clean checkouts but keeps edits after the same idle interval", async (t) => {
	const { registerRun, sweepRuns, GRACE } = await import("../cleanup.ts");
	const source = await repo(t);
	const root = join(dirname(source), "runs");
	const pipeline = "01a2c887-b91b-72f9-bfba-2db875913254";
	const clean = await isolatedWorktree(source, "org/test#1", "one");
	const changed = await isolatedWorktree(source, "org/test#1", "two");
	await writeFile(join(changed, "tracked"), "edited");
	for (const [i, path] of [clean, changed].entries())
		await registerRun(pipeline, `01a2cb42-b6d3-72f9-bfbb-461745f3359${i}`, { source, path }, root);
	const results = await sweepRuns({
		root,
		now: Date.now() + 2 * GRACE,
		idle: async () => true,
		busy: async () => false,
	});
	assert.deepEqual(results, { removed: 2, kept: 1, errors: 0 });
	await assert.rejects(readFile(join(clean, "tracked")));
	assert.equal(await readFile(join(changed, "tracked"), "utf8"), "edited");
});
