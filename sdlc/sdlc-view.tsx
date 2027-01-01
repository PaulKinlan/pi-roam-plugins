import { Button, Chip, Text } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	OpenInNewIcon,
	RefreshIcon,
	SettingsIcon,
	StepsIcon,
	type ThingViewProps,
	useAction,
	useLinks,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { AgentModelsPanel } from "./agent-models.tsx";
import { attempts, type BoardView, decision, inbox, views } from "./board-data.ts";
import type {
	ActionKind,
	ActionState,
	Effort,
	Fit,
	ItemStatus,
	PipelineKind,
	PipelineSettings,
	PipelineSnapshot,
	ReviewerRole,
	ReviewFinding,
	ReviewReport,
	Severity,
	Verdict,
	WorkItem,
} from "./contract.ts";
import { AgentInbox, alerts, type CycleControls, CyclesPanel } from "./cycle-view.tsx";
import { activeCycle } from "./cycles.ts";
import { messages } from "./messages.ts";
import { MissionFromFinding, MissionPanel } from "./mission-web.tsx";
import { PolicyPanel } from "./policy-panel.tsx";
import ui from "./review.module.css";
import styles from "./sdlc.module.css";
import {
	actionBlock,
	fixTarget,
	MAX_ACTIONS,
	MAX_REVIEWS,
	pendingSteps,
	policyBlock,
	retryBlock,
	reviewQueue,
	runnableStep,
	safetyBlock,
	stalled,
} from "./workflow.ts";

/** What the view reads: its registration's `read` (`web.tsx`), there in `held.data` from the first render. */
export const PIPELINE_READ = ["snapshot"] as const;

/** The message naming each item status. */
export const STATUS_LABEL = {
	backlog: "statusBacklog",
	new: "statusNew",
	reviewing: "statusReviewing",
	reviewed: "statusReviewed",
	working: "statusWorking",
	ignored: "statusIgnored",
	failed: "statusFailed",
} as const satisfies Record<ItemStatus, string>;

/** The tone of each status chip. */
const STATUS_SEMANTIC = {
	backlog: "neutral",
	new: "neutral",
	reviewing: "neutral",
	reviewed: "positive",
	working: "neutral",
	ignored: "neutral",
	failed: "negative",
} as const satisfies Record<ItemStatus, "neutral" | "positive" | "warning" | "negative">;

/** The message naming each verdict. */
const VERDICT_LABEL = {
	approve: "verdictApprove",
	"approve-with-comments": "verdictApproveWithComments",
	"request-changes": "verdictRequestChanges",
	fix: "verdictFix",
	consider: "verdictConsider",
	"needs-info": "verdictNeedsInfo",
	decline: "verdictDecline",
} as const satisfies Record<Verdict, string>;

/** The tone of each verdict. */
const VERDICT_SEMANTIC = {
	approve: "positive",
	"approve-with-comments": "warning",
	"request-changes": "negative",
	fix: "positive",
	consider: "warning",
	"needs-info": "neutral",
	decline: "negative",
} as const satisfies Record<Verdict, "neutral" | "positive" | "warning" | "negative">;

/** The message naming each fit. */
const FIT_LABEL = {
	strong: "fitStrong",
	ok: "fitOk",
	weak: "fitWeak",
	no: "fitNo",
} as const satisfies Record<Fit, string>;

/** The message naming each effort. */
const EFFORT_LABEL = {
	small: "effortSmall",
	medium: "effortMedium",
	large: "effortLarge",
	unknown: "effortUnknown",
} as const satisfies Record<Effort, string>;

/** The message naming each severity. */
const SEVERITY_LABEL = {
	blocker: "severityBlocker",
	high: "severityHigh",
	medium: "severityMedium",
	low: "severityLow",
	note: "severityNote",
} as const satisfies Record<Severity, string>;

/** The order findings are shown in. */
const SEVERITY_ORDER: readonly Severity[] = ["blocker", "high", "medium", "low", "note"];

/** The statuses the summary strip counts, in the order it shows them. */
const STATUS_STATS: readonly ItemStatus[] = ["new", "reviewing", "reviewed", "working", "failed", "backlog"];

/** The message naming each next action. */
const ACTION_LABEL = {
	publish: "actionPublish",
	work: "actionWork",
	fix: "actionFix",
	land: "actionLand",
} as const satisfies Record<ActionKind, string>;

/** The message describing each next action. */
const ACTION_HINT = {
	publish: "actionPublishHint",
	work: "actionWorkHint",
	fix: "actionFixHint",
	land: "actionLandHint",
} as const satisfies Record<ActionKind, string>;

/** The actions offered for each kind of item. */
const ACTIONS_FOR: Record<WorkItem["type"], readonly ActionKind[]> = {
	issue: ["publish", "work"],
	pr: ["publish", "fix", "land"],
};

/** The message naming each reviewer role. */
const ROLE_LABEL = {
	security: "roleSecurity",
	performance: "rolePerformance",
	accessibility: "roleAccessibility",
	"ui-ux": "roleUiUx",
	correctness: "roleCorrectness",
	maintainability: "roleMaintainability",
	"product-fit": "roleProductFit",
	feasibility: "roleFeasibility",
	effort: "roleEffort",
	lead: "roleLead",
	implementation: "roleImplementation",
	landing: "roleLanding",
	publisher: "rolePublisher",
} as const satisfies Record<ReviewerRole | "implementation" | "landing" | "publisher", string>;

/** Subagent names the review and triage prompts use, by their specialist role. */
const AGENT_NAME_ROLES: Readonly<Record<string, ReviewerRole>> = {
	"security-reviewer": "security",
	"performance-reviewer": "performance",
	"accessibility-reviewer": "accessibility",
	"ui-ux-reviewer": "ui-ux",
	"correctness-reviewer": "correctness",
	"maintainability-reviewer": "maintainability",
	"product-fit-reviewer": "product-fit",
	"feasibility-reviewer": "feasibility",
	"effort-reviewer": "effort",
};

/** The specialists a pull request review fans out to, in the order it briefs them. */
const PR_WORKFLOW_ROLES: readonly ReviewerRole[] = [
	"security",
	"performance",
	"accessibility",
	"ui-ux",
	"correctness",
	"maintainability",
];

/** The specialists an issue triage fans out to, in the order it briefs them. */
const ISSUE_WORKFLOW_ROLES: readonly ReviewerRole[] = ["product-fit", "feasibility", "security", "effort", "ui-ux"];

/** What the list shows: every item, only pull requests, or only issues. */
type Filter = "all" | "pr" | "issue";

/** Which action is running, for its button's pending mark. */
type Busy = {
	readonly kind:
		| "refresh"
		| "reviewAll"
		| "queueSelected"
		| "ignoreSelected"
		| "review"
		| "work"
		| "ignore"
		| "save"
		| "queueAction"
		| "queueActions"
		| "cancelAction";
	readonly item?: string;
	readonly actionKind?: ActionKind;
};

/**
 * Opens workspace `workspace` (a session): moves in place when the link is on this page's origin, else a full
 * navigation. A framing host's link base can be another origin; `links.open` would refuse that history write and
 * leave the button looking dead.
 */
