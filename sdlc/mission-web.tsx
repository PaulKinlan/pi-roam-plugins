import { Button } from "@earendil-works/elanor-react";
import { type FacetSelf, PI_WORKSPACE, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	StepsIcon,
	ThingPart,
	type ThingViewProps,
	thingPage,
	useAction,
	useMessages,
	useThing,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useId, useRef, useState } from "react";
import { decision } from "./board-data.ts";
import { type PipelineId, PipelineKind, type PipelineSnapshot, type WorkItem } from "./contract.ts";
import styles from "./mission.module.css";
import {
	type Brief,
	type Mission,
	MissionKind,
	type MissionTask,
	MissionView,
	missionProblem,
	priorities,
	ready,
	spend,
	waitingFor,
	words,
} from "./mission.ts";
import { actionBlock, pendingSteps, policyBlock, stalled } from "./workflow.ts";

const SNAPSHOT = ["snapshot"] as const;
const READ = ["plan"] as const;
const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const money = (cents: number) => currency.format(cents / 100);
const text = (data: FormData, key: string) => String(data.get(key) ?? "").trim();
const cents = (data: FormData, key: string) => Math.round(Number(data.get(key)) * 100);
function brief(data: FormData): Brief {
	return {
		goal: text(data, "goal"),
		budget: cents(data, "budget"),
		priority: text(data, "priority") as Brief["priority"],
	};
}

function Field({
	name,
	label,
	value = "",
	max = 200,
	multiline = false,
	optional = false,
	amount = false,
}: {
	name: string;
	label: string;
	value?: string;
	max?: number;
	multiline?: boolean;
	optional?: boolean;
	amount?: boolean;
}) {
	const id = useId();
	const props = { id, name, defaultValue: value, required: !optional };
	return (
		<div className={styles.field}>
			<label htmlFor={id}>{label}</label>
			{multiline ? (
				<textarea {...props} rows={2} maxLength={max} />
			) : amount ? (
				<input {...props} type="number" min="0" max="1000000" step="0.01" />
			) : (
				<input {...props} type="text" maxLength={max} />
			)}
		</div>
	);
}
function Priority({ name, value }: { name: string; value: Brief["priority"] }) {
	const id = useId();
	const { t } = useMessages(words);
	return (
		<div className={styles.field}>
			<label htmlFor={id}>{t("priority")}</label>
			<select id={id} name={name} defaultValue={value}>
				{priorities.map((p) => (
					<option key={p} value={p}>
						{t(p)}
					</option>
				))}
			</select>
		</div>
	);
}
function BriefFields({ plan }: { plan?: Brief }) {
	const { t } = useMessages(words);
	return (
		<div className={styles.line}>
			<Field name="goal" label={t("goal")} value={plan?.goal ?? ""} max={500} />
			<Priority name="priority" value={plan?.priority ?? "normal"} />
			<Field name="budget" amount label={t("budget")} value={plan ? String(plan.budget / 100) : ""} />
		</div>
	);
}

