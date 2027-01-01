// The print shop's kinds: ideas for things to design or print (`paul.print-shop.idea`), modelling projects tied to
// the `~/Work/modelling` workspace (`paul.print-shop.project`: scan, build, verify, edit files, ask a chat),
// print jobs in the queue and their history (`paul.print-shop.job`), the printers of the shop
// (`paul.print-shop.printer`: the H2C seeded in Pi and any others), the workshop (`paul.print-shop.workshop`: the
// scan of everything in the modelling workspace) and the shop workspace kind (`paul.print-shop.shop`).
// Data only: every facet imports it.
import {
	arr,
	bool,
	EpochMs,
	editor,
	type IdOf,
	int,
	method,
	NO_TIME,
	obj,
	oneOf,
	opt,
	participant,
	SessionId,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import {
	Imported,
	LabDoc,
	Listing,
	MarketImport,
	MarketRequest,
	MeshReport,
	MeshRequest,
	SliceRequest,
	SliceResult,
	Spool,
	Stock,
	spoolKey,
} from "./lab-contract.ts";
import { messages } from "./messages.ts";
import { printShopPlugin } from "./plugin.ts";

/** What asking a thing's chat (a project's or an idea's) answers: the chat (session) the prompt went to. */
export const PromptAnswer = obj({ session: SessionId });

/** What asking a thing's chat answers (see `PromptAnswer`). */
export type PromptAnswer = Static<typeof PromptAnswer>;

// ---------------------------------------------------------------------------------------------------------------
// Ideas

/** Where an idea is on its way from a spark to a printed thing, in the order the view lists them. */
export const IDEA_STATUSES = ["spark", "exploring", "planned", "building", "shipped", "parked"] as const;

/** An idea's status (one of `IDEA_STATUSES`). */
export const IdeaStatus = oneOf(...IDEA_STATUSES);

/** An idea's status (see `IdeaStatus`). */
export type IdeaStatus = Static<typeof IdeaStatus>;

/** An idea's one view (`paul.print-shop.idea`). */
export const IdeaView = printShopPlugin.view("idea");

/** What an idea holds: its pitch, its status, its score (impact and effort, 0 = not scored yet), its tags, its notes
 * and its times. */
export const IdeaDoc = obj({
	/** One or two sentences: what it is and why it is worth making. */
	pitch: str({ max: 2_000 }),
	status: IdeaStatus,
	/** How much joy or use it brings (0 = not scored yet, 5 = the most). */
	impact: int({ min: 0, max: 5 }),
	/** How much work it asks for (0 = not scored yet, 5 = the most). */
	effort: int({ min: 0, max: 5 }),
	/** Comma-separated tags, such as `gridfinity, desk`. */
	tags: str({ max: 300 }),
	/** Design notes, next steps, links. */
	notes: str({ max: 8_000 }),
	createdAt: EpochMs,
	updatedAt: EpochMs,
});

/** What an idea holds (see `IdeaDoc`). */
export type IdeaDoc = Static<typeof IdeaDoc>;

/** An idea before it is written: a spark, unscored. */
export const EMPTY_IDEA: IdeaDoc = {
	pitch: "",
	status: "spark",
	impact: 0,
	effort: 0,
	tags: "",
	notes: "",
	createdAt: NO_TIME,
	updatedAt: NO_TIME,
};

/** What a make of an idea hands over: every field optional, so `+ New` needs only a name. */
export const IdeaInput = obj({
	pitch: opt(str({ max: 2_000 })),
	impact: opt(int({ min: 0, max: 5 })),
	effort: opt(int({ min: 0, max: 5 })),
	tags: opt(str({ max: 300 })),
	notes: opt(str({ max: 8_000 })),
});

/** What a make of an idea hands over (see `IdeaInput`). */
export type IdeaInput = Static<typeof IdeaInput>;

/** A change of an idea: each field given replaces its own; each left out is kept. */
export const IdeaChange = obj({
	pitch: opt(str({ max: 2_000 })),
	status: opt(IdeaStatus),
	impact: opt(int({ min: 0, max: 5 })),
	effort: opt(int({ min: 0, max: 5 })),
	tags: opt(str({ max: 300 })),
	notes: opt(str({ max: 8_000 })),
});

/** A change of an idea (see `IdeaChange`). */
export type IdeaChange = Static<typeof IdeaChange>;

/** What an idea's chat state holds: the chat (session) designing and building it; "" until one is started. */
export const IdeaWorkDoc = obj({ chat: str({ max: 64 }) });

/** What an idea's chat state holds (see `IdeaWorkDoc`). */
export type IdeaWorkDoc = Static<typeof IdeaWorkDoc>;

/** An idea before its chat started. */
export const EMPTY_IDEA_WORK: IdeaWorkDoc = { chat: "" };

/** An idea for something to make or print: its pitch, status, score, tags and notes. Read sees it; Write changes it.
 * An Editor of a place may make one there, people and agents alike. */
const IdeaKindV1 = printShopPlugin.thing("idea", {
	version: 1,
	make: { atLeast: editor },
	state: { doc: IdeaDoc },
	methods: {
		/** Changes the fields given, keeping the rest. Answers the idea as it is now. */
		update: method(IdeaChange, IdeaDoc),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["doc"], atLeast: viewer },
		write: { label: messages.message("tickWrite"), gives: ["read", "update"], atLeast: participant },
	},
	input: IdeaInput,
});