function openWorkspace(links: ReturnType<typeof useLinks>, workspace: SessionId): void {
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

/** The board follows the live server snapshot. Only an explicit refresh asks GitHub from this view. */
export function PipelineScreen({ held }: ThingViewProps<typeof PipelineKind, typeof PIPELINE_READ>) {
	const { snapshot } = held.data;
	const cycles = held.can.cycles;
	const write = held.can.write; // undefined without Write
	const action = useAction(held);
	const links = useLinks();
	const [now, setNow] = useState(() => Date.now());
	const [busy, setBusy] = useState<Busy | undefined>(undefined);
	const [settingsOpen, setSettingsOpen] = useState(false);
	const [notice, setNotice] = useState("");
	const { t } = useMessages(messages);
	const requests = useAction(held);
	useEffect(() => {
		if (!notice) return;
		const timer = setTimeout(() => setNotice(""), 5000);
		return () => clearTimeout(timer);
	}, [notice]);
	const submitting = useRef(new Set<string>());
	const requestReview = useCallback(
		async (items: string[]) => {
			if (!write) return;
			const ids = items.filter((id) => !submitting.current.has(id));
			if (!ids.length) return;
			for (const id of ids) submitting.current.add(id);
			setNotice("");
			const result = await requests.overlap((ctx) => write.queue({ items: ids }, ctx));
			for (const id of ids) submitting.current.delete(id);
			if (result.kind === "done")
				setNotice(
					!result.value.queued
						? t("skippedNotice")
						: ids.length === 1
							? t("queuedNotice", ids[0])
							: t("batchNotice", result.value.queued),
				);
		},
		[requests.overlap, write, t],
	);

	const refresh = useCallback(() => {
		if (write === undefined) return;
		setBusy({ kind: "refresh" });
		void action.run((ctx) => write.refresh(ctx)).finally(() => setBusy(undefined));
	}, [action, write]);

	const queueAll = useCallback(() => {
		if (write === undefined) return;
		setBusy({ kind: "reviewAll" });
		void action.run((ctx) => write.reviewAll({ type: "all" }, ctx)).finally(() => setBusy(undefined));
	}, [action, write]);

	const queueSelected = useCallback(
		(items: string[]) => {
			if (write === undefined || items.length === 0) return;
			setBusy({ kind: "queueSelected" });
			void requestReview(items).finally(() => setBusy(undefined));
		},
		[requestReview, write],
	);

	const ignoreSelected = useCallback(
		(items: string[], ignored: boolean) => {
			if (write === undefined || items.length === 0) return;
			setBusy({ kind: "ignoreSelected" });
			void action.run((ctx) => write.ignoreMany({ items, ignored }, ctx)).finally(() => setBusy(undefined));
		},
		[action, write],
	);

	const queueAction = useCallback(
		(item: string, actionKind: ActionKind, options?: RetryOptions) => {
			if (write === undefined) return;
			setBusy({ kind: "queueAction", item, actionKind });
			void requests
				.overlap((ctx) => write.queueAction({ item, action: actionKind, ...options }, ctx))
				.then((result) => {
					if (result.kind === "done")
						setNotice(
							actionKind === "work"
								? t("workNotice", item)
								: `${item} · ${t("actionQueued", t(ACTION_LABEL[actionKind]))}`,
						);
					setBusy(undefined);
				});
		},
		[requests.overlap, write, t],
	);
	const queueActions = useCallback(
		(item: string, actions: ActionKind[]) => {
			if (write === undefined || actions.length === 0) return;
			setBusy({ kind: "queueActions", item });
			void requests.overlap((ctx) => write.queueActions({ item, actions }, ctx)).finally(() => setBusy(undefined));
		},
		[requests.overlap, write],
	);

	const cancelAction = useCallback(
		(item: string, actionKind?: ActionKind) => {
			if (write === undefined) return;
			setBusy({ kind: "cancelAction", item, ...(actionKind === undefined ? {} : { actionKind }) });
			void action
				.run((ctx) =>
					write.cancelAction({ item, ...(actionKind === undefined ? {} : { action: actionKind }) }, ctx),
				)
				.finally(() => setBusy(undefined));
		},
		[action, write],
	);

	const startReview = useCallback(
		(item: string) => {
			setBusy({ kind: "review", item });
			void requestReview([item]).finally(() => setBusy(undefined));
		},
		[requestReview],
	);
	const startWork = useCallback(
		(item: string) => {
			if (!write) return;
			setBusy({ kind: "work", item });
			void requests
				.overlap((ctx) => write.queueAction({ item, action: "work", planOnly: true }, ctx))
				.then((result) => {
					if (result.kind === "done") setNotice(t("planNotice", item));
					setBusy(undefined);
				});
		},
		[requests.overlap, write, t],
	);
	const setIgnored = useCallback(
		(item: string, ignored: boolean) => {
			if (write === undefined) return;
			setBusy({ kind: "ignore", item });
			void action.run((ctx) => write.ignore({ item, ignored }, ctx)).finally(() => setBusy(undefined));
		},
		[action, write],
	);

	const saveSettings = useCallback(
		(change: Partial<PipelineSettings>) => {
			if (write === undefined) return;
			setBusy({ kind: "save" });
			void action.run((ctx) => write.configure(change, ctx)).finally(() => setBusy(undefined));
		},
		[action, write],
	);

	// The times under the list move on while it is open.
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 60_000);
		return () => clearInterval(timer);
	}, []);

	return (
		<PipelineBoard
			cycleControls={
				cycles
					? {
							bundle: (repo) => {
								void action.run((ctx) => cycles.addReviewSet({ repo }, ctx));
							},
							save: (config) => {
								void action.run((ctx) => cycles.setCycle(config, ctx));
							},
							run: (key) => {
								void action.run((ctx) => cycles.runCycle(key, ctx));
							},
							resolve: (args) => {
								void action.run((ctx) => cycles.resolveFinding(args, ctx));
							},
						}
					: undefined
			}
			onAutoPost={
				cycles
					? (repo, enabled) => {
							void requests.overlap((ctx) => cycles.setAutoPost({ repo, enabled }, ctx));
						}
					: undefined
			}
			notice={notice}
			actionError={requests.error ?? action.error}
			busy={busy}
			now={now}
			onIgnore={write === undefined ? undefined : setIgnored}
			onCancelAction={write === undefined ? undefined : cancelAction}
			onIgnoreSelected={write === undefined ? undefined : ignoreSelected}
			onOpenSession={(session) => openWorkspace(links, session)}
			onQueueAction={write === undefined ? undefined : queueAction}
			onQueueActions={write === undefined ? undefined : queueActions}
			onQueueAll={write === undefined ? undefined : queueAll}
			onQueueSelected={write === undefined ? undefined : queueSelected}
			onRefresh={write === undefined ? undefined : refresh}
			onReview={write === undefined ? undefined : startReview}
			onSave={write === undefined ? undefined : saveSettings}
			onStartWork={write === undefined ? undefined : startWork}
			onToggleSettings={write === undefined ? undefined : () => setSettingsOpen((open) => !open)}
			pending={action.pending || requests.pending}
			settingsOpen={settingsOpen}
			snapshot={snapshot}
		/>
	);
}

/** The board's props: a component test draws it with a snapshot of its own. */
export type PipelineBoardProps = {
	readonly onAutoPost?: ((repo: string, enabled: boolean) => void) | undefined;
	readonly notice?: string;
	readonly cycleControls?: CycleControls | undefined;
	readonly snapshot: PipelineSnapshot;
	readonly pending: boolean;
	readonly actionError: string | undefined;
	readonly onRefresh: (() => void) | undefined;
	readonly onQueueAll: (() => void) | undefined;
	readonly onQueueSelected?: ((items: string[]) => void) | undefined;
	readonly onReview: ((item: string) => void) | undefined;
	readonly onStartWork: ((item: string) => void) | undefined;
	readonly onIgnore: ((item: string, ignored: boolean) => void) | undefined;
	readonly onIgnoreSelected?: ((items: string[], ignored: boolean) => void) | undefined;
	readonly onOpenSession?: ((session: SessionId) => void) | undefined;
	readonly onQueueAction?: ((item: string, action: ActionKind, options?: RetryOptions) => void) | undefined;
	readonly onQueueActions?: ((item: string, actions: ActionKind[]) => void) | undefined;
	readonly onCancelAction?: ((item: string, actionKind?: ActionKind) => void) | undefined;
	readonly onSave: ((change: Partial<PipelineSettings>) => void) | undefined;
	readonly onToggleSettings: (() => void) | undefined;
	readonly settingsOpen?: boolean;
	readonly busy?: Busy | undefined;
	readonly now?: number;
};