/** Mount the workspace subscription only when the panel is opened. */
export function MissionPanel() {
	const { t } = useMessages(words);
	const heading = useId();
	const root = useWorkspace(PI_WORKSPACE, ["info"]);
	const held = root.kind === "ready" ? root.held : undefined;
	const pi = held?.data.info.workspace;
	const make = held?.can.make;
	const action = useAction(held);
	const missions = useThings(pi ?? PI_WORKSPACE, { kind: MissionKind });
	const [created, setCreated] = useState("");
	return (
		<div className={styles.stack}>
			<p>{t("manual")}</p>
			{root.kind === "failed" && <ErrorLine text={root.error} />}
			{make && (
				<form
					aria-labelledby={heading}
					className={styles.stack}
					onSubmit={async (e) => {
						e.preventDefault();
						const form = e.currentTarget;
						const data = new FormData(form);
						const name = text(data, "name");
						const input = brief(data);
						const result = await action.run((ctx) =>
							make.makeThing({ kind: MissionKind.name, name, input }, ctx),
						);
						if (result.kind === "done") {
							form.reset();
							setCreated(result.value.thing);
						}
					}}
				>
					<h4 id={heading}>{t("create")}</h4>
					<Field name="name" max={100} label={t("name")} />
					<BriefFields />
					<div>
						<Button type="submit" density="compact" pending={action.pending}>
							{t("create")}
						</Button>
					</div>
				</form>
			)}
			{action.error && <ErrorLine text={action.error} />}
			{missions.kind === "failed" && <ErrorLine text={missions.error} />}
			{pi &&
				missions.kind === "ready" &&
				(missions.rows.length === 0 ? (
					<p>{t("empty")}</p>
				) : (
					missions.rows.map((row) => (
						<MissionEntry
							key={row.thing}
							name={row.name}
							initial={row.thing === created}
							workspace={pi}
							thing={row.thing}
						/>
					))
				))}
		</div>
	);
}
function MissionEntry({
	name,
	initial,
	workspace,
	thing,
}: {
	name: string;
	initial: boolean;
	workspace: import("@earendil-works/pi-roam/v1").WorkspaceId;
	thing: import("@earendil-works/pi-roam/v1").ThingId;
}) {
	const [open, setOpen] = useState(initial);
	const [visited, setVisited] = useState(initial);
	useEffect(() => {
		if (initial) setOpen(true);
	}, [initial]);
	return (
		<details
			open={open}
			onToggle={(e) => {
				setOpen(e.currentTarget.open);
				if (e.currentTarget.open) setVisited(true);
			}}
		>
			<summary>{name}</summary>
			{visited && <ThingPart part={MissionView} workspace={workspace} thing={thing} />}
		</details>
	);
}

function MissionScreen({ held }: ThingViewProps<typeof MissionKind, typeof READ>) {
	const { t } = useMessages(words);
	const plan = held.data.plan;
	const write = held.can.write;
	const action = useAction(held);
	const [draft, setDraft] = useState<Mission>();
	const heading = useId();
	const total = spend(plan);
	const done = plan.tasks.filter((row) => row.accepted).length;
	const tasks = [...plan.tasks].sort(
		(a, b) =>
			Number(ready(b, plan.tasks)) - Number(ready(a, plan.tasks)) ||
			Number(a.accepted) - Number(b.accepted) ||
			priorities.indexOf(a.priority) - priorities.indexOf(b.priority),
	);
	return (
		<section className={styles.stack}>
			<h4 id={heading}>{plan.goal}</h4>
			<div className={styles.line}>
				<strong>{t(plan.priority)}</strong>
				<span>{t("progress", done, tasks.length)}</span>
				<strong>{t("readyCount", tasks.filter((task) => ready(task, tasks)).length)}</strong>
				<span>{t("spend", money(total), money(plan.budget))}</span>
				{total > plan.budget && <strong className={styles.warning}>{t("over")}</strong>}
				{write && !draft && (
					<Button type="button" density="compact" onClick={() => setDraft(plan)}>
						{t("change")}
					</Button>
				)}
			</div>
			{write && draft ? (
				<MissionEditor
					plan={draft}
					heading={heading}
					pending={action.pending}
					conflict={draft.revision !== plan.revision}
					cancel={() => setDraft(undefined)}
					save={async (next) => {
						const result = await action.run((ctx) => write.save(next, ctx));
						if (result.kind === "done") setDraft(undefined);
					}}
				/>
			) : (
				<>
					{tasks.length === 0 ? (
						<p>{t("none")}</p>
					) : tasks.some((task) => task.item) ? (
						<PipelinePicker plan={{ ...plan, tasks }} write={write} />
					) : (
						<LinkedReviews plan={{ ...plan, tasks }} />
					)}
					{plan.notes.length > 0 && <h4>{t("notes")}</h4>}
					{plan.notes.map((note) => (
						<div key={note.id} className={styles.record}>
							<strong>{note.repo}</strong>
							<p>{note.body}</p>
							<p>
								{t("source")}: {note.source}
							</p>
						</div>
					))}
				</>
			)}
			{action.error && <ErrorLine text={action.error} />}
		</section>
	);
}

