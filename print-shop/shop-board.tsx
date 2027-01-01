// The shop board: a print shop workspace's own view. Three columns (ideas, modelling projects, print queue) list what
// lives in the shop, each row a link to its thing with its status as a chip; a strip above shows the printer's last
// reported state; a New button per column opens the add sheet on that kind.

import { Button, Chip, Text } from "@earendil-works/elanor-react";
import { compareNames, idOf, mayMake, type ThingListRow, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	AddThing,
	ErrorLine,
	NotAvailable,
	useLinks,
	useMessages,
	useThing,
	useThings,
	useWorkspace,
	type WholeHold,
	type WorkspaceViewProps,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useMemo, useState } from "react";
import {
	IdeaKind,
	type IdeaStatus,
	JobKind,
	type JobStatus,
	PrinterKind,
	ProjectKind,
	type ProjectStatus,
} from "./contract.ts";
import { IDEA_TONE, ideaLabel } from "./idea-view.tsx";
import { JOB_TONE, jobLabel } from "./job-view.tsx";
import { messages } from "./messages.ts";
import { PROJECT_TONE, projectLabel } from "./project-view.tsx";
import styles from "./shop.module.css";

/** Which column's add sheet is open. */
type Adding = "idea" | "project" | "job";

/** Sort a list's rows by name, once per list change; anything not ready stays as it is. */
function sorted(hold: WholeHold<ThingListRow>): WholeHold<ThingListRow> {
	if (hold.kind !== "ready") return hold;
	return { ...hold, rows: [...hold.rows].sort(compareNames) };
}

/** The shop board: the printer's strip and the three columns. */
export function ShopBoard({ workspace }: WorkspaceViewProps) {
	const { t } = useMessages(messages);
	const ideas = useThings(workspace, { kind: IdeaKind });
	const projects = useThings(workspace, { kind: ProjectKind });
	const jobs = useThings(workspace, { kind: JobKind });
	const printers = useThings(workspace, { kind: PrinterKind });
	// What the reader may make here: decides which New buttons are offered (the make checks again).
	const maker = useWorkspace(workspace, ["makes"]);
	const makes = maker.kind === "ready" ? maker.held.data.makes : undefined;
	const [adding, setAdding] = useState<Adding | undefined>(undefined);
	const ideaRows = useMemo(() => sorted(ideas), [ideas]);
	const projectRows = useMemo(() => sorted(projects), [projects]);
	const jobRows = useMemo(() => sorted(jobs), [jobs]);
	const start = adding === "idea" ? IdeaKind : adding === "project" ? ProjectKind : JobKind;
	return (
		<div className={styles.board} data-shop-board="">
			<PrinterStrip workspace={workspace} hold={printers} />
			<div className={styles.columns}>
				<Column
					marker="ideas"
					title={t("boardIdeas")}
					hold={ideaRows}
					empty={t("boardEmptyIdeas")}
					addLabel={t("btnNewIdea")}
					onAdd={makes !== undefined && mayMake(makes, IdeaKind) ? () => setAdding("idea") : undefined}
					renderRow={(row) => <IdeaRow workspace={workspace} row={row} />}
				/>
				<Column
					marker="projects"
					title={t("boardProjects")}
					hold={projectRows}
					empty={t("boardEmptyProjects")}
					addLabel={t("btnNewProject")}
					onAdd={makes !== undefined && mayMake(makes, ProjectKind) ? () => setAdding("project") : undefined}
					renderRow={(row) => <ProjectRow workspace={workspace} row={row} />}
				/>
				<Column
					marker="jobs"
					title={t("boardJobs")}
					hold={jobRows}
					empty={t("boardEmptyJobs")}
					addLabel={t("btnNewJob")}
					onAdd={makes !== undefined && mayMake(makes, JobKind) ? () => setAdding("job") : undefined}
					renderRow={(row) => <JobRow workspace={workspace} row={row} />}
				/>
			</div>
			{adding !== undefined && (
				<AddThing
					workspace={workspace}
					start={{ kind: start.name }}
					opens
					onAdded={() => setAdding(undefined)}
					onClose={() => setAdding(undefined)}
				/>
			)}
		</div>
	);
}

/** One column: its title and count, its New button, and its rows (or loading, not available, failure or the empty
 * line). */
function Column(props: {
	readonly marker: string;
	readonly title: string;
	readonly hold: WholeHold<ThingListRow>;
	readonly empty: string;
	readonly addLabel: string;
	readonly onAdd?: () => void;
	readonly renderRow: (row: ThingListRow) => ReactNode;
}) {
	const { marker, title, hold, empty, addLabel, onAdd, renderRow } = props;
	return (
		<section className={styles.column} data-shop-column={marker}>
			<header className={styles.columnHead}>
				<h3 className={styles.columnTitle}>
					{hold.kind === "ready" && hold.rows.length > 0 ? `${title} · ${hold.rows.length}` : title}
				</h3>
				{onAdd !== undefined && (
					<Button density="compact" hierarchy="secondary" data-shop-add={marker} onClick={onAdd}>
						{addLabel}
					</Button>
				)}
			</header>
			{hold.kind === "loading" ? (
				<Text className={styles.hint}>…</Text>
			) : hold.kind === "unavailable" ? (
				<NotAvailable />
			) : hold.kind === "failed" ? (
				<ErrorLine text={hold.error} />
			) : hold.rows.length === 0 ? (
				<Text className={styles.hint}>{empty}</Text>
			) : (
				<ul className={styles.rows}>
					{hold.rows.map((row) => (
						<li key={row.thing}>{renderRow(row)}</li>
					))}
				</ul>
			)}
		</section>
	);
}

