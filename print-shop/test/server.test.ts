// The print shop on the server: an idea's document starts from its input and changes for a Participant (a Viewer reads
// it alone); a project scans its folder in the modelling workspace on make, on a new folder and on scan, and says what
// it found and what is worth fixing; a print job moves along its statuses; the printer reads its status through the
// modelling workspace's bambu.py, keeps the last reading when it can't be reached and says why.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, epochOf, until } from "@earendil-works/pi-roam/v1";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { type KindServer, kindServer, refused, within } from "@earendil-works/pi-roam/v1/testing";
import {
	IdeaKind,
	JobKind,
	PROJECT_STATUSES,
	type PrinterId,
	PrinterKind,
	ProjectKind,
	type WorkshopId,
	WorkshopKind,
} from "../contract.ts";
import { ProgramFailed, type ProgramOptions, type ProgramOutput, type ShopDeps } from "../deps.ts";
import { printShopPlugin } from "../plugin.ts";
import { shopFacet } from "../server.ts";
import {
	firstIdeaPrompt,
	firstPrompt,
	type IdeaPrompt,
	nextIdeaPrompt,
	nextPrompt,
	type ProjectPrompt,
} from "../work.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const NOW = Date.UTC(2026, 11, 30, 12, 0, 0);

/** The modelling workspace the project tests scan: made once per run, under a temp folder. */
let workspace = "";
let home = "";

/** What the next run of a program answers; a test sets it (it gets the program, its arguments and how it ran). */
let runAnswer: (file: string, args: readonly string[], options: ProgramOptions) => Promise<ProgramOutput> =
	async () => ({
		code: 0,
		stdout: Buffer.from(""),
		stderr: Buffer.alloc(0),
	});

/** The shop's dependencies for the tests: the clock, the temp home and the fake program runner (`home` and `env` are
 * set once the temp workspace exists, before any kind server starts). */
const deps: {
	run: ShopDeps["run"];
	now: () => number;
	home: string;
	env: Readonly<Record<string, string | undefined>>;
} = {
	run: (file, args, options) => runAnswer(file, args, options),
	now: () => NOW,
	home: "",
	env: {},
};

/** A JSON printer report as `bambu.py status --json` prints it. */
const REPORT = {
	gcode_state: "RUNNING",
	mc_percent: 42,
	mc_remaining_time: 17,
	layer_num: 5,
	total_layer_num: 20,
	subtask_name: "phone_stand_blue_h2c.3mf",
	nozzle_temper: 214.6,
	nozzle_target_temper: 215,
	bed_temper: 60,
	bed_target_temper: 60,
	chamber_temper: 31,
	device: {
		extruder: {
			info: [
				{ id: 0, temp: 214 },
				{ id: 1, temp: 25 },
			],
		},
	},
	ams: {
		ams: [
			{
				id: "0",
				tray: [
					{ id: "0", tray_type: "PLA", tray_color: "0A2989FF" },
					{ id: "1", tray_type: "", tray_color: "" },
				],
			},
		],
	},
};

before(async () => {
	home = await mkdtemp(join(tmpdir(), "print-shop-"));
	workspace = join(home, "modelling");
	deps.home = home;
	deps.env = { PRINT_SHOP_WORKSPACE: workspace, PRINT_SHOP_TOOLS: ROOT };
	// A demo project: a script, an export newer than the script, and its render.
	const demo = join(workspace, "projects", "demo");
	await mkdir(demo, { recursive: true });
	await mkdir(join(workspace, "exports"), { recursive: true });
	await mkdir(join(workspace, "renders"), { recursive: true });
	await writeFile(join(demo, "build.py"), "print('demo')\n");
	await writeFile(join(demo, "Demo_Part.stl"), "solid demo\nendsolid demo\n");
	await writeFile(join(workspace, "exports", "demo_part.3mf"), "3mf");
	await writeFile(join(workspace, "renders", "demo_part_views.png"), "png");
	const older = new Date(NOW - 120_000);
	const newer = new Date(NOW - 60_000);
	await utimes(join(demo, "build.py"), older, older);
	await utimes(join(workspace, "exports", "demo_part.3mf"), newer, newer);
	await utimes(join(workspace, "renders", "demo_part_views.png"), newer, newer);
	// Another project: a script, no exports.
	const draft = join(workspace, "projects", "draft");
	await mkdir(draft, { recursive: true });
	await writeFile(join(draft, "build.py"), "print('draft')\n");
});

