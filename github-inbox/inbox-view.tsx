// The GitHub inbox's view: the issues and pull requests that need the reader, by reason, each opening on GitHub and
// each startable in a chat of its own. Refresh (and opening the view when its list is old) reads GitHub again.

import { Button, Chip, Text } from "@earendil-works/elanor-react";
import {
	ErrorLine,
	OpenInNewIcon,
	RefreshIcon,
	type ThingViewProps,
	useAction,
	useLinks,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useRef, useState } from "react";
import type { InboxKind, InboxReason, InboxSnapshot } from "./contract.ts";
import styles from "./inbox.module.css";
import { messages } from "./messages.ts";

/** What the view reads: its registration's `read` (`web.tsx`), there in `held.data` from the first render. */
export const INBOX_READ = ["snapshot"] as const;

/** How old the list may be when the view opens before it reads GitHub again. */
const STALE_MS = 5 * 60_000;

/** How often an open view reads GitHub again while the page shows it. */
const AUTO_REFRESH_MS = 5 * 60_000;

/** The reasons, in the order the filters and the chips list them. */
const REASONS: readonly InboxReason[] = ["review-requested", "assigned", "changes-requested", "failing"];

/** The message naming each reason. */
export const REASON_LABEL = {
	"review-requested": "reasonReviewRequested",
	assigned: "reasonAssigned",
	"changes-requested": "reasonChangesRequested",
	failing: "reasonFailing",
} as const satisfies Record<InboxReason, string>;

/** The tone of each reason's chip: failing checks and asked changes stand out. */
const REASON_SEMANTIC = {
	"review-requested": "neutral",
	assigned: "neutral",
	"changes-requested": "warning",
	failing: "negative",
} as const satisfies Record<InboxReason, "neutral" | "warning" | "negative">;

/** What the list shows: everything, or the items one reason found. */
type Filter = "all" | InboxReason;

/** The inbox: its list; Refresh reads GitHub again; opening it when the list is old reads it again. */
export function InboxScreen({ held }: ThingViewProps<typeof InboxKind, typeof INBOX_READ>) {
	const { snapshot } = held.data;
	const write = held.can.write; // undefined without Write
	const action = useAction(held);
	const links = useLinks();
	const [now, setNow] = useState(() => Date.now());
	const [starting, setStarting] = useState<string | undefined>(undefined);
	const asked = useRef(false);
	const refresh = useCallback(() => {
		if (write === undefined) return;
		void action.run((ctx) => write.refresh(ctx));
	}, [action, write]);
	// Start work on an item: the server starts a chat (session) for it and sends its agent the first message; this
	// view then opens that chat.
	const startWork = useCallback(
		(item: string) => {
			if (write === undefined) return;
			setStarting(item);
			void action
				.run((ctx) => write.workOn({ item }, ctx))
				.then((result) => {
					setStarting(undefined);
					if (result.kind === "done") links.open({ kind: "workspace", workspace: result.value.session });
				});
		},
		[action, links, write],
	);

	// Opening the view reads GitHub when the list was never read or is old; once per mount (StrictMode replays effects).
	useEffect(() => {
		if (asked.current) return;
		asked.current = true;
		if (snapshot.fetchedAt !== 0 && Date.now() - snapshot.fetchedAt < STALE_MS) return;
		refresh();
	}, [refresh, snapshot.fetchedAt]);

	// The times under the list move on while it is open.
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 60_000);
		return () => clearInterval(timer);
	}, []);

	// An open view keeps itself current.
	useEffect(() => {
		if (write === undefined) return;
		const timer = setInterval(refresh, AUTO_REFRESH_MS);
		return () => clearInterval(timer);
	}, [refresh, write]);

	return (
		<InboxBoard
			error={action.error ?? (snapshot.error === "" ? undefined : snapshot.error)}
			now={now}
			onRefresh={write === undefined ? undefined : refresh}
			onWork={write === undefined ? undefined : startWork}
			pending={action.pending}
			snapshot={snapshot}
			starting={starting}
		/>
	);
}