function MissionEditor({
	plan,
	heading,
	pending,
	conflict,
	cancel,
	save,
}: {
	plan: Mission;
	heading: string;
	pending: boolean;
	conflict: boolean;
	cancel: () => void;
	save: (next: Mission) => Promise<void>;
}) {
	const { t } = useMessages(words);
	const [tasks, setTasks] = useState(plan.tasks);
	const [notes, setNotes] = useState(plan.notes);
	const [error, setError] = useState("");
	const nextTask = 1 + Math.max(0, ...[...plan.tasks, ...tasks].map((task) => task.id));
	const nextNote = 1 + Math.max(0, ...[...plan.notes, ...notes].map((note) => note.id));
	return (
		<form
			className={styles.stack}
			aria-labelledby={heading}
			onSubmit={(e) => {
				e.preventDefault();
				const data = new FormData(e.currentTarget);
				const next: Mission = {
					...plan,
					...brief(data),
					tasks: tasks.map(({ id }) => ({
						id,
						title: text(data, `title${id}`),
						repo: text(data, `repo${id}`),
						...(text(data, `item${id}`) ? { item: text(data, `item${id}`) } : {}),
						criteria: text(data, `criteria${id}`),
						priority: text(data, `priority${id}`) as MissionTask["priority"],
						spent: cents(data, `spent${id}`),
						accepted: data.has(`accepted${id}`),
						evidence: text(data, `evidence${id}`),
						depends: data.getAll(`deps${id}`).map(Number),
					})),
					notes: notes.map(({ id }) => ({
						id,
						repo: text(data, `project${id}`),
						body: text(data, `body${id}`),
						source: text(data, `source${id}`),
					})),
				};
				const issue = missionProblem(next);
				setError(issue ?? "");
				if (!issue) void save(next);
			}}
		>
			<BriefFields plan={plan} />
			{tasks.map((task) => {
				const id = task.id;
				return (
					<fieldset className={styles.record} key={id}>
						<legend>
							{t("task")} {id}
						</legend>
						<div className={styles.line}>
							<Field label={t("repo")} name={`repo${id}`} max={160} value={task.repo} />
							<Field name={`item${id}`} label={t("item")} value={task.item ?? ""} max={180} optional />
							<Field name={`title${id}`} label={t("task")} value={task.title} />
						</div>
						<div className={styles.line}>
							<Priority name={`priority${id}`} value={task.priority} />
							<Field label={t("cost")} amount name={`spent${id}`} value={String(task.spent / 100)} />
						</div>
						<Field label={t("criteria")} name={`criteria${id}`} value={task.criteria} max={1500} multiline />
						<Field
							label={t("evidence")}
							name={`evidence${id}`}
							value={task.evidence}
							max={3000}
							optional
							multiline
						/>
						{tasks.length > 1 && (
							<div className={styles.line}>
								{t("depends")}
								{tasks
									.filter((other) => other.id !== id)
									.map((other) => (
										<label key={other.id}>
											<input
												type="checkbox"
												name={`deps${id}`}
												value={other.id}
												defaultChecked={task.depends.includes(other.id)}
											/>{" "}
											{t("task")} {other.id} {other.title}
										</label>
									))}
							</div>
						)}
						<div className={styles.line}>
							<label>
								<input type="checkbox" name={`accepted${id}`} defaultChecked={task.accepted} /> {t("done")}
							</label>
							<Button
								type="button"
								density="compact"
								hierarchy="tertiary"
								onClick={() => setTasks(tasks.filter((task) => task.id !== id))}
							>
								{t("remove")}
							</Button>
						</div>
					</fieldset>
				);
			})}
			<div>
				<Button
					type="button"
					density="compact"
					hierarchy="secondary"
					disabled={tasks.length >= 100}
					onClick={() =>
						setTasks([
							...tasks,
							{
								id: nextTask,
								title: "",
								repo: "",
								priority: plan.priority,
								criteria: "",
								evidence: "",
								spent: 0,
								depends: [],
								accepted: false,
							},
						])
					}
				>
					{t("addTask")}
				</Button>
			</div>
			{notes.map((note) => (
				<fieldset key={note.id} className={styles.record}>
					<legend>
						{t("notes")} {note.id}
					</legend>
					<Field name={`project${note.id}`} label={t("repo")} max={160} value={note.repo} />
					<Field name={`body${note.id}`} label={t("note")} value={note.body} max={3000} multiline />
					<Field name={`source${note.id}`} label={t("source")} value={note.source} max={500} />
					<div>
						<Button
							type="button"
							density="compact"
							hierarchy="tertiary"
							onClick={() => setNotes(notes.filter((n) => n.id !== note.id))}
						>
							{t("remove")}
						</Button>
					</div>
				</fieldset>
			))}
			<div>
				<Button
					type="button"
					density="compact"
					hierarchy="secondary"
					disabled={notes.length >= 100}
					onClick={() => setNotes([...notes, { id: nextNote, repo: "", body: "", source: "" }])}
				>
					{t("addNote")}
				</Button>
			</div>
			{(error || conflict) && <ErrorLine text={conflict ? t("conflict") : error} />}
			<div className={styles.line}>
				<Button type="submit" density="compact" pending={pending} disabled={conflict}>
					{t("save")}
				</Button>
				<Button type="button" density="compact" hierarchy="tertiary" disabled={pending} onClick={cancel}>
					{t("cancel")}
				</Button>
			</div>
		</form>
	);
}
export function registerMissionWeb(self: FacetSelf) {
	thingPage(self, MissionKind, {
		title: words.message("title"),
		icon: StepsIcon,
		views: [{ id: MissionView, title: words.message("title"), area: "main", component: MissionScreen, read: READ }],
	});
}

