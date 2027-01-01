// Reading the modelling workspace for a project: its scripts, the files its own folder holds, the exports and renders
// named for it, and the checks a person should know about (source newer than export, no render yet…). Reads only:
// nothing here writes to the workspace or runs a model.
import { readdir, stat } from "node:fs/promises";
import { basename, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { epochOf } from "@earendil-works/pi-roam/v1";
import type { ProjectFiles, ShopFile } from "./contract.ts";

/** What one scan found and when: the files, the time (ms since the epoch) and why it failed (empty when it worked). */
export type Scan = {
	readonly files: ProjectFiles;
	readonly scannedAt: number;
	readonly error: string;
};

/** The most files of one list, and the deepest folder walked. */
const MAX_FILES = 100;
const MAX_DEPTH = 4;

/** Folders a scan does not walk into. */
const SKIP_DIRS = new Set(["slices", "__pycache__", "node_modules", ".git", ".venv", "venv", "dist", "build-out"]);

/** File name endings a scan counts as each kind. */
const SCRIPT_EXTS = [".py", ".scad", ".blend"];
const BUILD_EXTS = [".stl", ".step", ".stp", ".3mf", ".gcode.3mf", ".png", ".jpg", ".jpeg", ".webp"];

/** A project's script newer than its newest export by more than this (ms) is worth a rebuild. */
const STALE_MS = 5_000;

/** The form of a name that matches a project with its exports and renders: lowercase, every run of other characters a
 * single `_`, no `_` at the ends. `phone-stand-blue` and `Phone_Stand_Blue_h2c.3mf` both start `phone_stand_blue`. */
export function normalizeKey(name: string): string {
	return name
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "_")
		.replace(/^_+|_+$/g, "");
}

/** Whether `name` is a script of the project. */
function isScript(name: string): boolean {
	const lower = name.toLowerCase();
	return SCRIPT_EXTS.some((ext) => lower.endsWith(ext));
}

/** Whether `name` is a build output or picture of the project's own folder. */
function isBuild(name: string): boolean {
	const lower = name.toLowerCase();
	return BUILD_EXTS.some((ext) => lower.endsWith(ext));
}

/** One file's row, or none when it cannot be read. */
async function fileRow(root: string, abs: string): Promise<ShopFile | undefined> {
	try {
		const info = await stat(abs);
		if (!info.isFile()) return undefined;
		return {
			path: relative(root, abs).split(sep).join("/"),
			name: basename(abs),
			sizeBytes: Math.floor(info.size),
			modifiedAt: epochOf(Math.floor(info.mtimeMs)),
		};
	} catch {
		return undefined;
	}
}

/** Every file directly in `dir`, by name; none when `dir` does not exist. */
async function filesIn(root: string, dir: string): Promise<ShopFile[]> {
	let names: string[];
	try {
		names = (await readdir(dir)).sort();
	} catch {
		return [];
	}
	const out: ShopFile[] = [];
	for (const name of names) {
		if (name.startsWith(".")) continue;
		const row = await fileRow(root, join(dir, name));
		if (row !== undefined) out.push(row);
	}
	return out;
}

/** Every file under `dir`, `MAX_DEPTH` deep at most, skipping the folders in `SKIP_DIRS`. */
async function walk(root: string, dir: string, depth: number): Promise<ShopFile[]> {
	if (depth > MAX_DEPTH) return [];
	const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
	const ordered = [...entries].sort((a, b) => a.name.localeCompare(b.name));
	const out: ShopFile[] = [];
	for (const entry of ordered) {
		if (entry.name.startsWith(".") || out.length >= MAX_FILES) continue;
		const abs = join(dir, entry.name);
		if (entry.isDirectory()) {
			if (SKIP_DIRS.has(entry.name)) continue;
			out.push(...(await walk(root, abs, depth + 1)).slice(0, MAX_FILES - out.length));
		} else if (entry.isFile()) {
			const row = await fileRow(root, abs);
			if (row !== undefined) out.push(row);
		}
	}
	return out;
}

/** The newest `modifiedAt` of `rows`, 0 when there are none. */
function newest(rows: readonly ShopFile[]): number {
	let at = 0;
	for (const row of rows) if (row.modifiedAt > at) at = row.modifiedAt;
	return at;
}

