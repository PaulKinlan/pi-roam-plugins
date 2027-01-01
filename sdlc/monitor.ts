// Server only. Never pass through API text, URLs, command errors or operator file contents to reviewers.
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { GITHUB_DEPS, type GitHubDeps } from "./github.ts";

const WEEK = 7 * 86400000;
const LIMIT = 50;
const UNAVAILABLE = "unavailable (check gh authentication, permissions and API availability)";
type Row = Record<string, unknown>;
function row(value: unknown): value is Row {
	return !!value && typeof value === "object" && !Array.isArray(value);
}
function count(value: unknown): value is number {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function time(value: unknown): number {
	if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value)) return NaN;
	const ms = Date.parse(value);
	return Number.isFinite(ms) && iso(ms) === value ? ms : NaN;
}
function iso(ms: number) {
	return new Date(ms).toISOString().replace(".000Z", "Z");
}

type Get = (path: string) => Promise<unknown>;
function github(repo: string, deps: Pick<GitHubDeps, "run" | "env">): Get {
	return async (path) => {
		try {
			const result = await deps.run(
				"gh",
				["api", "--hostname", "github.com", "--method", "GET", `repos/${repo}/${path}`],
				{
					env: { ...deps.env, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1" },
					cwd: "/",
					timeoutMs: 12000,
					maxBytes: 8 * 1024 * 1024,
				},
			);
			if (result.code === 0) return JSON.parse(result.stdout.toString());
		} catch {
			/* Missing gh, timeout, oversize or invalid response. */
		}
		return undefined;
	};
}

async function actions(get: Get, now: number) {
	const start = now - 2 * WEEK;
	const period = `GitHub Actions (created ${iso(start)} to ${iso(now)} UTC; latest attempt per run)`;
	const data = await get(`actions/runs?per_page=${LIMIT}&created=%3E%3D${iso(start)}`);
	if (!row(data) || !Array.isArray(data.workflow_runs) || !count(data.total_count))
		return `${period}: ${UNAVAILABLE}.`;
	if (!data.total_count && !data.workflow_runs.length) return `${period}: no runs returned.`;
	const runs: unknown[] = data.workflow_runs.slice(0, LIMIT);
	const bucket = () => ({ runs: 0, completed: 0, failed: 0, minutes: 0, timed: 0 });
	const current = bucket(),
		previous = bucket();
	const failures: number[] = [];
	for (const run of runs) {
		if (!row(run)) continue;
		const created = time(run.created_at);
		if (!(created >= start && created <= now)) continue;
		const sample = created >= now - WEEK ? current : previous;
		sample.runs++;
		if (run.status !== "completed" || typeof run.conclusion !== "string") continue;
		sample.completed++;
		if (["failure", "timed_out", "startup_failure"].includes(run.conclusion)) {
			sample.failed++;
			if (sample === current && count(run.id) && failures.length < 5) failures.push(run.id);
		}
		const started = time(run.run_started_at),
			updated = time(run.updated_at);
		if (started >= created && updated >= started && updated <= now) {
			sample.timed++;
			sample.minutes += (updated - started) / 60000;
		}
	}
	const describe = (b: typeof current) =>
		!b.runs
			? "no runs observed"
			: `runs ${b.runs}, completed ${b.completed}, failed ${b.failed}; ${b.timed ? `~${b.minutes.toFixed(1)} min summed elapsed (${b.timed} timed)` : "elapsed unknown"}`;
	const sampled = current.runs + previous.runs;
	const coverage =
		sampled === data.total_count && sampled === runs.length ? "" : " Partial sample; do not infer trend.";
	return `${period}: ${sampled}/${data.total_count} observed.${coverage} Last 7d: ${describe(current)}. Prior 7d: ${describe(previous)}.${failures.length ? ` Recent failed run IDs: ${failures.join(", ")}.` : ""} Start to last update is a proxy, not runner minutes or billed cost.`;
}

const STATES = new Set(["error", "failure", "inactive", "in_progress", "queued", "pending", "success"]);
async function deployments(get: Get) {
	const label = "GitHub deployments (latest 5, all environments; latest status only, not runtime health)";
	const list = await get("deployments?per_page=5");
	if (!Array.isArray(list)) return `${label}: ${UNAVAILABLE}.`;
	if (!list.length) return `${label}: none returned.`;
	const lines = await Promise.all(
		list.slice(0, 5).map(async (item: unknown) => {
			if (!row(item) || !count(item.id) || !item.id) return "invalid record";
			const statuses = await get(`deployments/${item.id}/statuses?per_page=1`);
			const status: unknown = Array.isArray(statuses) ? statuses[0] : undefined;
			const state =
				row(status) && typeof status.state === "string" && STATES.has(status.state) ? status.state : "unknown";
			const production = item.production_environment === true ? "production" : "production unconfirmed";
			const created = time(item.created_at);
			return `#${item.id} ${production} ${Number.isFinite(created) ? iso(created) : "date unknown"}: ${state}`;
		}),
	);
	return `${label}: ${lines.join("; ")}.`;
}

// Trusted operator directory, flat lowercase owner@repo.json. Only weekly aggregates; no SDKs or credentials.
async function readExport(path: string) {
	const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		if (!(await file.stat()).isFile()) return "";
		const buffer = Buffer.alloc(4097);
		let size = 0;
		while (size < buffer.length) {
			const { bytesRead } = await file.read(buffer, size, buffer.length - size, null);
			if (!bytesRead) break;
			size += bytesRead;
		}
		return buffer.toString("utf8", 0, size);
	} finally {
		await file.close();
	}
}

