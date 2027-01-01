// The print shop's dashboard: the app the Home tile and the app switcher open. It draws at a place (the workspace the
// address is at, Pi at home): a card per printer, a list of each idea, modelling project and print job below
// the place, and the library of everything in the modelling workspace — models to open in 3D, images, scripts.

import { Button, Chip, Text } from "@earendil-works/elanor-react";
import { mayMake, PI_WORKSPACE, type SelectionRow, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	AddThing,
	type AppProps,
	ArrowBackIcon,
	ErrorLine,
	HostedView,
	homePath,
	NotAvailable,
	type PagedHold,
	RefreshIcon,
	useAction,
	useHeldEach,
	useLinks,
	useMessages,
	useSelection,
	useThing,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useState } from "react";
import {
	AllIdeas,
	AllJobs,
	AllPrinters,
	AllProjects,
	type IdeaId,
	IdeaKind,
	type IdeaStatus,
	type JobId,
	JobKind,
	type JobStatus,
	type PrinterId,
	PrinterKind,
	PrintShopApp,
	type ProjectId,
	ProjectKind,
	type ProjectStatus,
} from "./contract.ts";
import { fullPath, useFiles } from "./file-access.tsx";
import { IdeaComposer } from "./hero-composer.tsx";
import { PrintHistory } from "./history.tsx";
import { IDEA_TONE, ideaLabel } from "./idea-view.tsx";
import { ImportModel } from "./import-model.tsx";
import { Inventory } from "./inventory.tsx";
import { JOB_TONE, jobLabel } from "./job-view.tsx";
import { LibrarySection } from "./library.tsx";
import { messages } from "./messages.ts";
import { stateTone } from "./printer-view.tsx";
import { PROJECT_TONE, projectLabel, useWorkshopRoot } from "./project-view.tsx";
import { RenderThumb } from "./render-thumb.tsx";
import styles from "./shop.module.css";
import type { ShopMode } from "./shop-route.ts";

/** Which add sheet is open. */
type Adding = "idea" | "project" | "job" | "printer";

/** The app: whatever the address focuses — a project, an idea, a job, a printer, a workspace — in its own view, hosted
 * here; else (the app's start: home or a place's address naming it) the dashboard at the workspace the address is at,
 * Pi at home. */
export function PrintShopAppView({ path, focus, route }: AppProps<ShopMode>) {
	if (focus !== null) {
		return (
			<div className={styles.focus} data-shop-focus={focus.kind}>
				<a className={styles.focusBack} href={homePath([], PrintShopApp)} data-shop-back="">
					<ArrowBackIcon />
					Print shop
				</a>
				<HostedView
					target={focus}
					piece={route.inner}
					onPiece={(piece, how) => (how === "push" ? route.go("main", piece) : route.replace("main", piece))}
				/>
			</div>
		);
	}
	const workspace = path.at(-1)?.workspace ?? PI_WORKSPACE;
	return <Dashboard workspace={workspace} />;
}