/** The pipeline's board: head, settings, filters and the items with their actions and reports. */
function lane(item: WorkItem) {
	switch (decision(item)) {
		case "resolve":
		case "implement":
			return "readyGroup";
		case "respond":
			return "discussGroup";
		case "recheck":
			return "checkGroup";
		case "report":
			return "feedbackGroup";
		case "blocked":
			return "blockedGroup";
		case "landingCheck":
			return "landingGroup";
	}
}
export function PipelineBoard({
	onAutoPost,
	cycleControls,
	snapshot,
	pending,
	notice,
	actionError,
	onRefresh,
	onQueueAll,
	onReview,
	onStartWork,
	onIgnore,
	onIgnoreSelected,
	onOpenSession,
	onQueueAction,
	onQueueActions,
	onCancelAction,
	onQueueSelected,
	onSave,
	onToggleSettings,
	settingsOpen = false,
	busy,
	now = Date.now(),
}: PipelineBoardProps) {
	const { t } = useMessages(messages);
	const boardRef = useRef<HTMLDivElement>(null);
	const [view, setView] = useState<BoardView>("inbox");
	const [repo, setRepo] = useState("");
	const [postRepo, setPostRepo] = useState("");
	const [focus, setFocus] = useState("");
	const [limit, setLimit] = useState(40);
	const [filter, setFilter] = useState<Filter>("all");
	const [statusFilter, setStatusFilter] = useState<ItemStatus | "all" | "attention">("all");
	const [query, setQuery] = useState("");
	const [showIgnored, setShowIgnored] = useState(false);
	const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
	const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());

	const { items, fetchedAt, login, settings, error: snapshotError } = snapshot;
	const error = actionError ?? (snapshotError === "" ? undefined : snapshotError);
	const { reviewingNow, queuedNow, queueOrder, actioningNow, ignoredCount } = useMemo(() => {
		const reviewingNow = items
			.filter((item) => item.status === "reviewing")
			.sort((a, b) => b.updatedAt - a.updatedAt);
		const queuedNow = reviewQueue(items, settings);
		const queueOrder = new Map(queuedNow.map((item, index) => [item.id, index + 1]));
		const actioningNow = items
			.flatMap((item) => {
				const action = item.actions.find((a) => a.status === "running") ?? runnableStep(item);
				return action ? [{ item, action }] : [];
			})
			.sort(
				(a, b) =>
					Number(b.action.status === "running") - Number(a.action.status === "running") ||
					a.action.queuedAt - b.action.queuedAt,
			)
			.map((entry) => entry.item);
		return {
			reviewingNow,
			queuedNow,
			queueOrder,
			actioningNow,
			ignoredCount: items.filter((item) => item.status === "ignored").length,
		};
	}, [items, settings]);
	const scheduled = activeCycle(snapshot);

	const alertCount = alerts(snapshot).length;
	const inFlight = useMemo(
		() => [...new Set([...reviewingNow, ...actioningNow, ...queuedNow])],
		[reviewingNow, actioningNow, queuedNow],
	);
	const decisions = useMemo(() => inbox(items), [items]);
	const repositories = useMemo(() => [...new Set(items.map((item) => item.repo))].sort(), [items]);
	const needle = query.trim().toLowerCase();
	const inScope = useMemo(
		() =>
			(view === "inbox" ? decisions : view === "inFlight" ? inFlight : items).filter(
				(item) =>
					(!repo || item.repo === repo) &&
					(!focus || focus === lane(item)) &&
					(showIgnored || item.status !== "ignored") &&
					(!needle || `${item.repo}#${item.number} ${item.title} @${item.author}`.toLowerCase().includes(needle)),
			),
		[items, inFlight, decisions, view, repo, showIgnored, needle, focus],
	);
	const attention = (item: WorkItem) => item.status === "failed" || item.actions.some(stalled);
	const attentionCount = inScope.filter(attention).length;
	const byType = filter === "all" ? inScope : inScope.filter((item) => item.type === filter);
	const matching =
		statusFilter === "all"
			? byType
			: statusFilter === "attention"
				? byType.filter(attention)
				: byType.filter((item) => item.status === statusFilter);
	const shown = matching.slice(0, limit);
	const countOf = (value: Filter) =>
		value === "all" ? inScope.length : inScope.filter((item) => item.type === value).length;
	const changed = shown
		.filter(
			(i) =>
				decision(i) === "recheck" &&
				i.type === "pr" &&
				i.headSha &&
				i.reviewedSha &&
				i.headSha !== i.reviewedSha &&
				!policyBlock(settings, i.repo, "review"),
		)
		.slice(0, 500);
	const allShownSelected = shown.length > 0 && shown.every((item) => selected.has(item.id));
	const selectedItems = shown.filter((item) => selected.has(item.id));
	const allSelectedIgnored = selectedItems.length > 0 && selectedItems.every((item) => item.status === "ignored");

	const toggleSelected = useCallback((id: string, checked: boolean) => {
		setSelected((current) => {
			const next = new Set(current);
			if (checked) next.add(id);
			else next.delete(id);
			return next;
		});
	}, []);

	const toggleAllShown = () => {
		setSelected((current) => {
			const next = new Set(current);
			if (allShownSelected) for (const item of shown) next.delete(item.id);
			else for (const item of shown) next.add(item.id);
			return next;
		});
	};

	const queueSelected = () => {
		if (onQueueSelected === undefined || selectedItems.length === 0) return;
		const ids = selectedItems.map((item) => item.id);
		setSelected(new Set());
		onQueueSelected(ids);
	};

	const ignoreSelected = () => {
		if (onIgnoreSelected === undefined || selectedItems.length === 0) return;
		const ids = selectedItems.map((item) => item.id);
		setSelected(new Set());
		onIgnoreSelected(ids, !allSelectedIgnored);
	};

	const ago = (at: number): string => {
		const minutes = Math.floor(Math.max(0, now - at) / 60_000);
		if (minutes < 1) return t("agoJustNow");
		if (minutes < 60) return t("agoMinutes", minutes);
		const hours = Math.floor(minutes / 60);
		if (hours < 24) return t("agoHours", hours);
		const days = Math.floor(hours / 24);
		if (days < 30) return t("agoDays", days);
		const months = Math.floor(days / 30);
		if (months < 12) return t("agoMonths", months);
		return t("agoYears", Math.floor(months / 12));
	};

	const toggleExpanded = useCallback((id: string) => {
		setExpanded((current) => {
			const next = new Set(current);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
	}, []);

	const filters: readonly { value: Filter; label: string }[] = [
		{ value: "all", label: t("filterAll") },
		{ value: "pr", label: t("filterPrs") },
		{ value: "issue", label: t("filterIssues") },
	];
	const go = (next: BoardView) => {
		if (settingsOpen) onToggleSettings?.();
		setView(next);
		setFilter("all");
		setStatusFilter("all");
		setSelected(new Set());
		setQuery("");
		setRepo("");
		setFocus("");
		setLimit(40);
		setShowIgnored(false);
	};
	useEffect(() => {
		const container = boardRef.current;
		if (!container || settingsOpen || (view !== "workList" && view !== "inFlight" && view !== "inbox")) return;
		const onKey = (event: KeyboardEvent) => {
			const target = event.target;
			if (
				event.defaultPrevented ||
				event.altKey ||
				event.metaKey ||
				event.ctrlKey ||
				event.isComposing ||
				!(target instanceof HTMLElement) ||
				target.isContentEditable ||
				target.closest("textarea,select,input")
			)
				return;
			if (event.key === "/") {
				event.preventDefault();
				container.querySelector<HTMLInputElement>("[data-sdlc-search]")?.focus();
				return;
			}
			const button = target.closest<HTMLButtonElement>("[data-sdlc-details]");
			if (!button) return;
			const id = button.dataset.sdlcDetails;
			if (!id) return;
			if (event.key === "j" || event.key === "k") {
				const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>("[data-sdlc-details]"));
				buttons[buttons.indexOf(button) + (event.key === "k" ? -1 : 1)]?.focus();
			} else if (event.key === "x" && !event.repeat && onQueueSelected) toggleSelected(id, !selected.has(id));
			else if (event.key === "Escape" && expanded.has(id)) toggleExpanded(id);
			else return;
			event.preventDefault();
			event.stopPropagation();
		};
		container.addEventListener("keydown", onKey);
		return () => container.removeEventListener("keydown", onKey);
	}, [expanded, view, settingsOpen, onQueueSelected, selected, toggleSelected, toggleExpanded]);
	const scopeText = settings.scope.trim() === "" ? t("watchingAll") : t("scopeShown", settings.scope.trim());

	return (
		<div ref={boardRef} className={styles.sdlc} data-sdlc="">
			<header className={styles.head}>
				<div className={styles.headIcon} aria-hidden="true">
					<StepsIcon />
				</div>
				<div className={styles.headText}>
					<h2 className={styles.title}>{t("view")}</h2>
					<Text render={<span />} className={styles.status} data-sdlc-status={fetchedAt}>
						{login === "" ? "" : `${t("account", login)} · `}
						{scopeText} · {fetchedAt === 0 ? t("notChecked") : t("updated", ago(fetchedAt))}
					</Text>
				</div>
				<div className={styles.headActions}>
					{onRefresh !== undefined && (
						<Button
							data-sdlc-refresh=""
							density="compact"
							iconStart={<RefreshIcon />}
							pending={pending && busy?.kind === "refresh"}
							onClick={onRefresh}
						>
							{pending && busy?.kind === "refresh" ? t("refreshing") : t("refresh")}
						</Button>
					)}
					{view === "workList" && !settingsOpen && onQueueAll !== undefined && (
						<Button
							data-sdlc-review-all=""
							density="compact"
							hierarchy="secondary"
							pending={pending && busy?.kind === "reviewAll"}
							onClick={onQueueAll}
						>
							{pending && busy?.kind === "reviewAll" ? t("queuing") : t("reviewAll")}
						</Button>
					)}
					{onToggleSettings !== undefined && (
						<Button
							data-sdlc-settings-open=""
							aria-expanded={settingsOpen}
							type="button"
							density="compact"
							hierarchy="tertiary"
							iconStart={<SettingsIcon />}
							onClick={onToggleSettings}
						>
							{settingsOpen ? t("closeSettings") : t("settings")}
						</Button>
					)}
				</div>
			</header>
			{error !== undefined && <ErrorLine text={error} />}
			<output className={styles.status}>{notice}</output>
			<nav className={styles.views} aria-label={t("views")}>
				{views.map((key) => {
					const count =
						key === "inFlight"
							? inFlight.length
							: key === "inbox"
								? decisions.length + alertCount
								: key === "workList"
									? items.length - ignoredCount
									: key === "activity"
										? Number(!!scheduled) +
											reviewingNow.length +
											actioningNow.filter((i) => i.actions.some((a) => a.status === "running")).length
										: undefined;
					return (
						<button
							key={key}
							type="button"
							aria-pressed={!settingsOpen && key === view}
							data-sdlc-view={key}
							onClick={() => go(key)}
						>
							{t(key)}
							{count !== undefined && <span>{count}</span>}
						</button>
					);
				})}
			</nav>
			{settingsOpen && onSave ? (
				<>
					<h3 className={styles.title}>{t("settings")}</h3>
					<SettingsPanel onSave={onSave} pending={pending && busy?.kind === "save"} settings={settings} />
					{onAutoPost && (
						<section className={ui.stack}>
							<h3>{t("postTitle")}</h3>
							<p>{t("postHelp")}</p>
							<div className={ui.controls}>
								<select
									aria-label={t("chooseRepo")}
									value={postRepo}
									onChange={(e) => setPostRepo(e.target.value)}
								>
									<option value="">{t("chooseRepo")}</option>
									{repositories
										.filter(
											(r) =>
												!snapshot.autoPostRepos?.includes(r.toLowerCase()) &&
												!policyBlock(settings, r, "publish"),
										)
										.map((r) => (
											<option key={r}>{r}</option>
										))}
								</select>
								{postRepo && (
									<Button
										density="compact"
										disabled={pending}
										onClick={() => {
											onAutoPost(postRepo, true);
											setPostRepo("");
										}}
									>
										{t("postEnable", postRepo)}
									</Button>
								)}
								{snapshot.autoPostRepos?.map((r) => (
									<Button
										key={r}
										density="compact"
										hierarchy="secondary"
										disabled={pending}
										onClick={() => onAutoPost(r, false)}
									>
										{t("postDisable", r)}
									</Button>
								))}
							</div>
						</section>
					)}
					<PolicyPanel settings={settings} pending={pending && busy?.kind === "save"} onSave={onSave} />
					<Button hierarchy="secondary" onClick={() => go("agentsView")}>
						{t("agentModels")}
					</Button>
				</>
			) : view === "recurring" ? (
				<CyclesPanel
					snapshot={snapshot}
					controls={cycleControls}
					pending={pending}
					open={onOpenSession}
					repos={repositories}
				/>
			) : view === "agentsView" ? (
				<AgentModelsPanel />
			) : view === "missions" ? (
				<MissionPanel />
			) : view === "insights" ? (
				<Insights snapshot={snapshot} />
			) : view === "activity" ? (
				<>
					{
						<WorkflowMap
							scheduled={scheduled}
							settings={settings}
							actioningNow={actioningNow}
							now={now}
							onFilterStatus={(status) => {
								go("workList");
								setStatusFilter(status);
							}}
							queuedNow={queuedNow}
							reviewingNow={reviewingNow}
						/>
					}
					<ActivityLog snapshot={snapshot} onOpenSession={onOpenSession} />
				</>
			) : (
				<>
					<div className={ui.controls} data-sdlc-live="">
						<span className={styles.status}>
							{t("liveQueue", reviewingNow.length + Number(!!scheduled), queuedNow.length, actioningNow.length)}
						</span>
						{settings.maxReviews === 0 && <strong>{t("reviewsPaused")}</strong>}
						{!settings.autoReview &&
							items.some((i) => i.status === "new" && i.reviewRequestedAt === undefined) && (
								<span>{t("autoPaused")}</span>
							)}
						{changed.length > 1 && onQueueSelected && (
							<Button
								density="compact"
								hierarchy="secondary"
								data-sdlc-changed=""
								onClick={() => onQueueSelected(changed.map((i) => i.id))}
							>
								{t("batchChanged", changed.length)}
							</Button>
						)}
					</div>
					{view === "inbox" && (
						<AgentInbox snapshot={snapshot} controls={cycleControls} pending={pending} open={onOpenSession} />
					)}
					{view === "workList" && (inScope.length > 0 || statusFilter !== "all") && (
						<div className={styles.stats} data-sdlc-stats="">
							{(attentionCount > 0 || statusFilter === "attention") && (
								<button
									type="button"
									className={styles.stat}
									data-sdlc-stat="attention"
									data-tone="negative"
									data-active={statusFilter === "attention" ? "" : undefined}
									aria-pressed={statusFilter === "attention"}
									onClick={() => setStatusFilter(statusFilter === "attention" ? "all" : "attention")}
								>
									<span className={styles.statDot} aria-hidden="true" />
									<strong>{attentionCount}</strong>
									{t("attention")}
								</button>
							)}
							{STATUS_STATS.map((status) => {
								const count = inScope.filter((item) => item.status === status).length;
								if (count === 0 && statusFilter !== status) return null;
								const active = statusFilter === status;
								return (
									<button
										aria-pressed={active}
										className={styles.stat}
										data-active={active ? "" : undefined}
										data-sdlc-stat={status}
										data-tone={STATUS_SEMANTIC[status]}
										key={status}
										onClick={() => setStatusFilter((current) => (current === status ? "all" : status))}
										type="button"
									>
										<span className={styles.statDot} aria-hidden="true" />
										<strong>{count}</strong>
										<span>{t(STATUS_LABEL[status])}</span>
									</button>
								);
							})}
						</div>
					)}
					<div className={styles.filters}>
						<input
							type="search"
							className={styles.search}
							data-sdlc-search=""
							aria-label={t("searchWork")}
							placeholder={t("searchWork")}
							value={query}
							onChange={(event) => setQuery(event.target.value)}
						/>
						{view === "inbox" && (
							<select
								aria-label={t("focusLabel")}
								className={styles.repoFilter}
								value={focus}
								onChange={(e) => setFocus(e.target.value)}
							>
								<option value="">{t("allDecisions")}</option>
								{(
									[
										"readyGroup",
										"discussGroup",
										"feedbackGroup",
										"checkGroup",
										"blockedGroup",
										"landingGroup",
									] as const
								).map((key) => {
									const count = decisions.filter((i) => lane(i) === key).length;
									return count || focus === key ? (
										<option value={key} key={key}>
											{t(key)} ({count})
										</option>
									) : null;
								})}
							</select>
						)}
						{repositories.length > 1 && (
							<select
								aria-label={t("allRepos")}
								className={styles.repoFilter}
								value={repo}
								onChange={(e) => setRepo(e.target.value)}
							>
								<option value="">{t("allRepos")}</option>
								{repositories.map((name) => (
									<option key={name}>{name}</option>
								))}
							</select>
						)}
						{filters.map(({ value, label }) => {
							const active = filter === value;
							return (
								<Chip.Root
									key={value}
									data-sdlc-filter={value}
									density="compact"
									variant={active ? "soft" : "outline"}
									render={<button aria-pressed={active} onClick={() => setFilter(value)} type="button" />}
								>
									<Chip.Label>{label}</Chip.Label>
									<span className={styles.count} data-sdlc-count={value}>
										{countOf(value)}
									</span>
								</Chip.Root>
							);
						})}
						{view === "workList" && (
							<label className={styles.toggle} data-sdlc-show-ignored="">
								<input
									checked={showIgnored}
									onChange={(event) => setShowIgnored(event.target.checked)}
									type="checkbox"
								/>
								<span>
									{t("showIgnored")}
									{ignoredCount > 0 ? ` (${ignoredCount})` : ""}
								</span>
							</label>
						)}
						{onQueueSelected && (
							<label className={styles.selectAll} data-sdlc-select-all="">
								<input
									checked={allShownSelected}
									disabled={shown.length === 0}
									onChange={toggleAllShown}
									type="checkbox"
								/>
								<span>{t("selectAllShown")}</span>
							</label>
						)}
					</div>
					{selectedItems.length > 0 && (
						<div className={styles.selectionBar} data-sdlc-selection="">
							<span className={styles.selectionCount}>{t("selectedCount", selectedItems.length)}</span>
							{onQueueSelected !== undefined && (
								<Button
									data-sdlc-queue-selected=""
									density="compact"
									hierarchy="primary"
									pending={pending && busy?.kind === "queueSelected"}
									onClick={queueSelected}
								>
									{pending && busy?.kind === "queueSelected" ? t("queueingSelected") : t("queueSelected")}
								</Button>
							)}
							{onIgnoreSelected !== undefined && (
								<Button
									data-sdlc-ignore-selected=""
									density="compact"
									hierarchy="secondary"
									pending={pending && busy?.kind === "ignoreSelected"}
									onClick={ignoreSelected}
								>
									{allSelectedIgnored ? t("restoreSelected") : t("ignoreSelected")}
								</Button>
							)}
							<Button
								data-sdlc-clear-selection=""
								density="compact"
								hierarchy="tertiary"
								onClick={() => setSelected(new Set())}
							>
								{t("clearSelection")}
							</Button>
						</div>
					)}
					{shown.length === 0 ? (
						<div className={styles.empty} data-sdlc-empty="">
							{view === "inFlight" && !inFlight.length
								? t("queueClear")
								: items.length === 0
									? t("empty")
									: view === "inbox" && !decisions.length && !alertCount
										? t("nothingPending")
										: t("emptyFilter")}
							{items.length > 0 && (
								<Button
									density="compact"
									hierarchy="secondary"
									onClick={() => {
										setQuery("");
										setFilter("all");
										setStatusFilter("all");
										go("workList");
										setShowIgnored(true);
									}}
								>
									{t("resetFilters")}
								</Button>
							)}
						</div>
					) : (
						<ul className={styles.list} data-sdlc-list="">
							{shown.map((item) => (
								<ItemRow
									compact={view === "inbox"}
									settings={settings}
									busy={busy}
									expanded={expanded.has(item.id)}
									item={item}
									key={item.id}
									now={now}
									onIgnore={onIgnore}
									onCancelAction={onCancelAction}
									onOpenSession={onOpenSession}
									onQueueAction={onQueueAction}
									onQueueActions={onQueueActions}
									onReview={onReview}
									onSelect={onQueueSelected === undefined ? undefined : toggleSelected}
									onStartWork={onStartWork}
									onToggleExpanded={toggleExpanded}
									pending={pending}
									queuePosition={queueOrder.get(item.id)}
									selected={selected.has(item.id)}
								/>
							))}
						</ul>
					)}
					{matching.length > shown.length && (
						<Button hierarchy="secondary" onClick={() => setLimit((n) => n + 40)}>
							{t("showMore", Math.min(40, matching.length - shown.length))}
						</Button>
					)}
					<small className={styles.shortcutHint}>{t("shortcuts")}</small>
				</>
			)}
		</div>
	);
}