type Finding = { repo: string; item: string; title: string; evidence: string };
export function MissionFromFinding(props: Finding) {
	const { t } = useMessages(words);
	const [open, setOpen] = useState(false);
	return (
		<details className={styles.panel} onToggle={(e) => setOpen(e.currentTarget.open)}>
			<summary>{t("fromFinding")}</summary>
			{open && <FindingCreator {...props} />}
		</details>
	);
}
function FindingCreator(props: Finding) {
	const { t } = useMessages(words);
	const root = useWorkspace(PI_WORKSPACE, ["info"]);
	const held = root.kind === "ready" ? root.held : undefined;
	const make = held?.can.make;
	const action = useAction(held);
	const [created, setCreated] = useState(false);
	if (root.kind === "failed") return <ErrorLine text={root.error} />;
	if (!held) return null;
	if (!make) return <p>{t("unavailable")}</p>;
	if (created) return <output>{t("created")}</output>;
	return (
		<>
			<FindingForm
				{...props}
				pending={action.pending}
				create={async (name, input) => {
					const result = await action.run((ctx) => make.makeThing({ kind: MissionKind.name, name, input }, ctx));
					if (result.kind === "done") setCreated(true);
				}}
			/>
			{action.error && <ErrorLine text={action.error} />}
		</>
	);
}
export function FindingForm({
	repo,
	item,
	title,
	evidence,
	pending,
	create,
}: Finding & { pending: boolean; create: (name: string, input: Brief) => void }) {
	const { t } = useMessages(words);
	const heading = useId();
	const linked = item.toLowerCase().startsWith(`${repo.toLowerCase()}#`) && /#[1-9]\d*$/.test(item) ? item : "";
	return (
		<form
			className={styles.stack}
			aria-labelledby={heading}
			onSubmit={(e) => {
				e.preventDefault();
				const data = new FormData(e.currentTarget);
				const name = text(data, "name");
				const link = text(data, "item");
				create(name, {
					goal: name,
					budget: 0,
					priority: "normal",
					finding: {
						repo: text(data, "repo"),
						...(link ? { item: link } : {}),
						title: text(data, "title"),
						criteria: text(data, "criteria"),
						context: text(data, "context"),
					},
				});
			}}
		>
			<h4 id={heading}>{t("create")}</h4>
			<Field name="name" label={t("name")} value={title.slice(0, 100)} max={100} />
			<div className={styles.line}>
				<Field name="repo" label={t("repo")} value={repo} max={160} />
				<Field name="item" label={t("item")} value={linked} max={180} optional />
			</div>
			<Field name="title" label={t("task")} value={title.slice(0, 200)} />
			<Field name="criteria" label={t("criteria")} value={t("check", title.slice(0, 200))} multiline max={1500} />
			<Field
				name="context"
				label={t("notes")}
				value={(item && !linked ? `${item}\n${evidence}` : evidence).slice(0, 3000)}
				optional
				multiline
				max={3000}
			/>
			<div>
				<Button type="submit" density="compact" pending={pending}>
					{t("create")}
				</Button>
			</div>
		</form>
	);
}

