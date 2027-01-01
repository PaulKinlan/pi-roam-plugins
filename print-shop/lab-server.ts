// Keep model input, generated files, and executable profiles separate. The slicer only sees a geometry-only STL.
import { randomUUID } from "node:crypto";
import { constants, copyFile, mkdir, mkdtemp, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, extname, join, relative, resolve, sep } from "node:path";
import { pluginFile } from "@earendil-works/chord/plugins";
import { invalid } from "@earendil-works/pi-roam/v1";
import type { ProjectDoc } from "./contract.ts";
import { type ShopDeps, workspaceRoot } from "./deps.ts";
import type { Goal, Material, MeshReport, SliceResult } from "./lab-contract.ts";
import { downloadModel } from "./marketplace.ts";

function stop(message: string): never {
	throw invalid("args", `Print shop: ${message.slice(0, 900)}`);
}
async function folderIn(root: string, name: string) {
	const folder = join(root, name);
	await mkdir(folder, { recursive: true });
	if ((await realpath(folder)) !== folder) stop("Choose a workspace folder without symbolic links.");
	return folder;
}
async function modelInput(deps: ShopDeps, doc: ProjectDoc, file: string) {
	const root = await realpath(workspaceRoot(deps));
	const row = doc.files.exports.find((item) => item.path === file);
	if (!row || !/\.(stl|obj|3mf)$/i.test(file) || /\.gcode\.3mf$/i.test(file))
		stop("Select a scanned, unsliced STL, OBJ or 3MF.");
	const abs = resolve(root, file);
	if (!abs.startsWith(root + sep) || (await realpath(abs)) !== abs)
		stop("Only regular files inside the modelling workspace are supported.");
	const info = await stat(abs);
	if (!info.isFile() || info.size > 32 * 1024 * 1024) stop("Select a model up to 32 MiB.");
	if (Math.floor(info.mtimeMs) !== row.modifiedAt || info.size !== row.sizeBytes)
		stop("The model changed. Scan files and try again.");
	return { root, abs, modifiedAt: row.modifiedAt };
}
async function run<T>(deps: ShopDeps, tool: "lab_mesh.py" | "lab_slice.py", args: string[]): Promise<T> {
	const root = workspaceRoot(deps);
	const source = deps.env.PRINT_SHOP_TOOLS ? join(deps.env.PRINT_SHOP_TOOLS, tool) : pluginFile(tool);
	const result = await deps
		.run(tool === "lab_mesh.py" ? join(root, ".venv/bin/python") : "python3", ["-I", source, ...args], {
			env: deps.env,
			cwd: root,
			timeoutMs: tool === "lab_mesh.py" ? 90000 : 330000,
			maxBytes: 2_000_000,
		})
		.catch((e) => stop(e.message));
	const output = result.stdout.toString("utf8").trim().split("\n").at(-1) ?? "";
	if (result.code !== 0) {
		if (tool === "lab_mesh.py" && output.startsWith("{")) {
			const report = JSON.parse(output) as Inspection;
			if (report.issues?.length) stop(report.issues.join(" "));
		}
		stop((result.stderr.toString("utf8").trim() || output || "Tool exited without a result.").slice(-750));
	}
	try {
		return JSON.parse(output) as T;
	} catch {
		stop("No readable report returned.");
	}
}
type Inspection = Pick<MeshReport, "watertight" | "triangles" | "bodies" | "issues" | "changes" | "thin">;
const inspect = (deps: ShopDeps, input: string, out: string, mode: "inspect" | "repair" | "prepare") =>
	run<Inspection>(deps, "lab_mesh.py", [input, out, mode]);