/** One item's row and, when expanded, its review report. */
const ItemRow = memo(function ItemRow({
	settings,
	compact,
	item,
	expanded,
	onToggleExpanded,
	onReview,
	onStartWork,
	onIgnore,
	onCancelAction,
	onOpenSession,
	onQueueAction,
	onQueueActions,
	onSelect,
	queuePosition,
	selected = false,
	busy,
	pending,
	now,
}: {
	readonly settings: PipelineSettings;
	readonly compact: boolean;
	readonly item: WorkItem;
	readonly expanded: boolean;
	readonly onToggleExpanded: (id: string) => void;
	readonly onReview: ((item: string) => void) | undefined;
	readonly onStartWork: ((item: string) => void) | undefined;
	readonly onIgnore: ((item: string, ignored: boolean) => void) | undefined;
	readonly onCancelAction?: ((item: string) => void) | undefined;
	readonly onOpenSession?: ((session: SessionId) => void) | undefined;
	readonly onQueueAction?: ((item: string, action: ActionKind, options?: RetryOptions) => void) | undefined;
	readonly onQueueActions?: ((item: string, actions: ActionKind[]) => void) | undefined;
	readonly onSelect?: ((id: string, checked: boolean) => void) | undefined;
	readonly queuePosition?: number | undefined;
	readonly selected?: boolean;
	readonly busy: Busy | undefined;
	readonly pending: boolean;
	readonly now: number;
}) {
	const { t } = useMessages(messages);
	const review = item.review;
	const priorReport = item.status !== "reviewed" || item.stale || (item.headSha && item.headSha !== item.reviewedSha);
	const topFinding = priorReport
		? undefined
		: review?.findings.reduce<ReviewFinding | undefined>(
				(best, finding) =>
					!best || SEVERITY_ORDER.indexOf(finding.severity) < SEVERITY_ORDER.indexOf(best.severity)
						? finding
						: best,
				undefined,
			);
	const retry = item.actions.find(stalled);
	const target = fixTarget(item);
	const reason = decision(item);
	const quick = retry?.planOnly
		? undefined
		: (retry?.kind ??
			(reason === "resolve"
				? "fix"
				: reason === "implement"
					? "work"
					: reason === "report"
						? "publish"
						: undefined));
	const nextQueueable =
		quick &&
		quick !== "land" &&
		!actionBlock(item, quick, settings) &&
		!item.actions.some((a) => a.kind === quick && !stalled(a) && !(a.planOnly && a.status === "done"))
			? quick
			: undefined;
	const secondary = expanded;
	const directIssue =
		onQueueAction &&
		item.type === "issue" &&
		nextQueueable !== "work" &&
		!pendingSteps(item) &&
		!retry &&
		!item.stale &&
		!item.replyFrom &&
		!actionBlock(item, "work", settings) &&
		!item.actions.some((a) => a.kind === "work" && a.status === "done" && !a.planOnly) &&
		(item.status === "backlog" || item.review?.verdict === "consider");
	const active = item.actions.find((a) => a.status === "running") ?? runnableStep(item);
	const posted = item.actions.some((a) => a.kind === "publish" && a.status === "done");
	const canPost =
		!!onQueueAction &&
		!posted &&
		!pendingSteps(item) &&
		!retry &&
		!actionBlock(item, "publish", settings) &&
		reason !== "recheck" &&
		reason !== "respond";
	const finished = item.actions.find((a) => a.kind === "work" && a.status === "done" && !a.planOnly);
	const state =
		item.status === "ignored"
			? t("statusIgnored")
			: active
				? t(
						active.status === "running" ? "actionRunning" : "actionQueued",
						t(active.planOnly ? "startWork" : ACTION_LABEL[active.kind]),
					)
				: reason
					? t(reason)
					: finished
						? t("implemented")
						: posted
							? t("posted")
							: t(STATUS_LABEL[item.status]);
	const agentSession = item.actions.find((a) => a.status === "running")?.session ?? item.session;
	const change =
		target === "waiting"
			? t("waitForHead")
			: target === "verify"
				? t("confirmedFix", item.headSha?.slice(0, 7) ?? "")
				: item.status !== "reviewed"
					? undefined
					: item.type === "issue"
						? item.stale
							? item.replyFrom
								? t("replyBy", item.replyFrom)
								: t("issueUpdate")
							: undefined
						: item.headSha && item.reviewedSha && item.headSha !== item.reviewedSha
							? t("changedHead", item.reviewedSha.slice(0, 7), item.headSha.slice(0, 7))
							: item.actions.some((a) => a.kind === "fix" && a.status === "done")
								? t("fixedReview")
								: item.headSha && !item.reviewedSha
									? t("unverifiedHead")
									: item.stale
										? t("unknownRevision")
										: undefined;
	const reviewing = item.status === "reviewing";
	const ignored = item.status === "ignored";

	const ago = (at: number): string => {
		const minutes = Math.floor(Math.max(0, now - at) / 60_000);
		if (minutes < 1) return t("agoJustNow");
		if (minutes < 60) return t("agoMinutes", minutes);
		const hours = Math.floor(minutes / 60);
		if (hours < 24) return t("agoHours", hours);
		const days = Math.floor(hours / 24);
		if (days < 30) return t("agoDays", days);
		const months = Math.floor(days / 30);
		if (months < 12) return t("agoMonths", months);
		return t("agoYears", Math.floor(months / 12));
	};
	const reviewingBusy = pending && busy?.kind === "review" && busy.item === item.id;
	const workBusy = pending && busy?.kind === "work" && busy.item === item.id;
	const ignoreBusy = pending && busy?.kind === "ignore" && busy.item === item.id;

	return (
		<li
			className={styles.row}
			data-compact={compact ? "" : undefined}
			data-sdlc-item={item.id}
			data-sdlc-state={item.status}
		>
			<div className={styles.item}>
				<div className={styles.itemTop}>
					{onSelect !== undefined && (
						<label className={styles.selectBox}>
							<input
								aria-label={t("selectItem", item.title)}
								checked={selected}
								data-sdlc-select={item.id}
								onChange={(event) => onSelect(item.id, event.target.checked)}
								type="checkbox"
							/>
						</label>
					)}
					<button
						aria-expanded={expanded}
						className={styles.main}
						data-sdlc-details={item.id}
						onClick={() => onToggleExpanded(item.id)}
						type="button"
					>
						<span className={styles.type} data-type={item.type}>
							{item.type === "pr" ? t("pr") : t("issue")}
						</span>
						<span className={styles.body}>
							<span className={styles.itemTitle}>{item.title}</span>
							<span className={styles.meta}>
								<span className={styles.repo}>
									{item.repo}#{item.number}
								</span>
								{item.author === "" ? null : <span>{item.author}</span>}
								<span>{ago(item.updatedAt)}</span>
								{item.draft === true ? <span className={styles.draft}>{t("draft")}</span> : null}
								{item.bot ? <span className={styles.draft}>{t("bot")}</span> : null}
								{change && <span className={styles.stale}>{change}</span>}
							</span>
							<span className={ui.stage} data-reason={reason} data-sdlc-status-chip={item.status}>
								{state}
								{queuePosition !== undefined && (
									<span data-sdlc-queue-position={queuePosition}> · {t("queuePosition", queuePosition)}</span>
								)}
								{review &&
									!priorReport &&
									!active &&
									!finished &&
									reason !== "resolve" &&
									reason !== "implement" && <span> · {t(VERDICT_LABEL[review.verdict])}</span>}
								{review && (
									<span data-sdlc-comments={review.findings.length}>
										{" "}
										· {t("reviewTotal", review.reviewers.length, review.findings.length)}
									</span>
								)}
								{posted && reason && <span> · {t("posted")}</span>}
							</span>
							{retry?.summary || item.error ? (
								<span className={styles.failurePreview}>
									{(retry && retryBlock(item, retry.kind)) || retry?.summary || item.error}
								</span>
							) : (
								topFinding !== undefined &&
								review !== undefined && (
									<span className={styles.commentPreview} data-sdlc-comment-preview={review.findings.length}>
										{t(SEVERITY_LABEL[topFinding.severity])} · {topFinding.title}
										{review.findings.length > 1 ? ` · +${review.findings.length - 1} more` : ""}
									</span>
								)
							)}
						</span>
						<span className={styles.chevron} aria-hidden="true">
							{expanded ? "▾" : "▸"}
						</span>
					</button>
					<a
						aria-label={`${t("open")} ${item.repo}#${item.number}`}
						className={styles.open}
						href={item.url}
						rel="noopener noreferrer"
						target="_blank"
						title={t("open")}
					>
						<OpenInNewIcon />
					</a>
				</div>
				<div className={styles.actions}>
					{item.replyFrom && !ignored && item.status === "reviewed" && (
						<a className={ui.reply} href={item.replyUrl ?? item.url} target="_blank" rel="noopener noreferrer">
							{t("openReply")}
						</a>
					)}
					{directIssue && (
						<Button
							density="compact"
							data-sdlc-direct=""
							title={t("actionWorkHint")}
							hierarchy="secondary"
							onClick={() => onQueueAction?.(item.id, "work")}
						>
							{t("actionWork")}
						</Button>
					)}
					{canPost && nextQueueable !== "publish" && (
						<Button
							data-sdlc-post=""
							density="compact"
							hierarchy="tertiary"
							title={t("actionPublishHint")}
							onClick={() => onQueueAction?.(item.id, "publish")}
						>
							{t("actionPublish")}
						</Button>
					)}
					{reason === "landingCheck" && !expanded && (
						<Button hierarchy="secondary" density="compact" onClick={() => onToggleExpanded(item.id)}>
							{t("landingCheck")}
						</Button>
					)}
					{onQueueAction !== undefined && nextQueueable !== undefined && !ignored && (
						<Button
							data-sdlc-quick-action={nextQueueable}
							density="compact"
							hierarchy="secondary"
							pending={
								pending &&
								busy?.kind === "queueAction" &&
								busy.item === item.id &&
								busy.actionKind === nextQueueable
							}
							title={t(ACTION_HINT[nextQueueable])}
							onClick={() => onQueueAction(item.id, nextQueueable)}
						>
							{pending &&
							busy?.kind === "queueAction" &&
							busy.item === item.id &&
							busy.actionKind === nextQueueable
								? t("queuing")
								: retry
									? t("retryAction", t(ACTION_LABEL[nextQueueable]))
									: t(ACTION_LABEL[nextQueueable])}
						</Button>
					)}
					{(secondary || !review || reason === "respond" || reason === "recheck" || item.status === "failed") &&
						target !== "waiting" &&
						!policyBlock(settings, item.repo, "review") &&
						onReview !== undefined &&
						!reviewing &&
						item.reviewRequestedAt === undefined &&
						!ignored &&
						!pendingSteps(item) && (
							<Button
								data-sdlc-review={item.id}
								density="compact"
								hierarchy={review === undefined ? "secondary" : "tertiary"}
								pending={reviewingBusy}
								onClick={() => onReview(item.id)}
							>
								{reviewingBusy
									? t("reviewStarting")
									: item.status === "new"
										? t("priorityReview")
										: review !== undefined
											? target
												? t("verifyFix")
												: item.type === "pr" && !item.reviewedSha
													? t("pinReview")
													: t("reReview")
											: item.type === "issue"
												? t("triage")
												: t("review")}
							</Button>
						)}
					{secondary &&
						item.type === "issue" &&
						!item.actions.some((a) => a.kind === "work" && a.status === "done") &&
						!actionBlock(item, "work", settings) &&
						!ignored &&
						!pendingSteps(item) &&
						onStartWork !== undefined && (
							<Button
								data-sdlc-work={item.id}
								title={t("planHint")}
								density="compact"
								hierarchy="secondary"
								pending={workBusy}
								onClick={() => onStartWork(item.id)}
							>
								{workBusy ? t("starting") : t("startWork")}
							</Button>
						)}
					{(secondary || active || reviewing) && onOpenSession !== undefined && agentSession !== undefined && (
						<Button
							data-sdlc-agent={item.id}
							density="compact"
							hierarchy="tertiary"
							onClick={() => onOpenSession(agentSession)}
						>
							{item.actions.some((a) => a.status === "running" && a.session)
								? t("openAgent")
								: item.status === "working"
									? t("openWorkAgent")
									: item.review !== undefined || item.status === "reviewing"
										? t("openReviewAgent")
										: t("openAgent")}
						</Button>
					)}
					{(secondary || ignored) && onIgnore !== undefined && (
						<Button
							data-sdlc-ignore={item.id}
							density="compact"
							hierarchy="tertiary"
							pending={ignoreBusy}
							onClick={() => onIgnore(item.id, !ignored)}
						>
							{ignored ? t("restore") : t("ignore")}
						</Button>
					)}
				</div>
			</div>
			{expanded && (
				<ReviewDetails
					settings={settings}
					busy={busy}
					item={item}
					now={now}
					onCancelAction={onCancelAction}
					onOpenSession={onOpenSession}
					onQueueAction={ignored || reviewing ? undefined : onQueueAction}
					onQueueActions={ignored || reviewing ? undefined : onQueueActions}
					pending={pending}
				/>
			)}
		</li>
	);
});