/** Version 2 of the idea: what version 1 had (update), plus its chat (`work`, `prompt`): a session of an agent that
 * designs and builds the idea in the modelling workspace. */
export const IdeaKind = IdeaKindV1.evolve((e) =>
	e
		.addState("work", IdeaWorkDoc)
		.changeTick("read", { gives: ["doc", "work"] })
		.addMethod("prompt", obj({ text: str({ min: 1, max: 4_000 }) }), PromptAnswer)
		.changeTick("write", { gives: ["read", "update", "prompt"] }),
);

/** An idea's id: a thing of `IdeaKind`. */
export type IdeaId = IdOf<typeof IdeaKind>;

/** An idea's id as a schema (see `IdeaId`). */
export const IdeaId = str<IdeaId>();

// ---------------------------------------------------------------------------------------------------------------
// Modelling projects

/** Where a modelling project is, in the order the view lists its stages. */
export const PROJECT_STATUSES = ["idea", "designing", "verifying", "ready", "printing", "done", "archived"] as const;

/** A project's status (one of `PROJECT_STATUSES`). */
export const ProjectStatus = oneOf(...PROJECT_STATUSES);

/** A project's status (see `ProjectStatus`). */
export type ProjectStatus = Static<typeof ProjectStatus>;

/** A project's one view (`paul.print-shop.project`). */
export const ProjectView = printShopPlugin.view("project");

/** One file found in the modelling workspace for a project. */
export const ShopFile = obj({
	/** The file's path relative to the modelling workspace, with `/`: `exports/phone_stand_blue_h2c.3mf`. */
	path: str({ max: 500 }),
	name: str({ max: 255 }),
	sizeBytes: int({ min: 0 }),
	modifiedAt: EpochMs,
});

/** One file found in the modelling workspace for a project (see `ShopFile`). */
export type ShopFile = Static<typeof ShopFile>;

/** What a scan of a project found in the modelling workspace: its scripts, the files its own folder holds (build
 * outputs, images), the exports named for it and the render sheets, and the checks a person should know about. */
export const ProjectFiles = obj({
	scripts: arr(ShopFile),
	builds: arr(ShopFile),
	exports: arr(ShopFile),
	renders: arr(ShopFile),
	checks: arr(str({ max: 500 })),
});

/** What a scan of a project found (see `ProjectFiles`). */
export type ProjectFiles = Static<typeof ProjectFiles>;

/** What a project holds: its folder under the modelling workspace, what it is, its stage, its tags and notes, and the
 * snapshot of files the last scan found. */