after(async () => {
	await rm(home, { recursive: true, force: true });
});

describe("ideas", () => {
	let k: KindServer<typeof IdeaKind>;
	beforeEach(async () => {
		k = await kindServer({ name: printShopPlugin.name, root: ROOT, server: shopFacet(deps) }, IdeaKind, context);
	});
	afterEach(() => k.close());

	it("starts from the make's input and updates for a Participant (Write)", async () => {
		const ann = await k.person("Ann");
		const idea = await k.thingIn(k.pi, "Gridfinity cup", { pitch: "A cup for the desk", impact: 3, tags: "desk" });
		await k.role(k.pi, idea, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, idea, async (ref, ctx) => {
			const first = await ref.update!({ status: "exploring", effort: 2 }, ctx);
			assert.equal(first.pitch, "A cup for the desk");
			assert.equal(first.impact, 3);
			assert.equal(first.tags, "desk");
			assert.equal(first.status, "exploring", "the status given replaces the spark");
			assert.equal(first.effort, 2);
			assert.equal(first.createdAt, NOW);
			await until(ref.doc!, (doc) => doc.status === "exploring" && doc.effort === 2, within("the idea", ctx));
			assert.deepEqual(ref.doc!.value, first);
		});
	});

	it("asks the idea's chat for a design: without This device here it says so, not a factory error", async () => {
		const ann = await k.person("Ann");
		const idea = await k.thingIn(k.pi, "Cable hook", { pitch: "Holds the cable" });
		await k.role(k.pi, idea, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, idea, async (ref, ctx) => {
			await until(ref.work!, (work) => work.chat === "", within("the idea's chat state", ctx));
			await refused(ref.prompt!({ text: "design it and build it" }, ctx), "invalid");
		});
	});

	it("lets a Viewer read the idea and not change it", async () => {
		const ann = await k.person("Ann");
		const idea = await k.thingIn(k.pi, "Wall hook", { pitch: "Holds the cable" });
		await k.role(k.pi, idea, { kind: "person", person: ann.person }, "viewer");
		await k.holding(ann, k.pi, idea, async (ref, ctx) => {
			assert.equal(ref.update, undefined);
			await until(ref.doc!, (doc) => doc.pitch === "Holds the cable", within("the idea", ctx));
		});
	});
});