/** The expanded report of one item: actions and summary on the left, findings and reviewers on the right. */
function ReviewDetails({
	settings,
	item,
	now,
	onQueueAction,
	onQueueActions,
	onCancelAction,
	onOpenSession,
	busy,
	pending,
}: {
	readonly settings: PipelineSettings;
	readonly item: WorkItem;
	readonly now: number;
	readonly onQueueAction?: ((item: string, action: ActionKind, options?: RetryOptions) => void) | undefined;
	readonly onQueueActions?: ((item: string, actions: ActionKind[]) => void) | undefined;
	readonly onCancelAction?: ((item: string, actionKind?: ActionKind) => void) | undefined;
	readonly onOpenSession?: ((session: SessionId) => void) | undefined;
	readonly busy: Busy | undefined;
	readonly pending: boolean;
}) {
	const { t } = useMessages(messages);
	const review = item.review;
	const nextActions = (item.review !== undefined || item.actions.length > 0 || item.actionHistory?.length) && (
		<NextActionPanel
			settings={settings}
			busy={busy}
			item={item}
			onCancelAction={onCancelAction}
			onOpenSession={onOpenSession}
			onQueueAction={onQueueAction}
			onQueueActions={onQueueActions}
			pending={pending}
		/>
	);
	return (
		<div className={styles.details} data-sdlc-details-panel={item.id}>
			{item.error !== undefined && (
				<div className={styles.errorBlock} data-sdlc-error-block="">
					<strong>{t("reviewError")}</strong>
					<p>{item.error}</p>
				</div>
			)}
			{review === undefined ? (
				<div className={styles.detailsSingle}>
					{nextActions}
					<details className={ui.log}>
						<summary>{t("reviewMeta")}</summary>
						<WorkflowChart item={item} />
					</details>
				</div>
			) : (
				<div className={ui.review}>
					<div className={ui.stack}>
						{(item.stale || item.status !== "reviewed") && <strong>{t("priorReport")}</strong>}
						<ReviewSummaryBody now={now} review={review} />
						<details
							className={ui.log}
							open={
								item.actions.some(stalled) ||
								pendingSteps(item) ||
								ACTIONS_FOR[item.type].some((kind) => !!retryBlock(item, kind))
							}
						>
							<summary>{t("otherSteps")}</summary>
							{nextActions}
						</details>
					</div>
					<ReviewFindingsBody item={item} review={review} />
					<details className={ui.log}>
						<summary>{t("reviewMeta")}</summary>
						{(item.headSha || item.reviewedSha) && (
							<div className={styles.meta}>
								{item.reviewedSha && (
									<span>
										{t("reviewedHead")} <code>{item.reviewedSha.slice(0, 10)}</code>
									</span>
								)}
								{item.headSha && (
									<span>
										{t("currentHead")} <code>{item.headSha.slice(0, 10)}</code>
									</span>
								)}
							</div>
						)}
						{item.actionHistory?.length ? (
							<details>
								<summary>
									{t("actionHistory")} ({item.actionHistory.length})
								</summary>
								{[...item.actionHistory].reverse().map((a, i) => (
									<div key={a.attemptId ?? i} className={styles.logRow}>
										<ActionChip action={a} />
										<span>{a.summary}</span>
									</div>
								))}
							</details>
						) : null}
						<WorkflowChart item={item} />
					</details>
				</div>
			)}
		</div>
	);
}