export const ProjectDoc = obj({
	/** The project's folder (or script file) under the modelling workspace: `projects/phone-stand-blue`. */
	folder: str({ max: 500 }),
	summary: str({ max: 2_000 }),
	status: ProjectStatus,
	tags: str({ max: 300 }),
	notes: str({ max: 8_000 }),
	files: ProjectFiles,
	/** When the files were last scanned (ms since the epoch); 0 until the first scan. */
	scannedAt: EpochMs,
	/** Why the last scan failed, in words a person reads; empty when it worked. */
	scanError: str({ max: 1_000 }),
	createdAt: EpochMs,
	updatedAt: EpochMs,
});

/** What a project holds (see `ProjectDoc`). */
export type ProjectDoc = Static<typeof ProjectDoc>;

/** No files scanned yet, no error. */
export const NO_FILES: ProjectFiles = { scripts: [], builds: [], exports: [], renders: [], checks: [] };

/** A project before it is written: nothing scanned, no folder. */
export const EMPTY_PROJECT: ProjectDoc = {
	folder: "",
	summary: "",
	status: "idea",
	tags: "",
	notes: "",
	files: NO_FILES,
	scannedAt: NO_TIME,
	scanError: "",
	createdAt: NO_TIME,
	updatedAt: NO_TIME,
};

/** What a make of a project hands over: every field optional. */
export const ProjectInput = obj({
	folder: opt(str({ max: 500 })),
	summary: opt(str({ max: 2_000 })),
	status: opt(ProjectStatus),
	tags: opt(str({ max: 300 })),
	notes: opt(str({ max: 8_000 })),
});

/** What a make of a project hands over (see `ProjectInput`). */
export type ProjectInput = Static<typeof ProjectInput>;

/** A change of a project: each field given replaces its own; each left out is kept. A changed folder scans again. */
export const ProjectChange = obj({
	folder: opt(str({ max: 500 })),
	summary: opt(str({ max: 2_000 })),
	status: opt(ProjectStatus),
	tags: opt(str({ max: 300 })),
	notes: opt(str({ max: 8_000 })),
});

/** A change of a project (see `ProjectChange`). */
export type ProjectChange = Static<typeof ProjectChange>;

/** A modelling project: its folder under the modelling workspace, its stage, its notes and the files a scan found
 * there. Read sees it; Write changes it and scans its folder again. An Editor of a place may make one there. */
const ProjectKindV1 = printShopPlugin.thing("project", {
	version: 1,
	make: { atLeast: editor },
	state: { doc: ProjectDoc },
	methods: {
		/** Changes the fields given, keeping the rest; a folder given is scanned from disk again. Answers the project. */
		update: method(ProjectChange, ProjectDoc),
		/** Scans the project's folder in the modelling workspace again: its scripts, builds, exports, renders and
		 * checks. Answers the project with what the scan found. */
		scan: method(undefined, ProjectDoc),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["doc"], atLeast: viewer },
		write: { label: messages.message("tickWrite"), gives: ["read", "update", "scan"], atLeast: participant },
	},
	input: ProjectInput,
});

/** What a run of a project's build script or the verifier answered: when, whether it worked, and what it printed. */
export const ProjectRun = obj({
	kind: oneOf("build", "verify"),
	at: EpochMs,
	ok: bool(),
	/** What the program printed, its last lines; empty before the first run. */
	output: str({ max: 8_000 }),
});

/** What a run answered (see `ProjectRun`). */
export type ProjectRun = Static<typeof ProjectRun>;

/** No run yet. */
export const NO_RUN: ProjectRun = { kind: "build", at: NO_TIME, ok: false, output: "" };

/** What a project's build and chat state holds: the build script to run (empty: pick one), the last build or
 * verify run, and the chat (session) working on it. */
export const ProjectBuildDoc = obj({
	/** The build script, relative to the modelling workspace; empty picks one (`build.py`, else the first script). */
	script: str({ max: 500 }),
	lastRun: ProjectRun,
	/** The chat (session) that works on this project: what `prompt` starts on its first call and writes to after. */
	chat: str({ max: 64 }),
});

/** What a project's build and chat state holds (see `ProjectBuildDoc`). */
export type ProjectBuildDoc = Static<typeof ProjectBuildDoc>;

/** A project's build state before anything ran. */
export const EMPTY_BUILD: ProjectBuildDoc = { script: "", lastRun: NO_RUN, chat: "" };