/** The dashboard: printers, the board and the library. */
export function Dashboard({ workspace }: { readonly workspace: WorkspaceId }) {
	const { t } = useMessages(messages);
	// What the reader may make where the dashboard is drawn: decides which New buttons are offered.
	const maker = useWorkspace(workspace, ["makes"]);
	const makes = maker.kind === "ready" ? maker.held.data.makes : undefined;
	const [adding, setAdding] = useState<Adding | undefined>(undefined);
	const start =
		adding === "idea" ? IdeaKind : adding === "project" ? ProjectKind : adding === "job" ? JobKind : PrinterKind;
	const can = (kind: typeof IdeaKind | typeof ProjectKind | typeof JobKind | typeof PrinterKind) =>
		makes !== undefined && mayMake(makes, kind);
	// The place the composer makes its idea in: the address's workspace, Pi (resolved) at home.
	const piHold = useWorkspace(PI_WORKSPACE, ["info"]);
	const home = piHold.kind === "ready" ? piHold.held.data.info.workspace : undefined;
	const target = workspace === PI_WORKSPACE ? home : workspace;
	return (
		<div className={styles.dash} data-shop-dashboard="">
			<h1 className={styles.dashTitle}>{t("appTitle")}</h1>
			<div className={styles.labGrid} data-shop-board="">
				<div className={styles.labMain}>
					<div className={styles.intake}>
						{target !== undefined && can(IdeaKind) && <IdeaComposer workspace={target} />}
						{target !== undefined && can(ProjectKind) && <ImportModel workspace={target} />}
					</div>
					<DashColumn
						marker="projects"
						title={t("boardProjects")}
						hold={useSelection(AllProjects, { workspace })}
						empty={t("boardEmptyProjects")}
						addLabel={t("btnNewProject")}
						onAdd={can(ProjectKind) ? () => setAdding("project") : undefined}
						renderRow={(row) => <ProjectSelectRow row={row} />}
					/>
					<DashColumn
						marker="ideas"
						title={t("boardIdeas")}
						hold={useSelection(AllIdeas, { workspace })}
						empty={t("boardEmptyIdeas")}
						addLabel={t("btnNewIdea")}
						onAdd={
							can(IdeaKind)
								? () => {
										const box = document.getElementById("shop-hero-input");
										box?.scrollIntoView({ block: "center", behavior: "smooth" });
										box?.focus();
									}
								: undefined
						}
						renderRow={(row) => <IdeaSelectRow row={row} />}
					/>
				</div>
				<div className={styles.labRail}>
					<section className={styles.section} data-shop-printers="">
						<div className={styles.sectionHead}>
							<h2 className={styles.homeTitle}>{t("printersTitle")}</h2>
							{can(PrinterKind) && (
								<Button
									density="compact"
									hierarchy="secondary"
									data-shop-add="printer"
									onClick={() => setAdding("printer")}
								>
									{t("btnAddPrinter")}
								</Button>
							)}
						</div>
						<PrintersRow workspace={workspace} />
					</section>

					<DashColumn
						marker="jobs"
						title={t("boardJobs")}
						hold={useSelection(AllJobs, { workspace })}
						empty={t("boardEmptyJobs")}
						addLabel={t("btnNewJob")}
						onAdd={can(JobKind) ? () => setAdding("job") : undefined}
						renderRow={(row) => <JobSelectRow row={row} />}
					/>
					<Inventory workspace={workspace} />
					<PrintHistory workspace={workspace} />
				</div>
			</div>
			<LibrarySection workspace={workspace} />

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

/** Every printer below the place, as a row of cards; the empty line when there are none yet. */
function PrintersRow({ workspace }: { readonly workspace: WorkspaceId }) {
	const printers = useSelection(AllPrinters, { workspace });
	const { t } = useMessages(messages);
	if (printers.kind === "loading") return <Text className={styles.hint}>…</Text>;
	if (printers.kind === "unavailable") return <NotAvailable />;
	if (printers.kind === "failed") return <ErrorLine text={printers.error} />;
	if (printers.rows.length === 0) return <Text className={styles.hint}>{t("printersEmpty")}</Text>;
	return (
		<ul className={styles.printerCards} data-shop-printer-cards="">
			{printers.rows.map((row) => (
				<li key={row.row}>
					<PrinterCard workspace={row.parent} printer={row.row as PrinterId} />
				</li>
			))}
		</ul>
	);
}

/** One printer's card: its state, job, progress, temperatures and trays, with Ask and a link to its page. */
export function PrinterCard({ workspace, printer }: { readonly workspace: WorkspaceId; readonly printer: PrinterId }) {
	const hold = useThing(PrinterKind, workspace, printer, ["name", "doc"]);
	const action = useAction(hold.kind === "ready" ? hold.held : undefined);
	const links = useLinks();
	const { t } = useMessages(messages);
	const doc = hold.kind === "ready" ? hold.held.data.doc : undefined;
	const write = hold.kind === "ready" ? hold.held.can.write : undefined;
	if (hold.kind === "loading") return null;
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (!doc || hold.kind !== "ready") return <NotAvailable />;
	const live = doc.live;
	const failed = !!doc?.error;
	const state = failed ? "ERROR" : (live?.state ?? "");
	const trays = (live?.trays ?? []).filter((tray) => tray.material !== "");
	const refresh = () => {
		if (write !== undefined) void action.run((ctx) => write.refresh(ctx));
	};
	return (
		<article className={styles.printerCard} data-shop-printer={printer} data-state={state}>
			<header className={styles.printerCardHead}>
				<a className={styles.printerCardName} href={links.href({ kind: "thing", workspace, thing: printer })}>
					{hold.held.data.name}
				</a>
				<span className={styles.stateChip} data-tone={stateTone(state)}>
					<span className={styles.dot} data-tone={stateTone(state)} aria-hidden="true" />
					{failed ? t("unreachable") : state === "" ? t("printerUnknown") : state}
				</span>
			</header>
			{failed && (
				<details className={styles.deviceError}>
					<summary>{t("connectionDetails")}</summary>
					{doc?.error}
				</details>
			)}
			{!failed && live !== undefined && live.percent > 0 && (
				<div className={styles.progressRow}>
					<div
						className={styles.progress}
						role="progressbar"
						aria-valuenow={live.percent}
						aria-valuemin={0}
						aria-valuemax={100}
						aria-label={t("printerProgress")}
					>
						<div className={styles.progressFill} style={{ width: `${live.percent}%` }} />
					</div>
					<span className={styles.hint}>
						{`${live.percent}%${live.remainingMinutes > 0 ? ` · ${t("printerMinutes", live.remainingMinutes)}` : ""}`}
					</span>
				</div>
			)}
			{!failed && live !== undefined && live.job !== "" && <span className={styles.printerJob}>{live.job}</span>}
			{!failed && live !== undefined && (live.state !== "" || live.nozzleTemp !== 0) && (
				<div className={styles.printerStats}>
					<span>{`${t("printerNozzle")} ${live.nozzleTemp}°/${live.nozzleTarget}°`}</span>
					<span>{`${t("printerBed")} ${live.bedTemp}°/${live.bedTarget}°`}</span>
					<span>{`${t("printerChamber")} ${live.chamberTemp}°`}</span>
				</div>
			)}
			{!failed && trays.length > 0 && (
				<div className={styles.trayDots} role="img" aria-label={t("printerTrays")}>
					{trays.map((tray) => (
						<span
							key={tray.slot}
							className={styles.trayColor}
							title={`${tray.material} · ${t("printerSlot", tray.slot)}`}
							style={{ background: tray.color === "" ? undefined : `#${tray.color.slice(0, 6)}` }}
						/>
					))}
				</div>
			)}
			<footer className={styles.printerCardFoot}>
				{doc && doc.fetchedAt > 0 && (
					<span className={styles.hint}>{t("printerChecked", new Date(doc.fetchedAt).toLocaleString())}</span>
				)}
				{write !== undefined && (
					<Button
						density="compact"
						hierarchy="secondary"
						iconStart={<RefreshIcon />}
						pending={action.pending}
						data-shop-printer-refresh={printer}
						onClick={refresh}
					>
						{action.pending ? t("printerRefreshing") : t("refreshDevice")}
					</Button>
				)}
			</footer>
			<ErrorLine text={action.error} />
		</article>
	);
}

/** One column of a selection list: its title and count, its New button, its rows (or loading, not available,
 * failure or the empty line), and Show more while more follow. */
function DashColumn(props: {
	readonly marker: string;
	readonly title: string;
	readonly hold: PagedHold<SelectionRow>;
	readonly empty: string;
	readonly addLabel: string;
	readonly onAdd?: () => void;
	readonly renderRow: (row: SelectionRow) => ReactNode;
}) {
	const { marker, title, hold, empty, addLabel, onAdd, renderRow } = props;
	const rows = hold.kind === "ready" ? hold.rows : [];
	const jobs = useHeldEach(
		JobKind.contract,
		marker === "jobs" ? rows.map((row) => ({ workspace: row.parent, thing: row.row as JobId })) : [],
		["doc"],
	);
	const active = rows.filter((_, i) => {
		const job = jobs[i];
		return job?.kind !== "ready" || !["done", "failed", "cancelled"].includes(job.held.data.doc.status);
	});
	const action = useAction();
	const { t } = useMessages(messages);
	return (
		<section className={styles.column} data-shop-column={marker}>
			<header className={styles.columnHead}>
				<h3 className={styles.columnTitle}>
					{hold.kind === "ready" && active.length > 0 ? `${title} · ${active.length}` : title}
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
			) : active.length === 0 && !hold.moreAfter ? (
				<Text className={styles.hint}>{empty}</Text>
			) : (
				<>
					<ul className={styles.rows}>
						{active.map((row) => (
							<li key={row.row}>{renderRow(row)}</li>
						))}
					</ul>
					{hold.moreAfter && (
						<Button
							hierarchy="tertiary"
							density="compact"
							pending={action.pending}
							data-shop-more={marker}
							onClick={() => action.run((ctx) => hold.more(ctx))}
						>
							{t("dashMore")}
						</Button>
					)}
					<ErrorLine text={action.error} />
				</>
			)}
		</section>
	);
}

