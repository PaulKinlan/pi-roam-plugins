// Where a GitHub repository is cloned on This device: the folders scanned under the home folder (`~/Code`, `~/Work`,
// `~/worktrees`), each git repository's remotes read from its `.git` (a directory, or a gitdir pointer as a worktree's
// `.git` file is), and `owner/repo` matched against the origin URL. Server code only.

import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";

/** The folders a local clone is looked for in: `Code`, `Work` and `worktrees` under the home folder. */
export function defaultCloneRoots(): string[] {
	const home = homedir();
	return [join(home, "Code"), join(home, "Work"), join(home, "worktrees")];
}

/** `owner/repo` (lowercased) of a GitHub remote URL (https, ssh or git), or `undefined` for another host or shape. */
export function repoOfUrl(url: string): string | undefined {
	const match = /github\.com[/:]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(url.trim());
	return match === null ? undefined : `${match[1]}/${match[2]}`.toLowerCase();
}

/** The URL of the `origin` remote (or of the first remote) of the git repository in `folder`; `undefined` for none. */
export async function originOf(folder: string): Promise<string | undefined> {
	const dotGit = join(folder, ".git");
	const gitStat = await stat(dotGit).catch(() => undefined);
	if (gitStat === undefined) return undefined;
	let dir = dotGit;
	if (gitStat.isFile()) {
		const pointer = await readFile(dotGit, "utf8").catch(() => undefined);
		const match = pointer === undefined ? null : /^gitdir:\s*(.+?)\s*$/m.exec(pointer);
		if (match === null) return undefined;
		dir = resolve(folder, match[1]);
		// A worktree's gitdir names the main repository's .git (or its worktrees folder) through `commondir`.
		const common = await readFile(join(dir, "commondir"), "utf8").catch(() => undefined);
		if (common !== undefined) dir = resolve(dir, common.trim());
	}
	const config = await readFile(join(dir, "config"), "utf8").catch(() => undefined);
	if (config === undefined) return undefined;
	const origin = /\[remote "origin"\][^[]*?\n\s*url\s*=\s*(.+)/.exec(config);
	if (origin !== null) return origin[1].trim();
	const first = /\[remote "[^"]+"\][^[]*?\n\s*url\s*=\s*(.+)/.exec(config);
	return first === null ? undefined : first[1].trim();
}

/** The folder of a local clone of `repo` (`owner/repo`) under `roots`: one whose origin is `repo`, a folder named
 * after the repository first; `undefined` for none. Unreadable roots and folders count as no clone. */
export async function findClone(
	repo: string,
	roots: readonly string[] = defaultCloneRoots(),
): Promise<string | undefined> {
	const wanted = repo.trim().toLowerCase();
	const name = wanted.split("/")[1] ?? wanted;
	const matches: string[] = [];
	for (const root of roots) {
		const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
		for (const entry of entries) {
			if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
			const folder = join(root, entry.name);
			const origin = await originOf(folder);
			if (origin === undefined || repoOfUrl(origin) !== wanted) continue;
			if (basename(folder).toLowerCase() === name) return folder;
			matches.push(folder);
		}
	}
	matches.sort();
	return matches[0];
}