/** A file of a project read as text: the text (at most 500 000 characters). */
export const FileText = obj({ path: str({ max: 500 }), text: str({ max: 500_000 }) });

/** A file of a project read as text (see `FileText`). */
export type FileText = Static<typeof FileText>;

/** A file of a project written: its path and its size now. */
export const FileSaved = obj({ path: str({ max: 500 }), sizeBytes: int({ min: 0 }) });

/** A file of a project written (see `FileSaved`). */
export type FileSaved = Static<typeof FileSaved>;

/** Version 2 of the modelling project: what version 1 had (update, scan), plus building its script, verifying an
 * export, reading and writing its files, and asking its chat (a session in the modelling folder) for a change. */
const ProjectKindV2 = ProjectKindV1.evolve((e) =>
	e
		.addState("work", ProjectBuildDoc)
		.changeTick("read", { gives: ["doc", "work"] })
		.addMethod("build", obj({}), ProjectRun)
		.addMethod("verify", obj({ file: opt(str({ max: 500 })) }), ProjectRun)
		.addMethod("readFile", obj({ path: str({ max: 500 }) }), FileText)
		.addMethod("writeFile", obj({ path: str({ max: 500 }), text: str({ max: 500_000 }) }), FileSaved)
		.addMethod("prompt", obj({ text: str({ min: 1, max: 4_000 }) }), PromptAnswer)
		.addMethod("setScript", obj({ script: str({ max: 500 }) }), ProjectBuildDoc)
		.changeTick("write", {
			gives: ["read", "update", "scan", "build", "verify", "readFile", "writeFile", "prompt", "setScript"],
		}),
);

export const ProjectKind = ProjectKindV2.evolve((e) =>
	e
		.addState("lab", LabDoc)
		.changeTick("read", { gives: ["doc", "work", "lab"] })
		.addMethod("mesh", MeshRequest, MeshReport)
		.addMethod("slice", SliceRequest, SliceResult)
		.changeTick("write", {
			gives: [
				"read",
				"update",
				"scan",
				"build",
				"verify",
				"readFile",
				"writeFile",
				"prompt",
				"setScript",
				"mesh",
				"slice",
			],
		}),
);
/** A project's id: a thing of `ProjectKind`. */
export type ProjectId = IdOf<typeof ProjectKind>;

/** A project's id as a schema (see `ProjectId`). */
export const ProjectId = str<ProjectId>();

// ---------------------------------------------------------------------------------------------------------------
// Print jobs

/** Where a print job is, in the order the queue moves it. */
export const JOB_STATUSES = ["queued", "sliced", "printing", "done", "failed", "cancelled"] as const;

/** A print job's status (one of `JOB_STATUSES`). */
export const JobStatus = oneOf(...JOB_STATUSES);

/** A print job's status (see `JobStatus`). */
export type JobStatus = Static<typeof JobStatus>;

/** A print job's one view (`paul.print-shop.job`). */
export const JobView = printShopPlugin.view("job");

/** What a print job holds: what it prints, where it is in the queue, its plate, its filament, how long it takes (or
 * took), and its notes. */
export const JobDoc = obj({
	/** The project it prints: a project's name or folder (empty when it matches none). */
	project: str({ max: 300 }),
	status: JobStatus,
	/** The plate it prints on (0: not set). */
	plate: int({ min: 0, max: 16 }),
	/** Filament and slot, such as `PLA Basic Blue (AMS 1 · Slot 3)`. */
	material: str({ max: 200 }),
	/** Estimated or actual print time in minutes (0: not set). */
	minutes: int({ min: 0, max: 100_000 }),
	notes: str({ max: 4_000 }),
	createdAt: EpochMs,
	updatedAt: EpochMs,
});

/** What a print job holds (see `JobDoc`). */
export type JobDoc = Static<typeof JobDoc>;

/** A print job before it is written: queued, nothing set. */
export const EMPTY_JOB: JobDoc = {
	project: "",
	status: "queued",
	plate: 0,
	material: "",
	minutes: 0,
	notes: "",
	createdAt: NO_TIME,
	updatedAt: NO_TIME,
};

