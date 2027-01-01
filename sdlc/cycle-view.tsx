import { Button } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useId, useState } from "react";
import type { PipelineSnapshot } from "./contract.ts";
import { CYCLE_AREAS, type CycleArea, type CycleRun, type CycleSchedule } from "./cycles.ts";
import { messages } from "./messages.ts";
import { MissionFromFinding } from "./mission-web.tsx";
import styles from "./review.module.css";
import { policyBlock, validRepo } from "./workflow.ts";

export type CycleControls = {
	bundle: (repo: string) => void;
	save: (config: Omit<CycleSchedule, "nextAt" | "requestedAt">) => void;
	run: (key: Pick<CycleSchedule, "repo" | "area">) => void;
	resolve: (args: { runId: string; index: number; disposition: "acknowledged" | "dismissed" }) => void;
};
type Props = {
	snapshot: PipelineSnapshot;
	controls?: CycleControls | undefined;
	pending: boolean;
	open?: ((session: SessionId) => void) | undefined;
};
const labels = {
	cost: "cycleCost",
	production: "cycleProduction",
	ui: "cycleUi",
	ux: "cycleUx",
	security: "cycleSecurity",
	accessibility: "cycleAccessibility",
	performance: "cyclePerformance",
} as const;
const severity = {
	blocker: "severityBlocker",
	high: "severityHigh",
	medium: "severityMedium",
	low: "severityLow",
	note: "severityNote",
} as const;
const order = Object.keys(severity);
export function alerts(snapshot: PipelineSnapshot) {
	return (snapshot.cycleRuns ?? [])
		.flatMap((run) =>
			(run.report?.findings ?? []).flatMap((finding, index) =>
				finding.disposition ? [] : [{ finding, index, run }],
			),
		)
		.sort((a, b) => order.indexOf(a.finding.severity) - order.indexOf(b.finding.severity));
}
export function AgentInbox({ snapshot, controls, pending, open }: Props) {
	const { t } = useMessages(messages);
	const all = alerts(snapshot);
	const [more, setMore] = useState(false);
	if (!all.length) return null;
	return (
		<section className={styles.stack} data-sdlc-alerts="">
			<h3>
				{t("agentInbox")} · {all.length}
			</h3>
			{all.slice(0, more ? all.length : 5).map(({ finding: f, index, run }) => (
				<details key={`${run.id}:${index}`} className={styles.entry}>
					<summary>
						<span className={styles.severity} data-level={f.severity}>
							{t(severity[f.severity])}
						</span>
						<span>
							<strong>{f.title}</strong>
							<small>
								{run.repo} · {t(labels[run.area])} · {new Date(run.startedAt).toLocaleString()}
							</small>
						</span>
					</summary>
					<div className={styles.evidence}>
						<p>{f.evidence}</p>
						<p>
							<strong>{t("suggestedFix")}</strong> {f.suggestion}
						</p>
						<div className={styles.controls}>
							{controls &&
								(["acknowledged", "dismissed"] as const).map((disposition) => (
									<Button
										key={disposition}
										density="compact"
										hierarchy="secondary"
										disabled={pending}
										onClick={() => controls.resolve({ runId: run.id, index, disposition })}
									>
										{t(disposition)}
									</Button>
								))}
							{run.session && open && (
								<Button density="compact" hierarchy="tertiary" onClick={() => open(run.session as SessionId)}>
									{t("openAgent")}
								</Button>
							)}
						</div>
						<MissionFromFinding
							repo={run.repo}
							item={`${t(labels[run.area])} · ${run.id}`}
							title={f.title}
							evidence={`${f.evidence}\n${f.suggestion}`}
						/>
					</div>
				</details>
			))}
			{all.length > 5 && !more && (
				<Button hierarchy="tertiary" onClick={() => setMore(true)}>
					{t("showMore", all.length - 5)}
				</Button>
			)}
		</section>
	);
}
export function CyclesPanel({ snapshot, controls, pending, open, repos }: { repos: readonly string[] } & Props) {
	const { t } = useMessages(messages);
	const list = useId();
	const [repo, setRepo] = useState("");
	const [area, setArea] = useState<CycleArea>("cost");
	const [hours, setHours] = useState("168");
	const schedules = snapshot.cycleSchedules ?? [];
	const runs = snapshot.cycleRuns ?? [];
	const missing = CYCLE_AREAS.filter(
		(area) => !schedules.some((row) => row.repo.toLowerCase() === repo.trim().toLowerCase() && row.area === area),
	);
	const match = schedules.find((row) => row.repo.toLowerCase() === repo.trim().toLowerCase() && row.area === area);
	const disabled = policyBlock(snapshot.settings, repo.trim(), "review");
	const action = (row: CycleSchedule) => ({ repo: row.repo, area: row.area });
	return (
		<section className={styles.stack} data-sdlc-cycles="">
			<h3>{t("recurring")}</h3>
			<p>{t("recurringHelp")}</p>
			{controls ? (
				<form
					className={styles.controls}
					aria-label={t("recurring")}
					onSubmit={(event) => {
						event.preventDefault();
						if (validRepo(repo.trim()) && !disabled)
							controls.save({ repo: repo.trim(), area, enabled: true, intervalHours: Number(hours) });
					}}
				>
					<label>
						{t("cycleRepo")}
						<input
							name="repo"
							value={repo}
							list={list}
							placeholder="owner/repo"
							required
							maxLength={160}
							onChange={(e) => setRepo(e.target.value)}
						/>
						<datalist id={list}>
							{repos.map((r) => (
								<option key={r} value={r} />
							))}
						</datalist>
					</label>
					<label>
						{t("cycleArea")}
						<select name="area" value={area} onChange={(e) => setArea(e.target.value as CycleArea)}>
							{CYCLE_AREAS.map((a) => (
								<option value={a} key={a}>
									{t(labels[a])}
								</option>
							))}
						</select>
					</label>
					<label>
						{t("cycleHours")}
						<input
							name="hours"
							type="number"
							min={1}
							max={720}
							required
							value={hours}
							onChange={(e) => setHours(e.target.value)}
						/>
					</label>
					<Button
						type="submit"
						disabled={
							!validRepo(repo.trim()) ||
							!!disabled ||
							pending ||
							snapshot.settings.maxReviews === 0 ||
							(match?.enabled && match.intervalHours === Number(hours))
						}
					>
						{t(match?.enabled ? "updateSchedule" : "enableSchedule")}
					</Button>
					{disabled && <span>{disabled}</span>}
					{snapshot.settings.maxReviews === 0 && <span>{t("reviewsPaused")}</span>}
				</form>
			) : (
				<p>{t("scheduleReadOnly")}</p>
			)}
			{controls && (
				<details className={styles.log}>
					<summary>{t("setTitle")}</summary>
					<p>{t("setHelp")}</p>
					{!validRepo(repo.trim()) ? (
						<p>{t("cycleRepo")}: owner/repo</p>
					) : !missing.length ? (
						<p>{t("allScheduled")}</p>
					) : (
						<Button
							hierarchy="secondary"
							data-sdlc-bundle=""
							disabled={pending || !!disabled || snapshot.settings.maxReviews === 0}
							onClick={() => controls.bundle(repo.trim())}
						>
							{t("setConfirm", missing.length, repo.trim())}
						</Button>
					)}
				</details>
			)}
			<small>{t("metricsHelp")}</small>
			{schedules.map((row) => {
				const active = runs.some(
					(run) =>
						run.status === "running" &&
						run.area === row.area &&
						run.repo.toLowerCase() === row.repo.toLowerCase(),
				);
				const blocked = policyBlock(snapshot.settings, row.repo, "review") || snapshot.settings.maxReviews === 0;
				return (
					<div className={styles.schedule} key={row.repo + row.area}>
						<span>
							<strong>
								{row.repo} · {t(labels[row.area])}
							</strong>
							<small>
								{t("cadence", row.intervalHours)} ·{" "}
								{active
									? t("cycleRunning")
									: !row.enabled || blocked
										? t("cyclePaused")
										: row.requestedAt
											? t("cycleQueued")
											: t("nextCheck", new Date(row.nextAt).toLocaleString())}
							</small>
						</span>
						{controls && (
							<div className={styles.controls}>
								{row.enabled && (
									<Button
										density="compact"
										hierarchy="secondary"
										disabled={pending || !!blocked || active || !!row.requestedAt}
										onClick={() => controls.run(action(row))}
									>
										{t("runOnce")}
									</Button>
								)}
								<Button
									density="compact"
									hierarchy="tertiary"
									onClick={() => {
										setRepo(row.repo);
										setArea(row.area);
										setHours(String(row.intervalHours));
									}}
								>
									{t("editCycle")}
								</Button>
								<Button
									density="compact"
									hierarchy="tertiary"
									disabled={pending || (!row.enabled && !!blocked)}
									onClick={() =>
										controls.save({ ...action(row), enabled: !row.enabled, intervalHours: row.intervalHours })
									}
								>
									{t(row.enabled ? "pauseCycle" : "resumeCycle")}
								</Button>
							</div>
						)}
					</div>
				);
			})}
			<h3>{t("cycleHistory")}</h3>
			{!runs.length && <p>{t("noCycles")}</p>}
			{runs.map((run) => (
				<Run key={run.id} run={run} open={open} />
			))}
		</section>
	);
}
function Run({ run, open }: { run: CycleRun; open: Props["open"] }) {
	const { t } = useMessages(messages);
	const report = run.report;
	const session = run.session;
	return (
		<details className={styles.log}>
			<summary>
				{run.repo} · {t(labels[run.area])} · {new Date(run.startedAt).toLocaleString()} ·{" "}
				{report
					? t("cycleCount", report.findings.length)
					: run.status === "failed"
						? t("cycleFailed")
						: t("cycleRunning")}
			</summary>
			{run.error && <p>{run.error}</p>}
			{run.telemetry && (
				<details>
					<summary>{t("monitorSource")}</summary>
					<p className={styles.raw}>{run.telemetry}</p>
				</details>
			)}
			{report && (
				<>
					<p>{report.summary}</p>
					<p>
						{t("missingData")} {report.missing}
					</p>
					{report.findings.map((f, i) => (
						<details key={`${i}:${f.title}`}>
							<summary>
								{t(severity[f.severity])} · {f.title}{" "}
								{f.disposition && `· ${t(f.disposition === "dismissed" ? "wasDismissed" : "wasAcknowledged")}`}
							</summary>
							<p>{f.evidence}</p>
							<p>{f.suggestion}</p>
						</details>
					))}
				</>
			)}
			{session && open && (
				<Button density="compact" hierarchy="tertiary" onClick={() => open(session)}>
					{t("openAgent")}
				</Button>
			)}
		</details>
	);
}