/** The left column of a report: verdict, summary and suggested plan. */
function ReviewSummaryBody({ review, now }: { readonly review: ReviewReport; readonly now: number }) {
	const { t } = useMessages(messages);
	const minutes = Math.floor(Math.max(0, now - review.recordedAt) / 60_000);
	const when =
		minutes < 1
			? t("agoJustNow")
			: minutes < 60
				? t("agoMinutes", minutes)
				: minutes < 24 * 60
					? t("agoHours", Math.floor(minutes / 60))
					: t("agoDays", Math.floor(minutes / (24 * 60)));
	return (
		<>
			<div className={styles.reportHead}>
				<Chip.Root
					data-sdlc-verdict={review.verdict}
					density="compact"
					semantic={VERDICT_SEMANTIC[review.verdict] as never}
					variant="soft"
				>
					<Chip.Label>
						{t(VERDICT_LABEL[review.verdict])}
						{review.findings.length > 0 ? ` · ${t("commentsCount", review.findings.length)}` : ""}
					</Chip.Label>
				</Chip.Root>
				{review.fit !== undefined && (
					<Chip.Root density="compact" variant="outline">
						<Chip.Label>{t(FIT_LABEL[review.fit])}</Chip.Label>
					</Chip.Root>
				)}
				{review.effort !== undefined && (
					<Chip.Root density="compact" variant="outline">
						<Chip.Label>{t(EFFORT_LABEL[review.effort])}</Chip.Label>
					</Chip.Root>
				)}
				<span className={styles.reviewedAt}>{t("reviewedAt", when)}</span>
			</div>
			<SummaryText text={review.summary.replace(/^Reviewed head: [a-f0-9]{40}; base: [a-f0-9]{40}\r?\n/i, "")} />
			{review.plan !== undefined && review.plan.trim() !== "" && (
				<details className={ui.log}>
					<summary>{t("plan")}</summary>
					<p className={styles.prose}>{review.plan}</p>
				</details>
			)}
		</>
	);
}

function SummaryText({ text }: { text: string }) {
	const { t } = useMessages(messages);
	if (text.length <= 320) return <p className={styles.prose}>{text}</p>;
	return (
		<details className={ui.log}>
			<summary>
				<span className={ui.excerpt}>{text.slice(0, 280)}… </span>
				{t("moreSummary")}
			</summary>
			<p className={styles.prose}>{text}</p>
		</details>
	);
}
function ReviewFindingsBody({ item, review }: { item: WorkItem; review: ReviewReport }) {
	const { t } = useMessages(messages);
	const heading = useId();
	const [agent, setAgent] = useState("");
	const entries = useRef<HTMLDivElement>(null);
	const [reading, setReading] = useState(false);
	const [level, setLevel] = useState<Severity | "all">("all");
	const [query, setQuery] = useState("");
	const needle = query.trim().toLowerCase();
	const findings = useMemo(
		() =>
			[...review.findings].sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity)),
		[review],
	);
	const filtered = findings.filter(
		(f) =>
			(!agent || agent === f.reviewer) &&
			(level === "all" || level === f.severity) &&
			(!needle ||
				`${f.title} ${f.file ?? ""} ${t(ROLE_LABEL[f.reviewer])} ${f.detail} ${f.suggestion ?? ""}`
					.toLowerCase()
					.includes(needle)),
	);
	return (
		<>
			{review.reviewers.length > 0 && (
				<details className={ui.log} data-sdlc-notes="">
					<summary>
						{t("reviewers")} ({review.reviewers.length})
					</summary>
					<dl className={ui.notes}>
						{review.reviewers.map((note, index) => (
							<div key={`${note.role}-${index}`}>
								<dt>
									{t(ROLE_LABEL[note.role])}
									{note.verdict && ` · ${note.verdict}`}
								</dt>
								<dd>{note.summary}</dd>
							</div>
						))}
					</dl>
				</details>
			)}
			<section className={ui.stack} aria-labelledby={heading}>
				<div className={ui.controls}>
					<h3 id={heading}>{t("findings")}</h3>
					{findings.length > 1 && (
						<fieldset className={ui.levels} aria-label={t("filterSeverity")}>
							{(["all", ...SEVERITY_ORDER] as const).map((severity) => {
								const count =
									severity === "all"
										? findings.length
										: findings.filter((f) => f.severity === severity).length;
								return count ? (
									<button
										type="button"
										key={severity}
										data-sdlc-level={severity}
										aria-pressed={level === severity}
										onClick={() => setLevel(level === severity ? "all" : severity)}
									>
										{severity === "all" ? t("allFindings") : t(SEVERITY_LABEL[severity])} {count}
									</button>
								) : null;
							})}
						</fieldset>
					)}
					{findings.length > 1 && (
						<>
							<select aria-label={t("anyAgent")} value={agent} onChange={(e) => setAgent(e.target.value)}>
								<option value="">{t("anyAgent")}</option>
								{[...new Set(findings.map((f) => f.reviewer))].map((role) => (
									<option key={role} value={role}>
										{t(ROLE_LABEL[role])}
									</option>
								))}
							</select>
							<Button
								data-sdlc-read-all=""
								hierarchy="tertiary"
								density="compact"
								onClick={() => {
									for (const row of entries.current?.querySelectorAll<HTMLDetailsElement>(
										"details[data-sdlc-severity]",
									) ?? [])
										row.open = !reading;
									setReading(!reading);
								}}
							>
								{t(reading ? "foldAll" : "readAll")}
							</Button>
						</>
					)}
					{findings.length > 4 && (
						<input
							type="search"
							aria-label={t("filterFindings")}
							placeholder={t("filterFindings")}
							value={query}
							onChange={(e) => setQuery(e.target.value)}
						/>
					)}
				</div>
				<div ref={entries}>
					{filtered.length ? (
						filtered.map((finding) => (
							<FindingCard reading={reading} item={item} finding={finding} key={findings.indexOf(finding)} />
						))
					) : (
						<p className={styles.prose}>{t(findings.length ? "noMatching" : "noFindings")}</p>
					)}
				</div>
			</section>
		</>
	);
}

/** One finding. */
function FindingCard({ finding: f, item, reading }: { finding: ReviewFinding; item: WorkItem; reading: boolean }) {
	const { t } = useMessages(messages);
	const path = f.file ? `${f.file}${f.line === undefined ? "" : `:${f.line}`}` : "";
	return (
		<details open={reading} className={ui.entry} data-sdlc-severity={f.severity}>
			<summary>
				<span data-level={f.severity} className={ui.severity}>
					{t(SEVERITY_LABEL[f.severity])}
				</span>
				<span className={ui.topic}>
					<strong>{f.title}</strong>
					{path && <code>{path}</code>}
				</span>
				<span className={ui.reviewer}>{t(ROLE_LABEL[f.reviewer])}</span>
			</summary>
			<div className={ui.evidence}>
				<p>{f.detail}</p>
				{f.suggestion && (
					<p>
						<strong>{t("suggestedFix")}</strong> {f.suggestion}
					</p>
				)}
				<MissionFromFinding
					repo={item.repo}
					item={item.id}
					title={f.title}
					evidence={[path, f.detail, f.suggestion].filter(Boolean).join("\n")}
				/>
			</div>
		</details>
	);
}