/** What a make of a print job hands over: every field optional. */
export const JobInput = obj({
	project: opt(str({ max: 300 })),
	plate: opt(int({ min: 0, max: 16 })),
	material: opt(str({ max: 200 })),
	minutes: opt(int({ min: 0, max: 100_000 })),
	notes: opt(str({ max: 4_000 })),
});

/** What a make of a print job hands over (see `JobInput`). */
export type JobInput = Static<typeof JobInput>;

/** A change of a print job: each field given replaces its own; each left out is kept. */
export const JobChange = obj({
	project: opt(str({ max: 300 })),
	status: opt(JobStatus),
	plate: opt(int({ min: 0, max: 16 })),
	material: opt(str({ max: 200 })),
	minutes: opt(int({ min: 0, max: 100_000 })),
	notes: opt(str({ max: 4_000 })),
});

/** A change of a print job (see `JobChange`). */
export type JobChange = Static<typeof JobChange>;

/** A print job in the queue or its history. Read sees it; Write changes it. An Editor of a place may make one. */
export const JobKind = printShopPlugin.thing("job", {
	version: 1,
	make: { atLeast: editor },
	state: { doc: JobDoc },
	methods: {
		/** Changes the fields given, keeping the rest. Answers the job as it is now. */
		update: method(JobChange, JobDoc),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["doc"], atLeast: viewer },
		write: { label: messages.message("tickWrite"), gives: ["read", "update"], atLeast: participant },
	},
	input: JobInput,
});

/** A print job's id: a thing of `JobKind`. */
export type JobId = IdOf<typeof JobKind>;

/** A print job's id as a schema (see `JobId`). */
export const JobId = str<JobId>();

// ---------------------------------------------------------------------------------------------------------------
// The printer (the H2C), a seeded configuration thing

/** One filament slot the printer reports. */
export const PrinterTray = obj({
	slot: int({ min: 0, max: 31 }),
	/** The filament type, such as `PLA`; empty for an empty slot. */
	material: str({ max: 100 }),
	/** The colour as six hex digits, `0A2989`; empty when unknown. */
	color: str({ max: 16 }),
});

/** One filament slot (see `PrinterTray`). */
export type PrinterTray = Static<typeof PrinterTray>;

/** One nozzle the printer reports. */
export const PrinterNozzle = obj({
	id: int({ min: 0, max: 7 }),
	temp: int(),
});

/** One nozzle (see `PrinterNozzle`). */
export type PrinterNozzle = Static<typeof PrinterNozzle>;

/** What the printer reported the last time it was asked: its state, the job, the job's progress, its temperatures
 * and its filament trays. All zero or empty until the first read. */
export const PrinterLive = obj({
	/** The printer's state: `IDLE`, `RUNNING`, `PAUSE`, `FINISH`, `FAILED`, `UNKNOWN`… */
	state: str({ max: 40 }),
	percent: int({ min: 0, max: 100 }),
	remainingMinutes: int({ min: 0, max: 100_000 }),
	layer: int({ min: 0 }),
	totalLayers: int({ min: 0 }),
	job: str({ max: 300 }),
	nozzleTemp: int(),
	nozzleTarget: int(),
	bedTemp: int(),
	bedTarget: int(),
	chamberTemp: int(),
	nozzles: arr(PrinterNozzle),
	trays: arr(PrinterTray),
});

/** What the printer reported (see `PrinterLive`). */
export type PrinterLive = Static<typeof PrinterLive>;

/** A printer before it was asked anything. */
export const EMPTY_LIVE: PrinterLive = {
	state: "",
	percent: 0,
	remainingMinutes: 0,
	layer: 0,
	totalLayers: 0,
	job: "",
	nozzleTemp: 0,
	nozzleTarget: 0,
	bedTemp: 0,
	bedTarget: 0,
	chamberTemp: 0,
	nozzles: [],
	trays: [],
};

/** The H2C's name until someone renames it. */
export const DEFAULT_PRINTER_NAME = "Bambu Lab H2C";

/** What the printer thing holds: its name, what it last reported, when that was read, and why the last read failed
 * (empty when it worked). */
