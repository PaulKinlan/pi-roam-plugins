// The print shop on the server: each kind's document (a value per thing that the base stores, versions and retires
// with the thing), its methods, and what a make starts with. Project scans, builds, verifications and file writes work
// on the modelling workspace on This device; a printer refresh runs its `scripts/bambu.py` over MQTT. The things layer
// admits callers; nothing here checks whether they may see a thing.
import { mkdir, readFile as readText, stat as statFile, writeFile as writeText } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { type Ctx, defineFacet, epochOf, invalid, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { ServerRuntime, serveSelections, thingServer, workspaceServer } from "@earendil-works/pi-roam/v1/server";
import {
	AllIdeas,
	AllJobs,
	AllPrinters,
	AllProjects,
	EMPTY_BUILD,
	EMPTY_IDEA,
	EMPTY_IDEA_WORK,
	EMPTY_JOB,
	EMPTY_PRINTER,
	EMPTY_PRINTER_CONFIG,
	EMPTY_PROJECT,
	EMPTY_WORKSHOP,
	IdeaDoc,
	IdeaKind,
	type IdeaStatus,
	IdeaWorkDoc,
	JobDoc,
	JobKind,
	PrinterConfig,
	PrinterDoc,
	PrinterKind,
	ProjectBuildDoc,
	ProjectDoc,
	ProjectKind,
	type ProjectRun,
	Shop,
	WorkshopDoc,
	WorkshopKind,
} from "./contract.ts";
import { SHOP_DEPS, type ShopDeps, workspaceRoot } from "./deps.ts";
import { LabDoc, Stock } from "./lab-contract.ts";
import { inspectProject, marketFile, sliceProject } from "./lab-server.ts";
import { resolveListing } from "./marketplace.ts";
import { printShopPlugin } from "./plugin.ts";
import { readPrinter } from "./printer.ts";
import { scanProject, scanWorkspace } from "./scan.ts";
import { askChat, askProjectChat, firstIdeaPrompt, nextIdeaPrompt } from "./work.ts";

/** An idea's document: its pitch, status, score, tags and notes. */
const IdeaValue = printShopPlugin.thingValue(IdeaKind, "idea-doc", {
	version: 1,
	schema: IdeaDoc,
	empty: EMPTY_IDEA,
});

/** An idea's chat state: the session designing and building it. */
const IdeaWorkValue = printShopPlugin.thingValue(IdeaKind, "idea-work", {
	version: 1,
	schema: IdeaWorkDoc,
	empty: EMPTY_IDEA_WORK,
});

/** A project's document: its folder, stage, notes and the files its last scan found. */
const ProjectValue = printShopPlugin.thingValue(ProjectKind, "project-doc", {
	version: 1,
	schema: ProjectDoc,
	empty: EMPTY_PROJECT,
});

/** A project's build state: its build script, the last run, and the chat working on it. */
const ProjectBuildValue = printShopPlugin.thingValue(ProjectKind, "project-build", {
	version: 1,
	schema: ProjectBuildDoc,
	empty: EMPTY_BUILD,
});

const LabValue = printShopPlugin.thingValue(ProjectKind, "lab-reports", {
	version: 1,
	schema: LabDoc,
	empty: { reports: [], slices: [] },
});
const StockValue = printShopPlugin.thingValue(WorkshopKind, "filament-stock", {
	version: 1,
	schema: Stock,
	empty: { spools: [] },
});
/** A print job's document: what it prints, its place in the queue, plate, filament, minutes and notes. */
const JobValue = printShopPlugin.thingValue(JobKind, "job-doc", {
	version: 1,
	schema: JobDoc,
	empty: EMPTY_JOB,
});

/** The printer's document: its name and the last status it reported. */
const PrinterValue = printShopPlugin.thingValue(PrinterKind, "printer-doc", {
	version: 1,
	schema: PrinterDoc,
	empty: EMPTY_PRINTER,
});

/** How a printer is reached and what it is. */
const PrinterConfigValue = printShopPlugin.thingValue(PrinterKind, "printer-config", {
	version: 1,
	schema: PrinterConfig,
	empty: EMPTY_PRINTER_CONFIG,
});

/** The workshop's document: the modelling workspace's folder and the last scan of everything in it. */
const WorkshopValue = printShopPlugin.thingValue(WorkshopKind, "workshop-doc", {
	version: 1,
	schema: WorkshopDoc,
	empty: EMPTY_WORKSHOP,
});

/** The fields of `fields` that were given (not `undefined`): a change or an input keeps the rest as they were. */
function given<T extends object>(fields: T): Partial<T> {
	const out: Partial<T> = {};
	for (const key of Object.keys(fields) as (keyof T)[]) {
		if (fields[key] !== undefined) out[key] = fields[key];
	}
	return out;
}

/** A plain deep copy of a value, so nothing an update drafted stays tied to its transaction once it is stored and
 * answered (a nested object read from the draft is an overlay that settles when the transaction ends). */
function plain<T>(value: T): T {
	return JSON.parse(JSON.stringify(value)) as T;
}

/** The last `max` characters of what a program printed. */
function tail(text: string, max: number): string {
	const clean = text.trim();
	return clean.length <= max ? clean : `…${clean.slice(clean.length - max + 1)}`;
}

/** How long a project's build script may run, and the verifier. */
const BUILD_TIMEOUT_MS = 240_000;
const VERIFY_TIMEOUT_MS = 120_000;

/** The most a run's output keeps. */
const OUTPUT_MAX = 8_000;

/** File name endings the project's editor reads and writes: text files only. */
const TEXT_EXTS = [".py", ".md", ".txt", ".json", ".scad", ".toml", ".yaml", ".yml", ".cfg", ".ini", ".csv", ".gcode"];

/** The most a file edited through a project may hold (characters). */
const FILE_MAX = 500_000;

/** Runs a program for a project's build or verify: answers the run (when, whether it worked, what it printed). */
async function runToResult(
	deps: ShopDeps,
	kind: "build" | "verify",
	args: readonly string[],
	cwd: string,
	timeoutMs: number,
): Promise<ProjectRun> {
	const at = epochOf(deps.now());
	try {
		const out = await deps.run("uv", args, {
			env: { ...deps.env, PYTHONUNBUFFERED: "1" },
			cwd,
			timeoutMs,
			maxBytes: 4_000_000,
		});
		const ok = out.code === 0;
		const printed = `${out.stdout.toString("utf8")}\n${out.stderr.toString("utf8")}`.trim();
		return {
			kind,
			at,
			ok,
			output: tail(printed === "" ? (ok ? "Done." : `Exited with code ${out.code ?? "?"}.`) : printed, OUTPUT_MAX),
		};
	} catch (error) {
		const reason = (error as { reason?: string }).reason;
		const said =
			reason === "long"
				? `Stopped after ${Math.round(timeoutMs / 1000)} s.`
				: reason === "start"
					? "`uv` could not be started on This device."
					: "The program printed too much and was stopped.";
		return { kind, at, ok: false, output: said };
	}
}

/** The build script to run: the one chosen, else `build.py` among the scanned scripts, else the first. */
function pickScript(doc: ProjectDoc, chosen: string): string {
	if (chosen !== "") return chosen;
	const scripts = doc.files.scripts;
	if (scripts.length === 0) return "";
	const build = scripts.find((row) => row.name.toLowerCase() === "build.py");
	return (build ?? scripts[0]).path;
}

/** The export to verify: the newest `.3mf` among those scanned, else the newest of any. */
function pickExport(doc: ProjectDoc): string {
	const rows = [...doc.files.exports].sort((a, b) => b.modifiedAt - a.modifiedAt);
	if (rows.length === 0) return "";
	const threemf = rows.find((row) => row.name.toLowerCase().endsWith(".3mf"));
	return (threemf ?? rows[0]).path;
}

/** A path inside the modelling workspace `root`, resolved; `undefined` when it is absolute, climbs out or is empty. */
function insideRoot(root: string, path: string): string | undefined {
	const clean = path.trim().replace(/^\.\/+/, "");
	if (clean === "" || isAbsolute(clean) || clean.startsWith("~")) return undefined;
	const abs = resolve(root, clean);
	return abs === root || abs.startsWith(root + sep) ? abs : undefined;
}

/** Whether `path` ends in a text file name ending the editor handles. */
function isTextPath(path: string): boolean {
	const lower = path.toLowerCase();
	return TEXT_EXTS.some((ext) => lower.endsWith(ext));
}

/** Scans the whole modelling workspace now: the workshop's document. */
async function scanWorkshop(deps: ShopDeps): Promise<WorkshopDoc> {
	const root = workspaceRoot(deps);
	const now = deps.now();
	const found = await scanWorkspace(root);
	return plain({ root, scan: found.scan, scannedAt: epochOf(now), error: found.error });
}

/** The print shop's server facet, reading the world through `deps` (a test gives its own). */
export function shopFacet(deps: ShopDeps = SHOP_DEPS) {
	return defineFacet((host) => {
		// The shop workspace kind: people at Editor make one; its board lists the things made in it.
		workspaceServer(host, Shop, {});
		// The dashboard's lists: every idea, project, job and printer below the place it is drawn at.
		serveSelections(host, [AllIdeas, AllProjects, AllJobs, AllPrinters]);

		// Ideas: their brief, and their chat that designs and builds them.
		thingServer(host, IdeaKind, {
			values: [IdeaValue, IdeaWorkValue],
			implement: ({ thing, workspace, self }) => {
				const doc = IdeaValue.at(self, thing);
				const work = IdeaWorkValue.at(self, thing);
				// Read once here: `self.registry` is valid only in the factory, never in a method.
				const runtime = self.registry(ServerRuntime);
				return {
					doc: () => doc.value,
					work: () => work.value,
					update: async (change, ctx) => {
						let answer: IdeaDoc = EMPTY_IDEA;
						await doc.update((current) => {
							answer = plain({ ...current, ...given(change), updatedAt: epochOf(deps.now()) });
							return answer;
						}, ctx);
						return answer;
					},
					// Asks the idea's chat (an agent that designs and builds it in the modelling workspace). The brief
					// follows the prompt: an empty pitch takes it, the notes say what was asked, a spark starts exploring.
					prompt: async ({ text }, ctx) => {
						const current = doc.value.value;
						const currentWork = work.value.value;
						const root = workspaceRoot(deps);
						const typed = text.trim();
						const pitch = current.pitch.trim() === "" && typed !== "" ? typed.slice(0, 2_000) : current.pitch;
						const status: IdeaStatus = current.status === "spark" ? "exploring" : current.status;
						const notes =
							typed === "" || current.notes.includes(typed)
								? current.notes
								: current.notes.trim() === ""
									? `Asked: ${typed}`
									: `${current.notes.trimEnd()}\n\nAsked: ${typed}`;
						if (pitch !== current.pitch || status !== current.status || notes !== current.notes) {
							await doc.update(
								() => plain({ ...current, pitch, status, notes, updatedAt: epochOf(deps.now()) }),
								ctx,
							);
						}
						const name = pitch.split("\n")[0].trim().slice(0, 48);
						const asked = {
							chat: currentWork.chat,
							text: typed,
							name,
							root,
							idea: { thing, workspace },
							pitch,
							status,
							impact: current.impact,
							effort: current.effort,
							tags: current.tags,
							notes,
						};
						const session = await askChat(
							runtime.value,
							{
								chat: currentWork.chat,
								thing: { thing, workspace },
								name: name === "" ? "an idea" : name,
								folder: root,
								first: firstIdeaPrompt(asked),
								next: nextIdeaPrompt(asked),
							},
							ctx,
						);
						await work.update((cur) => plain({ ...cur, chat: session as string }), ctx);
						return { session };
					},
				};
			},
			making: async ({ thing, input }, ctx) => {
				const now = epochOf(deps.now());
				await IdeaValue.start(thing, { ...EMPTY_IDEA, ...given(input), createdAt: now, updatedAt: now }, ctx);
			},
		});

		// Modelling projects.
		thingServer(host, ProjectKind, {
			values: [ProjectValue, ProjectBuildValue, LabValue],
			implement: ({ thing, workspace, self }) => {
				const doc = ProjectValue.at(self, thing);
				const lab = LabValue.at(self, thing);
				const work = ProjectBuildValue.at(self, thing);
				const root = workspaceRoot(deps);
				// Read once here: `self.registry` is valid only in the factory, never in a method.
				const runtime = self.registry(ServerRuntime);

				// Scans the project's folder again and writes what it found into the project's document.
				const rescan = async (ctx: Ctx<PiRoamPrincipal>): Promise<ProjectDoc> => {
					const scanned = await scanProject(root, doc.value.value.folder, deps.now());
					let answer: ProjectDoc = EMPTY_PROJECT;
					await doc.update((current) => {
						answer = plain({
							...current,
							files: scanned.files,
							scannedAt: epochOf(scanned.scannedAt),
							scanError: scanned.error,
							updatedAt: epochOf(deps.now()),
						});
						return answer;
					}, ctx);
					return answer;
				};

				// Writes a run into the project's build state and answers it.
				const recordRun = async (run: ProjectRun, ctx: Ctx<PiRoamPrincipal>): Promise<ProjectRun> => {
					await work.update((current) => plain({ ...current, lastRun: run }), ctx);
					return run;
				};

				return {
					doc: () => doc.value,
					lab: () => lab.value,
					mesh: async ({ file, repair }, ctx) => {
						const result = await inspectProject(deps, plain(doc.value.value), file, repair);
						if (result.output) await rescan(ctx);
						await lab.update(
							(cur) =>
								plain({
									...cur,
									reports: [result, ...cur.reports.filter((r) => r.file !== file)].slice(0, 12),
								}),
							ctx,
						);
						return result;
					},
					slice: async ({ file, material, goal }, ctx) => {
						const result = await sliceProject(deps, plain(doc.value.value), file, material, goal);
						await lab.update(
							(cur) =>
								plain({
									...cur,
									slices: [
										result,
										...cur.slices.filter(
											(r) => r.file !== file || r.goal !== goal || r.material !== material,
										),
									].slice(0, 32),
								}),
							ctx,
						);
						return result;
					},
					work: () => work.value,
					update: async (change, ctx) => {
						// A folder given is scanned from disk again before the write, so the folder and its files land together.
						const scanned =
							change.folder === undefined ? undefined : await scanProject(root, change.folder, deps.now());
						let answer: ProjectDoc = EMPTY_PROJECT;
						await doc.update((current) => {
							answer = plain({
								...current,
								...given(change),
								...(scanned === undefined
									? {}
									: { files: scanned.files, scannedAt: epochOf(scanned.scannedAt), scanError: scanned.error }),
								updatedAt: epochOf(deps.now()),
							});
							return answer;
						}, ctx);
						return answer;
					},
					scan: async (ctx) => rescan(ctx),
					// Runs the project's build script in the modelling workspace, then scans its folder again.
					build: async (_args, ctx) => {
						const current = doc.value.value;
						const script = pickScript(current, work.value.value.script);
						if (script === "") {
							return recordRun(
								{
									kind: "build",
									at: epochOf(deps.now()),
									ok: false,
									output: "No script to build: give the project its folder or pick a script.",
								},
								ctx,
							);
						}
						const run = await runToResult(deps, "build", ["run", "python", script], root, BUILD_TIMEOUT_MS);
						await rescan(ctx);
						return recordRun(run, ctx);
					},
					// Runs the workspace's verify_model.py on an export (the newest .3mf when none is given).
					verify: async ({ file }, ctx) => {
						const current = doc.value.value;
						let target = file === undefined ? pickExport(current) : file.trim();
						if (target !== "") {
							const abs = insideRoot(root, target);
							if (abs === undefined)
								throw invalid(
									"args",
									"print-shop: give an export inside the modelling workspace, such as exports/part.3mf",
								);
							target = relative(root, abs).split(sep).join("/");
						}
						if (target === "") {
							return recordRun(
								{
									kind: "verify",
									at: epochOf(deps.now()),
									ok: false,
									output: "No export to verify: build the project first.",
								},
								ctx,
							);
						}
						const run = await runToResult(
							deps,
							"verify",
							["run", "--with", "networkx", "--with", "lxml", "python", "scripts/verify_model.py", target],
							root,
							VERIFY_TIMEOUT_MS,
						);
						await rescan(ctx);
						return recordRun(run, ctx);
					},
					// Reads a text file of the workspace (a script, the README of a project).
					readFile: async ({ path }) => {
						const abs = insideRoot(root, path);
						if (abs === undefined)
							throw invalid(
								"args",
								"print-shop: give a path inside the modelling workspace, such as projects/phone-stand-blue/build.py",
							);
						if (!isTextPath(path))
							throw invalid("args", "print-shop: only text files can be opened here (.py, .md, .txt, .json, …)");
						let info: Awaited<ReturnType<typeof statFile>>;
						try {
							info = await statFile(abs);
						} catch {
							throw invalid("args", `print-shop: not found in the modelling workspace: ${path}`);
						}
						if (!info.isFile()) throw invalid("args", `print-shop: not a file: ${path}`);
						if (info.size > FILE_MAX) throw invalid("args", "print-shop: the file is too big to edit here");
						const text = await readText(abs, "utf8");
						return { path: relative(root, abs).split(sep).join("/"), text };
					},
					// Writes a text file of the workspace (a script edit), then scans the project again.
					writeFile: async ({ path, text }, ctx) => {
						const abs = insideRoot(root, path);
						if (abs === undefined)
							throw invalid(
								"args",
								"print-shop: give a path inside the modelling workspace, such as projects/phone-stand-blue/build.py",
							);
						if (!isTextPath(path))
							throw invalid(
								"args",
								"print-shop: only text files can be written here (.py, .md, .txt, .json, …)",
							);
						if (text.length > FILE_MAX) throw invalid("args", "print-shop: that is too much text to write here");
						await mkdir(dirname(abs), { recursive: true });
						await writeText(abs, text, "utf8");
						await rescan(ctx);
						return { path: relative(root, abs).split(sep).join("/"), sizeBytes: Buffer.byteLength(text, "utf8") };
					},
					// Picks the build script (empty: pick one itself).
					setScript: async ({ script }, ctx) => {
						const current = doc.value.value;
						const chosen = script.trim();
						if (chosen !== "" && !current.files.scripts.some((row) => row.path === chosen)) {
							throw invalid("args", "print-shop: pick one of the project's scripts");
						}
						let answer = work.value.value;
						await work.update((current) => {
							answer = plain({ ...current, script: chosen });
							return answer;
						}, ctx);
						return answer;
					},
					// Asks the project's chat (a session in its folder on This device) for a change. Its brief follows the
					// prompt: an empty summary takes it, and the notes say what was asked.
					prompt: async ({ text }, ctx) => {
						const current = doc.value.value;
						const currentBuild = work.value.value;
						const typed = text.trim();
						const summary =
							current.summary.trim() === "" && typed !== "" ? typed.slice(0, 2_000) : current.summary;
						const notes =
							typed === "" || current.notes.includes(typed)
								? current.notes
								: current.notes.trim() === ""
									? `Asked: ${typed}`
									: `${current.notes.trimEnd()}\n\nAsked: ${typed}`;
						if (summary !== current.summary || notes !== current.notes) {
							await doc.update(() => plain({ ...current, summary, notes, updatedAt: epochOf(deps.now()) }), ctx);
						}
						const root = workspaceRoot(deps);
						const folder = current.folder.trim() === "" ? root : (insideRoot(root, current.folder) ?? root);
						const script = pickScript(current, currentBuild.script);
						const name =
							current.folder.trim() === ""
								? "modelling"
								: (current.folder.split("/").filter(Boolean).pop() ?? "modelling");
						const session = await askProjectChat(
							runtime.value,
							{
								chat: currentBuild.chat,
								text: typed,
								name,
								folder,
								root,
								script,
								project: { thing, workspace },
								checks: current.files.checks,
								lastRun: currentBuild.lastRun,
							},
							ctx,
						);
						await work.update((cur) => plain({ ...cur, chat: session as string }), ctx);
						return { session };
					},
				};
			},
			making: async ({ thing, input }, ctx) => {
				const now = deps.now();
				const folder = input.folder ?? "";
				const scanned = folder.trim() === "" ? undefined : await scanProject(workspaceRoot(deps), folder, now);
				await ProjectValue.start(
					thing,
					{
						...EMPTY_PROJECT,
						...given(input),
						folder,
						...(scanned === undefined
							? {}
							: { files: scanned.files, scannedAt: epochOf(scanned.scannedAt), scanError: scanned.error }),
						createdAt: epochOf(now),
						updatedAt: epochOf(now),
					},
					ctx,
				);
			},
		});

		// Print jobs.
		thingServer(host, JobKind, {
			values: [JobValue],
			implement: ({ thing, self }) => {
				const doc = JobValue.at(self, thing);
				return {
					doc: () => doc.value,
					update: async (change, ctx) => {
						let answer: JobDoc = EMPTY_JOB;
						await doc.update((current) => {
							answer = plain({ ...current, ...given(change), updatedAt: epochOf(deps.now()) });
							return answer;
						}, ctx);
						return answer;
					},
				};
			},
			making: async ({ thing, input }, ctx) => {
				const now = epochOf(deps.now());
				await JobValue.start(thing, { ...EMPTY_JOB, ...given(input), createdAt: now, updatedAt: now }, ctx);
			},
		});

		// The printers: the H2C seeded in Pi and any others, each with its own configuration.
		thingServer(host, PrinterKind, {
			values: [PrinterValue, PrinterConfigValue],
			implement: ({ thing, self }) => {
				const doc = PrinterValue.at(self, thing);
				const config = PrinterConfigValue.at(self, thing);
				return {
					doc: () => doc.value,
					config: () => config.value,
					rename: async ({ name }, ctx) => {
						let answer: PrinterDoc = EMPTY_PRINTER;
						await doc.update((current) => {
							answer = plain({ ...current, name });
							return answer;
						}, ctx);
						return answer;
					},
					configure: async (change, ctx) => {
						let answer: PrinterConfig = EMPTY_PRINTER_CONFIG;
						await config.update((current) => {
							answer = plain({ ...current, ...given(change) });
							return answer;
						}, ctx);
						return answer;
					},
					setState: async ({ state }, ctx) => {
						let answer: PrinterDoc = EMPTY_PRINTER;
						await doc.update((current) => {
							answer = plain({ ...current, live: { ...current.live, state } });
							return answer;
						}, ctx);
						return answer;
					},
					refresh: async (ctx) => {
						const current = config.value.value;
						if (current.driver === "manual") {
							let answer: PrinterDoc = EMPTY_PRINTER;
							await doc.update((cur) => {
								answer = plain({ ...cur, error: "Tracked by hand: set its state." });
								return answer;
							}, ctx);
							return answer;
						}
						// A host given reaches that printer: the env's values win over the workshop's .env (dotenv keeps them).
						const env: Record<string, string> =
							current.host.trim() === ""
								? {}
								: {
										BAMBU_IP: current.host.trim(),
										BAMBU_SERIAL: current.serial.trim(),
										BAMBU_ACCESS_CODE: current.accessCode.trim(),
									};
						const read = await readPrinter(deps, workspaceRoot(deps), env);
						const now = epochOf(deps.now());
						let answer: PrinterDoc = EMPTY_PRINTER;
						await doc.update((current) => {
							answer = plain(
								read.live === undefined
									? { ...current, error: read.error }
									: { ...current, live: read.live, fetchedAt: now, error: read.error },
							);
							return answer;
						}, ctx);
						return answer;
					},
				};
			},
			making: async ({ thing, input }, ctx) => {
				await PrinterConfigValue.start(thing, plain({ ...EMPTY_PRINTER_CONFIG, ...given(input) }), ctx);
			},
		});

		// The workshop: the scan of everything in the modelling workspace.
		thingServer(host, WorkshopKind, {
			values: [WorkshopValue, StockValue],
			implement: ({ thing, self }) => {
				const stock = StockValue.at(self, thing);
				const doc = WorkshopValue.at(self, thing);
				return {
					stock: () => stock.value,
					putSpool: async (spool, ctx) => {
						if (!spool.label.trim()) throw invalid("args", "Name the spool.");
						let answer: Stock = { spools: [] };
						await stock.update((current) => {
							answer = plain({ spools: [spool, ...current.spools.filter((item) => item.id !== spool.id)] });
							if (answer.spools.length > 200) throw invalid("args", "The workshop has 200 spools.");
							return answer;
						}, ctx);
						return answer;
					},
					removeSpool: async ({ id }, ctx) => {
						let answer: Stock = { spools: [] };
						await stock.update((current) => {
							answer = plain({ spools: current.spools.filter((item) => item.id !== id) });
							return answer;
						}, ctx);
						return answer;
					},
					listing: async ({ url }) => resolveListing(url),
					importMarket: async ({ url, filename }, ctx) => {
						const made = await marketFile(deps, url, filename);
						const next = await scanWorkshop(deps);
						await doc.update(() => next, ctx);
						return made;
					},
					doc: () => doc.value,
					scan: async (ctx) => {
						const next = await scanWorkshop(deps);
						await doc.update(() => next, ctx);
						return next;
					},
				};
			},
			making: async ({ thing }, ctx) => {
				await WorkshopValue.start(thing, await scanWorkshop(deps), ctx);
			},
		});
	});
}

export default shopFacet();