/** The checks worth telling a person about, from what the scan found. */
function checksFor(folder: string, found: Omit<ProjectFiles, "checks">): string[] {
	const checks: string[] = [];
	const hasScripts = found.scripts.length > 0;
	const hasExports = found.exports.length > 0;
	if (!hasScripts && !hasExports && found.builds.length === 0 && found.renders.length === 0) {
		checks.push(`Nothing found for ${folder}: check the folder name.`);
		return checks;
	}
	if (hasScripts && !hasExports && found.builds.length === 0) {
		checks.push("No exports yet: run the build script, then verify_model.py.");
	}
	if (hasScripts && hasExports && newest(found.scripts) > newest(found.exports) + STALE_MS) {
		checks.push("A script is newer than the newest export: rebuild and verify.");
	}
	if (hasExports && found.renders.length === 0) {
		checks.push("Exports have no render yet: run scripts/verify_model.py.");
	}
	if (!hasExports && found.builds.length > 0) {
		checks.push("Files in the project's folder but nothing in exports/: export a .3mf or .step.");
	}
	return checks;
}

/** Scans `folder` (relative to the modelling workspace `root`) as it is now, at `nowMs`. Never throws: what went
 * wrong is the scan's `error`. */
export async function scanProject(root: string, folder: string, nowMs: number): Promise<Scan> {
	const empty: ProjectFiles = { scripts: [], builds: [], exports: [], renders: [], checks: [] };
	const fail = (error: string): Scan => ({ files: empty, scannedAt: nowMs, error });

	const clean = folder
		.trim()
		.replace(/^\.\/+/, "")
		.replace(/\/+$/, "");
	if (clean === "") {
		return fail(
			"No folder set: give the project's folder under the modelling workspace, such as projects/phone-stand-blue.",
		);
	}
	if (isAbsolute(clean) || clean.startsWith("~")) {
		return fail(
			"Give the folder relative to the modelling workspace (like projects/phone-stand-blue), not an absolute path.",
		);
	}
	const abs = resolve(root, clean);
	if (abs !== root && !abs.startsWith(root + sep)) {
		return fail("That folder is outside the modelling workspace.");
	}
	let info: Awaited<ReturnType<typeof stat>>;
	try {
		info = await stat(abs);
	} catch {
		return fail(`Not found in the modelling workspace: ${clean}`);
	}

	let scripts: ShopFile[] = [];
	let builds: ShopFile[] = [];
	let exports: ShopFile[] = [];
	let renders: ShopFile[] = [];
	let key: string;

	if (info.isFile()) {
		const row = await fileRow(root, abs);
		if (row !== undefined) scripts = [row];
		key = normalizeKey(basename(abs, extname(abs)));
		const exported = await filesIn(root, resolve(root, "exports"));
		exports = exported.filter((row) => normalizeKey(row.name).startsWith(key));
		const rendered = await filesIn(root, resolve(root, "renders"));
		renders = rendered.filter((row) => normalizeKey(row.name).startsWith(key));
	} else if (info.isDirectory()) {
		key = normalizeKey(basename(abs));
		const walked = await walk(root, abs, 0);
		scripts = walked.filter((row) => isScript(row.name)).slice(0, MAX_FILES);
		builds = walked.filter((row) => !isScript(row.name) && isBuild(row.name)).slice(0, MAX_FILES);
		const exported = await filesIn(root, resolve(root, "exports"));
		exports = exported.filter((row) => normalizeKey(row.name).startsWith(key)).slice(0, MAX_FILES);
		// The original remains selectable alongside later derivatives, never as a build script.
		const originals = walked.filter((row) => row.path.startsWith(`${clean}/original/`) && isModel(row.name));
		exports.push(...originals.slice(0, Math.max(0, MAX_FILES - exports.length)));
		const rendered = await filesIn(root, resolve(root, "renders"));
		renders = rendered.filter((row) => normalizeKey(row.name).startsWith(key)).slice(0, MAX_FILES);
	} else {
		return fail(`Not a file or folder: ${clean}`);
	}

	const found = { scripts, builds, exports, renders };
	const files: ProjectFiles = { ...found, checks: key === "" ? [] : checksFor(clean, found) };
	return { files, scannedAt: nowMs, error: "" };
}

// ---------------------------------------------------------------------------------------------------------------
// The whole modelling workspace: every model, image and script it holds, and the projects detected among them.

/** The most files of each list the workspace scan keeps. */
const MAX_LIBRARY = 300;

/** What a scan of the whole modelling workspace found: its models, its images, its scripts and the project folders
 * detected under `projects/`. */
export type WorkspaceScanResult = {
	readonly models: ShopFile[];
	readonly images: ShopFile[];
	readonly scripts: ShopFile[];
	readonly projects: { folder: string; name: string; exports: number; renders: number; scripts: number }[];
};

/** Whether `name` is a model this viewer can open: `.3mf`, `.stl` or `.obj`. */
function isModel(name: string): boolean {
	const lower = name.toLowerCase();
	return lower.endsWith(".3mf") || lower.endsWith(".stl") || lower.endsWith(".obj");
}

/** Whether `name` is a picture. */
function isImage(name: string): boolean {
	const lower = name.toLowerCase();
	return lower.endsWith(".png") || lower.endsWith(".jpg") || lower.endsWith(".jpeg") || lower.endsWith(".webp");
}