export const PrinterDoc = obj({
	name: str({ max: 120 }),
	live: PrinterLive,
	/** When the printer last answered (ms since the epoch); 0 until the first read. */
	fetchedAt: EpochMs,
	/** Why the last read failed, in words a person reads; empty when it succeeded. */
	error: str({ max: 1_000 }),
});

/** What the printer thing holds (see `PrinterDoc`). */
export type PrinterDoc = Static<typeof PrinterDoc>;

/** A printer before anything was read from it. */
export const EMPTY_PRINTER: PrinterDoc = {
	name: DEFAULT_PRINTER_NAME,
	live: EMPTY_LIVE,
	fetchedAt: NO_TIME,
	error: "",
};

/** How the print shop talks to a printer: its driver. `bambu`: through the modelling workspace's `bambu.py` over the
 * LAN (LAN-Only mode). `manual`: no driver yet — its state is set by hand. */
export const PRINTER_DRIVERS = ["bambu", "manual"] as const;

/** A printer's driver (one of `PRINTER_DRIVERS`). */
export const PrinterDriver = oneOf(...PRINTER_DRIVERS);

/** A printer's driver (see `PrinterDriver`). */
export type PrinterDriver = Static<typeof PrinterDriver>;

/** How a printer is reached and what it is: its driver, where it is (`host` and `serial`), its access code, its model
 * and nozzle, its build volume (mm) and notes. Empty `host` reads the workshop's `.env` (the Bambu Lab H2C seeded in
 * Pi). */
export const PrinterConfig = obj({
	driver: PrinterDriver,
	/** The printer's address on the LAN (IP or host name); empty reads the workshop's `.env`. */
	host: str({ max: 200 }),
	serial: str({ max: 100 }),
	/** The LAN access code for `bambu` (kept in the thing's own value on this Pi). */
	accessCode: str({ max: 100 }),
	model: str({ max: 120 }),
	nozzle: str({ max: 40 }),
	volumeX: int({ min: 1, max: 2_000 }),
	volumeY: int({ min: 1, max: 2_000 }),
	volumeZ: int({ min: 1, max: 2_000 }),
	notes: str({ max: 2_000 }),
});

/** A printer's configuration (see `PrinterConfig`). */
export type PrinterConfig = Static<typeof PrinterConfig>;

/** The seeded H2C's configuration until someone changes it. */
export const EMPTY_PRINTER_CONFIG: PrinterConfig = {
	driver: "bambu",
	host: "",
	serial: "",
	accessCode: "",
	model: DEFAULT_PRINTER_NAME,
	nozzle: "0.4 mm",
	volumeX: 300,
	volumeY: 320,
	volumeZ: 325,
	notes: "",
};

/** A change of a printer's configuration: each field given replaces its own; each left out is kept. */
export const PrinterConfigChange = obj({
	driver: opt(PrinterDriver),
	host: opt(str({ max: 200 })),
	serial: opt(str({ max: 100 })),
	accessCode: opt(str({ max: 100 })),
	model: opt(str({ max: 120 })),
	nozzle: opt(str({ max: 40 })),
	volumeX: opt(int({ min: 1, max: 2_000 })),
	volumeY: opt(int({ min: 1, max: 2_000 })),
	volumeZ: opt(int({ min: 1, max: 2_000 })),
	notes: opt(str({ max: 2_000 })),
});

/** A change of a printer's configuration (see `PrinterConfigChange`). */
export type PrinterConfigChange = Static<typeof PrinterConfigChange>;

/** What a make of a printer hands over: every field optional. */
export const PrinterInput = obj({
	driver: opt(PrinterDriver),
	host: opt(str({ max: 200 })),
	serial: opt(str({ max: 100 })),
	accessCode: opt(str({ max: 100 })),
	model: opt(str({ max: 120 })),
	nozzle: opt(str({ max: 40 })),
	volumeX: opt(int({ min: 1, max: 2_000 })),
	volumeY: opt(int({ min: 1, max: 2_000 })),
	volumeZ: opt(int({ min: 1, max: 2_000 })),
	notes: opt(str({ max: 2_000 })),
});