/** A selection row's link: the thing's name and its status chip, opening it where it lives. */
function SelectionLink({
	row,
	badge,
	detail,
	thumb,
}: {
	readonly row: SelectionRow;
	readonly badge: ReactNode;
	detail?: string;
	thumb?: ReactNode;
}) {
	const links = useLinks();
	return (
		<a
			className={styles.rowLink}
			data-shop-row={row.row}
			href={links.href({ kind: "thing", workspace: row.parent, thing: row.row as ThingId })}
		>
			{thumb}
			<span className={styles.labCaption}>
				<span className={styles.rowName}>{row.name}</span>
				{detail && detail !== row.name && <span className={styles.labDetail}>{detail}</span>}
			</span>
			{badge}
		</a>
	);
}

/** A status chip for a listed row. */
function StatusBadge(props: {
	readonly label: string;
	readonly tone: "neutral" | "positive" | "warning" | "negative";
}) {
	return (
		<Chip.Root density="compact" variant="soft" semantic={props.tone}>
			<Chip.Label>{props.label}</Chip.Label>
		</Chip.Root>
	);
}

/** An idea's row: its status chip. */
function IdeaSelectRow({ row }: { readonly row: SelectionRow }) {
	const hold = useThing(IdeaKind, row.parent, row.row as IdeaId, ["doc"]);
	const { t } = useMessages(messages);
	const tr = t as unknown as (key: string) => string;
	const status = hold.kind === "ready" ? hold.held.data.doc.status : undefined;
	return (
		<SelectionLink
			row={row}
			detail={hold.kind === "ready" ? hold.held.data.doc.pitch : undefined}
			badge={
				status === undefined ? null : (
					<StatusBadge label={ideaLabel(tr, status)} tone={IDEA_TONE[status as IdeaStatus] ?? "neutral"} />
				)
			}
		/>
	);
}