type MonitorDeps = Pick<GitHubDeps, "run" | "env" | "now"> & { readExport?: typeof readExport };
async function localMetrics(deps: MonitorDeps, repo: string, cost: boolean, now: number) {
	const dir = deps.env.SDLC_METRICS_DIR;
	const label = cost ? "Billed spend (USD cents)" : "Production error count";
	const missing = `${label}: unknown`;
	if (!dir) return `${missing} (no SDLC_METRICS_DIR configured).`;
	if (!isAbsolute(dir)) return `${missing} (expected absolute metrics directory).`;
	try {
		const text = await (deps.readExport ?? readExport)(join(dir, `${repo.toLowerCase().replace("/", "@")}.json`));
		const data: unknown = Buffer.byteLength(text) <= 4096 ? JSON.parse(text) : null;
		const invalid = `${missing} (invalid export).`;
		if (!row(data) || typeof data.endUTC !== "string" || !/^\d{4}-\d\d-\d\d$/.test(data.endUTC)) return invalid;
		const end = time(`${data.endUTC}T00:00:00Z`);
		if (
			!(end <= now) ||
			!Object.entries(data).every(
				([key, value]) =>
					key === "endUTC" ||
					(["errors", "previousErrors", "usdCents", "previousUsdCents"].includes(key) && count(value)),
			)
		)
			return invalid;
		const current = cost ? data.usdCents : data.errors,
			prior = cost ? data.previousUsdCents : data.previousErrors;
		if (!count(current)) return `${missing} (metric absent).`;
		const delta = count(prior) ? `previous 7d ${prior}, change ${current - prior}` : "previous 7d unknown";
		return `${label} (operator export, 7d ending ${iso(end)} exclusive${now - end >= WEEK ? ", stale" : ""}): ${current}; ${delta}.`;
	} catch {
		return `${missing} (missing, unreadable or invalid export).`;
	}
}

/** Evidence only. Missing observations do not imply zero spend or healthy production. */
export async function monitorEvidence(repo: string, area: string, deps: MonitorDeps = GITHUB_DEPS): Promise<string> {
	if (!/^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}$/i.test(repo) || [".", ".."].includes(repo.split("/")[1] ?? ""))
		return "Monitoring unavailable: invalid repository.";
	if (!["production", "production-observer", "cost", "cost-controller"].includes(area)) return "";
	const now = Math.floor(deps.now() / 1000) * 1000;
	const get = github(repo, deps);
	const cost = area === "cost" || area === "cost-controller";
	const lines = await Promise.all([
		actions(get, now),
		...(cost ? [] : [deployments(get)]),
		localMetrics(deps, repo, cost, now),
	]);
	return lines.join("\n");
}