/** What a make of a printer hands over (see `PrinterInput`). */
export type PrinterInput = Static<typeof PrinterInput>;

/** A printer's one view (`paul.print-shop.printer`). */
export const PrinterView = printShopPlugin.view("printer");

/** The printer's id: a thing of `PrinterKind`. */
export type PrinterId = IdOf<typeof PrinterKind>;

/** A printer of the shop: its name and the last status it reported (state, job, progress, temperatures, nozzles, AMS
 * trays) and how to reach it (its configuration). One Bambu Lab H2C is seeded in Pi when the kind registers; people at
 * Editor add more, of any brand (`manual` until a driver for it exists). */
const PrinterKindV1 = printShopPlugin.thing("printer", {
	version: 1,
	state: { doc: PrinterDoc },
	methods: {
		/** Renames the printer. Answers the printer as it is now. */
		rename: method(obj({ name: str({ min: 1, max: 120 }) }), PrinterDoc),
		/** Asks the printer for its status now: runs `scripts/bambu.py status --json` in the modelling workspace on This
		 * device. Keeps the last reading when the printer can't be reached, with the error. Answers the printer. */
		refresh: method(undefined, PrinterDoc),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["doc"], atLeast: viewer },
		write: { label: messages.message("tickWrite"), gives: ["read", "refresh"], atLeast: participant },
		edit: {
			label: messages.message("tickEdit"),
			gives: ["read", "rename"],
			atLeast: { people: editor, agents: participant },
		},
	},
	seed: { name: DEFAULT_PRINTER_NAME, input: {} },
});

/** Version 2 of the printer kind: what version 1 had (`doc`, `rename`, `refresh`), plus its configuration (`config`,
 * `configure`) and `setState` for a printer tracked by hand; people at Editor may add more printers. */
export const PrinterKind = PrinterKindV1.evolve(
	(e) =>
		e
			.addState("config", PrinterConfig)
			.changeTick("read", { gives: ["doc", "config"] })
			.addMethod("configure", PrinterConfigChange, PrinterConfig)
			.addMethod("setState", obj({ state: str({ min: 1, max: 40 }) }), PrinterDoc)
			.changeTick("write", { gives: ["read", "refresh", "rename", "configure", "setState"] }),
	{ make: { atLeast: editor }, input: PrinterInput },
);

/** The printer's id as a schema (see `PrinterId`). */
export const PrinterId = str<PrinterId>();

// ---------------------------------------------------------------------------------------------------------------
// The workshop: the modelling workspace's whole library

/** One file of the modelling workspace as its scan lists it. */
export const WorkspaceFile = obj({
	/** The file's path relative to the modelling workspace, with `/`: `exports/phone_stand_blue_h2c.3mf`. */
	path: str({ max: 500 }),
	name: str({ max: 255 }),
	sizeBytes: int({ min: 0 }),
	modifiedAt: EpochMs,
});

/** One file of the modelling workspace (see `WorkspaceFile`). */
export type WorkspaceFile = Static<typeof WorkspaceFile>;

/** A project folder the workspace scan found under `projects/`: its folder, its name, how many exports, renders and
 * scripts it has. */
export const WorkspaceProject = obj({
	folder: str({ max: 500 }),
	name: str({ max: 255 }),
	exports: int({ min: 0 }),
	renders: int({ min: 0 }),
	scripts: int({ min: 0 }),
});

/** A project folder the scan found (see `WorkspaceProject`). */
export type WorkspaceProject = Static<typeof WorkspaceProject>;

/** What a scan of the whole modelling workspace found: its models (`.3mf`, `.stl`, `.obj`; exports first), its images,
 * its scripts, and the projects detected under `projects/`. */
export const WorkspaceScan = obj({
	models: arr(WorkspaceFile),
	images: arr(WorkspaceFile),
	scripts: arr(WorkspaceFile),
	projects: arr(WorkspaceProject),
});

/** What a scan of the whole modelling workspace found (see `WorkspaceScan`). */
export type WorkspaceScan = Static<typeof WorkspaceScan>;