/** A project's row: its stage chip. */
function ProjectSelectRow({ row }: { readonly row: SelectionRow }) {
	const hold = useThing(ProjectKind, row.parent, row.row as ProjectId, ["doc"]);
	const { t } = useMessages(messages);
	const tr = t as unknown as (key: string) => string;
	const doc = hold.kind === "ready" ? hold.held.data.doc : undefined;
	const status = doc?.status;
	const files = useFiles(row.parent);
	const root = useWorkshopRoot();
	const renders = doc?.files.renders ?? [];
	const render =
		renders.find((file) => file.name.endsWith("_assembled.png")) ??
		renders.find((file) => file.name.endsWith("_views.png")) ??
		renders[0];
	const formats = [...new Set(doc?.files.exports.map((file) => file.name.split(".").pop()?.toUpperCase()))].join(
		" · ",
	);
	return (
		<SelectionLink
			row={row}
			thumb={
				<RenderThumb
					files={files}
					path={root && render ? fullPath(root, render.path) : undefined}
					sheet={render?.name.endsWith("_views.png")}
				/>
			}
			detail={
				doc
					? [
							doc.summary || (doc.tags === "import" ? doc.notes.split("\n")[0] : doc.folder.split("/").pop()),
							formats,
						]
							.filter(Boolean)
							.join(" · ")
					: undefined
			}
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
function JobSelectRow({ row }: { readonly row: SelectionRow }) {
	const hold = useThing(JobKind, row.parent, row.row as JobId, ["doc"]);
	const { t } = useMessages(messages);
	const tr = t as unknown as (key: string) => string;
	const doc = hold.kind === "ready" ? hold.held.data.doc : undefined;
	return (
		<SelectionLink
			row={row}
			detail={[doc?.project, doc?.material].filter(Boolean).join(" · ")}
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