async function isolated<T>(work: (temp: string) => Promise<T>) {
	const temp = await mkdtemp(join(tmpdir(), "print-lab-"));
	try {
		return await work(temp);
	} finally {
		await rm(temp, { recursive: true, force: true });
	}
}
export async function inspectProject(
	deps: ShopDeps,
	doc: ProjectDoc,
	file: string,
	repair: boolean,
): Promise<MeshReport> {
	const { root, abs, modifiedAt } = await modelInput(deps, doc, file);
	return isolated(async (temp) => {
		const out = join(temp, "fixed.stl");
		const report = await inspect(deps, abs, out, repair ? "repair" : "inspect");
		let output = "";
		if (repair) {
			const dir = await folderIn(root, "exports");
			const name = `${basename(abs, extname(abs)).slice(0, 120)}_repair_${randomUUID().slice(0, 8)}.stl`;
			await copyFile(out, join(dir, name), constants.COPYFILE_EXCL);
			output = `exports/${name}`;
		}
		return { ...report, file, modifiedAt, output };
	});
}
const inFlight = new Set<string>();
export async function sliceProject(
	deps: ShopDeps,
	doc: ProjectDoc,
	file: string,
	material: Material,
	goal: Goal,
): Promise<SliceResult> {
	const { root, abs, modifiedAt } = await modelInput(deps, doc, file);
	if (inFlight.has(root)) stop("The slicer is busy. Wait for the current plate to finish.");
	inFlight.add(root);
	try {
		return await isolated(async (temp) => {
			const stl = join(temp, "model.stl");
			const mesh = await inspect(deps, abs, stl, "prepare");
			if (!mesh.watertight) stop("Mesh is not watertight. Inspect and repair a copy first.");
			const out = join(temp, "plate");
			await mkdir(out);
			const data = await run<{
				seconds: number;
				grams: number;
				supportGrams: number | null;
				artifact: string;
				profile: string;
				settings: string;
				warnings: string[];
			}>(deps, "lab_slice.py", [stl, out, material, goal]);
			if (
				basename(data.artifact) !== data.artifact ||
				!data.artifact.endsWith(".3mf") ||
				!(data.seconds > 0 && data.grams >= 0)
			)
				stop("Invalid slice report.");
			const dir = await folderIn(root, "slices");
			const name = `${basename(file, extname(file)).slice(0, 110)}-${material}-${goal}-${randomUUID().slice(0, 8)}.gcode.3mf`;
			await copyFile(join(out, data.artifact), join(dir, name), constants.COPYFILE_EXCL);
			return {
				file,
				modifiedAt,
				goal,
				material,
				seconds: Math.ceil(data.seconds),
				milligrams: Math.round(data.grams * 1000),
				supportMg: data.supportGrams == null ? -1 : Math.round(data.supportGrams * 1000),
				artifact: `slices/${name}`,
				profile: data.profile,
				settings: data.settings,
				warnings: [...new Set([...mesh.issues, ...data.warnings.map((w) => `Bambu Studio: ${w}`)])]
					.slice(0, 12)
					.map((line) => line.slice(0, 1000)),
			};
		});
	} finally {
		inFlight.delete(root);
	}
}
export async function marketFile(deps: ShopDeps, url: string, name: string) {
	if (!/\.(stl|obj|3mf)$/i.test(name) || /\.gcode\.3mf$/i.test(name))
		stop("Choose unsliced STL, OBJ or 3MF geometry.");
	const root = await realpath(workspaceRoot(deps));
	const data = await downloadModel(url).catch((e) => stop(e.message));
	const stem =
		basename(name, extname(name))
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "-")
			.slice(0, 42) || "model";
	const id = `${stem}-${randomUUID().slice(0, 10)}`;
	const filename = id + extname(name).toLowerCase();
	return isolated(async (temp) => {
		const input = join(temp, filename);
		await writeFile(input, data, { flag: "wx" });
		const mesh = await inspect(deps, input, join(temp, "preview.stl"), "inspect");
		if (!mesh.triangles) stop("The download contains no mesh.");
		const projects = await folderIn(root, "projects");
		const dir = await mkdtemp(join(projects, `${id}-`));
		const original = join(dir, "original");
		try {
			await mkdir(original);
			await copyFile(input, join(original, basename(dir) + extname(filename)), constants.COPYFILE_EXCL);
		} catch (e) {
			await rm(dir, { recursive: true, force: true });
			throw e;
		}
		return { folder: relative(root, dir) };
	});
}
