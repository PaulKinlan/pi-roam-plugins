import assert from "node:assert/strict";
import { mkdir, mkdtemp, open, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { GRACE, inUse, registerRun, scratchInstructions, sweepRuns } from "../cleanup.ts";

const session = "01a2cb42-b6d3-72f9-bfbb-461745f3359b";
const pipeline = "01a2c887-b91b-72f9-bfba-2db875913254";
async function fixture(t: TestContext) {
	const home = await mkdtemp(join(tmpdir(), "sdlc-test'"));
	t.after(() => rm(home, { recursive: true, force: true }));
	const root = join(home, "runs");
	const scratch = await registerRun(pipeline, session, undefined, root);
	const options = {
		root,
		now: Date.now() + 2 * GRACE,
		busy: async () => false,
		idle: async (p: string, s: string) => p === pipeline && s === session,
	};
	return { home, root, scratch, options };
}
it("reclaims only managed scratch after restart and never follows dependencies outside it", async (t) => {
	const { home, scratch, options } = await fixture(t);
	const deps = join(scratch, "export", "node_modules");
	await mkdir(deps, { recursive: true });
	await writeFile(join(deps, "large"), "generated");
	const keep = join(home, "user");
	await mkdir(keep);
	await writeFile(join(keep, "saved"), "keep");
	await symlink(keep, join(deps, "linked"));
	assert.match(scratchInstructions(scratch), /TMPDIR=.*specialists.*never install/);
	assert.equal((await sweepRuns({ ...options, now: Date.now() })).removed, 0);
	assert.equal((await sweepRuns({ ...options, idle: async () => false })).removed, 0);
	assert.equal((await sweepRuns({ ...options, busy: async () => true })).removed, 0);
	assert.equal(
		(
			await sweepRuns({
				...options,
				idle: async () => {
					throw Error("unavailable");
				},
			})
		).errors,
		1,
	);
	assert.equal((await sweepRuns(options)).removed, 1);
	await assert.rejects(readFile(join(deps, "large")));
	assert.equal(await readFile(join(keep, "saved"), "utf8"), "keep");
	assert.equal((await sweepRuns(options)).removed, 0);
});
it("rejects traversal, missing tickets and replacement directories", async (t) => {
	const { scratch, root, options } = await fixture(t);
	await assert.rejects(registerRun(pipeline, "../not-a-run", undefined, root));
	await rename(scratch, `${scratch}-old`);
	await mkdir(scratch, { mode: 0o700 });
	await writeFile(join(scratch, "user"), "saved");
	assert.equal((await sweepRuns(options)).removed, 0);
	await rm(join(root, session.slice(-12), "owner.json"));
	assert.equal((await sweepRuns(options)).removed, 0);
	assert.equal(await readFile(join(scratch, "user"), "utf8"), "saved");
});
for (const flag of [".git", ".keep"])
	it(`retains ${flag} inside a scratch tree`, async (t) => {
		const { scratch, options } = await fixture(t);
		await mkdir(join(scratch, "nested"));
		await writeFile(join(scratch, "nested", flag), "saved");
		assert.equal((await sweepRuns(options)).removed, 0);
		assert.equal(await readFile(join(scratch, "nested", flag), "utf8"), "saved");
	});
it("detects an open scratch file in Linux procfs", { skip: process.platform !== "linux" }, async (t) => {
	const { scratch } = await fixture(t);
	const f = await open(join(scratch, "busy"), "w");
	try {
		assert.equal(await inUse([scratch]), true);
	} finally {
		await f.close();
	}
	assert.equal(await inUse([scratch]), false);
});
it("keeps old full-session scratch tickets reclaimable", async (t) => {
	const { scratch, root, options } = await fixture(t);
	const old = join(root, session);
	await rename(join(scratch, ".."), old);
	await rename(join(old, "s"), join(old, "scratch"));
	assert.equal((await sweepRuns(options)).removed, 1);
});
