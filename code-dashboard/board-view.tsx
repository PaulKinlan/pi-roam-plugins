// The code dashboard's view and app: the focus list of what to do next, the filters and search over every project in
// ~/Code, and one card per project with my review, the next step, its signals and its actions (each tickable, the ticks
// kept in the board). The app opens the first board below the place it is drawn at (Pi at home); the view draws its
// own board.

import { Button, Container, Text } from "@earendil-works/elanor-react";
import { PI_WORKSPACE, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	AddThing,
	type AppProps,
	ErrorLine,
	NotAvailable,
	RefreshIcon,
	type ThingViewProps,
	useAction,
	useLinks,
	useMessages,
	useSelection,
	useThing,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { AllBoards, actionKey, type BoardId, BoardKind, type WorkLink } from "./contract.ts";
import styles from "./dashboard.module.css";
import { messages } from "./messages.ts";

/** What the view reads: its registration's `read` (`web.tsx`), there in `held.data` from the first render. */
export const BOARD_READ = ["doc"] as const;

// ---- The scan's shape (what scan.sh writes as widget-data.json) ------------------------------------------------

type ScanAction = {
	readonly id: string;
	readonly kind: string;
	readonly label: string;
	readonly detail: string;
	readonly url: string | null;
};
type ScanPull = { readonly number: number; readonly title: string; readonly url: string; readonly draft: boolean };
type ScanBead = { readonly id: string; readonly title: string; readonly p: number; readonly s: string };
type ScanIssue = { readonly number: number; readonly title: string; readonly url: string };
type ScanCommit = { readonly d: string; readonly s: string };
type ScanCommitRef = { readonly h: string; readonly d: string; readonly s: string };
type ScanRun = { readonly name: string; readonly conclusion: string; readonly url: string };
export type ScanProject = {
	readonly name: string;
	readonly title: string;
	readonly desc: string;
	readonly lang: string | null;
	readonly archived: boolean;
	readonly private: boolean;
	readonly homepage: string | null;
	readonly repoUrl: string | null;
	readonly br: string | null;
	readonly hasGit: boolean;
	readonly daysSince: number | null;
	readonly last: string | null;
	readonly subj: string;
	readonly dirty: number;
	readonly unpushed: number;
	readonly behind: number;
	readonly botPulls: number;
	readonly humanPulls: readonly ScanPull[];
	readonly beads: readonly ScanBead[];
	readonly beadsTotal: number;
	readonly myIssues: readonly ScanIssue[];
	readonly myIssuesTotal: number;
	readonly latestRun: ScanRun | null;
	readonly recentCommits: readonly ScanCommit[];
	/** The working tree's uncommitted changes (`s`: git's status letters, `p`: path); the first few, `dirtyFileTotal` all. */
	readonly dirtyFiles: readonly { readonly s: string; readonly p: string }[];
	readonly dirtyFileTotal: number;
	/** The commits not pushed yet: hash, date, subject. */
	readonly unpushedCommits: readonly ScanCommitRef[];
	/** The commits on the remote the branch is behind: what a pull would bring. */
	readonly behindCommits: readonly ScanCommitRef[];
	readonly actions: readonly ScanAction[];
	readonly status: string;
	readonly review: string;
	readonly next: string;
};
type ScanFocus = {
	readonly p: number;
	readonly title: string;
	readonly why: string;
	readonly repos: readonly string[];
};
/** One GitHub item that needs the reader, from the scan's "needs you on GitHub" list. */
export type ScanInboxItem = {
	readonly id: string;
	readonly repo: string;
	readonly number: number;
	readonly type: string;
	readonly title: string;
	readonly url: string;
	readonly author: string;
	readonly updatedAt: string;
	readonly draft: boolean;
	readonly reasons: readonly string[];
	/** The folder name in `~/Code` of the project whose repository this is, when there is one. */
	readonly project: string | null;
};
type ScanData = {
	readonly focus: readonly ScanFocus[];
	readonly inbox?: readonly ScanInboxItem[];
	readonly projects: readonly ScanProject[];
};

/** The reasons a GitHub item needs the reader, in the order the rows rank and label them. */
const REASONS = [
	{ key: "failing", label: "reasonFailing", tone: "toneNegative" },
	{ key: "changes-requested", label: "reasonChanges", tone: "toneNegative" },
	{ key: "review-requested", label: "reasonReview", tone: "toneInformation" },
	{ key: "assigned", label: "reasonAssigned", tone: "toneNeutral" },
] as const;

/** How early a GitHub item sorts: the first reason (in `REASONS` order) that found it. */
function reasonRank(item: ScanInboxItem): number {
	const at = REASONS.findIndex((each) => item.reasons.includes(each.key));
	return at === -1 ? REASONS.length : at;
}

/** A project with what search, filter and sort read from it. */
export type Row = ScanProject & {
	readonly openCount: number;
	readonly hay: string;
	readonly score: number;
	readonly ciRed: boolean;
};

/** The status labels and how each shows: a filter's key, a message's key and the card's edge. */
const STATUSES = [
	{ key: "fix", label: "statusFix", filter: "filterFix" },
	{ key: "live", label: "statusLive", filter: "filterLive" },
	{ key: "warm", label: "statusWarm", filter: "filterWarm" },
	{ key: "dormant", label: "statusDormant", filter: "filterDormant" },
	{ key: "archived", label: "statusArchived", filter: "filterArchived" },
	{ key: "loose", label: "statusLoose", filter: "filterLoose" },
] as const;

/** The kind labels on an action's chip. */
const KINDS: Record<string, string> = {
	dirty: "kindDirty",
	unpushed: "kindUnpushed",
	behind: "kindBehind",
	pr: "kindPr",
	ci: "kindCi",
	bead: "kindBead",
	issue: "kindIssue",
};

/** The sorts the select offers. */
const SORTS = [
	{ key: "attention", label: "sortAttention" },
	{ key: "recent", label: "sortRecent" },
	{ key: "quiet", label: "sortQuiet" },
	{ key: "name", label: "sortName" },
] as const;

type SortKey = (typeof SORTS)[number]["key"];

/** A scan's JSON, or null when it can't be read (an old or broken scan). */
export function readScan(chunks: readonly string[]): ScanData | null {
	if (chunks.length === 0) return null;
	try {
		return JSON.parse(chunks.join("")) as ScanData;
	} catch {
		return null;
	}
}

/** What search, filter and sort read from a project. */
export function toRow(p: ScanProject, dismissed?: ReadonlySet<string>): Row {
	// Boards saved before the git detail scan still need to open.
	const dirtyFiles = p.dirtyFiles ?? [];
	const unpushedCommits = p.unpushedCommits ?? [];
	const behindCommits = p.behindCommits ?? [];
	const openCount = p.actions.filter((a) => !dismissed?.has(a.id)).length;
	const ciRed =
		p.latestRun !== null && (p.latestRun.conclusion === "failure" || p.latestRun.conclusion === "timed_out");
	const hay = [
		p.name,
		p.title,
		p.desc,
		p.review,
		p.next,
		p.lang ?? "",
		p.br ?? "",
		...dirtyFiles.map((f) => f.p),
		...[...unpushedCommits, ...behindCommits].map((c) => `${c.h} ${c.s}`),
		...p.actions.map((a) => `${a.label} ${a.detail}`),
		...p.beads.map((b) => `${b.id} ${b.title}`),
		...p.humanPulls.map((x) => `#${x.number} ${x.title}`),
		...p.myIssues.map((i) => `#${i.number} ${i.title}`),
	]
		.join(" ")
		.toLowerCase();
	const score =
		(p.status === "fix" ? 100 : 0) + openCount * 2 + (ciRed ? 40 : 0) + (p.dirty > 50 ? 30 : 0) + p.beadsTotal;
	return { ...p, dirtyFiles, unpushedCommits, behindCommits, openCount, hay, score, ciRed };
}

/** Search narrows every filter, including the git and CI signals. */
export function matchingRows(rows: readonly Row[], filter: string, q: string): Row[] {
	const terms = q.toLowerCase().trim().split(/\s+/);
	return rows.filter((p) => {
		if (!terms.every((word) => p.hay.includes(word))) return false;
		switch (filter) {
			case "all":
				return true;
			case "ci":
				return p.ciRed;
			case "dirty":
				return p.dirty > 0;
			case "unpushed":
				return p.unpushed > 0;
			case "behind":
				return p.behind > 0;
			case "prs":
				return p.humanPulls.length > 0;
			case "beads":
				return p.beadsTotal > 0;
			default:
				return p.status === filter;
		}
	});
}

/** The board's view (a board's own page): the dashboard for that board. */
export function BoardScreen({ held }: ThingViewProps<typeof BoardKind, typeof BOARD_READ>) {
	return <BoardView held={held} />;
}

/** The dashboard app: the first board below the place it is drawn at (Pi at home), or a button that makes one. */
export function CodeDashboardAppView({ path }: AppProps) {
	const workspace = path.at(-1)?.workspace ?? PI_WORKSPACE;
	const boards = useSelection(AllBoards, { workspace });
	if (boards.kind === "loading") return <Container>{null}</Container>;
	if (boards.kind === "unavailable")
		return (
			<Container>
				<NotAvailable />
			</Container>
		);
	if (boards.kind === "failed")
		return (
			<Container>
				<ErrorLine text={boards.error} />
			</Container>
		);
	const first = boards.rows[0];
	if (first === undefined)
		return (
			<Container>
				<NoBoard workspace={workspace} />
			</Container>
		);
	return (
		<Container>
			<BoardThing place={first.parent} id={first.row as BoardId} />
		</Container>
	);
}

/** A board found by the app, opened as its viewer would open it. */
function BoardThing({ place, id }: { readonly place: WorkspaceId; readonly id: BoardId }) {
	const hold = useThing(BoardKind, place, id, BOARD_READ);
	if (hold.kind === "loading") return null;
	if (hold.kind === "unavailable") return <NotAvailable />;
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	return <BoardView held={hold.held} />;
}

/** No board yet: says so and offers the make dialog for one in this place. */
function NoBoard({ workspace }: { readonly workspace: WorkspaceId }) {
	const { t } = useMessages(messages);
	const [adding, setAdding] = useState(false);
	return (
		<div className={styles.empty} data-code-empty="">
			<Text>{t("noBoard")}</Text>
			<Button
				hierarchy="primary"
				data-code-make=""
				onClick={() => {
					setAdding(true);
				}}
			>
				{t("createBoard")}
			</Button>
			{adding && (
				<AddThing
					workspace={workspace}
					start={{ kind: BoardKind.name }}
					opens
					onAdded={() => {
						setAdding(false);
					}}
					onClose={() => {
						setAdding(false);
					}}
				/>
			)}
		</div>
	);
}

/**
 * Opens session `workspace`: moves in place when the link is on this page's origin, else a full navigation. A framing
 * host's link base can be another origin; `links.open` would refuse that history write and the button would look dead.
 */
function openSession(links: ReturnType<typeof useLinks>, workspace: WorkspaceId): void {
	const target = { kind: "workspace" as const, workspace };
	const href = links.href(target);
	try {
		const url = new URL(href, window.location.href);
		if (url.origin !== window.location.origin) {
			window.location.assign(url.href);
			return;
		}
	} catch {
		// A relative address: let the router move.
	}
	links.open(target);
}

/** How long ago `at` was, in words. */
function since(now: number, at: number): { key: string; count: number } {
	const minutes = Math.floor(Math.max(0, now - at) / 60_000);
	if (minutes < 1) return { key: "agoJustNow", count: 0 };
	if (minutes < 60) return { key: "agoMinutes", count: minutes };
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return { key: "agoHours", count: hours };
	return { key: "agoDays", count: Math.floor(hours / 24) };
}

/** The dashboard for one board: its head (title, when it was scanned, Scan again), the focus list, the filters,
 * the search and the cards. */
function BoardView({ held }: { readonly held: ThingViewProps<typeof BoardKind, typeof BOARD_READ>["held"] }) {
	const { doc } = held.data;
	const write = held.can.write;
	const action = useAction(held);
	const { t } = useMessages(messages);
	const tr = t as unknown as (key: string, arg?: string | number) => string;
	const [now, setNow] = useState(() => Date.now());
	const scanAction = useAction(held);
	const asked = useRef(false);
	const refresh = useCallback(() => {
		if (write === undefined) return;
		void scanAction.run((ctx) => write.refresh(ctx));
	}, [scanAction, write]);
	// Opening a board that was never scanned scans once (StrictMode replays effects: `asked` keeps it to one).
	useEffect(() => {
		if (asked.current) return;
		asked.current = true;
		if (doc.scannedAt === 0) refresh();
	}, [doc.scannedAt, refresh]);
	// The "scanned 3h ago" line keeps counting while the board is open.
	useEffect(() => {
		const timer = setInterval(() => {
			setNow(Date.now());
		}, 60_000);
		return () => {
			clearInterval(timer);
		};
	}, []);
	const scan = useMemo(() => readScan(doc.chunks), [doc.chunks]);
	const dismissedActions = useMemo(() => new Set(doc.dismissedActions), [doc.dismissedActions]);
	const rows = useMemo(
		() => (scan === null ? [] : scan.projects.map((p) => toRow(p, dismissedActions))),
		[scan, dismissedActions],
	);
	const [q, setQ] = useState("");
	const [filter, setFilter] = useState("all");
	const [sort, setSort] = useState<SortKey>("attention");
	const shown: Row[] = useMemo(() => {
		const order = matchingRows(rows, filter, q);
		const days = (p: Row): number => (p.daysSince === null ? Number.MAX_SAFE_INTEGER : p.daysSince);
		order.sort((a, b) => {
			switch (sort) {
				case "recent":
					return days(a) - days(b) || a.name.localeCompare(b.name);
				case "quiet":
					return days(b) - days(a) || a.name.localeCompare(b.name);
				case "name":
					return a.name.localeCompare(b.name);
				default:
					return b.score - a.score || a.name.localeCompare(b.name);
			}
		});
		return order;
	}, [filter, q, rows, sort]);
	const tracked = useMemo(() => new Map(doc.work.map((link) => [link.key, link])), [doc.work]);
	const narrowing = filter !== "all" || q.trim() !== "" || sort !== "attention";
	const links = useLinks();
	const [showDismissed, setShowDismissed] = useState(false);
	const [starting, setStarting] = useState<string | undefined>(undefined);
	const dismissedSet = useMemo(() => new Set(doc.dismissed), [doc.dismissed]);
	const hiddenFocus = useMemo(
		() => (scan === null ? [] : scan.focus.filter((item) => dismissedSet.has(item.title))),
		[scan, dismissedSet],
	);
	const focusShown = useMemo(
		() => (scan === null ? [] : scan.focus.filter((item) => showDismissed || !dismissedSet.has(item.title))),
		[scan, dismissedSet, showDismissed],
	);
	const [peek, setPeek] = useState<StartPeek | undefined>(undefined);
	const [startedChat, setStartedChat] = useState<{ readonly name: string; readonly session: string } | undefined>(
		undefined,
	);
	// Start asks the server what it would do first (`preview`): the chat's name, its folder and its first message. Only
	// pressing Start chat in the preview dialog starts it; the page then stays here and offers to open the chat in a
	// new window (or here).
	const ask = useCallback(
		(target: PeekTarget, id: string) => {
			if (write === undefined) return;
			const key = `${target}:${id}`;
			if (starting !== undefined) return;
			setStarting(key);
			setStartedChat(undefined);
			void action
				.run((ctx) => write.preview({ target, id }, ctx))
				.then((result) => {
					setStarting(undefined);
					if (result.kind === "done") setPeek({ target, id, ...result.value });
				})
				.catch(() => setStarting(undefined));
		},
		[action, write, starting],
	);
	const confirmStart = useCallback(() => {
		if (write === undefined || peek === undefined) return;
		const { target, id, name } = peek;
		const w = write;
		setStarting(`${target}:${id}`);
		void action
			.run(async (ctx) => {
				if (target === "action") return (await w.start({ id }, ctx)).session;
				if (target === "item") return (await w.workOn({ item: id }, ctx)).session;
				return (await w.startFocus({ title: id }, ctx)).session;
			})
			.then((result) => {
				setStarting(undefined);
				if (result.kind === "done") {
					setPeek(undefined);
					setStartedChat({ name, session: result.value });
				}
			})
			.catch(() => setStarting(undefined));
	}, [action, peek, write]);
	const dismissFocus = useCallback(
		(title: string, dismissed: boolean) => {
			if (write === undefined) return;
			void action.overlap((ctx) => write.dismissFocus({ title, dismissed }, ctx));
		},
		[action, write],
	);
	const dismissAction = useCallback(
		(id: string, dismissed: boolean) => {
			if (write === undefined) return;
			void action.overlap((ctx) => write.dismissAction({ id, on: dismissed }, ctx));
		},
		[action, write],
	);

	const ahead = since(now, doc.scannedAt);
	const when = doc.scannedAt === 0 ? t("neverScanned") : t("updated", tr(ahead.key, ahead.count));

	if (scan === null) {
		return (
			<div className={styles.dash} data-code-dashboard="">
				<header className={styles.top}>
					<div className={styles.topRow}>
						<h2 className={styles.title}>{t("appTitle")}</h2>
						<ScanButton write={write} pending={scanAction.pending} onScan={refresh} />
					</div>
					<p className={styles.sub}>{when}</p>
				</header>
				<p className={styles.hint}>{t("emptyBoard")}</p>
				<ErrorLine text={action.error ?? scanAction.error ?? (doc.error === "" ? undefined : doc.error)} />
			</div>
		);
	}
	return (
		<div className={styles.dash} data-code-dashboard="">
			<DashboardHead
				scan={scan}
				rows={rows}
				inboxCount={(scan.inbox ?? []).length}
				when={when}
				filter={filter}
				onFilter={setFilter}
				q={q}
				onQuery={setQ}
				sort={sort}
				onSort={setSort}
				onScan={refresh}
				pending={scanAction.pending}
				canScan={write !== undefined}
			/>
			<ErrorLine text={action.error ?? scanAction.error ?? (doc.error === "" ? undefined : doc.error)} />
			<TrackedWork.Provider value={tracked}>
				{doc.work.length > 0 && !narrowing && (
					<section aria-labelledby="code-work-heading">
						<h3 className={styles.sectionHead} id="code-work-heading">
							{t("trackedChats")} <span className={styles.note}>{doc.work.length}</span>
						</h3>
						<div className={styles.workList}>
							{doc.work.map((link) => (
								<SessionLink
									key={link.session}
									link={link}
									full
									unlink={
										write === undefined
											? undefined
											: ({ session }) => {
													void action.overlap((ctx) => write.unlink({ session }, ctx));
													if (startedChat?.session === session) setStartedChat(undefined);
												}
									}
								/>
							))}
						</div>
					</section>
				)}
				{!narrowing && (
					<>
						{" "}
						<GithubSection
							items={scan.inbox ?? []}
							startingId={starting?.startsWith("item:") ? starting.slice(5) : undefined}
							onStart={
								write === undefined
									? undefined
									: (id: string) => {
											ask("item", id);
										}
							}
						/>
						<section className={styles.focus} aria-labelledby="code-focus-heading">
							<h3 className={styles.sectionHead} id="code-focus-heading">
								{t("whatNext")} <span className={styles.note}>{t("whatNextNote")}</span>
							</h3>
							<ol className={styles.focusList}>
								{focusShown.map((item) => (
									<FocusItem
										key={item.title}
										dismissed={dismissedSet.has(item.title)}
										index={scan.focus.findIndex((each) => each.title === item.title) + 1}
										item={item}
										onDismiss={write === undefined ? undefined : dismissFocus}
										onPick={(name) => {
											setFilter("all");
											setQ(name);
										}}
										onStart={
											write === undefined
												? undefined
												: (title: string) => {
														ask("focus", title);
													}
										}
										starting={starting === `focus:${item.title}`}
									/>
								))}
							</ol>
							{hiddenFocus.length > 0 && (
								<div className={styles.dismissedRow} data-code-dismissed="">
									<span>{t("dismissedHidden", hiddenFocus.length)}</span>
									<Button
										density="compact"
										hierarchy="tertiary"
										onClick={() => {
											setShowDismissed((shown) => !shown);
										}}
									>
										{showDismissed ? t("hideDismissed") : t("showDismissed")}
									</Button>
								</div>
							)}
						</section>
					</>
				)}
				<section aria-labelledby="code-projects-heading">
					<h3 className={styles.sectionHead} id="code-projects-heading">
						{t("projectsHeading")}{" "}
						<output className={styles.note}>{t("showing", shown.length, rows.length)}</output>
						{narrowing && (
							<button
								type="button"
								className={styles.actBtn}
								onClick={() => {
									setFilter("all");
									setQ("");
									setSort("attention");
								}}
							>
								{t("reset")}
							</button>
						)}
					</h3>
					{shown.length === 0 ? (
						<p className={styles.hint}>{t("noMatch")}</p>
					) : (
						<div className={styles.grid}>
							{shown.map((p) => (
								<ProjectCard
									key={p.name}
									p={p}
									dismissed={dismissedActions}
									startingId={starting?.startsWith("action:") ? starting.slice(5) : undefined}
									onStart={
										write === undefined
											? undefined
											: (id: string) => {
													ask("action", id);
												}
									}
									onDismiss={write === undefined ? undefined : dismissAction}
								/>
							))}
						</div>
					)}
				</section>
			</TrackedWork.Provider>
			<StartBar
				error={action.error ?? undefined}
				peek={peek}
				started={startedChat}
				busy={starting !== undefined}
				onConfirm={confirmStart}
				onCancel={() => {
					setPeek(undefined);
				}}
				onClose={() => {
					setStartedChat(undefined);
				}}
				onOpenHere={(session) => {
					openSession(links, session as WorkspaceId);
				}}
				hrefOf={(session) => links.href({ kind: "workspace", workspace: session as WorkspaceId })}
			/>
		</div>
	);
}

/** A tracked session replaces Start wherever the same work appears. */
export const TrackedWork = createContext<ReadonlyMap<string, WorkLink>>(new Map());
function WorkControl({ workKey, children }: { workKey: string; children: ReactNode }) {
	const link = useContext(TrackedWork).get(workKey);
	return link ? <SessionLink link={link} /> : children;
}

/** Read activity through the viewer's workspace permissions, not the server's. Idle is not proof of completion. */
export function SessionLink({
	link,
	full = false,
	unlink,
}: {
	link: WorkLink;
	full?: boolean;
	unlink?: ((link: WorkLink) => void) | undefined;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const hold = useWorkspace(link.session, ["activity"] as const);
	const [confirm, setConfirm] = useState(false);
	const summary = hold.kind === "ready" ? hold.held.data.activity.summary : null;
	const status = () => {
		if (hold.kind === "loading") return t("checking");
		if (hold.kind !== "ready") return t("unavailableChat");
		if (summary?.run === "failed") return t("failedChat");
		if (summary?.run === "stopped") return t("stoppedChat");
		if (summary?.run === "busy" || Number(summary?.busy) > 0) return t("workingChat");
		if (Number(summary?.answeredAt) > 0) return t("answeredChat");
		return summary?.run === "idle" ? t("idleChat") : t("linkedChat");
	};
	return (
		<div className={full ? styles.workRow : styles.workInline} data-code-linked={link.session}>
			<span className={summary?.run === "failed" ? styles.toneNegative : styles.workStatus}>{status()}</span>
			<a
				href={links.href({ kind: "workspace", workspace: link.session })}
				target="_blank"
				rel="noopener noreferrer"
				className={styles.workName}
				title={link.name}
			>
				{full ? link.name : t("openChat")} ↗
			</a>
			{full && (
				<time dateTime={new Date(link.startedAt).toISOString()}>
					{new Date(link.startedAt).toLocaleString(undefined, {
						month: "short",
						day: "numeric",
						hour: "numeric",
						minute: "2-digit",
					})}
				</time>
			)}
			{unlink &&
				(confirm ? (
					<>
						<span>{t("unlinkHint")}</span>
						<button className={styles.actBtn} type="button" onClick={() => unlink(link)}>
							{t("unlinkChat")}
						</button>
						<button type="button" className={styles.actBtn} onClick={() => setConfirm(false)}>
							{t("cancel")}
						</button>
					</>
				) : (
					<button type="button" className={styles.actBtn} onClick={() => setConfirm(true)}>
						{t("unlinkChat")}…
					</button>
				))}
		</div>
	);
}

/** What a Start will do, before anything starts: the chat's name, the folder it works in ("" for a scratch folder)
 * and its first message. */
export type StartPeek = {
	readonly target: PeekTarget;
	readonly id: string;
	readonly name: string;
	readonly folder: string;
	readonly prompt: string;
};

/** What a preview asks about: an action, a GitHub item or a focus recommendation. */
export type PeekTarget = "action" | "item" | "focus";

/** Start confirmation and receipt: first the preview of what Start will do (the chat's name, its folder and its
 * first message) with Start chat and Cancel; then, once the chat has started, how to open it — in a new window (the
 * dashboard stays) or here. Nothing starts or navigates until the person presses. Drawn from props: a component test
 * gives its own. */
export function StartBar(props: {
	readonly error?: string | undefined;
	readonly peek: StartPeek | undefined;
	readonly started: { readonly name: string; readonly session: string } | undefined;
	readonly busy: boolean;
	readonly onConfirm: () => void;
	readonly onCancel: () => void;
	readonly onClose: () => void;
	readonly onOpenHere: (session: string) => void;
	readonly hrefOf: (session: string) => string;
}) {
	const { peek, started, busy, onConfirm, onCancel, onClose, onOpenHere, hrefOf } = props;
	const { t } = useMessages(messages);
	const dialog = useRef<HTMLDialogElement>(null);
	useLayoutEffect(() => {
		const node = dialog.current;
		if (!node || !peek) return;
		node.showModal();
		node.querySelector<HTMLButtonElement>("[data-code-cancel]")?.focus();
		return () => node.close();
	}, [peek]);
	if (peek !== undefined) {
		return (
			<dialog
				ref={dialog}
				onCancel={(event) => {
					event.preventDefault();
					if (!busy) onCancel();
				}}
				className={`${styles.bar} ${styles.preview}`}
				data-code-bar="peek"
				aria-label={t("previewLabel")}
			>
				<div className={styles.barHead}>
					<span className={styles.barLabel}>{t("previewLabel")}</span>
					<span className={styles.barTitle}>{peek.name}</span>
					<span className={styles.barWhere}>{peek.folder === "" ? t("noFolder") : peek.folder}</span>
				</div>
				<pre className={styles.barPrompt} data-code-peek-prompt="">
					{peek.prompt}
				</pre>
				<ErrorLine text={props.error} />
				<div className={styles.barButtons}>
					<button type="button" className={styles.barGo} data-code-confirm="" disabled={busy} onClick={onConfirm}>
						{busy ? t("startingSession") : t("startChat")}
					</button>
					<button type="button" className={styles.actBtn} data-code-cancel="" disabled={busy} onClick={onCancel}>
						{t("cancel")}
					</button>
				</div>
			</dialog>
		);
	}
	if (started !== undefined) {
		return (
			<aside className={styles.bar} data-code-bar="started" aria-live="polite">
				<div className={styles.barHead}>
					<span className={styles.barTitle}>{t("chatStarted", started.name)}</span>
					<a
						className={styles.barGo}
						data-code-open-new=""
						href={hrefOf(started.session)}
						target="_blank"
						rel="noopener noreferrer"
					>
						{t("openNewWindow")}
					</a>
					<button
						type="button"
						className={styles.actBtn}
						data-code-open-here=""
						onClick={() => {
							onOpenHere(started.session);
						}}
					>
						{t("openHere")}
					</button>
					<button
						type="button"
						className={styles.actBtn}
						data-code-close=""
						aria-label={t("close")}
						onClick={onClose}
					>
						×
					</button>
				</div>
			</aside>
		);
	}
	return null;
}

/** The Scan again button: hidden without Write, pending while the scan runs. */
function ScanButton(props: {
	readonly write: unknown;
	readonly pending: boolean;
	readonly onScan: () => void;
	readonly small?: boolean;
}) {
	const { t } = useMessages(messages);
	if (props.write === undefined) return null;
	return (
		<Button
			density="compact"
			hierarchy="secondary"
			iconStart={<RefreshIcon />}
			pending={props.pending}
			data-code-scan=""
			onClick={props.onScan}
		>
			{props.pending ? t("refreshing") : t("refresh")}
		</Button>
	);
}

/** The head: the title and Scan again, the one-line summary, the filter pills and the search and sort controls. */
function DashboardHead(props: {
	readonly scan: ScanData;
	readonly rows: readonly Row[];
	readonly inboxCount: number;
	readonly when: string;
	readonly filter: string;
	readonly onFilter: (key: string) => void;
	readonly q: string;
	readonly onQuery: (q: string) => void;
	readonly sort: SortKey;
	readonly onSort: (sort: SortKey) => void;
	readonly onScan: () => void;
	readonly pending: boolean;
	readonly canScan: boolean;
}) {
	const { scan, rows, inboxCount, when, filter, onFilter, q, onQuery, sort, onSort, onScan, pending, canScan } = props;
	const { t } = useMessages(messages);
	const counts = new Map<string, number>();
	for (const p of rows) counts.set(p.status, (counts.get(p.status) ?? 0) + 1);
	const nCi = rows.filter((p) => p.ciRed).length;
	const nDirty = rows.filter((p) => p.dirty > 0).length;
	const nPrs = rows.filter((p) => p.humanPulls.length > 0).length;
	const nBeads = rows.filter((p) => p.beadsTotal > 0).length;
	const nActions = rows.reduce((n, p) => n + p.openCount, 0);
	const nBots = rows.reduce((n, p) => n + p.botPulls, 0);
	const pills: readonly { key: string; label: string; count: number }[] = [
		{ key: "all", label: t("filterAll"), count: rows.length },
		{ key: "fix", label: t("filterFix"), count: counts.get("fix") ?? 0 },
		{ key: "live", label: t("filterLive"), count: counts.get("live") ?? 0 },
		{ key: "warm", label: t("filterWarm"), count: counts.get("warm") ?? 0 },
		{ key: "dormant", label: t("filterDormant"), count: counts.get("dormant") ?? 0 },
		{ key: "archived", label: t("filterArchived"), count: counts.get("archived") ?? 0 },
		{ key: "loose", label: t("filterLoose"), count: counts.get("loose") ?? 0 },
		{ key: "ci", label: t("filterCi"), count: nCi },
		{ key: "dirty", label: t("filterDirty"), count: nDirty },
		{ key: "unpushed", label: t("filterUnpushed"), count: rows.filter((p) => p.unpushed > 0).length },
		{ key: "behind", label: t("filterBehind"), count: rows.filter((p) => p.behind > 0).length },
		{ key: "prs", label: t("filterPrs"), count: nPrs },
		{ key: "beads", label: t("filterBeads"), count: nBeads },
	];
	return (
		<header className={styles.top}>
			<div className={styles.topRow}>
				<h2 className={styles.title}>
					Code <span className={styles.titleSub}>· projects dashboard</span>
				</h2>
				<ScanButton write={canScan ? true : undefined} pending={pending} onScan={onScan} />
			</div>
			<p className={styles.sub}>{`${t("sub", scan.projects.length, nActions, inboxCount, nBots)} · ${when}`}</p>
			<fieldset className={styles.stats} aria-label={t("projectsHeading")} data-code-filters="">
				{pills.map((pill) => (
					<button
						key={pill.key}
						type="button"
						className={styles.pill}
						aria-pressed={filter === pill.key}
						data-code-filter={pill.key}
						onClick={() => {
							onFilter(pill.key);
						}}
					>
						{pill.label} <span className={styles.pillCount}>{pill.count}</span>
					</button>
				))}
			</fieldset>
			<div className={styles.controls}>
				<input
					className={styles.search}
					type="search"
					value={q}
					placeholder={t("searchPlaceholder")}
					aria-label={t("searchLabel")}
					autoComplete="off"
					data-code-search=""
					onChange={(event) => {
						onQuery(event.target.value);
					}}
				/>
				<select
					className={styles.sort}
					value={sort}
					aria-label={t("sortLabel")}
					onChange={(event) => {
						onSort(event.target.value as SortKey);
					}}
				>
					{SORTS.map((option) => (
						<option key={option.key} value={option.key}>
							{t(option.label)}
						</option>
					))}
				</select>
			</div>
		</header>
	);
}

/** One item of the focus list: its number, what to do, why, and the projects it names (pressing one searches it). */
function FocusItem(props: {
	readonly index: number;
	readonly item: ScanFocus;
	readonly dismissed: boolean;
	readonly starting: boolean;
	readonly onPick: (name: string) => void;
	readonly onStart?: ((title: string) => void) | undefined;
	readonly onDismiss?: ((title: string, dismissed: boolean) => void) | undefined;
}) {
	const { index, item, dismissed, starting, onPick, onStart, onDismiss } = props;
	const trackedFocus = useContext(TrackedWork).has(`focus:${props.item.title}`);
	const { t } = useMessages(messages);
	return (
		<li
			aria-label={item.title}
			className={`${styles.focusItem} ${dismissed ? styles.focusDismissed : ""}`}
			data-code-focus={index}
		>
			<div className={styles.focusHead}>
				<span className={styles.focusNum}>{index}</span>
				<span className={styles.focusTitle}>{item.title}</span>
			</div>
			<p className={styles.focusWhy}>{item.why}</p>
			<div className={styles.focusChips}>
				{item.repos.map((repo) => (
					<button
						key={repo}
						type="button"
						className={styles.chip}
						data-code-jump={repo}
						onClick={() => {
							onPick(repo);
						}}
					>
						{repo}
					</button>
				))}
			</div>
			{(onStart !== undefined || onDismiss !== undefined || trackedFocus) && (
				<div className={styles.focusActions} data-code-focus-actions={index}>
					<WorkControl workKey={`focus:${item.title}`}>
						{onStart !== undefined && (
							<Button
								data-code-start-focus={item.title}
								density="compact"
								hierarchy="secondary"
								pending={starting}
								onClick={() => {
									onStart(item.title);
								}}
							>
								{starting ? t("startingSession") : t("startSession")}
							</Button>
						)}
					</WorkControl>
					{onDismiss !== undefined && (
						<Button
							data-code-dismiss-focus={item.title}
							density="compact"
							hierarchy="tertiary"
							onClick={() => {
								onDismiss(item.title, !dismissed);
							}}
						>
							{dismissed ? t("restoreFocus") : t("notForMe")}
						</Button>
					)}
				</div>
			)}
		</li>
	);
}

/** "Needs you on GitHub": the GitHub items waiting on the reader (review requested, assigned, changes requested,
 * checks failing), ranked by why they need you and filterable by reason, each opening on GitHub and each with Start
 * (a chat that takes it on). Drawn from props: a component test gives its own list. */
export function GithubSection(props: {
	readonly items: readonly ScanInboxItem[];
	/** The item whose chat is starting now, for its button's pending mark. */
	readonly startingId?: string | undefined;
	/** Starts work on an item (its `id`); `undefined` when the reader may not (no Write). */
	readonly onStart: ((id: string) => void) | undefined;
}) {
	const { items, startingId, onStart } = props;
	const { t } = useMessages(messages);
	const tr = t as unknown as (key: string) => string;
	const [reason, setReason] = useState("all");
	const [all, setAll] = useState(false);
	if (items.length === 0) return null;
	const counts = new Map<string, number>();
	for (const item of items) for (const each of item.reasons) counts.set(each, (counts.get(each) ?? 0) + 1);
	const matching = items
		.filter((item) => reason === "all" || item.reasons.includes(reason))
		.sort((a, b) => reasonRank(a) - reasonRank(b) || (a.updatedAt < b.updatedAt ? 1 : -1));
	const LIMIT = 8;
	const shown = all ? matching : matching.slice(0, LIMIT);
	return (
		<section className={styles.inbox} aria-labelledby="code-inbox-heading" data-code-inbox="">
			<h3 className={styles.sectionHead} id="code-inbox-heading">
				{t("inboxHeading")} <span className={styles.note}>{t("inboxCount", items.length)}</span>
			</h3>
			<fieldset className={styles.inboxFilters} aria-label={t("inboxHeading")}>
				<button
					type="button"
					className={styles.inboxFilter}
					aria-pressed={reason === "all"}
					data-code-reason="all"
					onClick={() => {
						setReason("all");
					}}
				>
					{t("inboxAll")} <span className={styles.pillCount}>{items.length}</span>
				</button>
				{REASONS.filter((each) => (counts.get(each.key) ?? 0) > 0).map((each) => (
					<button
						key={each.key}
						type="button"
						className={styles.inboxFilter}
						aria-pressed={reason === each.key}
						data-code-reason={each.key}
						onClick={() => {
							setReason(each.key);
						}}
					>
						{tr(each.label)} <span className={styles.pillCount}>{counts.get(each.key)}</span>
					</button>
				))}
			</fieldset>
			<ul className={styles.inboxList}>
				{shown.map((item) => (
					<li key={item.id} className={styles.inboxRow} data-code-inbox-item={item.id}>
						<span className={styles.inboxReasons}>
							{REASONS.filter((each) => item.reasons.includes(each.key)).map((each) => (
								<span key={each.key} className={`${styles.inboxReason} ${styles[each.tone]}`}>
									{tr(each.label)}
								</span>
							))}
						</span>
						<span className={styles.inboxRepo}>{`${item.repo}#${item.number}`}</span>
						<span className={styles.inboxTitle}>
							{item.title}
							{item.draft ? ` ${t("draft")}` : ""}
						</span>
						<a
							className={styles.ext}
							href={item.url}
							target="_blank"
							rel="noopener noreferrer"
							aria-label={t("openOnGithub")}
						>
							↗
						</a>
						<WorkControl workKey={`item:${item.id.toLowerCase()}`}>
							{onStart !== undefined && (
								<button
									type="button"
									className={styles.actBtn}
									data-code-start-item={item.id}
									onClick={() => {
										onStart(item.id);
									}}
								>
									{startingId === item.id ? t("startingSession") : t("startAction")}
								</button>
							)}
						</WorkControl>
					</li>
				))}
			</ul>
			{matching.length > LIMIT && (
				<button
					type="button"
					className={styles.moreBtn}
					data-code-inbox-more=""
					onClick={() => {
						setAll((every) => !every);
					}}
				>
					{all ? t("showFewer") : t("showAll", matching.length)}
				</button>
			)}
		</section>
	);
}

/** One project's card: its name, title, status and age, its badges, my review, the next step and its details. */
export function ProjectCard(props: {
	readonly p: Row;
	/** The dismissed action ids: those leave the list and sit under Dismissed until restored. */
	readonly dismissed: ReadonlySet<string>;
	/** The id of the action whose chat is starting now, for its button's pending mark. */
	readonly startingId?: string | undefined;
	/** Starts work on an action (its `id`); `undefined` when the reader may not (no Write). */
	readonly onStart: ((id: string) => void) | undefined;
	/** Dismisses an action (`dismissed: true`) or restores it (`false`); `undefined` without Write. */
	readonly onDismiss: ((id: string, dismissed: boolean) => void) | undefined;
}) {
	const { p, dismissed, startingId, onStart, onDismiss } = props;
	const { t } = useMessages(messages);
	const tr = t as unknown as (key: string, arg?: string | number) => string;
	const [open, setOpen] = useState(false);
	const status =
		STATUSES.find((each) => each.key === p.status) ??
		({ key: "warm", label: "statusWarm", filter: "filterWarm" } as const);
	const statusTone =
		p.status === "fix"
			? styles.toneNegative
			: p.status === "live"
				? styles.tonePositive
				: p.status === "warm"
					? styles.toneInformation
					: styles.toneNeutral;
	const age = p.daysSince === null ? t("ageNoCommits") : p.daysSince === 0 ? t("ageToday") : t("ageDays", p.daysSince);
	const linked = useContext(TrackedWork);
	const openActions = p.actions.filter((a) => !dismissed.has(a.id));
	const linkedCount = openActions.filter((a) => linked.has(actionKey(p.name, p.br, a))).length;
	const closedActions = p.actions.filter((a) => dismissed.has(a.id));
	const allDismissed = p.actions.length > 0 && openActions.length === 0;
	const summary =
		p.actions.length === 0
			? `${t("details")} · ${t("review")}`
			: `${t("details")} · ${
					openActions.length === 0
						? t("actionsAllDismissed")
						: t("actionsLeft", openActions.length, p.actions.length)
				}${openActions.length > 0 && closedActions.length > 0 ? ` · ${t("dismissedCount", closedActions.length)}` : ""}`;
	return (
		<article
			className={`${styles.card} ${allDismissed ? styles.cardDone : ""}`}
			data-code-project={p.name}
			data-code-status={p.status}
		>
			<header className={styles.cardHead}>
				<h4 className={styles.name}>{p.name}</h4>
				<span className={styles.pTitle} title={p.title}>
					{p.title === p.name ? "" : p.title}
				</span>
				<span className={`${styles.status} ${statusTone}`}>{tr(status.label)}</span>
				<span className={styles.age} title={t("ageTitle")}>
					{age}
				</span>
			</header>
			<div className={styles.badges}>
				{p.dirty > 0 && <span className={`${styles.b} ${styles.bWarning}`}>{t("badgeDirty", p.dirty)}</span>}
				{p.unpushed > 0 && (
					<span className={`${styles.b} ${styles.bWarning}`}>{t("badgeUnpushed", p.unpushed)}</span>
				)}
				{p.behind > 0 && <span className={styles.b}>{t("badgeBehind", p.behind)}</span>}
				{p.ciRed && <span className={`${styles.b} ${styles.bNegative}`}>{t("badgeCiRed")}</span>}
				{p.humanPulls.length > 0 && (
					<span className={`${styles.b} ${styles.bInfo}`}>{t("badgePrs", p.humanPulls.length)}</span>
				)}
				{p.beadsTotal > 0 && <span className={`${styles.b} ${styles.bInfo}`}>{t("badgeBeads", p.beadsTotal)}</span>}
				{p.botPulls > 0 && <span className={styles.b}>{t("badgeDepPrs", p.botPulls)}</span>}
				{p.archived && <span className={styles.b}>{t("badgeArchived")}</span>}
				{p.private && <span className={styles.b}>{t("badgePrivate")}</span>}
				{!p.hasGit && <span className={styles.b}>{t("badgeNoGit")}</span>}
				{p.lang !== null && p.lang !== "" && <span className={styles.b}>{p.lang}</span>}
			</div>
			{p.review !== "" && <p className={styles.review}>{p.review}</p>}
			{p.next !== "" && <p className={styles.next}>{p.next}</p>}
			<details
				className={styles.more}
				open={open}
				onToggle={(event) => {
					setOpen(event.currentTarget.open);
				}}
			>
				<summary className={styles.summary}>
					{summary}
					{linkedCount > 0 && ` · ${t("trackedChats")}: ${linkedCount}`}
				</summary>
				<div className={styles.detailBody}>
					{p.desc !== "" && <p className={styles.desc}>{p.desc}</p>}
					{openActions.length > 0 && (
						<DetailSection title={t("actionsHeading", openActions.length)}>
							<ul className={styles.acts}>
								{openActions.map((a) => (
									<li key={a.id} data-code-action-row={a.id}>
										<span
											className={`${styles.k} ${a.kind === "ci" || a.kind === "issue" ? styles.kNegative : a.kind === "bead" ? styles.kWarning : ""}`}
										>
											{tr(KINDS[a.kind] ?? a.kind)}
										</span>
										<span className={styles.actText}>{a.label}</span>
										{a.url !== null && (
											<a
												className={styles.ext}
												href={a.url}
												target="_blank"
												rel="noopener noreferrer"
												aria-label={t("openOnGithub")}
											>
												↗
											</a>
										)}
										<WorkControl workKey={actionKey(p.name, p.br, a)}>
											{onStart !== undefined && (
												<button
													type="button"
													className={styles.actBtn}
													data-code-start={a.id}
													title={t("startActionTitle")}
													onClick={() => {
														onStart(a.id);
													}}
												>
													{startingId === a.id ? t("startingSession") : t("startAction")}
												</button>
											)}
										</WorkControl>
										{onDismiss !== undefined && (
											<button
												type="button"
												className={`${styles.actBtn} ${styles.actDismiss}`}
												data-code-dismiss={a.id}
												title={t("dismissActionTitle")}
												onClick={() => {
													onDismiss(a.id, true);
												}}
											>
												{t("dismissAction")}
											</button>
										)}
										{a.kind === "dirty" && p.dirtyFiles.length > 0 && (
											<ActionContext
												label={t("ctxDirty", p.dirtyFileTotal)}
												lines={p.dirtyFiles.slice(0, 8).map((f) => `${f.s === "" ? "··" : f.s} ${f.p}`)}
												more={Math.max(0, p.dirtyFileTotal - Math.min(8, p.dirtyFiles.length))}
											/>
										)}
										{a.kind === "unpushed" && p.unpushedCommits.length > 0 && (
											<ActionContext
												label={t("ctxUnpushed", p.unpushed)}
												lines={p.unpushedCommits.slice(0, 6).map((c) => `${c.h}  ${c.d}  ${c.s}`)}
												more={Math.max(0, p.unpushed - Math.min(6, p.unpushedCommits.length))}
											/>
										)}
										{a.kind === "behind" && p.behindCommits.length > 0 && (
											<ActionContext
												label={t("ctxBehind", p.behind)}
												lines={p.behindCommits.slice(0, 4).map((c) => `${c.h}  ${c.d}  ${c.s}`)}
												more={Math.max(0, p.behind - Math.min(4, p.behindCommits.length))}
											/>
										)}
									</li>
								))}
							</ul>
						</DetailSection>
					)}
					{closedActions.length > 0 && (
						<DetailSection title={t("dismissedActionsHeading", closedActions.length)}>
							<ul className={styles.dismissedActs}>
								{closedActions.map((a) => (
									<li key={a.id} data-code-dismissed-action={a.id}>
										<span className={styles.actText}>{a.label}</span>
										{onDismiss !== undefined && (
											<button
												type="button"
												className={styles.actBtn}
												data-code-restore={a.id}
												onClick={() => {
													onDismiss(a.id, false);
												}}
											>
												{t("restoreAction")}
											</button>
										)}
									</li>
								))}
							</ul>
						</DetailSection>
					)}
					{p.humanPulls.length > 0 && (
						<DetailSection title={t("openPrs")}>
							<ul className={styles.list}>
								{p.humanPulls.map((x) => (
									<li key={x.number}>
										<a href={x.url} target="_blank" rel="noopener noreferrer">
											{`#${x.number}`}
										</a>
										{` ${x.title}${x.draft ? ` ${t("draft")}` : ""}`}
									</li>
								))}
							</ul>
						</DetailSection>
					)}
					{p.beads.length > 0 && (
						<DetailSection title={t("beadsHeading", p.beadsTotal)}>
							<ul className={styles.list}>
								{p.beads.map((b) => (
									<li key={b.id}>
										<span
											className={`${styles.prio} ${b.p <= 0 ? styles.prioP0 : b.p <= 1 ? styles.prioP1 : ""}`}
										>
											{`P${b.p}`}
										</span>
										{`${b.id} · ${b.title} `}
										<span className={styles.beadState}>{b.s}</span>
									</li>
								))}
							</ul>
						</DetailSection>
					)}
					{p.recentCommits.length > 0 && (
						<DetailSection title={t("recentCommits")}>
							<ul className={styles.list}>
								{p.recentCommits.map((c) => (
									<li key={`${c.d}-${c.s}`}>
										<span className={styles.commitDate}>{c.d}</span>
										{c.s}
									</li>
								))}
							</ul>
						</DetailSection>
					)}
					<div className={styles.meta}>
						{p.hasGit && p.br !== null && <span>{`${t("branch")} ${p.br}`}</span>}
						<span>{`${t("lastCommit")} ${p.last ?? "—"}${p.subj === "" ? "" : ` · ${p.subj.slice(0, 70)}`}`}</span>
						{p.repoUrl !== null && (
							<a href={p.repoUrl} target="_blank" rel="noopener noreferrer">
								GitHub ↗
							</a>
						)}
						{p.homepage !== null && p.homepage !== "" && (
							<a
								href={/^https?:/.test(p.homepage) ? p.homepage : `https://${p.homepage}`}
								target="_blank"
								rel="noopener noreferrer"
							>
								{`${p.homepage.replace(/^https?:\/\//, "")} ↗`}
							</a>
						)}
						<span className={styles.path}>{`~/Code/${p.name}`}</span>
					</div>
				</div>
			</details>
		</article>
	);
}

/** What is behind an action, under its row: how many (a small label) and the files or commits it names. */
function ActionContext(props: { readonly label: string; readonly lines: readonly string[]; readonly more: number }) {
	const { t } = useMessages(messages);
	return (
		<div className={styles.ctx} data-code-context="">
			<span className={styles.ctxLabel}>{props.label}</span>
			<ul className={styles.ctxList}>
				{props.lines.map((line) => (
					<li key={line}>{line}</li>
				))}
				{props.more > 0 && <li className={styles.ctxMore}>{t("moreLines", props.more)}</li>}
			</ul>
		</div>
	);
}

/** One titled group inside a card's details. */
function DetailSection({ title, children }: { readonly title: string; readonly children: ReactNode }) {
	return (
		<div className={styles.dSection}>
			<h5 className={styles.dHead}>{title}</h5>
			{children}
		</div>
	);
}