describe("modelling projects", () => {
	let k: KindServer<typeof ProjectKind>;
	beforeEach(async () => {
		k = await kindServer({ name: printShopPlugin.name, root: ROOT, server: shopFacet(deps) }, ProjectKind, context);
	});
	afterEach(() => k.close());

	it("records mesh checks and local plates only for this project's scanned models", async () => {
		const ann = await k.person("Ann");
		const project = await k.thingIn(k.pi, "Demo", { folder: "projects/demo" });
		await k.role(k.pi, project, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, project, async (ref, ctx) => {
			const file = "exports/demo_part.3mf";
			await refused(ref.mesh!({ file: "../outside.obj", repair: true }, ctx), "invalid");
			runAnswer = async (_file, args) => {
				const mesh = args[1].endsWith("lab_mesh.py");
				if (!mesh) {
					assert.match(args[2], /model.stl$/);
					await writeFile(join(args[3], "plate.gcode.3mf"), "plate");
				}
				return {
					code: 0,
					stdout: Buffer.from(
						JSON.stringify(
							mesh
								? { watertight: true, triangles: 12, bodies: 1, issues: [], changes: [], thin: "checked" }
								: {
										seconds: 124,
										grams: 13.5,
										supportGrams: 0.241,
										profile: "H2C",
										settings: "0.2 mm",
										artifact: "plate.gcode.3mf",
										warnings: ["Overhang"],
									},
						),
					),
					stderr: Buffer.alloc(0),
				};
			};
			assert.equal((await ref.mesh!({ file, repair: false }, ctx)).triangles, 12);
			const result = await ref.slice!({ file, material: "PLA", goal: "fast" }, ctx);
			assert.equal(result.milligrams, 13500);
			assert.equal(result.supportMg, 241);
			assert.deepEqual(result.warnings, ["Bambu Studio: Overhang"]);
			assert.equal(await readFile(join(workspace, result.artifact), "utf8"), "plate");
			await until(
				ref.lab!,
				(v) => v.slices.length === 1 && v.reports.length === 1,
				within("saved lab reports", ctx),
			);
		});
	});
	it("scans its folder on make: scripts, files in the folder, exports, renders and no checks", async () => {
		const ann = await k.person("Ann");
		const project = await k.thingIn(k.pi, "Demo", { folder: "projects/demo", status: "ready" });
		await k.role(k.pi, project, { kind: "person", person: ann.person }, "viewer");
		await k.holding(ann, k.pi, project, async (ref, ctx) => {
			await until(
				ref.doc!,
				(doc) => doc.scannedAt === NOW && doc.files.exports.length === 1,
				within("the scanned project", ctx),
			);
			const doc = ref.doc!.value;
			assert.equal(doc.status, "ready", "the status given at the make stays");
			assert.equal(doc.scanError, "");
			assert.deepEqual(
				doc.files.scripts.map((row) => row.path),
				["projects/demo/build.py"],
			);
			assert.deepEqual(
				doc.files.builds.map((row) => row.name),
				["Demo_Part.stl"],
			);
			assert.deepEqual(
				doc.files.exports.map((row) => row.path),
				["exports/demo_part.3mf"],
			);
			assert.deepEqual(
				doc.files.renders.map((row) => row.path),
				["renders/demo_part_views.png"],
			);
			assert.deepEqual(doc.files.checks, [], "nothing to fix");
		});
	});

	it("notices a script newer than its export, and an export with no render", async () => {
		const ann = await k.person("Ann");
		const project = await k.thingIn(k.pi, "Demo", { folder: "projects/demo" });
		await k.role(k.pi, project, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, project, async (ref, ctx) => {
			await until(ref.doc!, (doc) => doc.scannedAt === NOW, within("the scan", ctx));
			// The script changes after the export: a scan asks for a rebuild.
			const touched = new Date(NOW);
			await utimes(join(workspace, "projects", "demo", "build.py"), touched, touched);
			const rebuilt = await ref.scan!(ctx);
			assert.ok(
				rebuilt.files.checks.some((check) => check.includes("newer than the newest export")),
				`expected a stale-export check: ${JSON.stringify(rebuilt.files.checks)}`,
			);
			// A change of a field keeps the scanned files readable in what the call answers.
			const named = await ref.update!({ summary: "The demo" }, ctx);
			assert.equal(named.summary, "The demo");
			await until(ref.doc!, (doc) => doc.summary === "The demo", within("the renamed project", ctx));
			assert.deepEqual(
				ref.doc!.value.files.exports.map((row) => row.name),
				["demo_part.3mf"],
				"the scanned files stay",
			);
			assert.ok(ref.doc!.value.files.checks.some((check) => check.includes("newer than the newest export")));
			// Another folder scans again: a script with no exports asks for a build.
			const other = await ref.update!({ folder: "projects/draft" }, ctx);
			assert.ok(
				other.files.checks.some((check) => check.includes("No exports yet")),
				`expected a no-exports check: ${JSON.stringify(other.files.checks)}`,
			);
		});
	});

	it("says what went wrong for a folder it cannot scan, and refuses a folder outside the workspace", async () => {
		const ann = await k.person("Ann");
		const missing = await k.thingIn(k.pi, "Missing", { folder: "projects/nope" });
		const outside = await k.thingIn(k.pi, "Outside", { folder: "../elsewhere" });
		await k.role(k.pi, missing, { kind: "person", person: ann.person }, "viewer");
		await k.role(k.pi, outside, { kind: "person", person: ann.person }, "viewer");
		await k.holding(ann, k.pi, missing, async (ref, ctx) => {
			await until(ref.doc!, (doc) => doc.scanError !== "", within("the missing folder", ctx));
			assert.match(ref.doc!.value.scanError, /Not found in the modelling workspace: projects\/nope/);
			assert.deepEqual(ref.doc!.value.files.exports, []);
		});
		await k.holding(ann, k.pi, outside, async (ref, ctx) => {
			await until(ref.doc!, (doc) => doc.scanError !== "", within("the outside folder", ctx));
			assert.match(ref.doc!.value.scanError, /outside the modelling workspace/);
		});
	});

	it("gives scan and update to Write only", async () => {
		const ann = await k.person("Ann");
		const project = await k.thingIn(k.pi, "Demo", { folder: "projects/demo" });
		await k.role(k.pi, project, { kind: "person", person: ann.person }, "viewer");
		await k.holding(ann, k.pi, project, async (ref) => {
			assert.equal(ref.update, undefined);
			assert.equal(ref.scan, undefined);
		});
	});
	it("builds its script and verifies an export for Write, recording each run", async () => {
		const ann = await k.person("Ann");
		const project = await k.thingIn(k.pi, "Demo", { folder: "projects/demo" });
		await k.role(k.pi, project, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, project, async (ref, ctx) => {
			await until(ref.doc!, (doc) => doc.scannedAt === NOW, within("the scan", ctx));
			const seen: { file: string; args: readonly string[]; cwd: string }[] = [];
			runAnswer = async (file, args, options) => {
				seen.push({ file, args, cwd: options.cwd });
				return { code: 0, stdout: Buffer.from("built demo_part.3mf\n"), stderr: Buffer.alloc(0) };
			};
			const built = await ref.build!({}, ctx);
			assert.equal(built.kind, "build");
			assert.equal(built.ok, true);
			assert.match(built.output, /built demo_part\.3mf/);
			assert.deepEqual(seen[0], {
				file: "uv",
				args: ["run", "python", "projects/demo/build.py"],
				cwd: workspace,
			});
			// Verify picks the newest .3mf when none is named, and asks for the packages 3MF loading needs.
			const verified = await ref.verify!({}, ctx);
			assert.equal(verified.kind, "verify");
			assert.equal(verified.ok, true);
			assert.deepEqual(seen[1].args, [
				"run",
				"--with",
				"networkx",
				"--with",
				"lxml",
				"python",
				"scripts/verify_model.py",
				"exports/demo_part.3mf",
			]);
			await until(
				ref.work!,
				(work) => work.lastRun.kind === "verify" && work.lastRun.at === NOW,
				within("the last run", ctx),
			);
			// A failing run records its output and is not ok.
			runAnswer = async () => ({ code: 1, stdout: Buffer.alloc(0), stderr: Buffer.from("boom\n") });
			const failed = await ref.verify!({ file: "exports/demo_part.3mf" }, ctx);
			assert.equal(failed.ok, false);
			assert.match(failed.output, /boom/);
		});
	});

	it("asks the chat for a change: without This device here it says so, not a factory error", async () => {
		// The prompt path runs as a method on the object (self.registry is only valid in the factory): the refusal is
		// the missing This device of this bare test host, not a crash.
		const ann = await k.person("Ann");
		const project = await k.thingIn(k.pi, "Demo", { folder: "projects/demo" });
		await k.role(k.pi, project, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, project, async (ref, ctx) => {
			await refused(ref.prompt!({ text: "make the wall thicker" }, ctx), "invalid");
		});
	});

	it("reads and writes text files of the workspace, refusing what is outside it or not text", async () => {
		const ann = await k.person("Ann");
		const project = await k.thingIn(k.pi, "Demo", { folder: "projects/demo" });
		await k.role(k.pi, project, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, project, async (ref, ctx) => {
			await until(ref.doc!, (doc) => doc.scannedAt === NOW, within("the scan", ctx));
			const read = await ref.readFile!({ path: "projects/demo/build.py" }, ctx);
			assert.equal(read.path, "projects/demo/build.py");
			assert.match(read.text, /print\('demo'\)/);
			const saved = await ref.writeFile!({ path: "projects/demo/notes.md", text: "# Notes\n" }, ctx);
			assert.equal(saved.path, "projects/demo/notes.md");
			assert.equal(saved.sizeBytes, 8);
			assert.equal(await readFile(join(workspace, "projects", "demo", "notes.md"), "utf8"), "# Notes\n");
			// Chosen script: one of the project's scripts, or empty to pick one itself.
			const chosen = await ref.setScript!({ script: "projects/demo/build.py" }, ctx);
			assert.equal(chosen.script, "projects/demo/build.py");
			await refused(ref.setScript!({ script: "projects/other/build.py" }, ctx), "invalid");
			// Outside the workspace, absolute, or binary: refused.
			await refused(ref.readFile!({ path: "../outside.txt" }, ctx), "invalid");
			await refused(ref.writeFile!({ path: "/tmp/x.py", text: "x" }, ctx), "invalid");
			await refused(ref.writeFile!({ path: "exports/demo_part.3mf", text: "x" }, ctx), "invalid");
		});
	});
});