/** Whether `name` is a script or source of a project. */
function isSource(name: string): boolean {
	const lower = name.toLowerCase();
	return lower.endsWith(".py") || lower.endsWith(".scad") || lower.endsWith(".blend");
}

/** Every file under `root`, `MAX_DEPTH` deep at most, skipping the folders in `SKIP_DIRS`. */
async function walkAll(root: string): Promise<ShopFile[]> {
	let out: ShopFile[] = [];
	let level: { dir: string; depth: number }[] = [{ dir: root, depth: 0 }];
	while (level.length > 0) {
		const next: { dir: string; depth: number }[] = [];
		for (const { dir, depth } of level) {
			if (depth > MAX_DEPTH) continue;
			const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
			const ordered = [...entries].sort((a, b) => a.name.localeCompare(b.name));
			for (const entry of ordered) {
				if (entry.name.startsWith(".")) continue;
				const abs = join(dir, entry.name);
				if (entry.isDirectory()) {
					if (!SKIP_DIRS.has(entry.name)) next.push({ dir: abs, depth: depth + 1 });
				} else if (entry.isFile()) {
					const row = await fileRow(root, abs);
					if (row !== undefined) out.push(row);
				}
			}
		}
		if (out.length > 4000) break;
		level = next;
	}
	out = out.sort((a, b) => a.path.localeCompare(b.path));
	return out;
}

/** Scans the whole modelling workspace `root`: its models (`.3mf`, `.stl`, `.obj`), images, scripts, and the project
 * folders under `projects/` (each a directory there, or a script directly in it). Never throws. */
export async function scanWorkspace(root: string): Promise<{ scan: WorkspaceScanResult; error: string }> {
	const empty: WorkspaceScanResult = { models: [], images: [], scripts: [], projects: [] };
	let exists = false;
	try {
		exists = (await stat(root)).isDirectory();
	} catch {
		exists = false;
	}
	if (!exists) return { scan: empty, error: `The modelling workspace is not there: ${root}` };
	const all = await walkAll(root);

	const models: ShopFile[] = [];
	const images: ShopFile[] = [];
	const scripts: ShopFile[] = [];
	for (const row of all) {
		if (isModel(row.name)) {
			if (models.length < MAX_LIBRARY) models.push(row);
		} else if (isImage(row.name)) {
			if (images.length < MAX_LIBRARY) images.push(row);
		} else if (isSource(row.name)) {
			if (scripts.length < MAX_LIBRARY) scripts.push(row);
		}
	}
	// Models in exports/ first (the print-ready ones), then the rest, each newest first.
	models.sort((a, b) => {
		const ae = a.path.startsWith("exports/") ? 0 : 1;
		const be = b.path.startsWith("exports/") ? 0 : 1;
		return ae - be || b.modifiedAt - a.modifiedAt || a.path.localeCompare(b.path);
	});
	images.sort((a, b) => b.modifiedAt - a.modifiedAt || a.path.localeCompare(b.path));

	// The projects: each folder under projects/, or each script directly in it; its counts from the scan.
	const projects: WorkspaceScanResult["projects"] = [];
	let projectEntries: { name: string; isDir: boolean }[] = [];
	try {
		const entries = await readdir(join(root, "projects"), { withFileTypes: true });
		projectEntries = entries
			.filter((entry) => !entry.name.startsWith(".") && !SKIP_DIRS.has(entry.name))
			.map((entry) => ({ name: entry.name, isDir: entry.isDirectory() }))
			.sort((a, b) => a.name.localeCompare(b.name));
	} catch {
		projectEntries = [];
	}
	for (const entry of projectEntries) {
		const folder = entry.isDir ? `projects/${entry.name}` : `projects/${entry.name}`;
		if (!entry.isDir && !isScript(entry.name)) continue;
		const key = normalizeKey(entry.isDir ? entry.name : entry.name.replace(/\.[^.]+$/, ""));
		const exportsCount = models.filter(
			(row) => row.path.startsWith("exports/") && normalizeKey(row.name).startsWith(key),
		).length;
		const rendersCount = images.filter(
			(row) => row.path.startsWith("renders/") && normalizeKey(row.name).startsWith(key),
		).length;
		const scriptsCount = scripts.filter((row) => row.path.startsWith(`${folder}/`)).length + (entry.isDir ? 0 : 1);
		if (projects.length < 100) {
			projects.push({
				folder,
				name: entry.isDir ? entry.name : entry.name.replace(/\.[^.]+$/, ""),
				exports: exportsCount,
				renders: rendersCount,
				scripts: scriptsCount,
			});
		}
	}
	return { scan: { models, images, scripts, projects }, error: "" };
}
