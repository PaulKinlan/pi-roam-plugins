// Asking the Bambu Lab H2C for its status: runs the modelling workspace's own `scripts/bambu.py status --json` (over
// MQTT in LAN-Only mode, with the credentials in the workspace's `.env` — this plugin never reads them) and turns its
// report into a PrinterLive. When the printer can't be reached, the words of the failure come back instead.
import { EMPTY_LIVE, type PrinterLive, type PrinterNozzle, type PrinterTray } from "./contract.ts";
import type { ProgramFailed, ShopDeps } from "./deps.ts";

/** What one read of the printer answered: its status, or why it gave none. */
export type PrinterRead = {
	/** The status it reported; undefined when it gave none. */
	readonly live: PrinterLive | undefined;
	/** Why it gave none, in words a person reads; empty when it did. */
	readonly error: string;
};

/** How long the status command may take (ms): the script's own MQTT wait is 10 s. */
const READ_TIMEOUT_MS = 25_000;

/** A whole number from anything the report holds (numbers or strings), 0 when it is none. */
function whole(value: unknown): number {
	const n = Number(value);
	return Number.isFinite(n) ? Math.round(n) : 0;
}

/** A text from anything the report holds, empty when it is no text. */
function text(value: unknown): string {
	return typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
}

/** The trays of one AMS unit the report holds (possibly none). */
function traysOf(unit: unknown): PrinterTray[] {
	if (typeof unit !== "object" || unit === null) return [];
	const list = (unit as { tray?: unknown }).tray;
	if (!Array.isArray(list)) return [];
	const trays: PrinterTray[] = [];
	list.forEach((item, index) => {
		if (typeof item !== "object" || item === null) return;
		const row = item as Record<string, unknown>;
		const material = text(row.tray_type).trim();
		const color = text(row.tray_color).trim().slice(0, 16);
		trays.push({ slot: row.id === undefined ? index : whole(row.id), material, color });
	});
	return trays;
}

/** The nozzles the report holds under `device.extruder.info` (possibly none): H-series firmware packs a nozzle's
 * current and target temperature in the two halves of one number; above 1000 is read as packed. */
function nozzlesOf(report: Record<string, unknown>): PrinterNozzle[] {
	const device = report.device as { extruder?: { info?: unknown } } | undefined;
	const list = device?.extruder?.info;
	if (!Array.isArray(list)) return [];
	const nozzles: PrinterNozzle[] = [];
	list.forEach((item, index) => {
		if (typeof item !== "object" || item === null) return;
		const row = item as Record<string, unknown>;
		const raw = whole(row.temp);
		nozzles.push({ id: row.id === undefined ? index : whole(row.id), temp: raw > 1000 ? raw & 0xffff : raw });
	});
	return nozzles;
}

/** The trays of every AMS unit the report holds. */
function allTrays(report: Record<string, unknown>): PrinterTray[] {
	const ams = report.ams as { ams?: unknown } | undefined;
	if (!Array.isArray(ams?.ams)) return [];
	return ams.ams.flatMap(traysOf);
}

/** Turns the JSON the printer script printed into a PrinterLive. */
export function parsePrinterReport(report: unknown): PrinterLive {
	if (typeof report !== "object" || report === null) return EMPTY_LIVE;
	const r = report as Record<string, unknown>;
	const percent = Math.min(100, Math.max(0, whole(r.mc_percent)));
	return {
		state: text(r.gcode_state).trim() || "UNKNOWN",
		percent,
		remainingMinutes: Math.max(0, whole(r.mc_remaining_time)),
		layer: Math.max(0, whole(r.layer_num)),
		totalLayers: Math.max(0, whole(r.total_layer_num)),
		job: text(r.subtask_name).trim() || text(r.gcode_file).trim(),
		nozzleTemp: whole(r.nozzle_temper),
		nozzleTarget: whole(r.nozzle_target_temper),
		bedTemp: whole(r.bed_temper),
		bedTarget: whole(r.bed_target_temper),
		chamberTemp: whole(r.chamber_temper),
		nozzles: nozzlesOf(r),
		trays: allTrays(r),
	};
}

/** The last line of a program's error output that says something, cut to `max` characters. */
function lastLine(printed: Buffer, max: number): string {
	const lines = printed
		.toString("utf8")
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter((line) => line !== "");
	const last = lines.length === 0 ? "" : lines[lines.length - 1];
	return last.length > max ? `${last.slice(0, max - 1)}…` : last;
}

/** Asks the printer for its status now: runs `uv run python scripts/bambu.py status --json` in the modelling
 * workspace `root`. Never throws: a failure is the read's `error`. */
export async function readPrinter(
	deps: ShopDeps,
	root: string,
	extraEnv: Readonly<Record<string, string>> = {},
): Promise<PrinterRead> {
	let out: Awaited<ReturnType<ShopDeps["run"]>>;
	try {
		out = await deps.run("uv", ["run", "python", "scripts/bambu.py", "status", "--json"], {
			env: { ...deps.env, PYTHONUNBUFFERED: "1", ...extraEnv },
			cwd: root,
			timeoutMs: READ_TIMEOUT_MS,
			maxBytes: 1_000_000,
		});
	} catch (error) {
		const reason = (error as ProgramFailed).reason;
		const why =
			reason === "start"
				? "`uv` could not be started on This device"
				: reason === "long"
					? `the printer did not answer within ${Math.round(READ_TIMEOUT_MS / 1000)} s`
					: "the printer script printed too much";
		return { live: undefined, error: `${why}.` };
	}
	if (out.code !== 0) {
		const said = lastLine(out.stderr.length > 0 ? out.stderr : out.stdout, 300);
		return {
			live: undefined,
			error:
				said === "" ? `the printer did not answer (exit code ${out.code}).` : `the printer did not answer: ${said}`,
		};
	}
	const printed = out.stdout.toString("utf8");
	const start = printed.indexOf("{");
	const end = printed.lastIndexOf("}");
	if (start < 0 || end <= start) {
		const said = lastLine(out.stderr.length > 0 ? out.stderr : out.stdout, 300);
		return { live: undefined, error: `the printer script printed no status${said === "" ? "." : `: ${said}`}` };
	}
	try {
		const report: unknown = JSON.parse(printed.slice(start, end + 1));
		return { live: parsePrinterReport(report), error: "" };
	} catch {
		return { live: undefined, error: "the printer script printed something that is not JSON." };
	}
}
