import { idOf, ThingPlace, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	locatedThing,
	NotAvailable,
	useHeld,
	useHeldEach,
	useLinks,
	useLocate,
	useMessages,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import type { CardCall, ToolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { JobKind, type PrinterId, PrinterKind } from "./contract.ts";
import { PrinterCard } from "./dashboard.tsx";
import { jobLabel } from "./job-view.tsx";
import { messages } from "./messages.ts";
import { activeJobs, type QueueEntry } from "./queue.ts";
import styles from "./shop.module.css";

// An omitted place means the session only for direct calls. Never guess a legacy nested call's scope.
export function cardTarget({ args, subject }: Pick<CardCall, "args" | "subject">, key: "printer" | "workspace") {
	const input = subject === undefined && args.kind === "object" ? args.value : subject;
	const value = input?.[key];
	return typeof value === "string" && (key === "workspace" || value.length > 0) ? value : undefined;
}
function queueAt(call: CardCall) {
	if (call.subject === undefined && call.args.kind === "object" && call.args.value.workspace === undefined)
		return call.session;
	return cardTarget(call, "workspace") as WorkspaceId | undefined;
}
export const printerCard: ToolCard = {
	describe: () => ({ kind: "read", verb: messages.message("cardPrinter") }),
	hasResult: (call) => call.status === "done" && !!cardTarget(call, "printer"),
	result: ({ call }) => {
		const printer = cardTarget(call, "printer") as PrinterId | undefined;
		return printer ? <PrinterResult session={call.session} printer={printer} /> : null;
	},
};
export const queueCard: ToolCard = {
	describe: () => ({ kind: "read", verb: messages.message("cardQueue") }),
	hasResult: (call) => call.status === "done" && queueAt(call) !== undefined,
	result: ({ call }) => {
		const workspace = queueAt(call);
		return workspace !== undefined ? <QueueResult workspace={workspace} /> : null;
	},
};

const PLACE = ["workspace"] as const;
export function PrinterResult({ session, printer }: { session: WorkspaceId; printer: PrinterId }) {
	const place = useHeld(ThingPlace, { thing: printer }, PLACE);
	const home = (place.kind === "ready" && place.held.data.workspace) || undefined;
	const location = useLocate(home ? { kind: "thing", workspace: home, thing: printer } : undefined);
	const row = locatedThing(location);
	if (place.kind === "loading" || (home && location.kind === "loading")) return null;
	const workspace = home && row?.letIn && !row.hidden && row.kind === PrinterKind.name ? home : session;
	return <PrinterCard workspace={workspace} printer={printer} />;
}

const READ = ["doc"] as const;
export function QueueResult({ workspace }: { workspace: WorkspaceId }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const list = useThings(workspace, { kind: JobKind });
	const rows =
		list.kind === "ready"
			? list.rows.flatMap((row) => {
					const job = idOf(JobKind, row);
					return !row.hidden && job ? [{ job, name: row.name }] : [];
				})
			: [];
	const jobs = useHeldEach(
		JobKind.contract,
		rows.map((row) => ({ workspace, thing: row.job })),
		READ,
	);
	if (list.kind === "failed") return <ErrorLine text={list.error} />;
	if (list.kind === "unavailable") return <NotAvailable />;
	if (list.kind === "loading" || jobs.some((h) => h.kind === "loading")) return null;
	const entries: QueueEntry[] = [];
	for (const [i, row] of rows.entries()) {
		const job = jobs[i];
		if (job?.kind === "failed") return <ErrorLine text={job.error} />;
		if (job?.kind === "ready") entries.push({ job: row.job, name: row.name, doc: job.held.data.doc });
	}
	const active = activeJobs(entries);
	const minutes = active.reduce((sum, item) => sum + item.doc.minutes, 0);
	return (
		<div className={styles.projectResult}>
			<strong>
				{t("cardQueueLive")} · {active.length}
			</strong>
			{active.length === 0 ? (
				<span>{t("boardEmptyJobs")}</span>
			) : (
				<ol className={styles.rows}>
					{active.map(({ job, name, doc }) => (
						<li key={job}>
							<a className={styles.rowLink} href={links.href({ kind: "thing", workspace, thing: job })}>
								<span className={styles.rowName}>{name}</span>
								<span>{jobLabel(t as unknown as (key: string) => string, doc.status)}</span>
								{doc.minutes > 0 && <span>{doc.minutes} min</span>}
							</a>
						</li>
					))}
				</ol>
			)}
			{minutes > 0 && <span>{t("cardEstimated", minutes)}</span>}
		</div>
	);
}