/** No scan yet. */
export const EMPTY_SCAN: WorkspaceScan = { models: [], images: [], scripts: [], projects: [] };

/** What the workshop thing holds: the modelling workspace's folder on This device, the last scan of everything in it,
 * when that was, and why the last scan failed (empty when it worked). */
export const WorkshopDoc = obj({
	/** The modelling workspace's folder on This device, resolved: `~/Work/modelling` unless PRINT_SHOP_WORKSPACE says
	 * otherwise. */
	root: str({ max: 500 }),
	scan: WorkspaceScan,
	scannedAt: EpochMs,
	error: str({ max: 1_000 }),
});

/** What the workshop thing holds (see `WorkshopDoc`). */
export type WorkshopDoc = Static<typeof WorkshopDoc>;

/** The workshop before anything was scanned. */
export const EMPTY_WORKSHOP: WorkshopDoc = { root: "", scan: EMPTY_SCAN, scannedAt: NO_TIME, error: "" };

/** The workshop's id: a thing of `WorkshopKind`. */
export type WorkshopId = IdOf<typeof WorkshopKind>;

/** The workshop: one in Pi, seeded when the kind registers, fixed there. It holds the scan of the whole modelling
 * workspace — every model, image, script and project folder in it — that the dashboard's library shows. Write scans
 * again. */
const WorkshopKindV1 = printShopPlugin.thing("workshop", {
	version: 1,
	state: { doc: WorkshopDoc },
	methods: {
		/** Scans the whole modelling workspace again. Answers the workshop with what the scan found. */
		scan: method(undefined, WorkshopDoc),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["doc"], atLeast: viewer },
		write: { label: messages.message("tickWrite"), gives: ["read", "scan"], atLeast: participant },
	},
	seed: { name: "Workshop", input: {} },
});

export const WorkshopKind = WorkshopKindV1.evolve((e) =>
	e
		.addState("stock", Stock)
		.changeTick("read", { gives: ["doc", "stock"] })
		.addMethod("putSpool", Spool, Stock)
		.addMethod("removeSpool", obj({ id: spoolKey }), Stock)
		.addMethod("listing", MarketRequest, Listing)
		.addMethod("importMarket", MarketImport, Imported)
		.changeTick("write", { gives: ["read", "scan", "putSpool", "removeSpool", "listing", "importMarket"] }),
);
/** The workshop's id as a schema (see `WorkshopId`). */
export const WorkshopId = str<WorkshopId>();

// ---------------------------------------------------------------------------------------------------------------
// The shop workspace kind

/** The shop board view (`paul.print-shop.board`), the shop workspace kind's own view. */
export const BoardView = printShopPlugin.view("board");

/** The print shop app (`paul.print-shop.app`), the dashboard the Home tile and the app switcher open. */
export const PrintShopApp = printShopPlugin.app("app");

/** Every idea below a place, the newest first: what the dashboard's ideas column lists. */
export const AllIdeas = printShopPlugin.selection("ideas", {
	kinds: [IdeaKind],
	depth: "everything",
	sort: [{ by: "madeAt", dir: "desc" }],
});

/** Every modelling project below a place, the newest first: what the dashboard's projects column lists. */
export const AllProjects = printShopPlugin.selection("projects", {
	kinds: [ProjectKind],
	depth: "everything",
	sort: [{ by: "madeAt", dir: "desc" }],
});

/** Every print job below a place, the newest first: what the dashboard's queue column lists. */
export const AllJobs = printShopPlugin.selection("jobs", {
	kinds: [JobKind],
	depth: "everything",
	sort: [{ by: "madeAt", dir: "desc" }],
});

/** Every printer below a place: what the dashboard's printers row lists. */
export const AllPrinters = printShopPlugin.selection("printers", {
	kinds: [PrinterKind],
	depth: "everything",
	sort: [{ by: "madeAt", dir: "asc" }],
});

/** A print shop: a place holding the shop's ideas, projects and print jobs on one board. People at Editor make one
 * anywhere but in a leaf. */
export const Shop = printShopPlugin.workspace("shop", {
	leaf: false,
	make: { atLeast: editor, for: "people" },
	input: obj({}),
});
