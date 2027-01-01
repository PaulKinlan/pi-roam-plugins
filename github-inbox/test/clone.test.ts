// Finding a repository's local clone: `owner/repo` read from a GitHub remote URL, a folder's origin URL (a `.git`
// directory or a worktree's gitdir pointer), and a clone found under the scanned folders.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, it } from "node:test";
import { findClone, originOf, repoOfUrl } from "../clone.ts";

/** A git repository folder's `.git/config` with `origin` at `url`. */
async function cloneAt(folder: string, url: string): Promise<void> {
	await mkdir(join(folder, ".git"), { recursive: true });
	await writeFile(
		join(folder, ".git", "config"),
		`[core]\n\trepositoryformatversion = 0\n[remote "origin"]\n\turl = ${url}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`,
	);
}

let root: string;
let code: string;

before(async () => {
	root = await mkdtemp(join(tmpdir(), "github-inbox-clone-"));
	code = join(root, "Code");
	await cloneAt(join(code, "aifocus"), "git@github.com:PaulKinlan/aifocus.git");
	await cloneAt(join(code, "ring-world"), "https://github.com/PaulKinlan/ring-world.git");
	await cloneAt(join(code, "ring-world-old"), "git@github.com:PaulKinlan/ring-world.git");
	await cloneAt(join(code, "elsewhere"), "https://github.com/someone/other.git");
	// A worktree: `.git` is a file naming the main repository's gitdir, whose `commondir` reaches the config.
	const main = join(code, "fabric-harness");
	await cloneAt(main, "https://github.com/PaulKinlan/fabric-harness");
	const gitdir = join(main, ".git", "worktrees", "wt");
	await mkdir(gitdir, { recursive: true });
	await writeFile(join(gitdir, "commondir"), "../..\n");
	const worktree = join(code, "fabric-experiment");
	await mkdir(worktree, { recursive: true });
	await writeFile(join(worktree, ".git"), `gitdir: ${gitdir}\n`);
	await mkdir(join(code, "not-a-repo"), { recursive: true });
});

after(() => rm(root, { recursive: true, force: true }));

it("reads owner/repo from a GitHub URL in any form, and nothing from another host", () => {
	assert.equal(repoOfUrl("https://github.com/PaulKinlan/aifocus.git"), "paulkinlan/aifocus");
	assert.equal(repoOfUrl("https://github.com/PaulKinlan/aifocus"), "paulkinlan/aifocus");
	assert.equal(repoOfUrl("git@github.com:PaulKinlan/aifocus.git"), "paulkinlan/aifocus");
	assert.equal(repoOfUrl("https://github.com/PaulKinlan/aifocus/"), "paulkinlan/aifocus");
	assert.equal(repoOfUrl("https://gitlab.com/PaulKinlan/aifocus.git"), undefined);
	assert.equal(repoOfUrl("nonsense"), undefined);
});

it("reads a folder's origin URL from .git, a directory or a worktree's gitdir pointer", async () => {
	assert.equal(await originOf(join(code, "aifocus")), "git@github.com:PaulKinlan/aifocus.git");
	assert.equal(await originOf(join(code, "fabric-experiment")), "https://github.com/PaulKinlan/fabric-harness");
	assert.equal(await originOf(join(code, "not-a-repo")), undefined);
	assert.equal(await originOf(join(code, "missing")), undefined);
});

it("finds a clone by its origin, preferring the folder named after the repository", async () => {
	assert.equal(await findClone("PaulKinlan/aifocus", [code]), join(code, "aifocus"));
	assert.equal(await findClone("PaulKinlan/ring-world", [code]), join(code, "ring-world"));
	assert.equal(await findClone("PaulKinlan/fabric-harness", [code]), join(code, "fabric-harness"));
	assert.equal(await findClone("PaulKinlan/unknown", [code]), undefined);
	assert.equal(await findClone("PaulKinlan/aifocus", [join(root, "missing")]), undefined);
});
