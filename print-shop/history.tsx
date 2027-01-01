import { Button, Chip } from "@earendil-works/elanor-react";
import type { SelectionRow, WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	NotAvailable,
	useAction,
	useHeldEach,
	useLinks,
	useMessages,
	useSelection,
} from "@earendil-works/pi-roam/v1/web";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { AllJobs, type JobDoc, type JobId, JobKind } from "./contract.ts";
import { Field } from "./fields.tsx";
import styles from "./history.module.css";
import { messages } from "./messages.ts";
import shop from "./shop.module.css";

// Keep notes readable outside this view. Only recognize the complete two-line suffix;
// ordinary notes (including trailing whitespace) round-trip unchanged.
const footer = /(?:^|\n\n)Print outcome: ([^\n]*)\nPrint lesson: ([^\n]*)$/;
function readNotes(notes: string) {
	const match = footer.exec(notes);
	return { body: match ? notes.slice(0, match.index) : notes, outcome: match?.[1] ?? "", lesson: match?.[2] ?? "" };
}
function writeNotes({ body, outcome, lesson }: ReturnType<typeof readNotes>) {
	if (!outcome && !lesson) return body;
	return `${body}${body ? "\n\n" : ""}Print outcome: ${outcome}\nPrint lesson: ${lesson}`;
}

function terminal(status: JobDoc["status"]) {
	return status === "done" || status === "failed" || status === "cancelled";
}

export function JobNotes({
	doc,
	editable,
	save,
}: {
	doc: JobDoc;
	editable: boolean;
	save: (notes: string) => Promise<boolean>;
}) {
	const { t, locale } = useMessages(messages);
	const de = locale?.startsWith("de");
	const fields = readNotes(doc.notes);
	// Adjacent blurs may arrive before the previous write comes back. Patch only the
	// edited field on top of the last successful write, never a stale render's notes.
	const latest = useRef(doc.notes);
	useLayoutEffect(() => {
		latest.current = doc.notes;
	}, [doc.notes]);
	const pending = useRef(Promise.resolve(true));
	const [tooLong, setTooLong] = useState(false);
	const patch = (key: keyof typeof fields) => (value: string) => {
		pending.current = pending.current.then(async () => {
			const next = writeNotes({ ...readNotes(latest.current), [key]: value });
			setTooLong(next.length > 4000);
			if (next.length > 4000 || !(await save(next))) return false;
			latest.current = next;
			return true;
		});
		return pending.current;
	};
	const outcomeLabel = {
		failed: de ? "Fehlerursache" : "Failure reason",
		cancelled: de ? "Abbruchgrund" : "Cancellation reason",
		done: de ? "Druckergebnis" : "Print outcome",
	};
	return (
		<>
			{(terminal(doc.status) || fields.outcome || fields.lesson) && (
				<>
					<Field
						label={terminal(doc.status) ? outcomeLabel[doc.status] : de ? "Letztes Ergebnis" : "Previous outcome"}
						value={fields.outcome}
						editable={editable}
						marker="job-outcome"
						save={patch("outcome")}
					/>
					<Field
						label={de ? "Beim nächsten Druck beachten" : "Lesson for the next print"}
						value={fields.lesson}
						editable={editable}
						marker="job-lesson"
						save={patch("lesson")}
					/>
				</>
			)}
			<Field
				label={t("fieldNotes")}
				hint={t("hintNotes")}
				value={fields.body}
				multiline
				editable={editable}
				marker="job-notes"
				save={patch("body")}
			/>
			{tooLong && (
				<ErrorLine
					text={
						de
							? "Nicht gespeichert. Ergebnis, Lektion und Notizen auf insgesamt 4.000 Zeichen inklusive Feldnamen kürzen."
							: "Not saved. Shorten the outcome, lesson and notes to 4,000 characters total, including field labels."
					}
				/>
			)}
		</>
	);
}