/** A row's link: the thing's name and its status chip. */
function RowLink(props: { readonly workspace: WorkspaceId; readonly row: ThingListRow; readonly badge: ReactNode }) {
	const links = useLinks();
	return (
		<a
			className={styles.rowLink}
			data-shop-row={props.row.thing}
			href={links.href({ kind: "thing", workspace: props.workspace, thing: props.row.thing })}
		>
			<span className={styles.rowName}>{props.row.name}</span>
			{props.badge}
		</a>
	);
}

/** A status chip for a list row. */
function StatusBadge({
	label,
	tone,
}: {
	readonly label: string;
	readonly tone: "neutral" | "positive" | "warning" | "negative";
}) {
	return (
		<Chip.Root density="compact" variant="soft" semantic={tone}>
			<Chip.Label>{label}</Chip.Label>
		</Chip.Root>
	);
}

/** An idea's row: its status chip. */
function IdeaRow({ workspace, row }: { readonly workspace: WorkspaceId; readonly row: ThingListRow }) {
	const id = idOf(IdeaKind, row);
	const hold = useThing(IdeaKind, workspace, id, ["doc"]);
	const { t } = useMessages(messages);
	const tr = t as unknown as (key: string) => string;
	const status = hold.kind === "ready" ? hold.held.data.doc.status : undefined;
	return (
		<RowLink
			workspace={workspace}
			row={row}
			badge={
				status === undefined ? null : (
					<StatusBadge label={ideaLabel(tr, status)} tone={IDEA_TONE[status as IdeaStatus] ?? "neutral"} />
				)
			}
		/>
	);
}

/** A project's row: its stage chip. */
function ProjectRow({ workspace, row }: { readonly workspace: WorkspaceId; readonly row: ThingListRow }) {
	const id = idOf(ProjectKind, row);
	const hold = useThing(ProjectKind, workspace, id, ["doc"]);
	const { t } = useMessages(messages);
	const tr = t as unknown as (key: string) => string;
	const status = hold.kind === "ready" ? hold.held.data.doc.status : undefined;
	return (
		<RowLink
			workspace={workspace}
			row={row}
			badge={
				status === undefined ? null : (
					<StatusBadge
						label={projectLabel(tr, status)}
						tone={PROJECT_TONE[status as ProjectStatus] ?? "neutral"}
					/>
				)
			}
		/>
	);
}

/** A print job's row: its status chip and, when set, its minutes. */
function JobRow({ workspace, row }: { readonly workspace: WorkspaceId; readonly row: ThingListRow }) {
	const id = idOf(JobKind, row);
	const hold = useThing(JobKind, workspace, id, ["doc"]);
	const { t } = useMessages(messages);
	const tr = t as unknown as (key: string) => string;
	const doc = hold.kind === "ready" ? hold.held.data.doc : undefined;
	return (
		<RowLink
			workspace={workspace}
			row={row}
			badge={
				doc === undefined ? null : (
					<>
						{doc.minutes > 0 && <span className={styles.rowMeta}>{`${doc.minutes} min`}</span>}
						<StatusBadge label={jobLabel(tr, doc.status)} tone={JOB_TONE[doc.status as JobStatus] ?? "neutral"} />
					</>
				)
			}
		/>
	);
}

/** The strip above the columns: the printer's name and the state it last reported, each a link to the printer. */
export function PrinterStrip({
	workspace,
	hold,
}: {
	readonly workspace: WorkspaceId;
	readonly hold: WholeHold<ThingListRow>;
}) {
	if (hold.kind !== "ready" || hold.rows.length === 0) return null;
	return (
		<div className={styles.printerStrip} data-shop-printer-strip="">
			{hold.rows.map((row) => (
				<PrinterLine key={row.thing} workspace={workspace} row={row} />
			))}
		</div>
	);
}

/** One printer's line in the strip. */
function PrinterLine({ workspace, row }: { readonly workspace: WorkspaceId; readonly row: ThingListRow }) {
	// The printer lives where it comes from (Pi, seeded): hold it through that place.
	const at = row.from ?? workspace;
	const id = idOf(PrinterKind, row);
	const hold = useThing(PrinterKind, at, id, ["doc"]);
	const links = useLinks();
	const { t } = useMessages(messages);
	const doc = hold.kind === "ready" ? hold.held.data.doc : undefined;
	const live = doc?.live;
	const state =
		live === undefined || live.state === ""
			? "—"
			: `${live.state}${live.percent > 0 ? ` ${live.percent}%` : ""}${live.job === "" ? "" : ` · ${live.job}`}`;
	return (
		<a
			className={styles.printerLine}
			data-shop-printer-line={row.thing}
			href={links.href({ kind: "thing", workspace: at, thing: row.thing })}
		>
			<span className={styles.printerName}>{`${t("boardPrinter")}: ${row.name}`}</span>
			<span className={styles.printerState}>{state}</span>
		</a>
	);
}