describe("print jobs", () => {
	let k: KindServer<typeof JobKind>;
	beforeEach(async () => {
		k = await kindServer({ name: printShopPlugin.name, root: ROOT, server: shopFacet(deps) }, JobKind, context);
	});
	afterEach(() => k.close());

	it("starts queued from the make's input and moves along its statuses for a Participant", async () => {
		const ann = await k.person("Ann");
		const job = await k.thingIn(k.pi, "Phone stand plate", { project: "Phone stand blue", minutes: 45, plate: 1 });
		await k.role(k.pi, job, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, job, async (ref, ctx) => {
			await until(ref.doc!, (doc) => doc.project === "Phone stand blue", within("the job", ctx));
			assert.equal(ref.doc!.value.status, "queued");
			assert.equal(ref.doc!.value.minutes, 45);
			const sliced = await ref.update!({ status: "sliced" }, ctx);
			assert.equal(sliced.status, "sliced");
			assert.equal(sliced.project, "Phone stand blue", "fields left out stay");
			const printing = await ref.update!({ status: "printing", material: "PLA Basic Blue (AMS 1)" }, ctx);
			assert.equal(printing.status, "printing");
			assert.equal(printing.material, "PLA Basic Blue (AMS 1)");
			await until(ref.doc!, (doc) => doc.status === "printing", within("the job printing", ctx));
		});
	});

	it("lets a Viewer read the job and not change it", async () => {
		const ann = await k.person("Ann");
		const job = await k.thingIn(k.pi, "Tray");
		await k.role(k.pi, job, { kind: "person", person: ann.person }, "viewer");
		await k.holding(ann, k.pi, job, async (ref, ctx) => {
			assert.equal(ref.update, undefined);
			await until(ref.doc!, (doc) => doc.status === "queued", within("the job", ctx));
			assert.equal(ref.doc!.value.material, "");
		});
	});
});

