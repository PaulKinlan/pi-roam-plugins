import { Button } from "@earendil-works/elanor-react";
import { idOf, PI_WORKSPACE, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import {
	ErrorLine,
	type Held,
	useAction,
	useMessages,
	useThing,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { Fragment, useCallback, useLayoutEffect, useRef, useState } from "react";
import ui from "./agent-models.module.css";
import { DEFAULT_AGENTS, profileHome } from "./agents.ts";
import { type AgentId, AgentKind, type AgentRole } from "./contract.ts";
import { messages } from "./messages.ts";
import {
	applyPreview,
	type Binding,
	type Change,
	choiceKey,
	type Group,
	groups,
	offeredChoice,
	type Preset,
	tier,
} from "./model-presets.ts";
import { sdlcPlugin } from "./plugin.ts";
import styles from "./sdlc.module.css";

export const modelMessages = sdlcPlugin.messages(
	{
		en: {
			roster: "Agent assignments",
			duplicateFolder: "More than one Pi Agents project exists at Root. Rename the duplicate to manage models.",
			hint: "Changes apply to future sessions across all pipelines. Inherited agents use the session default or their review lead’s model.",
			agent: "Agent",
			model: "Model",
			provider: "Provider",
			thinking: "Thinking",
			inherit: "Inherited",
			custom: "Assigned",
			invalidChoice: "Unavailable",
			readOnly: "Read only",
			allStates: "All assignments",
			status: "Assignment",
			edit: "Edit",
			editOne: (title: string) => `Edit ${title}`,
			assign: (n: number) => `Edit ${n} selected`,
			selectAll: "Select visible agents",
			pick: (name: string) => `Select ${name}`,
			clear: "Clear selection",
			resetFilters: "Reset filters",
			total: (n: number, total: number) => `${n} of ${total} agents`,
			pickProvider: "Select provider",
			pickModel: "Select model",
			pickThinking: "Select level",
			configure: "Change model",
			restore: "Use inherited model",
			save: "Save assignment",
			balancedHint: (x: number, y: number) =>
				`Economy: ${x} agents · Quality: ${y} agents. Check each assignment in the preview.`,
			target: (n: number) => `${n} selected`,
			notice:
				"Repository content may be sent to the selected provider. Changes apply to future sessions across all pipelines.",
			back: "Back",
			overrideCount: (n: number) => `${n} assigned`,
			inheritCount: (n: number) => `${n} inherited`,
			checkCount: (n: number) => `${n} unavailable`,
			settings: "Edit assignments",
			flash: (provider: string) => `Use Flash · ${provider} · low`,
			planning: "Intake & planning",
			review: "Specialist review",
			delivery: "Implementation & testing",
			release: "Publishing & release",
			operations: "Operations & maintenance",
			search: "Search by agent, role, model or provider",
			group: "Group",
			all: "All groups",
			none: "No matching agents.",
			presets: "Edit all matching",
			preset: "Assignment strategy",
			economy: "Economy",
			balanced: "Balanced",
			quality: "Quality",
			preview: "Preview changes",

			before: "Before",
			after: "After",
			unchanged: "Unchanged",
			confirm:
				"I approve these model and provider changes across all pipelines. Repository content may be sent to the selected providers.",
			apply: (n: number) => `Apply ${n} ${n === 1 ? "change" : "changes"}`,
			cancel: "Cancel",
			done: (n: number) => `Saved ${n} profile ${n === 1 ? "change" : "changes"}.`,
			partial: (n: number) =>
				`Stopped after ${n} confirmed changes. Earlier saves remain. Review the current profiles before retrying.`,
			stale: "Profile, permissions or model availability changed. Cancel and reopen the editor.",

			invalid: "Select an available model and thinking level for each required tier.",
			unavailable: "Profile unavailable",
			loading: "Loading profiles…",
			busy: "A change is already in progress.",
			saving: "Saving…",
			noModels: "No model choices available.",
			identical: "All matching profiles already use these choices.",
		},
	},
	"agent-models",
);
const READ = ["profile"] as const;
type Offered = ReturnType<typeof useSessionModels>;
type ProfileHeld = Held<typeof AgentKind.contract, typeof READ>;
type Registry = Map<AgentRole, Binding>;

const titles = new Map(DEFAULT_AGENTS.map((a) => [a.role, a.title]));
const groupKeys = Object.keys(groups) as Group[];

export function AgentModelPicker({ held, offered }: { held: ProfileHeld; offered: Offered }) {
	const { t } = useMessages(messages);
	const { t: m } = useMessages(modelMessages);
	const action = useAction(held);
	const configure = held.can.configure;
	const profile = held.data.profile;
	const models = offered.kind === "ready" ? offered.rows : undefined;
	const current = profile.model;
	const [error, setError] = useState("");
	const save = async (model?: ModelChoice) => {
		if (!configure || action.pending) throw new Error(m("busy"));
		if (model && (!models || !offeredChoice(models, model))) throw new Error(m("invalid"));
		setError("");
		const result = await action.run((ctx) => configure.setModel(model ? { model } : {}, ctx));
		if (result.kind !== "done") throw new Error(result.kind === "failed" ? result.error : m("busy"));
	};
	const change =
		configure && !action.pending
			? (model?: ModelChoice) => {
					void save(model).catch((reason) => setError(String(reason)));
				}
			: undefined;
	const flashChoices = (models ?? []).flatMap((row) =>
		row.models
			.filter((info) => info.model === "deepseek-v4.1-flash" && info.thinkingLevels.includes("low"))
			.map((info) => ({
				name: models?.some((other) => other.name === row.name && other.provider !== row.provider)
					? `${row.name} (${row.provider})`
					: row.name,
				choice: { provider: row.provider, model: info.model, thinking: "low" as const },
			})),
	);
	return (
		<div className={styles.modelRow} data-sdlc-model={profile.role}>
			<strong>{profile.title}</strong>
			<ModelPicker
				models={models}
				value={current ?? null}
				{...(change ? { onChange: change, onNone: () => change() } : {})}
			/>
			{change &&
				flashChoices.map(
					({ name, choice }) =>
						choiceKey(current) !== choiceKey(choice) && (
							<Button
								key={choice.provider}
								type="button"
								hierarchy="tertiary"
								density="compact"
								onClick={() => change(choice)}
							>
								{t("flashShortcut")} · {name} · {choice.thinking}
							</Button>
						),
				)}
			{current && change && (
				<Button type="button" hierarchy="tertiary" density="compact" onClick={() => change()}>
					{t("modelNone")}
				</Button>
			)}
			{current && models && !offeredChoice(models, current) && <ErrorLine text={t("modelUnavailable")} />}
			{error && <ErrorLine text={error} />}
		</div>
	);
}

type Rows = readonly ProviderRows[];
const roles = groupKeys.flatMap((key) => [...groups[key]]);
const profiles = new Map(DEFAULT_AGENTS.map((p) => [p.role, p]));
type Assignment = { id: string; model?: ModelChoice | undefined; editable: boolean; error?: string | undefined };
type Assignments = ReadonlyMap<AgentRole, Assignment>;
type Context = { registry: Registry; publish: (role: AgentRole, value?: Assignment) => void };

// Keep subscriptions mounted while searching and previewing. A filter must not change an edit in progress.
function ProfileSource({
	pi,
	role,
	agent,
	context,
}: {
	pi: WorkspaceId;
	role: AgentRole;
	agent: AgentId;
	context: Context;
}) {
	const hold = useThing(AgentKind, pi, agent, READ);
	const { t } = useMessages(modelMessages);
	const error =
		hold.kind === "failed"
			? hold.error
			: hold.kind === "ready" && hold.held.data.profile.role !== role
				? t("unavailable")
				: undefined;
	useLayoutEffect(() => {
		if (!error) return;
		context.publish(role, { id: agent, editable: false, error });
		return () => context.publish(role);
	}, [agent, role, error, context]);
	return hold.kind === "ready" && !error ? <BindingSource held={hold.held} id={agent} context={context} /> : null;
}
function BindingSource({ held, id, context }: { held: ProfileHeld; id: AgentId; context: Context }) {
	const { role, model } = held.data.profile;
	const configure = held.can.configure;
	const { run } = useAction(held);
	const { t } = useMessages(modelMessages);
	const allowed = !!configure;
	const key = choiceKey(model);
	const state = useRef({ configure, run, model, t });
	useLayoutEffect(() => {
		state.current = { configure, run, model, t };
	});
	useLayoutEffect(() => {
		const { registry, publish } = context;
		const current = state.current.model;
		if (allowed)
			registry.set(role, {
				id,
				before: current,
				save: async (choice) => {
					const { configure, run, t } = state.current;
					if (!configure || choiceKey(state.current.model) !== key) throw Error(t("stale"));
					const result = await run((ctx) => configure.setModel(choice ? { model: choice } : {}, ctx));
					if (result.kind !== "done") throw Error(result.kind === "failed" ? result.error : t("busy"));
				},
			});
		publish(role, { id, model: current, editable: allowed });
		return () => {
			registry.delete(role);
			publish(role);
		};
	}, [role, id, key, context, allowed]);
	return null;
}
function providerLabel(rows: Rows, id: string) {
	const row = rows.find((r) => r.provider === id);
	return !row ? id : rows.filter((r) => r.name === row.name).length === 1 ? row.name : `${row.name} (${id})`;
}
function label(rows: Rows, choice: ModelChoice) {
	return `${providerLabel(rows, choice.provider)} · ${choice.model} · ${choice.thinking}`;
}

function Fields({
	rows,
	initial,
	change,
	name,
}: {
	rows: Rows;
	initial: ModelChoice | undefined;
	change: (choice: ModelChoice | undefined) => void;
	name: string;
}) {
	const { t } = useMessages(modelMessages);
	const [draft, setDraft] = useState({
		provider: String(initial?.provider ?? ""),
		model: String(initial?.model ?? ""),
		thinking: String(initial?.thinking ?? ""),
	});
	const provider = rows.find((r) => r.provider === draft.provider);
	const info = provider?.models.find((m) => m.model === draft.model);
	function update(next: typeof draft) {
		setDraft(next);
		const choice = next as ModelChoice;
		change(offeredChoice(rows, choice) ? choice : undefined);
	}
	const flash = rows.filter((r) =>
		r.models.some((m) => m.model === "deepseek-v4.1-flash" && m.thinkingLevels.includes("low")),
	);
	return (
		<fieldset className={ui.fields}>
			<legend>{name}</legend>
			<div className={ui.controls}>
				<label>
					{t("provider")}
					<select
						data-provider=""
						value={provider?.provider ?? ""}
						onChange={(e) => update({ provider: e.target.value, model: "", thinking: "" })}
					>
						<option value="">{t("pickProvider")}</option>
						{rows.map((r) => (
							<option key={r.provider} value={r.provider} disabled={!r.models.length}>
								{providerLabel(rows, r.provider)}
							</option>
						))}
					</select>
				</label>
				<label>
					{t("model")}
					<select
						data-model=""
						disabled={!provider}
						value={info?.model ?? ""}
						onChange={(e) => {
							const model = e.target.value;
							const levels = provider?.models.find((m) => m.model === model)?.thinkingLevels;
							update({ ...draft, model, thinking: levels?.length === 1 ? levels[0] : "" });
						}}
					>
						<option value="">{t("pickModel")}</option>
						{provider?.models.map((m) => (
							<option key={m.model} value={m.model}>
								{m.model}
							</option>
						))}
					</select>
				</label>
				<label>
					{t("thinking")}
					<select
						data-thinking=""
						disabled={!info}
						value={draft.thinking}
						onChange={(e) => update({ ...draft, thinking: e.target.value })}
					>
						<option value="">{t("pickThinking")}</option>
						{info?.thinkingLevels.map((level) => (
							<option key={level}>{level}</option>
						))}
					</select>
				</label>
			</div>
			{flash.map((r) => (
				<Button
					key={r.provider}
					density="compact"
					hierarchy="tertiary"
					type="button"
					onClick={() => update({ provider: r.provider, model: "deepseek-v4.1-flash", thinking: "low" })}
				>
					{t("flash", providerLabel(rows, r.provider))}
				</Button>
			))}
		</fieldset>
	);
}

type Mode = Preset | "inherit";
export function PresetEditor({
	rows,
	roles: targets,
	registry,
	onClose,
}: {
	rows: Rows;
	roles: readonly AgentRole[];
	registry: Registry;
	onClose: (notice?: string) => void;
}) {
	const { t } = useMessages(modelMessages);
	const single = targets.length === 1;
	const [original] = useState(() =>
		targets.map((role) => ({ role, id: registry.get(role)?.id, before: registry.get(role)?.before })),
	);
	const [mode, setMode] = useState<Mode>("economy");
	const [picks, setPicks] = useState<{ economy?: ModelChoice | undefined; quality?: ModelChoice | undefined }>(() => ({
		economy: single ? original[0].before : undefined,
	}));
	const [preview, setPreview] = useState<Change[]>();
	const [confirmed, setConfirmed] = useState(false);
	const [error, setError] = useState("");
	const [saving, setSaving] = useState(false);
	const running = useRef(false);
	const latest = useRef(rows);
	useLayoutEffect(() => {
		latest.current = rows;
	}, [rows]);
	const plan: Change[] = original.map(({ role, id, before }) => ({
		role,
		id: id ?? "",
		before,
		after: mode === "inherit" ? undefined : picks[tier(mode, role)],
	}));
	const count = plan.filter((c) => choiceKey(c.before) !== choiceKey(c.after)).length;
	const valid =
		plan.length > 0 && plan.every((c) => c.id && (mode === "inherit" || (c.after && offeredChoice(rows, c.after))));
	const apply = async () => {
		if (!valid || !count || running.current || (!single && (!preview || !confirmed))) return;
		running.current = true;
		setSaving(true);
		setError("");
		try {
			const result = await applyPreview(
				preview ?? plan,
				(c) => (!c.after || offeredChoice(latest.current, c.after) ? registry.get(c.role) : undefined),
				t("stale"),
			);
			if (result.error) {
				setError(`${t("partial", result.saved)} ${result.error}`);
				setConfirmed(false);
			} else onClose(t("done", result.saved));
		} finally {
			running.current = false;
			setSaving(false);
		}
	};
	const editor = useRef<HTMLElement>(null);
	useLayoutEffect(() => {
		editor.current?.focus({ preventScroll: true });
		editor.current?.scrollIntoView({ block: "nearest" });
	}, []);
	const economy = targets.filter((r) => tier("balanced", r) === "economy").length;
	return (
		<section ref={editor} tabIndex={-1} className={ui.editor} aria-label={t("settings")}>
			{!single && <strong>{t("target", targets.length)}</strong>}
			{!preview ? (
				<>
					{single ? (
						original[0].before && (
							<label>
								<input
									type="checkbox"
									disabled={saving}
									checked={mode === "inherit"}
									onChange={(e) => setMode(e.target.checked ? "inherit" : "economy")}
								/>{" "}
								{t("restore")}
							</label>
						)
					) : (
						<div className={ui.controls}>
							<label>
								{t("preset")}
								<select
									data-mode=""
									disabled={saving}
									value={mode}
									onChange={(e) => {
										setMode(e.target.value as Mode);
										setPicks({});
										setError("");
									}}
								>
									<option value="economy">{t("economy")}</option>
									{!single && (
										<>
											<option value="balanced">{t("balanced")}</option>
											<option value="quality">{t("quality")}</option>
										</>
									)}
									<option value="inherit">{t("restore")}</option>
								</select>
							</label>
							{mode === "balanced" && <span>{t("balancedHint", economy, targets.length - economy)}</span>}
						</div>
					)}
					{mode !== "inherit" &&
						(["economy", "quality"] as const)
							.filter((k) => targets.some((r) => tier(mode, r) === k))
							.map((k) => (
								<Fields
									key={mode + k}
									rows={rows}
									initial={picks[k]}
									name={single ? t("configure") : t(k)}
									change={(value) => setPicks((old) => ({ ...old, [k]: value }))}
								/>
							))}
					{mode !== "inherit" && !rows.length && <p>{t("noModels")}</p>}
					{valid && !count && !single && <p>{t("identical")}</p>}
					{single && <p>{t("notice")}</p>}
				</>
			) : (
				<>
					<ul className={ui.preview}>
						{preview.map(({ role, before, after }) => (
							<li key={role}>
								<strong>{titles.get(role)}</strong>
								<span className={ui.before}>
									{t("before")}: {before ? label(rows, before) : t("inherit")}
								</span>
								<span>
									{choiceKey(before) === choiceKey(after)
										? t("unchanged")
										: `${t("after")}: ${after ? label(rows, after) : t("inherit")}`}
								</span>
							</li>
						))}
					</ul>
					<label>
						<input
							type="checkbox"
							checked={confirmed}
							disabled={saving}
							onChange={(e) => setConfirmed(e.target.checked)}
						/>{" "}
						{t("confirm")}
					</label>
					{!valid && <ErrorLine text={t("stale")} />}
				</>
			)}
			<div className={ui.buttons}>
				<Button
					type="button"
					density="compact"
					hierarchy="primary"
					data-commit=""
					disabled={!valid || !count || saving || (!!preview && !confirmed)}
					onClick={() => {
						if (!single && !preview) setPreview(plan);
						else void apply();
					}}
				>
					{saving ? t("saving") : single ? t("save") : preview ? t("apply", count) : t("preview")}
				</Button>
				{preview && (
					<Button
						type="button"
						hierarchy="secondary"
						density="compact"
						disabled={saving}
						onClick={() => {
							setPreview(undefined);
							setConfirmed(false);
						}}
					>
						{t("back")}
					</Button>
				)}
				<Button type="button" density="compact" hierarchy="tertiary" disabled={saving} onClick={() => onClose()}>
					{t("cancel")}
				</Button>
			</div>
			{error && <ErrorLine text={error} />}
		</section>
	);
}

type Filter = "all" | "inherit" | "custom" | "invalidChoice";
export function ModelRoster({
	rows,
	assignments,
	registry,
}: {
	rows: Rows | undefined;
	assignments: Assignments;
	registry: Registry;
}) {
	const { t } = useMessages(modelMessages);
	const { t: m } = useMessages(messages);
	const [query, setQuery] = useState("");
	const [group, setGroup] = useState<Group | "all">("all");
	const [filter, setFilter] = useState<Filter>("all");
	const [selected, setSelected] = useState<AgentRole[]>([]);
	const [editing, setEditing] = useState<AgentRole[]>();
	const [notice, setNotice] = useState("");
	const header = useRef<HTMLInputElement>(null);
	const search = useRef<HTMLInputElement>(null);
	const trigger = useRef<HTMLButtonElement | null>(null);
	const state = (role: AgentRole) => {
		const a = assignments.get(role);
		if (!a) return "loading";
		if (a.error) return "unavailable";
		if (!a.model) return "inherit";
		return rows && !offeredChoice(rows, a.model) ? "invalidChoice" : "custom";
	};
	const matching = groupKeys
		.filter((k) => group === "all" || group === k)
		.map((key) => ({
			key,
			members: groups[key].filter((role) => {
				if (editing?.includes(role)) return true;
				const choice = assignments.get(role)?.model;
				const text = `${role} ${titles.get(role)} ${choice ? label(rows ?? [], choice) : ""}`.toLowerCase();
				return (
					(filter === "all" ||
						state(role) === filter ||
						(filter === "invalidChoice" && state(role) === "unavailable")) &&
					query
						.trim()
						.toLowerCase()
						.split(/\s+/)
						.every((term) => text.includes(term))
				);
			}),
		}))
		.filter((g) => g.members.length);
	const visible = matching.flatMap((g) => g.members);
	const editable = visible.filter((r) => assignments.get(r)?.editable);
	const checked = editable.filter((r) => selected.includes(r));
	const all = !!editable.length && checked.length === editable.length;
	useLayoutEffect(() => {
		if (header.current) header.current.indeterminate = !all && !!checked.length;
	}, [all, checked.length]);
	const reset = () => {
		setSelected([]);
		setNotice("");
	};
	const locked = !!editing;
	function edit(targets: AgentRole[], button: HTMLButtonElement) {
		trigger.current = button;
		setNotice("");
		setEditing(targets);
	}
	function close(message?: string) {
		setEditing(undefined);
		if (message) {
			setNotice(message);
			setSelected([]);
		}
		requestAnimationFrame(() =>
			(trigger.current?.isConnected ? trigger.current : search.current)?.focus({ preventScroll: true }),
		);
	}
	const editor = editing && <PresetEditor rows={rows ?? []} roles={editing} registry={registry} onClose={close} />;
	const invalid = roles.filter((r) => state(r) === "invalidChoice" || state(r) === "unavailable").length;
	return (
		<section className={ui.panel} data-model-roster="">
			<header className={ui.heading}>
				<h3>{m("agentModels")}</h3>
				<div className={ui.stats}>
					<span>{t("overrideCount", roles.filter((r) => state(r) === "custom").length)}</span>
					<span>{t("inheritCount", roles.filter((r) => state(r) === "inherit").length)}</span>
					{invalid > 0 && <strong>{t("checkCount", invalid)}</strong>}
				</div>
			</header>
			<p>{t("hint")}</p>
			<div className={ui.toolbar}>
				<input
					ref={search}
					type="search"
					placeholder={t("search")}
					aria-label={t("search")}
					value={query}
					disabled={locked}
					onChange={(e) => {
						reset();
						setQuery(e.target.value);
					}}
				/>
				<select
					aria-label={t("group")}
					value={group}
					disabled={locked}
					onChange={(e) => {
						reset();
						setGroup(e.target.value as Group | "all");
					}}
				>
					<option value="all">{t("all")}</option>
					{groupKeys.map((k) => (
						<option key={k} value={k}>
							{t(k)}
						</option>
					))}
				</select>
				<select
					aria-label={t("status")}
					value={filter}
					disabled={locked}
					onChange={(e) => {
						reset();
						setFilter(e.target.value as Filter);
					}}
				>
					<option value="all">{t("allStates")}</option>
					{(["inherit", "custom", "invalidChoice"] as const).map((key) => (
						<option key={key} value={key}>
							{t(key)}
						</option>
					))}
				</select>
			</div>
			<div className={ui.buttons} data-selecting={!!checked.length && !locked}>
				<span>{t("total", visible.length, roles.length)}</span>
				{checked.length > 0 && !locked ? (
					<>
						<Button
							density="compact"
							hierarchy="primary"
							data-edit-selection=""
							onClick={(e) => edit(checked, e.currentTarget)}
						>
							{t("assign", checked.length)}
						</Button>
						<Button hierarchy="tertiary" density="compact" onClick={reset}>
							{t("clear")}
						</Button>
					</>
				) : (
					!locked &&
					editable.length > 1 && (
						<Button
							density="compact"
							hierarchy="secondary"
							data-edit-all=""
							onClick={(e) => edit(editable, e.currentTarget)}
						>
							{t("presets")} · {editable.length}
						</Button>
					)
				)}
				{!locked && (group !== "all" || query || filter !== "all") && (
					<Button
						hierarchy="tertiary"
						density="compact"
						onClick={() => {
							reset();
							setQuery("");
							setGroup("all");
							setFilter("all");
						}}
					>
						{t("resetFilters")}
					</Button>
				)}
				<output>{notice}</output>
			</div>
			{editing && editing.length > 1 ? (
				editor
			) : !visible.length ? (
				<p>{t("none")}</p>
			) : (
				<table className={ui.table} aria-label={t("roster")}>
					<thead>
						<tr>
							<th scope="col">
								<input
									type="checkbox"
									ref={header}
									checked={all}
									aria-label={t("selectAll")}
									disabled={locked || !editable.length}
									onChange={() => setSelected(all ? [] : editable)}
								/>
							</th>
							<th scope="col">{t("agent")}</th>
							<th scope="col">{t("model")}</th>
							<th scope="col">{t("thinking")}</th>
							<th scope="col">
								<span className={ui.sr}>{t("edit")}</span>
							</th>
						</tr>
					</thead>
					{matching.map(({ key, members }) => (
						<tbody key={key}>
							<tr className={ui.group}>
								<th scope="rowgroup" colSpan={5}>
									{t(key)} <span>{members.length}</span>
								</th>
							</tr>
							{members.map((role) => {
								const a = assignments.get(role);
								const model = a?.model;
								const name = titles.get(role) ?? role;
								const open = editing?.[0] === role;
								const selectedRow = checked.includes(role);
								return (
									<Fragment key={role}>
										<tr
											className={ui.row}
											data-sdlc-model={role}
											data-highlight={open || selectedRow ? "yes" : undefined}
										>
											<td>
												<input
													type="checkbox"
													aria-label={t("pick", name)}
													checked={selectedRow}
													disabled={!a?.editable || locked}
													onChange={() =>
														setSelected(
															selectedRow ? selected.filter((r) => r !== role) : [...checked, role],
														)
													}
												/>
											</td>
											<th scope="row">{name}</th>
											<td>
												{model ? (
													<>
														<span>{model.model}</span>
														<small>{providerLabel(rows ?? [], model.provider)}</small>
														{state(role) === "invalidChoice" && <strong>{t("invalidChoice")}</strong>}
													</>
												) : (
													<span className={ui.before}>{a?.error ?? t(state(role))}</span>
												)}
											</td>
											<td data-label={t("thinking")} data-empty={!model}>
												{model?.thinking ?? "—"}
											</td>
											<td>
												{a?.editable ? (
													<Button
														data-edit={role}
														aria-label={t("editOne", name)}
														aria-expanded={open}
														density="compact"
														hierarchy="tertiary"
														disabled={locked}
														onClick={(e) => edit([role], e.currentTarget)}
													>
														{t("edit")}
													</Button>
												) : a && !a.error ? (
													t("readOnly")
												) : null}
											</td>
										</tr>
										{open && (
											<tr>
												<td className={ui.expanded} colSpan={5}>
													<p>{profiles.get(role)?.tagline}</p>
													{editor}
												</td>
											</tr>
										)}
									</Fragment>
								);
							})}
						</tbody>
					))}
				</table>
			)}
		</section>
	);
}
export function AgentModelsPanel() {
	const { t } = useMessages(modelMessages);
	const root = useWorkspace(PI_WORKSPACE, ["info", "children"]);
	const pi = root.kind === "ready" ? root.held.data.info.workspace : undefined;
	const offered = useSessionModels(pi, "new");
	const home =
		root.kind === "ready" ? profileHome(root.held.data.info.workspace, root.held.data.children.rows) : undefined;
	const agents = useThings(home ?? PI_WORKSPACE, { kind: AgentKind });
	const [assignments, setAssignments] = useState<Assignments>(new Map());
	const publish = useCallback(
		(role: AgentRole, value?: Assignment) =>
			setAssignments((current) => {
				const next = new Map(current);
				if (value) next.set(role, value);
				else next.delete(role);
				return next;
			}),
		[],
	);
	const [context] = useState<Context>(() => ({ registry: new Map(), publish }));
	if (root.kind === "failed") return <ErrorLine text={root.error} />;
	if (agents.kind === "failed") return <ErrorLine text={agents.error} />;
	if (pi && !home) return <ErrorLine text={t("duplicateFolder")} />;
	if (!home || agents.kind !== "ready") return <p>{t("loading")}</p>;
	const profiles = new Map(assignments);
	const sources = roles.map((role) => {
		const matches = agents.rows.filter((row) => row.name === titles.get(role));
		if (matches.length !== 1) {
			profiles.set(role, { id: "", editable: false, error: t("unavailable") });
			return null;
		}
		const agent = idOf(AgentKind, matches[0]);
		if (!agent) {
			profiles.set(role, { id: "", editable: false, error: t("unavailable") });
			return null;
		}
		return <ProfileSource key={agent} pi={home} agent={agent} role={role} context={context} />;
	});
	return (
		<>
			{sources}
			{offered.kind === "failed" && <ErrorLine text={offered.error} />}
			{offered.kind === "unavailable" && <ErrorLine text={offered.why} />}
			<ModelRoster
				assignments={profiles}
				registry={context.registry}
				rows={offered.kind === "ready" ? offered.rows : undefined}
			/>
		</>
	);
}