/** The settings panel: scope, automatic review, bots and interval. */
function SettingsPanel({
	settings,
	onSave,
	pending,
}: {
	readonly settings: PipelineSettings;
	readonly onSave: (change: Partial<PipelineSettings>) => void;
	readonly pending: boolean;
}) {
	const { t } = useMessages(messages);
	const [scope, setScope] = useState(settings.scope);
	const [autoReview, setAutoReview] = useState(settings.autoReview);
	const [autoReviewBots, setAutoReviewBots] = useState(settings.autoReviewBots);
	const [intervalMinutes, setIntervalMinutes] = useState(String(settings.intervalMinutes));
	return (
		<form
			className={styles.settings}
			data-sdlc-settings=""
			onSubmit={(event) => {
				event.preventDefault();
				const interval = Number.parseInt(intervalMinutes, 10);
				onSave({
					scope,
					autoReview,
					autoReviewBots,
					intervalMinutes: Number.isFinite(interval)
						? Math.min(1_440, Math.max(1, interval))
						: settings.intervalMinutes,
				});
			}}
		>
			<label className={styles.field}>
				<span>{t("scopeLabel")}</span>
				<input
					data-sdlc-scope=""
					maxLength={400}
					onChange={(event) => setScope(event.target.value)}
					placeholder={t("scopePlaceholder")}
					type="text"
					value={scope}
				/>
			</label>
			<label className={styles.check}>
				<input
					checked={autoReview}
					data-sdlc-auto-review=""
					onChange={(event) => setAutoReview(event.target.checked)}
					type="checkbox"
				/>
				<span>{t("autoReviewLabel")}</span>
			</label>
			<label className={styles.check}>
				<input
					checked={autoReviewBots}
					data-sdlc-auto-review-bots=""
					onChange={(event) => setAutoReviewBots(event.target.checked)}
					type="checkbox"
				/>
				<span>{t("autoReviewBotsLabel")}</span>
			</label>
			<label className={styles.field}>
				<span>{t("intervalLabel")}</span>
				<input
					data-sdlc-interval=""
					max={1_440}
					min={1}
					onChange={(event) => setIntervalMinutes(event.target.value)}
					type="number"
					value={intervalMinutes}
				/>
			</label>
			<div>
				<Button data-sdlc-save="" density="compact" pending={pending} type="submit">
					{pending ? t("saving") : t("save")}
				</Button>
			</div>
		</form>
	);
}

/** The live network map at the top of the board: what is running now and what waits next. */
function WorkflowMap({
	scheduled,
	settings,
	reviewingNow,
	queuedNow,
	actioningNow,
	onFilterStatus,
	now,
}: {
	readonly scheduled: ReturnType<typeof activeCycle>;
	readonly settings: PipelineSettings;
	readonly reviewingNow: readonly WorkItem[];
	readonly queuedNow: readonly WorkItem[];
	readonly actioningNow: readonly WorkItem[];
	readonly onFilterStatus: (status: ItemStatus) => void;
	readonly now: number;
}) {
	const { t } = useMessages(messages);
	const next = queuedNow.slice(0, 5);
	const runningCount = actioningNow.filter((item) =>
		item.actions.some((action) => action.status === "running"),
	).length;
	return (
		<section className={styles.map} data-sdlc-map="">
			<header className={styles.mapHead}>
				<h3>{t("mapTitle")}</h3>
				<p className={styles.mapHint}>{t("mapHint")}</p>
			</header>
			<div className={styles.mapCols}>
				<div className={styles.mapCol}>
					<h4>
						{t("inReviewNow")}{" "}
						<span className={styles.mapCount}>
							{reviewingNow.length + Number(!!scheduled)}/{settings.maxReviews ?? MAX_REVIEWS}
						</span>
					</h4>
					{scheduled && (
						<p className={styles.prose}>
							{t("recurring")} · {scheduled.repo} · {scheduled.area}
						</p>
					)}
					{reviewingNow.length === 0 && !scheduled ? (
						<p className={styles.mapEmpty}>{t("noReviewsNow")}</p>
					) : (
						<ul className={styles.mapCards}>
							{reviewingNow.map((item) => (
								<li className={styles.mapCard} data-sdlc-map-item={item.id} key={item.id}>
									<div className={styles.mapCardHead}>
										<button
											className={styles.mapCardLink}
											onClick={() => onFilterStatus("reviewing")}
											type="button"
										>
											{item.repo}#{item.number}
										</button>
									</div>
									<span className={styles.mapCardTitle}>{item.title}</span>
									{item.session !== undefined ? <AgentActivity now={now} session={item.session} /> : null}
								</li>
							))}
						</ul>
					)}
				</div>
				<div className={styles.mapCol}>
					<h4>
						{t("nextInQueue")} <span className={styles.mapCount}>{queuedNow.length}</span>
					</h4>
					{queuedNow.length === 0 ? (
						<p className={styles.mapEmpty}>{t("queueEmpty")}</p>
					) : (
						<ol className={styles.queueList}>
							{next.map((item, index) => (
								<li data-sdlc-queue-item={item.id} key={item.id}>
									<span className={styles.queueNumber}>{index + 1}</span>
									<span className={styles.queueBody}>
										<span className={styles.queueId}>
											{item.repo}#{item.number}
										</span>
										<span className={styles.queueTitle}>{item.title}</span>
									</span>
								</li>
							))}
						</ol>
					)}
					{queuedNow.length > next.length ? (
						<p className={styles.mapEmpty}>{t("queueMore", queuedNow.length - next.length)}</p>
					) : null}
				</div>
				<div className={styles.mapCol}>
					<h4>
						{t("actioningNow")}{" "}
						<span className={styles.mapCount}>
							{runningCount}/{settings.maxActions ?? MAX_ACTIONS}
						</span>
					</h4>
					{actioningNow.length === 0 ? (
						<p className={styles.mapEmpty}>{t("actionsNone")}</p>
					) : (
						<ul className={styles.mapCards}>
							{actioningNow.slice(0, 5).map((item) => {
								const active = item.actions.filter(
									(action) =>
										action.status === "queued" || action.status === "waiting" || action.status === "running",
								);
								const running = active.find((action) => action.status === "running");
								if (active.length === 0) return null;
								return (
									<li className={styles.mapCard} data-sdlc-map-action={item.id} key={item.id}>
										<div className={styles.mapCardHead}>
											<span className={styles.mapCardLink}>
												{item.repo}#{item.number}
											</span>
											<span className={styles.mapActionChips}>
												{active.map((action) => (
													<ActionChip action={action} key={action.kind} />
												))}
											</span>
										</div>
										<span className={styles.mapCardTitle}>{item.title}</span>
										{running?.session !== undefined ? (
											<AgentActivity now={now} session={running.session} />
										) : null}
									</li>
								);
							})}
							{actioningNow.length > 5 && (
								<li className={styles.mapEmpty}>{t("queueMore", actioningNow.length - 5)}</li>
							)}
						</ul>
					)}
				</div>
			</div>
		</section>
	);
}

/** The live lead and specialist agents of one session. */
function AgentActivity({ session, now }: { readonly session: SessionId; readonly now: number }) {
	const { t } = useMessages(messages);
	const agent = useSessionAgent(session, ["conversations", "subagents"] as const);
	if (agent.kind === "loading") return <span className={styles.agentMuted}>{t("loadingAgents")}</span>;
	if (agent.kind !== "ready") return null;
	const conversations = agent.held.data.conversations.rows;
	const subagentKeys = new Set(agent.held.data.subagents.rows.map((row) => row.conversation));
	if (conversations.length === 0) return <span className={styles.agentMuted}>{t("loadingAgents")}</span>;
	return (
		<ul className={styles.agentRoster} data-sdlc-roster={session}>
			{conversations.map((row) => {
				const isSubagent = subagentKeys.has(row.conversation);
				const name = row.name.trim().toLowerCase();
				const role = isSubagent ? AGENT_NAME_ROLES[name] : undefined;
				const label = isSubagent ? (role !== undefined ? t(ROLE_LABEL[role]) : row.name) : t("roleLead");
				const minutes = Math.max(0, Math.floor((now - row.lastActivityAt) / 60_000));
				const ago =
					minutes < 1
						? t("agoJustNow")
						: minutes < 60
							? t("agoMinutes", minutes)
							: t("agoHours", Math.floor(minutes / 60));
				const status =
					row.run.kind === "busy"
						? t("agentWorking")
						: row.run.kind === "failed"
							? t("agentFailed")
							: row.run.kind === "stopped"
								? t("agentStopped")
								: t("agentIdle");
				return (
					<li className={styles.rosterRow} data-sdlc-run={row.run.kind} key={row.conversation}>
						<span className={styles.rosterDot} aria-hidden="true" />
						<span className={styles.rosterName}>{label}</span>
						<span className={styles.rosterStatus}>{status}</span>
						<span className={styles.rosterTime}>{ago}</span>
					</li>
				);
			})}
		</ul>
	);
}

/** A compact chart of what happens to an item: the lead, the specialists in parallel, then synthesis and the report. */
function WorkflowChart({ item }: { readonly item: WorkItem }) {
	const { t } = useMessages(messages);
	const roles = item.type === "pr" ? PR_WORKFLOW_ROLES : ISSUE_WORKFLOW_ROLES;
	const lead = item.type === "pr" ? t("roleLead") : t("workflowLeadTriager");
	return (
		<section className={styles.workflow} data-sdlc-workflow={item.type}>
			<h4>{t("workflowHow")}</h4>
			<div className={styles.workflowFlow}>
				<span className={styles.workflowNode}>{lead}</span>
				<span className={styles.workflowArrow} aria-hidden="true">
					→
				</span>
				<span className={styles.workflowFan}>
					{roles.map((role) => (
						<span className={styles.workflowNodeSmall} key={role}>
							{t(ROLE_LABEL[role])}
						</span>
					))}
					<span className={styles.workflowTag}>{t("workflowParallelTag")}</span>
				</span>
				<span className={styles.workflowArrow} aria-hidden="true">
					→
				</span>
				<span className={styles.workflowNode}>{t("workflowSynthesise")}</span>
				<span className={styles.workflowArrow} aria-hidden="true">
					→
				</span>
				<span className={styles.workflowNode}>{t("workflowReport")}</span>
				<span className={styles.workflowArrow} aria-hidden="true">
					→
				</span>
				<span className={styles.workflowNode}>
					{item.actions.some(
						(action) => action.status === "queued" || action.status === "waiting" || action.status === "running",
					)
						? `${t("workflowDoer")}: ${item.actions
								.filter(
									(action) =>
										action.status === "queued" || action.status === "waiting" || action.status === "running",
								)
								.map((action) => t(ACTION_LABEL[action.kind]))
								.join(" → ")}`
						: t("workflowDoer")}
				</span>
			</div>
			<p className={styles.workflowHelp}>{t("workflowParallel")}</p>
		</section>
	);
}