type LinkProps = { plan: Mission; write: ThingViewProps<typeof MissionKind, typeof READ>["held"]["can"]["write"] };
function PipelinePicker(props: LinkProps) {
	const { t } = useMessages(words);
	const id = useId();
	const root = useWorkspace(PI_WORKSPACE, ["info"]);
	const pi = root.kind === "ready" ? root.held.data.info.workspace : undefined;
	const pipelines = useThings(pi ?? PI_WORKSPACE, { kind: PipelineKind });
	const [selection, select] = useState("");
	const fallback = <LinkedReviews plan={props.plan} />;
	if (root.kind === "failed")
		return (
			<>
				<ErrorLine text={root.error} />
				{fallback}
			</>
		);
	if (pipelines.kind === "failed")
		return (
			<>
				<ErrorLine text={pipelines.error} />
				{fallback}
			</>
		);
	if (!pi || pipelines.kind !== "ready")
		return (
			<>
				<p>{t("loading")}</p>
				{fallback}
			</>
		);
	const rows = pipelines.rows;
	if (!rows.length)
		return (
			<>
				<p>{t("noPipeline")}</p>
				{fallback}
			</>
		);
	const selected = selection ? rows.find((row) => row.thing === selection) : rows.length === 1 ? rows[0] : undefined;
	return (
		<div className={styles.stack}>
			<div className={styles.field}>
				<label htmlFor={id}>{t("pipeline")}</label>
				<select id={id} value={selected?.thing ?? ""} onChange={(e) => select(e.target.value)}>
					{!selected && (
						<option value="" disabled>
							{t("choose")}
						</option>
					)}
					{rows.map((row) => (
						<option key={row.thing} value={row.thing}>
							{row.name}
						</option>
					))}
				</select>
			</div>
			{selected ? (
				<LinkedPipeline key={selected.thing} {...props} pi={pi} pipeline={selected.thing as PipelineId} />
			) : (
				fallback
			)}
		</div>
	);
}
function LinkedPipeline({ pi, pipeline, plan, write }: LinkProps & { pi: WorkspaceId; pipeline: PipelineId }) {
	const { t } = useMessages(words);
	const result = useThing(PipelineKind, pi, pipeline, SNAPSHOT);
	const held = result.kind === "ready" ? result.held : undefined;
	const queue = held?.can.write;
	const action = useAction(held);
	const [skipped, setSkipped] = useState(false);
	const latest = useRef(held?.data.snapshot);
	useEffect(() => {
		latest.current = held?.data.snapshot;
		return () => {
			latest.current = undefined;
		};
	}, [held?.data.snapshot]);
	if (!held)
		return (
			<>
				{result.kind === "failed" ? <ErrorLine text={result.error} /> : <p>{t("loading")}</p>}
				<LinkedReviews plan={plan} />
			</>
		);
	return (
		<>
			<LinkedReviews
				plan={plan}
				snapshot={held.data.snapshot}
				pending={action.pending}
				enqueue={
					write && queue
						? async (task, item, kind) => {
								setSkipped(false);
								const response = await action.run(async (ctx) => {
									const checked = await write.prepareReview({ task, revision: plan.revision }, ctx);
									if (checked.item.toLowerCase() !== item.toLowerCase()) return { queued: 0 };
									const current = latest.current;
									const match = current?.items.find((row) => row.id === item);
									if (!current || !match) return { queued: 0 };
									const options = handoff(match, current);
									if (!kind) return options.review ? queue.queue({ items: [item] }, ctx) : { queued: 0 };
									if (options.implementation !== kind) return { queued: 0 };
									await queue.queueAction({ item, action: kind }, ctx);
									return { queued: 1 };
								});
								if (response.kind === "done" && !response.value.queued) setSkipped(true);
							}
						: undefined
				}
			/>
			{action.error && <ErrorLine text={action.error} />}
			{skipped && <ErrorLine text={t("notQueued")} />}
		</>
	);
}
type Implementation = "work" | "fix";
function handoff(item: WorkItem, snapshot: PipelineSnapshot) {
	const { settings } = snapshot;
	const pending = pendingSteps(item);
	const reviewBlock = policyBlock(settings, item.repo, "review");
	const review = !pending && !reviewBlock && ["backlog", "reviewed", "failed"].includes(item.status);
	const reason = decision(item);
	const kind: Implementation | undefined =
		item.type === "issue" && item.review?.verdict === "fix" && (reason === "implement" || reason === "resolve")
			? "work"
			: item.type === "pr" && reason === "resolve"
				? "fix"
				: undefined;
	const block = kind && actionBlock(item, kind, settings);
	return {
		review,
		implementation: block ? undefined : kind,
		block: block ?? (!kind && !pending ? reviewBlock : undefined),
		reason,
	};
}