/** The inbox's list and controls, from props: a component test draws it with a snapshot of its own. */
export type InboxBoardProps = {
	readonly snapshot: InboxSnapshot;
	readonly pending: boolean;
	readonly error: string | undefined;
	readonly onRefresh: (() => void) | undefined;
	/** Starts work on an item (its `id`); `undefined` when the reader may not (no Write). */
	readonly onWork: ((item: string) => void) | undefined;
	/** The item whose chat is being started now, for its button's pending mark. */
	readonly starting?: string | undefined;
	readonly now?: number;
};

/** The inbox's list: the head, the reason filters, the items (or the empty line). */
export function InboxBoard({
	snapshot,
	pending,
	error,
	onRefresh,
	onWork,
	starting,
	now = Date.now(),
}: InboxBoardProps) {
	const { t } = useMessages(messages);
	const [filter, setFilter] = useState<Filter>("all");
	const { items, fetchedAt, login } = snapshot;
	const shown = filter === "all" ? items : items.filter((item) => item.reasons.includes(filter));

	const countOf = (value: Filter) =>
		value === "all" ? items.length : items.filter((item) => item.reasons.includes(value)).length;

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

	const filters: readonly { value: Filter; label: string }[] = [
		{ value: "all", label: t("filterAll") },
		...REASONS.map((reason) => ({ value: reason, label: t(REASON_LABEL[reason]) })),
	];

	return (
		<div className={styles.inbox} data-inbox="">
			<header className={styles.head}>
				<div className={styles.headText}>
					<h2 className={styles.title}>{t("view")}</h2>
					<Text render={<span />} className={styles.status} data-inbox-status={fetchedAt}>
						{login === "" ? "" : `${t("account", login)} · `}
						{fetchedAt === 0 ? t("notChecked") : t("updated", ago(fetchedAt))}
					</Text>
				</div>
				{onRefresh !== undefined && (
					<Button
						data-inbox-refresh=""
						density="compact"
						iconStart={<RefreshIcon />}
						pending={pending}
						onClick={onRefresh}
					>
						{pending ? t("refreshing") : t("refresh")}
					</Button>
				)}
			</header>
			{error !== undefined && <ErrorLine text={error} />}
			<div className={styles.filters}>
				{filters.map(({ value, label }) => {
					const active = filter === value;
					return (
						<Chip.Root
							key={value}
							data-inbox-filter={value}
							density="compact"
							variant={active ? "soft" : "outline"}
							render={<button aria-pressed={active} onClick={() => setFilter(value)} type="button" />}
						>
							<Chip.Label>{label}</Chip.Label>
							<span className={styles.count} data-inbox-count={value}>
								{countOf(value)}
							</span>
						</Chip.Root>
					);
				})}
			</div>
			{shown.length === 0 ? (
				<div className={styles.empty} data-inbox-empty="">
					{items.length === 0 ? t("empty") : t("emptyFilter")}
				</div>
			) : (
				<ul className={styles.list} data-inbox-list="">
					{shown.map((item) => (
						<li key={item.id} className={styles.row}>
							<div className={styles.item}>
								<a
									className={styles.main}
									data-inbox-item={item.id}
									href={item.url}
									rel="noopener noreferrer"
									target="_blank"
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
										</span>
										<span className={styles.reasons}>
											{item.reasons.map((reason) => (
												<Chip.Root
													key={reason}
													data-inbox-reason={reason}
													density="compact"
													semantic={REASON_SEMANTIC[reason]}
													variant="soft"
												>
													<Chip.Label>{t(REASON_LABEL[reason])}</Chip.Label>
												</Chip.Root>
											))}
										</span>
									</span>
									<span className={styles.open} title={t("open")}>
										<OpenInNewIcon />
									</span>
								</a>
								{onWork !== undefined && (
									<Button
										className={styles.work}
										data-inbox-work={item.id}
										density="compact"
										hierarchy="secondary"
										pending={starting === item.id}
										onClick={() => onWork(item.id)}
									>
										{starting === item.id ? t("starting") : t("startWork")}
									</Button>
								)}
							</div>
						</li>
					))}
				</ul>
			)}
		</div>
	);
}