describe("the printers", () => {
	let k: KindServer<typeof PrinterKind>;
	beforeEach(async () => {
		runAnswer = async () => ({ code: 0, stdout: Buffer.from(""), stderr: Buffer.alloc(0) });
		k = await kindServer({ name: printShopPlugin.name, root: ROOT, server: shopFacet(deps) }, PrinterKind, context);
	});
	afterEach(() => k.close());

	it("seeds the H2C in Pi: its name, nothing read yet, the default configuration", async () => {
		const ann = await k.person("Ann");
		const seeded = await k.host.get(OneThing, { kind: PrinterKind.name }, context);
		await until(seeded.thing, (thing) => thing !== "", within("the seeded printer", context));
		const printer = seeded.thing.value as unknown as PrinterId;
		await k.role(k.pi, printer, { kind: "person", person: ann.person }, "viewer");
		await k.holding(ann, k.pi, printer, async (ref, ctx) => {
			await until(
				ref.doc!,
				(doc) => doc.fetchedAt === 0 && doc.name === "Bambu Lab H2C",
				within("the printer", ctx),
			);
			assert.equal(ref.doc!.value.error, "");
			assert.equal(ref.doc!.value.live.state, "");
			assert.equal(ref.refresh, undefined, "a Viewer may not ask the printer");
			await until(ref.config!, (config) => config.driver === "bambu", within("the config", ctx));
			assert.equal(ref.config!.value.host, "");
			assert.equal(ref.config!.value.volumeX, 300);
			assert.equal(ref.config!.value.volumeZ, 325);
		});
	});

	it("reads state, job, progress, temperatures and trays through bambu.py for Write", async () => {
		const ann = await k.person("Ann");
		const printer = await k.thingIn(k.pi, "Bambu Lab H2C");
		await k.role(k.pi, printer, { kind: "person", person: ann.person }, "participant");
		runAnswer = async (file, args) => {
			assert.equal(file, "uv");
			assert.deepEqual(args.slice(0, 3), ["run", "python", "scripts/bambu.py"]);
			assert.deepEqual(args.slice(3), ["status", "--json"]);
			return { code: 0, stdout: Buffer.from(JSON.stringify(REPORT)), stderr: Buffer.alloc(0) };
		};
		await k.holding(ann, k.pi, printer, async (ref, ctx) => {
			const answered = await ref.refresh!(ctx);
			assert.equal(answered.fetchedAt, NOW);
			assert.equal(answered.error, "");
			assert.equal(answered.live.state, "RUNNING");
			assert.equal(answered.live.percent, 42);
			assert.equal(answered.live.remainingMinutes, 17);
			assert.equal(answered.live.layer, 5);
			assert.equal(answered.live.totalLayers, 20);
			assert.equal(answered.live.job, "phone_stand_blue_h2c.3mf");
			assert.equal(answered.live.nozzleTemp, 215, "214.6 rounds to 215");
			assert.equal(answered.live.nozzleTarget, 215);
			assert.equal(answered.live.bedTemp, 60);
			assert.equal(answered.live.chamberTemp, 31);
			assert.deepEqual(answered.live.nozzles, [
				{ id: 0, temp: 214 },
				{ id: 1, temp: 25 },
			]);
			assert.deepEqual(answered.live.trays, [
				{ slot: 0, material: "PLA", color: "0A2989FF" },
				{ slot: 1, material: "", color: "" },
			]);
			await until(ref.doc!, (doc) => doc.fetchedAt === NOW, within("the printer read", ctx));
			assert.deepEqual(ref.doc!.value, answered);
		});
	});

	it("keeps the last reading and says why when the printer cannot be reached", async () => {
		const ann = await k.person("Ann");
		const printer = await k.thingIn(k.pi, "Bambu Lab H2C");
		await k.role(k.pi, printer, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, printer, async (ref, ctx) => {
			runAnswer = async () => ({ code: 0, stdout: Buffer.from(JSON.stringify(REPORT)), stderr: Buffer.alloc(0) });
			await ref.refresh!(ctx);
			await until(ref.doc!, (doc) => doc.live.state === "RUNNING", within("the first reading", ctx));
			// The printer goes away: the script fails with the last line of its error output.
			runAnswer = async () => ({
				code: 1,
				stdout: Buffer.alloc(0),
				stderr: Buffer.from("Traceback…\nOSError: [Errno 113] No route to host\n"),
			});
			const offline = await ref.refresh!(ctx);
			await until(ref.doc!, (doc) => doc.error !== "", within("the error", ctx));
			assert.equal(offline.live.state, "RUNNING", "the last reading stays, in the doc the call answers");
			assert.equal(offline.fetchedAt, NOW, "the last read's time stays");
			assert.match(offline.error, /No route to host/);
			// A run that never answers says so its own way.
			runAnswer = async () => {
				throw new ProgramFailed("long", "the program took too long to answer");
			};
			await ref.refresh!(ctx);
			await until(ref.doc!, (doc) => /did not answer/.test(doc.error), within("the second error", ctx));
		});
	});

	it("makes another printer from its input and configures it: a host reaches that printer, a manual one by hand", async () => {
		const ann = await k.person("Ann");
		const printer = await k.thingIn(k.pi, "Ender 3", {
			driver: "manual",
			model: "Ender 3",
			volumeX: 220,
			volumeY: 220,
			volumeZ: 250,
		});
		await k.role(k.pi, printer, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, printer, async (ref, ctx) => {
			await until(ref.config!, (config) => config.model === "Ender 3", within("the config", ctx));
			assert.equal(ref.config!.value.driver, "manual");
			assert.equal(ref.config!.value.volumeZ, 250);
			assert.equal(ref.config!.value.nozzle, "0.4 mm", "fields left out keep the defaults");
			// A manual printer asks nothing: no program runs, its state is set by hand.
			let ran = 0;
			runAnswer = async () => {
				ran += 1;
				return { code: 0, stdout: Buffer.from(JSON.stringify(REPORT)), stderr: Buffer.alloc(0) };
			};
			const manual = await ref.refresh!(ctx);
			assert.match(manual.error, /Tracked by hand/);
			assert.equal(ran, 0, "no program ran for a manual printer");
			const set = await ref.setState!({ state: "printing" }, ctx);
			assert.equal(set.live.state, "printing");
			// Switched to the Bambu driver with its own host: the run's environment names that printer.
			const config = await ref.configure!(
				{ driver: "bambu", host: "10.0.0.7", serial: "SER1", accessCode: "CODE1" },
				ctx,
			);
			assert.equal(config.host, "10.0.0.7");
			let env: Readonly<Record<string, string | undefined>> = {};
			runAnswer = async (_file, _args, options) => {
				env = options.env;
				return { code: 0, stdout: Buffer.from(JSON.stringify(REPORT)), stderr: Buffer.alloc(0) };
			};
			const read = await ref.refresh!(ctx);
			assert.equal(read.live.state, "RUNNING");
			assert.equal(env.BAMBU_IP, "10.0.0.7");
			assert.equal(env.BAMBU_SERIAL, "SER1");
			assert.equal(env.BAMBU_ACCESS_CODE, "CODE1");
		});
	});
});