export function LinkedReviews({
	plan,
	snapshot,
	pending,
	enqueue,
}: {
	plan: Mission;
	snapshot?: PipelineSnapshot;
	pending?: boolean;
	enqueue?: ((task: number, item: string, kind?: Implementation) => void) | undefined;
}) {
	const { t } = useMessages(words);
	const items = new Map(snapshot?.items.map((item) => [item.id.toLowerCase(), item]));
	return (
		<ul className={styles.tasks}>
			{plan.tasks.map((task) => {
				const waiting = waitingFor(task, plan.tasks);
				const item = task.item ? items.get(task.item.toLowerCase()) : undefined;
				const available = ready(task, plan.tasks);
				const options = available && item && snapshot ? handoff(item, snapshot) : undefined;
				const kind = options?.implementation;
				const verify = t(task.evidence.trim() ? "accept" : "verify");
				function next() {
					if (task.accepted) return;
					if (waiting.length)
						return t("waiting", waiting.map((other) => `${other.repo} · ${other.title}`).join(", "));
					if (!task.item) return verify;
					if (!snapshot) return;
					if (!item) return t("missing");
					if (pendingSteps(item)) return t("pendingSteps");
					if (item.actions.some(stalled)) return t("inspect");
					if (item.status === "ignored") return t("restore");
					if (!enqueue) return t("readOnly");
					if (options?.block) return options.block;
					if (options?.reason === "recheck") return t("recheck");
					if (item.status === "reviewed" && !kind) return verify;
					return;
				}
				const hint = next();
				return (
					<li key={task.id} className={styles.record}>
						<div className={styles.line}>
							<strong className={styles.title}>{task.title}</strong>
							<strong className={waiting.length ? styles.waiting : task.accepted ? styles.accepted : undefined}>
								{t(task.accepted ? "done" : waiting.length ? "blocked" : "ready")}
							</strong>
						</div>
						<div className={styles.meta}>
							{task.item ?? task.repo} · {t(task.priority)} · {money(task.spent)}
							{item && (
								<span aria-live="polite">
									{" "}
									· {t(item.status)}
									{item.stale && ` · ${t("stale")}`}
								</span>
							)}
						</div>
						<p>
							{t("criteria")}: {task.criteria}
						</p>
						{task.evidence && (
							<p>
								{t("evidence")}: {task.evidence}
							</p>
						)}
						{hint && <p>{hint}</p>}
						{enqueue && item && (kind || options?.review) && (
							<div className={styles.line}>
								{kind && (
									<Button
										type="button"
										density="compact"
										disabled={!!pending}
										aria-label={`${t(kind)} · ${item.id}`}
										onClick={() => enqueue(task.id, item.id, kind)}
									>
										{t(kind)}
									</Button>
								)}
								{options?.review && (
									<Button
										type="button"
										density="compact"
										disabled={!!pending}
										aria-label={t("reviewFor", item.id)}
										onClick={() => enqueue(task.id, item.id)}
									>
										{t("queue")}
									</Button>
								)}
							</div>
						)}
					</li>
				);
			})}
		</ul>
	);
}