export function PrintHistory({ workspace }: { workspace: WorkspaceId }) {
	const selection = useSelection(AllJobs, { workspace });
	const { t, locale } = useMessages(messages);
	const de = locale?.startsWith("de");
	const action = useAction();
	return (
		<section className={shop.section} data-shop-history="">
			<h2 className={shop.sectionTitle}>{de ? "Druckverlauf" : "Print history"}</h2>
			{selection.kind === "loading" ? (
				"…"
			) : selection.kind === "unavailable" ? (
				<NotAvailable />
			) : selection.kind === "failed" ? (
				<ErrorLine text={selection.error} />
			) : (
				<>
					<HistoryRows key={workspace} rows={selection.rows} partial={selection.moreAfter} />
					{selection.moreAfter && (
						<Button
							hierarchy="tertiary"
							density="compact"
							pending={action.pending}
							onClick={() => action.run((ctx) => selection.more(ctx))}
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

function HistoryRows({ rows, partial }: { rows: readonly SelectionRow[]; partial: boolean }) {
	const holds = useHeldEach(
		JobKind.contract,
		rows.map((row) => ({ workspace: row.parent, thing: row.row as JobId })),
		["doc"],
	);
	const { t, locale } = useMessages(messages);
	const de = locale?.startsWith("de");
	const links = useLinks();
	const id = useId();
	const [query, setQuery] = useState("");
	const labels = {
		done: de ? "Erfolgreich" : "Successful",
		failed: t("statusFailed"),
		cancelled: t("statusCancelled"),
	};
	const counts = { done: 0, failed: 0, cancelled: 0 };
	const issues = new Map<string, { name: string; count: number }>();
	const normalize = (s: string) => s.trim().toLocaleLowerCase(locale).replace(/\s+/g, " ");
	const jobs = holds
		.flatMap((hold, index) => {
			const row = rows[index];
			if (!row || hold.kind !== "ready") return [];
			const doc = hold.held.data.doc;
			const status = doc.status;
			if (!terminal(status)) return [];
			counts[status]++;
			const note = readNotes(doc.notes);
			if (status === "failed" && note.outcome.trim()) {
				const key = normalize(note.outcome);
				const issue = issues.get(key) ?? { name: note.outcome, count: 0 };
				issue.count++;
				issues.set(key, issue);
			}
			return [{ row, doc, note, status, label: labels[status] }];
		})
		.sort((a, b) => b.doc.updatedAt - a.doc.updatedAt);
	const repeated = [...issues.values()].filter((issue) => issue.count > 1).sort((a, b) => b.count - a.count);
	const search = normalize(query);
	const results = jobs.filter(({ row, doc, note, label }) =>
		normalize([row.name, doc.project, doc.material, note.body, note.outcome, note.lesson, label].join(" ")).includes(
			search,
		),
	);
	const loading = holds.some((h) => h.kind === "loading");
	const missing = holds.some((h) => h.kind === "failed" || h.kind === "unavailable");
	return (
		<>
			{loading && <span className={shop.hint}>…</span>}
			{(partial || missing) && (
				<span className={shop.hint}>
					{de
						? "Nur geladene Aufträge werden ausgewertet und durchsucht."
						: "Summary and search cover loaded jobs only."}
				</span>
			)}
			{jobs.length === 0 ? (
				!loading && (
					<span className={shop.hint}>
						{de ? "Keine abgeschlossenen Druckaufträge." : "No finished jobs to show."}
					</span>
				)
			) : (
				<>
					<div className={shop.sectionHead}>
						<div className={styles.summary}>
							<strong>
								{labels.done}: {counts.done}
							</strong>
							<strong>
								{labels.failed}: {counts.failed}
							</strong>
							<span>
								{labels.cancelled}: {counts.cancelled}
							</span>
						</div>
						<div className={styles.search}>
							<label htmlFor={id} className={shop.label}>
								{de ? "Druckverlauf durchsuchen" : "Search print history"}
							</label>
							<input
								className={shop.librarySearch}
								type="search"
								name="q"
								id={id}
								value={query}
								onChange={(e) => setQuery(e.currentTarget.value)}
							/>
						</div>
					</div>
					{repeated.length > 0 && (
						<div className={styles.issues}>
							<span>{de ? "Wiederkehrende Fehler" : "Recurring failures"}:</span>
							{repeated.map((issue) => (
								<Button
									key={issue.name}
									density="compact"
									hierarchy="tertiary"
									onClick={() => setQuery(issue.name)}
								>
									{issue.name} ({issue.count})
								</Button>
							))}
						</div>
					)}
					<output htmlFor={id} className={shop.hint} hidden={!search}>
						{search &&
							(results.length
								? `${results.length} / ${jobs.length}`
								: de
									? "Keine Treffer."
									: "No matching jobs.")}
					</output>
					<ul className={shop.rows}>
						{results.map(({ row, doc, note, status, label }) => (
							<li className={styles.entry} key={row.row}>
								<a
									className={shop.rowLink}
									href={links.href({ kind: "thing", workspace: row.parent, thing: row.row as JobId })}
									data-history-job={row.row}
								>
									<div className={styles.caption}>
										<strong>{row.name}</strong>
										<span className={shop.hint}>
											{[
												doc.project !== row.name && doc.project,
												doc.material,
												doc.minutes > 0 && `${doc.minutes} min`,
												doc.updatedAt && new Date(doc.updatedAt).toLocaleDateString(locale),
											]
												.filter(Boolean)
												.join(" · ")}
										</span>
										{note.outcome && <span>{note.outcome}</span>}
										{note.lesson && (
											<span>
												{de ? "Nächstes Mal" : "Next time"}: {note.lesson}
											</span>
										)}
									</div>
									<Chip.Root
										density="compact"
										variant="soft"
										semantic={status === "done" ? "positive" : status === "failed" ? "negative" : "neutral"}
									>
										<Chip.Label>{label}</Chip.Label>
									</Chip.Root>
								</a>
							</li>
						))}
					</ul>
				</>
			)}
		</>
	);
}