describe("the workshop", () => {
	let k: KindServer<typeof WorkshopKind>;
	beforeEach(async () => {
		k = await kindServer({ name: printShopPlugin.name, root: ROOT, server: shopFacet(deps) }, WorkshopKind, context);
	});
	afterEach(() => k.close());

	it("persists a spool, updates it by id and removes it", async () => {
		const ann = await k.person("Ann");
		const seeded = await k.host.get(OneThing, { kind: WorkshopKind.name }, context);
		await until(seeded.thing, (v) => v !== "", within("seed", context));
		const id = seeded.thing.value as unknown as WorkshopId;
		await k.role(k.pi, id, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, id, async (ref, ctx) => {
			const spool = {
				id: "spool1",
				label: "Pearl",
				material: "PLA" as const,
				price: 2200,
				grams: 891,
				slot: "AMS 1",
			};
			await ref.putSpool!(spool, ctx);
			assert.deepEqual((await ref.putSpool!({ ...spool, grams: 717 }, ctx)).spools, [{ ...spool, grams: 717 }]);
			assert.deepEqual((await ref.removeSpool!({ id: spool.id }, ctx)).spools, []);
		});
	});
	it("seeds the workshop in Pi with the scan of the whole modelling workspace", async () => {
		const ann = await k.person("Ann");
		const seeded = await k.host.get(OneThing, { kind: WorkshopKind.name }, context);
		await until(seeded.thing, (thing) => thing !== "", within("the seeded workshop", context));
		const workshop = seeded.thing.value as unknown as WorkshopId;
		await k.role(k.pi, workshop, { kind: "person", person: ann.person }, "viewer");
		await k.holding(ann, k.pi, workshop, async (ref, ctx) => {
			await until(ref.doc!, (doc) => doc.root !== "" && doc.scannedAt === NOW, within("the scan", ctx));
			const doc = ref.doc!.value;
			assert.equal(doc.root, workspace);
			assert.equal(doc.error, "");
			assert.ok(
				doc.scan.models.some((file) => file.path === "exports/demo_part.3mf"),
				"the export is in the library",
			);
			assert.ok(
				doc.scan.images.some((file) => file.path === "renders/demo_part_views.png"),
				"the render is in the library",
			);
			assert.ok(
				doc.scan.scripts.some((file) => file.path === "projects/demo/build.py"),
				"the script is in the library",
			);
			const demo = doc.scan.projects.find((project) => project.folder === "projects/demo");
			assert.notEqual(demo, undefined, "the demo project folder is detected");
			assert.equal(demo?.exports, 1);
			assert.equal(demo?.renders, 1);
			assert.equal(demo?.scripts, 1);
			assert.equal(ref.scan, undefined, "a Viewer may not scan");
		});
	});

	it("scans again for Write, picking up a file added since", async () => {
		const ann = await k.person("Ann");
		const seeded = await k.host.get(OneThing, { kind: WorkshopKind.name }, context);
		await until(seeded.thing, (thing) => thing !== "", within("the seeded workshop", context));
		const workshop = seeded.thing.value as unknown as WorkshopId;
		await k.role(k.pi, workshop, { kind: "person", person: ann.person }, "participant");
		await writeFile(join(workspace, "exports", "brand_new.3mf"), "3mf");
		await k.holding(ann, k.pi, workshop, async (ref, ctx) => {
			const scanned = await ref.scan!(ctx);
			assert.ok(scanned.scan.models.some((file) => file.path === "exports/brand_new.3mf"));
			await rm(join(workspace, "exports", "brand_new.3mf"));
		});
	});
});