/** A chip naming a queued, running or finished next action. */
function ActionChip({ action }: { readonly action: ActionState }) {
	const { t } = useMessages(messages);
	const label = action.planOnly ? t("startWork") : t(ACTION_LABEL[action.kind]);
	const text =
		action.status === "waiting"
			? t("actionWaiting", label)
			: action.status === "queued"
				? t("actionQueued", label)
				: action.status === "running"
					? t("actionRunning", label)
					: action.status === "done"
						? t("actionDone", label)
						: action.status === "blocked"
							? t("actionBlocked", label)
							: t("actionFailed", label);
	const semantic =
		action.status === "done"
			? "positive"
			: action.status === "running"
				? "warning"
				: action.status === "blocked" || action.status === "failed"
					? "negative"
					: "neutral";
	return (
		<Chip.Root
			data-sdlc-action={action.kind}
			data-sdlc-action-status={action.status}
			density="compact"
			semantic={semantic as never}
			variant="soft"
		>
			<Chip.Label>{text}</Chip.Label>
		</Chip.Root>
	);
}

/** The next-action controls of a reviewed item: each step can be queued on its own, or all remaining steps at once. */
function NextActionPanel({
	settings,
	item,
	onQueueAction,
	onQueueActions,
	onCancelAction,
	onOpenSession,
	busy,
	pending,
}: {
	readonly settings: PipelineSettings;
	readonly item: WorkItem;
	readonly onQueueAction?: ((item: string, action: ActionKind, options?: RetryOptions) => void) | undefined;
	readonly onQueueActions?: ((item: string, actions: ActionKind[]) => void) | undefined;
	readonly onCancelAction?: ((item: string, actionKind?: ActionKind) => void) | undefined;
	readonly onOpenSession?: ((session: SessionId) => void) | undefined;
	readonly busy: Busy | undefined;
	readonly pending: boolean;
}) {
	const { t } = useMessages(messages);
	const actions = ACTIONS_FOR[item.type];
	const byKind = new Map(item.actions.map((action) => [action.kind, action]));
	const reasons = [
		...new Set(
			actions
				.filter((kind) => byKind.get(kind)?.status !== "done")
				.map((kind) => actionBlock(item, kind, settings))
				.filter(Boolean),
		),
	];
	const queueable = actions.filter((kind) => {
		const current = byKind.get(kind);
		if (current?.planOnly) return false;
		return kind !== "land" && !actionBlock(item, kind, settings) && (current === undefined || stalled(current));
	});
	const queueAllBusy = pending && busy?.kind === "queueActions" && busy.item === item.id;
	return (
		<section className={styles.nextAction} data-sdlc-next-action="">
			<div className={styles.nextActionHead}>
				<div className={styles.nextActionTitleRow}>
					<h4>{t("nextActionTitle")}</h4>
					{onQueueActions !== undefined && queueable.length > 1 && (
						<Button
							data-sdlc-queue-all-actions=""
							density="compact"
							hierarchy="secondary"
							pending={queueAllBusy}
							onClick={() => onQueueActions(item.id, queueable)}
						>
							{queueAllBusy ? t("queuing") : t("postAndFix")}
						</Button>
					)}
				</div>
			</div>
			{reasons.map((reason) => (
				<p key={reason} className={ui.blocked}>
					{reason}
				</p>
			))}
			<div className={styles.actionGrid} data-sdlc-action-grid="">
				{actions.map((kind) => {
					const current = byKind.get(kind);
					const pendingKind =
						pending && busy?.kind === "queueAction" && busy.item === item.id && busy.actionKind === kind;
					const pendingCancel =
						pending && busy?.kind === "cancelAction" && busy.item === item.id && busy.actionKind === kind;
					const block = actionBlock(item, kind, settings);
					const recoverable = !safetyBlock(item, kind, settings) && retryBlock(item, kind);
					const canQueue =
						current === undefined ||
						current.status === "done" ||
						current.status === "blocked" ||
						current.status === "failed";
					if (!current && block && !recoverable) return null;
					const canCancel = current !== undefined && (current.status === "queued" || current.status === "waiting");
					return (
						<div
							className={styles.actionCard}
							data-sdlc-action-option={kind}
							data-sdlc-action-status={current?.status ?? "none"}
							key={kind}
						>
							<div className={styles.actionCardText}>
								{!current && (
									<span className={styles.actionCardTitle} title={t(ACTION_HINT[kind])}>
										{t(ACTION_HINT[kind])}
									</span>
								)}
								{current !== undefined && (
									<div className={styles.actionCardState}>
										<ActionChip action={current} />
										{current.session !== undefined && onOpenSession !== undefined && (
											<Button
												data-sdlc-action-session={kind}
												density="compact"
												hierarchy="tertiary"
												onClick={() => onOpenSession(current.session as SessionId)}
											>
												{t("actionOpenSession")}
											</Button>
										)}
										{current.url !== undefined && (
											<a
												className={styles.actionLink}
												href={current.url}
												rel="noopener noreferrer"
												target="_blank"
											>
												{t("openResult")}
											</a>
										)}
										{canCancel && onCancelAction !== undefined && (
											<Button
												data-sdlc-cancel-action={kind}
												density="compact"
												hierarchy="tertiary"
												pending={pendingCancel}
												onClick={() => onCancelAction(item.id, kind)}
											>
												{t("actionCancel")}
											</Button>
										)}
									</div>
								)}
								{current?.summary !== undefined && (
									<details className={ui.log}>
										<summary>{t("reportLog")}</summary>
										<p className={styles.prose}>{current.summary}</p>
									</details>
								)}
							</div>
							{canQueue && recoverable && onQueueAction && (
								<RetryControl
									key={current?.attemptId ?? kind}
									action={kind}
									pending={pendingKind}
									submit={(retryReason) => onQueueAction(item.id, kind, { retryReason })}
								/>
							)}
							{canQueue &&
								kind === "fix" &&
								!block &&
								onQueueAction &&
								!policyBlock(settings, item.repo, "review") && (
									<Button
										density="compact"
										hierarchy="secondary"
										pending={pendingKind}
										data-fix-verify=""
										title={t("fixVerifyHint")}
										onClick={() => onQueueAction(item.id, kind, { verifyAfterFix: true })}
									>
										{t("fixVerify")}
									</Button>
								)}
							{canQueue && !block && onQueueAction !== undefined && (
								<Button
									data-sdlc-queue-action={kind}
									title={t(ACTION_HINT[kind])}
									aria-label={t("queueActionNamed", t(ACTION_LABEL[kind]))}
									density="compact"
									hierarchy={kind === actions[0] ? "secondary" : "tertiary"}
									pending={pendingKind}
									onClick={() => onQueueAction(item.id, kind)}
								>
									{pendingKind
										? t("queuing")
										: current?.planOnly
											? t("actionWork")
											: current === undefined
												? t(ACTION_LABEL[kind])
												: t("queueAgain")}
								</Button>
							)}
						</div>
					);
				})}
			</div>
		</section>
	);
}

function ActivityLog({
	snapshot,
	onOpenSession,
}: {
	snapshot: PipelineSnapshot;
	onOpenSession: PipelineBoardProps["onOpenSession"];
}) {
	const { t } = useMessages(messages);
	const recent = attempts(snapshot).slice(0, 50);
	return (
		<section className={styles.section}>
			<h4>{t("recent")}</h4>
			{!recent.length && <p>{t("noAttempts")}</p>}
			{recent.map(({ item, attempt }, index) => {
				const session = attempt.session;
				return (
					<details key={attempt.attemptId ?? index} className={styles.logRow}>
						<summary>
							{item} · <ActionChip action={attempt} />{" "}
							{attempt.finishedAt && new Date(attempt.finishedAt).toLocaleString()}
						</summary>
						<p>{attempt.summary}</p>
						{session && onOpenSession && (
							<Button hierarchy="secondary" onClick={() => onOpenSession(session)}>
								{t("actionOpenSession")}
							</Button>
						)}
					</details>
				);
			})}
		</section>
	);
}
function Insights({ snapshot }: { snapshot: PipelineSnapshot }) {
	const { t } = useMessages(messages);
	const log = attempts(snapshot);
	const items = snapshot.items.filter((i) => i.status !== "ignored");
	const metrics = [
		["reviewedCount", items.filter((i) => i.status === "reviewed").length],
		["waitingCount", items.filter((i) => i.status === "new").length],
		["staleCount", items.filter((i) => i.stale).length],
		[
			"highCount",
			items.filter((i) => i.review?.findings.some((f) => f.severity === "blocker" || f.severity === "high")).length,
		],
	] as const;
	return (
		<section className={styles.section}>
			<h4>{t("reviewCoverage")}</h4>
			<dl className={styles.metrics}>
				{metrics.map(([key, n]) => (
					<div key={key}>
						<dt>{t(key)}</dt>
						<dd>{n}</dd>
					</div>
				))}
			</dl>
			<h4>{t("outcomes")}</h4>
			<p className={styles.status}>{t("historyNote")}</p>
			<dl className={styles.metrics}>
				{(["publish", "work", "fix", "land"] as const).map((kind) => {
					const runs = log.filter((r) => r.attempt.kind === kind);
					return (
						<div key={kind}>
							<dt>{t(ACTION_LABEL[kind])}</dt>
							<dd>
								{t("actionDone", String(runs.filter((r) => r.attempt.status === "done").length))} ·{" "}
								{t("actionBlocked", String(runs.filter((r) => r.attempt.status === "blocked").length))} ·{" "}
								{t("actionFailed", String(runs.filter((r) => r.attempt.status === "failed").length))}
							</dd>
						</div>
					);
				})}
			</dl>
		</section>
	);
}

type RetryOptions = { retryReason?: string; verifyAfterFix?: boolean };
function RetryControl({
	action,
	pending,
	submit,
}: {
	action: ActionKind;
	pending: boolean;
	submit: (why: string) => void;
}) {
	const { t } = useMessages(messages);
	const id = useId();
	const [why, setWhy] = useState("");
	return (
		<div className={ui.recovery}>
			<label htmlFor={id}>{t("retryChanged")}</label>
			<input
				id={id}
				data-retry-reason={action}
				value={why}
				maxLength={400}
				onChange={(e) => setWhy(e.target.value)}
			/>
			<Button
				density="compact"
				hierarchy="secondary"
				disabled={why.trim().length < 5 || pending}
				onClick={() => submit(why.trim())}
			>
				{t("retryWithEvidence", t(ACTION_LABEL[action]))}
			</Button>
		</div>
	);
}