describe("the shop workspace kind", () => {
	it("lists its statuses in the order the views show them", () => {
		assert.deepEqual(PROJECT_STATUSES, ["idea", "designing", "verifying", "ready", "printing", "done", "archived"]);
	});
});

describe("a project chat's prompt", () => {
	const args: ProjectPrompt = {
		chat: "",
		text: "fix the warnings",
		name: "Phone stand",
		folder: "/home/me/Work/modelling/projects/phone-stand-blue",
		root: "/home/me/Work/modelling",
		script: "projects/phone-stand-blue/build.py",
		project: {
			thing: "01a2c8e0-0000-7000-8000-000000000001" as never,
			workspace: "01a2c8e0-0000-7000-8000-000000000002" as never,
		},
		checks: ["A script is newer than the newest export: rebuild and verify."],
		lastRun: {
			kind: "verify",
			at: epochOf(NOW),
			ok: true,
			output: "Watertight: True\nH2C Fit:    Dual=True, Single=True\nWarnings:\n  - Solid #0 mesh is not watertight",
		},
	};

	it("carries the scan's checks and the last run's warnings, in the first message and later ones", () => {
		const first = firstPrompt(args);
		assert.match(first, /You are working on the 3D-printing project "Phone stand"/);
		assert.match(first, /A script is newer than the newest export/);
		assert.match(first, /The last verify run worked and printed:/);
		assert.match(first, /Solid #0 mesh is not watertight/);
		assert.match(first, /fix the warnings/);
		const next = nextPrompt(args);
		assert.match(next, /fix the warnings/);
		assert.match(next, /The last verify run worked and printed:/);
		assert.match(next, /Solid #0 mesh is not watertight/);
		assert.match(next, /A script is newer than the newest export/);
	});

	it("says nothing of a run that never happened or checks there are none of", () => {
		const quiet = firstPrompt({ ...args, checks: [], lastRun: undefined });
		assert.ok(!quiet.includes("The last verify run"), "no run, no run lines");
		const nextQuiet = nextPrompt({ ...args, checks: [], lastRun: undefined });
		assert.equal(
			nextQuiet,
			`Print shop project "Phone stand" (\`/home/me/Work/modelling/projects/phone-stand-blue\`, thing \`${args.project.thing}\`): fix the warnings`,
		);
	});
});

describe("an idea chat's prompt", () => {
	const args: IdeaPrompt = {
		chat: "",
		text: "make it a phone stand",
		name: "Phone stand idea",
		root: "/home/me/Work/modelling",
		idea: {
			thing: "01a2c8e0-0000-7000-8000-000000000003" as never,
			workspace: "01a2c8e0-0000-7000-8000-000000000004" as never,
		},
		pitch: "A stand for my phone",
		status: "exploring",
		impact: 3,
		effort: 2,
		tags: "desk",
		notes: "keep it small",
	};

	it("carries the idea's brief, where to design and build it, and what the person asked", () => {
		const first = firstIdeaPrompt(args);
		assert.match(first, /3D-printing idea of the print shop: "Phone stand idea"/);
		assert.match(first, /Its pitch: A stand for my phone/);
		assert.match(first, /impact 3\/5, effort 2\/5/);
		assert.match(first, /Tags: desk/);
		assert.match(first, /Its notes: keep it small/);
		assert.match(first, /design and build it there/);
		assert.match(first, /make it a phone stand/);
		const next = nextIdeaPrompt(args);
		assert.match(next, /Print shop idea "Phone stand idea".*make it a phone stand/);
	});
});
