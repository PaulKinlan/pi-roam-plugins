// A modelling project's page: a 3D editor. The model fills the stage (drag to turn, presets and display toggles on a
// floating toolbar, part visibility, a Z slice), with Build, Verify and Scan floating over it and a prompt box to ask
// the project's chat for a change. The panel on the right holds the exports, the last run and the parts, the script
// editor, and the project's fields and files.

import { Button, Chip, Text, TextArea } from "@earendil-works/elanor-react";
import { PI_WORKSPACE } from "@earendil-works/pi-roam/v1";
import {
	ArrowUpwardIcon,
	BuildIcon,
	ChatBubbleIcon,
	ChevronLeftIcon,
	ChevronRightIcon,
	ErrorLine,
	LayersIcon,
	RefreshIcon,
	StopCircleIcon,
	TaskAltIcon,
	type ThingViewProps,
	useAction,
	useMessages,
	useThing,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useState } from "react";
import { ChatTranscript } from "./chat-panel.tsx";
import {
	PROJECT_STATUSES,
	type ProjectChange,
	type ProjectKind,
	type ProjectStatus,
	type ShopFile,
	type WorkshopId,
	WorkshopKind,
} from "./contract.ts";
import { useDictation } from "./dictation.ts";
import { type ChipTone, Field } from "./fields.tsx";
import { fullPath, useFiles } from "./file-access.tsx";
import { bytes, day } from "./format.ts";
import { MicGlyph } from "./glyphs.tsx";
import { AttachImage, InspirationStrip, useInspiration } from "./inspiration.tsx";
import { FileModel } from "./library.tsx";
import { messages } from "./messages.ts";
import type { ModelInfo } from "./model-view.tsx";
import { Prepare } from "./prepare.tsx";
import { PrintAdvisor } from "./print-advisor.tsx";
import styles from "./shop.module.css";

/** What the view reads: its registration's `read` (`web.tsx`), there in `held.data` from the first render. */
export const PROJECT_READ = ["doc", "work", "lab"] as const;

/** The panel's tabs. */
type Tab = "prepare" | "model" | "scripts" | "chat" | "details";

/** The views the toolbar turns the model to. */
const PRESETS = ["iso", "front", "right", "top"] as const;

/** The message naming a view preset. */
const PRESET_LABEL: Record<(typeof PRESETS)[number], string> = {
	iso: "viewIso",
	front: "viewFront",
	right: "viewRight",
	top: "viewTop",
};

/** The tint of each stage's chip: verifying asks for a look, ready is done, printing is in flight. */
export const PROJECT_TONE: Record<ProjectStatus, ChipTone> = {
	idea: "neutral",
	designing: "neutral",
	verifying: "warning",
	ready: "positive",
	printing: "warning",
	done: "positive",
	archived: "neutral",
};

/** The message naming a project's stage. */
export function projectLabel(t: (key: string) => string, status: string): string {
	switch (status) {
		case "idea":
			return t("statusIdea");
		case "designing":
			return t("statusDesigning");
		case "verifying":
			return t("statusVerifying");
		case "ready":
			return t("statusReady");
		case "printing":
			return t("statusPrinting");
		case "done":
			return t("statusDone");
		case "archived":
			return t("statusArchived");
		default:
			return status;
	}
}

/** The modelling workspace's folder on This device, from the workshop's scan (undefined while unknown). */
export function useWorkshopRoot(): string | undefined {
	const list = useThings(PI_WORKSPACE, { kind: WorkshopKind });
	const row = list.kind === "ready" ? list.rows[0] : undefined;
	const hold = useThing(WorkshopKind, PI_WORKSPACE, row?.thing as unknown as WorkshopId | undefined, ["doc"]);
	return hold.kind === "ready" ? hold.held.data.doc.root : undefined;
}

/** What a project's stage means, in a line below the selector. */
function stageHint(t: (key: string) => string, status: string): string {
	switch (status) {
		case "idea":
			return t("stageHintIdea");
		case "designing":
			return t("stageHintDesigning");
		case "verifying":
			return t("stageHintVerifying");
		case "ready":
			return t("stageHintReady");
		case "printing":
			return t("stageHintPrinting");
		case "done":
			return t("stageHintDone");
		case "archived":
			return t("stageHintArchived");
		default:
			return "";
	}
}

/** A `rgb()` colour from a parser part's colour (three 0–1 numbers). */
function rgb(color: readonly number[]): string {
	const c = (v: number | undefined): number => Math.max(0, Math.min(255, Math.round((v ?? 0.5) * 255)));
	return `rgb(${c(color[0])}, ${c(color[1])}, ${c(color[2])})`;
}

/** A modelling project: the 3D stage, its tools, the prompt box and the panel. */
export type ProjectProps = ThingViewProps<typeof ProjectKind, typeof PROJECT_READ>;
export function ProjectScreen(props: ProjectProps) {
	return <ProjectEditor key={props.thing} {...props} />;
}
type ScriptDraft = { original: string; text: string };
function ProjectEditor({ held, workspace }: ProjectProps) {
	const { doc, work, lab } = held.data;
	const write = held.can.write; // undefined without Write
	const action = useAction(held);

	const { t } = useMessages(messages);
	const now = Date.now();
	const files = useFiles(workspace);
	const root = useWorkshopRoot();
	const inspiration = useInspiration(files, root);
	const dictation = useDictation((heard) =>
		setPrompt((cur) => (cur.trim() === "" ? heard : `${cur.trimEnd()} ${heard}`)),
	);
	const [panelOpen, setPanelOpen] = useState(true);
	const tr = t as unknown as (key: string) => string;
	const set = (change: ProjectChange) => {
		if (write !== undefined) void action.run((ctx) => write.update(change, ctx));
	};
	const saveField =
		(toChange: (next: string) => ProjectChange) =>
		async (next: string): Promise<boolean> => {
			if (write === undefined) return false;
			const result = await action.overlap((ctx) => write.update(toChange(next), ctx));
			return result.kind === "done";
		};

	// ---- The 3D stage: export, view, display and parts -----------------------------------------------------------
	const exports = doc.files.exports;
	const [chosenExport, setChosenExport] = useState<string | undefined>(undefined);
	const shownExport =
		chosenExport !== undefined && exports.some((row) => row.path === chosenExport)
			? chosenExport
			: (exports.find((row) => row.name.toLowerCase().endsWith(".3mf")) ?? exports[0])?.path;
	const model = shownExport === undefined ? undefined : (exports.find((row) => row.path === shownExport) ?? undefined);
	const plateCount = lab.slices.filter((s) => s.file === model?.path && s.modifiedAt === model.modifiedAt).length;
	const [info, setInfo] = useState<ModelInfo | undefined>(undefined);
	const [preset, setPreset] = useState<string>("iso");
	const [reset, setReset] = useState(0);
	const [hidden, setHidden] = useState<readonly number[]>([]);
	const [edges, setEdges] = useState(false);
	const [xray, setXray] = useState(false);
	const [plate, setPlate] = useState(true);
	const [sliceOn, setSliceOn] = useState(false);
	const [sliceZ, setSliceZ] = useState(0);
	// biome-ignore lint/correctness/useExhaustiveDependencies: the shown export is what resets them
	useEffect(() => {
		setInfo(undefined);
		setHidden([]);
		setSliceOn(false);
		setSliceZ(0);
	}, [shownExport, model?.modifiedAt]);
	const sliceMax = Math.ceil(info?.size[2] ?? 100);
	const slice = sliceOn ? (info?.minZ ?? 0) + Math.min(sliceZ, sliceMax) : null;

	// ---- The runs ------------------------------------------------------------------------------------------------
	const run = work.lastRun;
	const [running, setRunning] = useState<"build" | "verify">();
	const build = () => {
		if (write === undefined) return;
		setRunning("build");
		void action.run((ctx) => write.build({}, ctx)).then(() => setRunning(undefined));
	};
	const verify = () => {
		if (write === undefined) return;
		setRunning("verify");
		void action
			.run((ctx) => write.verify(shownExport === undefined ? {} : { file: shownExport }, ctx))
			.then(() => setRunning(undefined));
	};

	// ---- The script editor (only read when its tab shows) --------------------------------------------------------
	const scripts = doc.files.scripts;
	const [tab, setTab] = useState<Tab>("model");
	const [editing, setEditing] = useState<string | undefined>(undefined);
	const shownScript =
		editing !== undefined && scripts.some((row) => row.path === editing) ? editing : scripts[0]?.path;
	// Keep unsaved text per file, independent of the inspector's current tab.
	const [drafts, setDrafts] = useState<ReadonlyMap<string, ScriptDraft>>(new Map());
	const [loaded, setLoaded] = useState<{ path: string; text: string }>();
	const [saved, setSaved] = useState<string>();
	const [saving, setSaving] = useState(false);
	const [conflict, setConflict] = useState<string>();
	const draft = shownScript ? drafts.get(shownScript) : undefined;
	const text = draft?.text ?? (loaded?.path === shownScript ? loaded?.text : undefined);
	const dirtyScript = scripts.find((row) => drafts.has(row.path));
	const dirty = draft !== undefined;
	const readScript = useEffectEvent(action.overlap);
	const modified = scripts.find((row) => row.path === shownScript)?.modifiedAt;
	// biome-ignore lint/correctness/useExhaustiveDependencies: refresh clean files when a scan detects a new timestamp
	useEffect(() => {
		setLoaded(undefined);
		if (tab !== "scripts" || !shownScript || !write || dirty) return;
		let cancelled = false;
		void readScript((ctx) => write.readFile({ path: shownScript }, ctx)).then((result) => {
			if (!cancelled && result.kind === "done") setLoaded({ path: shownScript, text: result.value.text });
		});
		return () => {
			cancelled = true;
		};
	}, [tab, shownScript, write, modified, dirty]);
	const changeDraft = (path: string, next: ScriptDraft | undefined) => {
		setDrafts((current) => {
			const updated = new Map(current);
			if (next && next.original !== next.text) updated.set(path, next);
			else updated.delete(path);
			return updated;
		});
		setSaved(undefined);
	};
	const saveScript = async () => {
		if (!write || !shownScript || !draft || saving) return;
		const path = shownScript;
		setSaving(true);
		try {
			// A project chat can change a file while the inspector is closed. Check before overwriting it.
			const result = await action.overlap(async (ctx) => {
				const disk = await write.readFile({ path }, ctx);
				if (disk.text !== draft.original && disk.text !== draft.text)
					return { kind: "conflict" as const, text: disk.text };
				if (disk.text !== draft.text) await write.writeFile({ path, text: draft.text }, ctx);
				return { kind: "saved" as const, text: draft.text };
			});
			if (result.kind !== "done") return;

			if (result.value.kind === "conflict") {
				setConflict(path);
				return;
			}
			changeDraft(path, undefined);
			setConflict(undefined);
			setSaved(path);
		} finally {
			setSaving(false);
		}
	};

	// ---- The chat: the prompt box over the stage -----------------------------------------------------------------
	const [prompt, setPrompt] = useState("");
	const [asking, setAsking] = useState(false);
	const chat = work.chat;
	const ask = () => {
		if (write === undefined || prompt.trim() === "") return;
		const full = prompt.trim() + inspiration.note();
		setAsking(true);
		void action
			.run((ctx) => write.prompt({ text: full }, ctx))
			.then((result) => {
				setAsking(false);
				if (result.kind === "done") {
					setPrompt("");
					inspiration.clear();
					setPanelOpen(true);
					setTab("chat");
				}
			});
	};

	const scanned = doc.scannedAt !== 0;
	const ago = (at: number): string => {
		const minutes = Math.floor(Math.max(0, now - at) / 60_000);
		if (minutes < 1) return t("agoJustNow");
		if (minutes < 60) return t("agoMinutes", minutes);
		const hours = Math.floor(minutes / 60);
		if (hours < 24) return t("agoHours", hours);
		return t("agoDays", Math.floor(hours / 24));
	};
	const toggleHidden = (id: number) =>
		setHidden((current) => (current.includes(id) ? current.filter((each) => each !== id) : [...current, id]));
	const toggleSlice = () => {
		if (!sliceOn) setSliceZ((z) => (z > 0 ? z : Math.round((info?.size[2] ?? 100) * 0.6)));
		setSliceOn((on) => !on);
	};

	return (
		<div className={styles.editor} data-project={doc.status}>
			<header className={styles.projectHeader}>
				<strong title={model?.path ?? doc.folder}>{model?.name ?? doc.folder}</strong>
				{write !== undefined && (
					<div className={styles.projectActions}>
						<button
							type="button"
							className={styles.actionButton}
							data-kind="primary"
							aria-busy={running === "build"}
							disabled={!!running || saving || !scripts.length}
							data-shop-build=""
							title={!scripts.length ? t("noBuild") : dirtyScript ? t("saveBeforeBuild") : t("buildHint")}
							onClick={() => {
								if (dirtyScript) {
									setEditing(dirtyScript.path);
									setTab("scripts");
									setPanelOpen(true);
								} else build();
							}}
						>
							<BuildIcon />
							{running === "build" ? t("buildingNow") : dirtyScript ? t("reviewEdits") : t("btnBuild")}
						</button>
						<button
							type="button"
							className={styles.actionButton}
							data-kind="secondary"
							aria-busy={running === "verify"}
							disabled={!!running || !shownExport || saving}
							data-shop-verify=""
							title={t("verifyHint")}
							onClick={verify}
						>
							<TaskAltIcon />
							{running === "verify" ? t("verifyingNow") : t("btnVerify")}
						</button>
						<button
							type="button"
							className={styles.actionButton}
							data-kind="ghost"
							disabled={action.pending}
							data-shop-scan=""
							title={t("scanHint")}
							onClick={() => {
								void action.run((ctx) => write.scan(ctx));
							}}
						>
							<RefreshIcon />
							{t("scan")}
						</button>
					</div>
				)}
			</header>
			<div className={styles.canvas}>
				{/* ---- The stage: the model and what floats over it ---- */}
				<div className={styles.stage} data-shop-stage="">
					{model !== undefined && root !== undefined ? (
						<FileModel
							key={`${model.path}:${model.modifiedAt}`}
							className={styles.stageViewer}
							files={files}
							path={fullPath(root, model.path)}
							name={model.name}
							onInfo={setInfo}
							preset={preset}
							reset={reset}
							hiddenParts={hidden}
							options={{ edges, xray, plate }}
							slice={slice}
						/>
					) : (
						<div className={styles.stageEmpty}>
							<span className={styles.stageEmptyIcon} aria-hidden="true">
								<LayersIcon />
							</span>
							<Text className={styles.stageEmptyTitle}>{t("stageEmptyTitle")}</Text>
							<Text className={styles.hint}>
								{doc.scanError !== "" ? doc.scanError : scanned ? t("projectNoModel") : t("neverScanned")}
							</Text>
						</div>
					)}

					{/* Left: the toolbar. */}
					{model !== undefined && (
						<div className={styles.toolbar} role="toolbar" aria-label={t("toolbar")} data-shop-toolbar="">
							{PRESETS.map((name) => {
								const active = preset === name;
								return (
									<button
										key={name}
										type="button"
										className={styles.toolButton}
										data-shop-preset={name}
										aria-pressed={active}
										onClick={() => {
											if (active) setReset((n) => n + 1);
											else setPreset(name);
										}}
									>
										{tr(PRESET_LABEL[name])}
									</button>
								);
							})}
							<span className={styles.toolDivider} aria-hidden="true" />
							<button
								type="button"
								className={styles.toolButton}
								data-shop-toggle="edges"
								aria-pressed={edges}
								onClick={() => setEdges((on) => !on)}
							>
								{t("toggleEdges")}
							</button>
							<button
								type="button"
								className={styles.toolButton}
								data-shop-toggle="xray"
								aria-pressed={xray}
								onClick={() => setXray((on) => !on)}
							>
								{t("toggleXray")}
							</button>
							<button
								type="button"
								className={styles.toolButton}
								data-shop-toggle="plate"
								aria-pressed={plate}
								onClick={() => setPlate((on) => !on)}
							>
								{t("togglePlate")}
							</button>
							<button
								type="button"
								className={styles.toolButton}
								data-shop-toggle="slice"
								aria-pressed={sliceOn}
								onClick={toggleSlice}
							>
								{t("toggleSlice")}
							</button>
						</div>
					)}

					{/* A failure, over the stage. */}
					{action.error !== undefined && (
						<div className={styles.stageError} data-shop-stage-error="">
							<ErrorLine text={action.error} />
						</div>
					)}
				</div>

				{/* ---- The panel: the model's files and parts, the scripts, the project's own fields ---- */}
				{panelOpen ? (
					<aside className={styles.panel} data-shop-panel={tab}>
						<div className={styles.tabs} role="tablist" aria-label={t("projectPanel")}>
							{(["model", "prepare", "scripts", "chat", "details"] as const).map((name) => {
								const active = tab === name;
								const label =
									name === "prepare"
										? t("preparePrint")
										: name === "model"
											? t("tabModel")
											: name === "scripts"
												? t("tabScripts")
												: name === "chat"
													? t("chatTab")
													: t("tabDetails");
								return (
									<button
										key={name}
										type="button"
										role="tab"
										aria-selected={active}
										data-shop-tab={name}
										onClick={() => setTab(name)}
									>
										{label}
										{name === "prepare" && plateCount > 0 ? ` · ${plateCount}` : null}
									</button>
								);
							})}
							<button
								type="button"
								className={styles.panelToggle}
								data-shop-panel-toggle=""
								aria-label={t("hidePanel")}
								title={t("hidePanel")}
								onClick={() => setPanelOpen(false)}
							>
								<ChevronRightIcon />
							</button>
						</div>
						{tab === "chat" ? (
							<div className={styles.panelChatBody} data-shop-chat-panel="">
								{chat === "" ? (
									<Text className={styles.hint}>{t("projectChatHint")}</Text>
								) : (
									<ChatTranscript session={chat} />
								)}
							</div>
						) : (
							<div className={styles.panelBody}>
								{tab === "prepare" &&
									(model && /\.(3mf|stl|obj)$/i.test(model.name) ? (
										<Prepare
											key={`${model.path}:${model.modifiedAt}`}
											held={held}
											workspace={workspace}
											model={model}
											root={root}
											select={(path) => {
												setChosenExport(path);
												setTab("model");
											}}
										/>
									) : (
										<p>{t("selectMesh")}</p>
									))}
								{tab === "model" && (
									<>
										{run.at !== 0 && (
											<details
												key={run.at}
												className={styles.runDetails}
												data-shop-run={run.ok ? "ok" : "failed"}
												open={!run.ok}
											>
												<summary>{`${run.kind === "build" ? t("btnBuild") : t("btnVerify")} · ${run.ok ? t("runOk") : t("runFailed")} · ${ago(run.at)}`}</summary>
												<pre className={styles.console} data-shop-run-output="">
													{run.output}
												</pre>
												{!run.ok && !doc.files.checks.length && write !== undefined && (
													<Button
														hierarchy="secondary"
														density="compact"
														data-shop-fix=""
														onClick={() => setPrompt(t("fixPrompt"))}
													>
														{t("askFix")}
													</Button>
												)}
											</details>
										)}
										{info && (
											<PrintAdvisor
												key={shownExport}
												info={info}
												review={
													write && model
														? (message) => {
																setPrompt((current) =>
																	[current, `${message} (${model.path})`].filter(Boolean).join("\n"),
																);
																document
																	.querySelector<HTMLTextAreaElement>(
																		"[data-project] [data-shop-composer] textarea",
																	)
																	?.focus();
															}
														: undefined
												}
											/>
										)}
										{doc.files.checks.length > 0 && (
											<section className={styles.checks} data-shop-checks="">
												<h3 className={styles.panelTitle}>{t("scanChecks")}</h3>
												<ul className={styles.checkList}>
													{doc.files.checks.map((check) => (
														<li key={check} className={styles.check}>
															<span className={styles.checkMark}>!</span>
															<span>{check}</span>
														</li>
													))}
												</ul>
												{write !== undefined && (
													<div className={styles.actions}>
														<Button
															hierarchy="secondary"
															density="compact"
															data-shop-fix={""}
															onClick={() => setPrompt(t("fixPrompt"))}
														>
															{t("askFix")}
														</Button>
													</div>
												)}
											</section>
										)}
										<section className={styles.panelSection} data-shop-files="exports">
											<h3 className={styles.panelTitle}>{`${t("filesExports")} · ${exports.length}`}</h3>
											{exports.length === 0 ? (
												<Text className={styles.hint}>{t("projectNoModel")}</Text>
											) : (
												<ul className={styles.exportList}>
													{exports.map((row) => {
														const active = row.path === shownExport;
														return (
															<li key={row.path}>
																<button
																	type="button"
																	className={styles.exportRow}
																	data-shop-export={row.path}
																	aria-pressed={active}
																	onClick={() => setChosenExport(row.path)}
																>
																	<span className={styles.exportName}>{row.name}</span>
																	<span
																		className={styles.exportMeta}
																	>{`${bytes(row.sizeBytes)} · ${day(row.modifiedAt)}`}</span>
																</button>
															</li>
														);
													})}
												</ul>
											)}
										</section>
										{info !== undefined && info.parts.length > 0 && (
											<section className={styles.panelSection} data-shop-parts="">
												<h3 className={styles.panelTitle}>{`${t("partsTitle")} · ${info.parts.length}`}</h3>
												<ul className={styles.partList}>
													{info.parts.map((part) => {
														const visible = !hidden.includes(part.id);
														return (
															<li key={part.id}>
																<button
																	type="button"
																	className={styles.partRow}
																	data-shop-part={part.id}
																	aria-pressed={visible}
																	onClick={() => toggleHidden(part.id)}
																>
																	<span
																		className={styles.partSwatch}
																		style={{ background: rgb(part.color) }}
																		aria-hidden="true"
																	/>
																	<span className={styles.partName}>{part.name}</span>
																	<span className={styles.partMeta}>
																		{t("modelTriangles", part.triangles)}
																	</span>
																</button>
															</li>
														);
													})}
												</ul>
												<Text className={styles.hint}>{t("partsHint")}</Text>
											</section>
										)}
									</>
								)}
								{tab === "scripts" && (
									<section className={styles.panelSection} data-shop-project-editor="">
										{scripts.length === 0 ? (
											<Text className={styles.hint}>{t("filesNone")}</Text>
										) : (
											<>
												<div className={styles.chips}>
													{scripts.map((row) => {
														const active = row.path === shownScript;
														return (
															<Chip.Root
																key={row.path}
																density="compact"
																variant={active ? "soft" : "outline"}
																render={
																	<button
																		type="button"
																		aria-pressed={active}
																		data-shop-script={row.path}
																		onClick={() => setEditing(row.path)}
																	/>
																}
															>
																<Chip.Label>
																	{row.name}
																	{drafts.has(row.path) ? " *" : ""}
																</Chip.Label>
															</Chip.Root>
														);
													})}
												</div>
												{write === undefined ? (
													<Text className={styles.hint}>{t("readOnly")}</Text>
												) : text === undefined ? (
													<Text className={styles.hint}>…</Text>
												) : (
													<>
														<div className={styles.actions}>
															<Button
																hierarchy="secondary"
																density="compact"
																pending={saving}
																disabled={!draft || saving || !!running}
																data-shop-save-script=""
																onClick={() => void saveScript()}
															>
																{saving ? t("saving") : t("saveScript")}
															</Button>
															{draft && shownScript && (
																<Button
																	density="compact"
																	hierarchy="secondary"
																	disabled={saving}
																	data-shop-discard=""
																	onClick={() => {
																		changeDraft(shownScript, undefined);
																		setConflict(undefined);
																	}}
																>
																	{t("discardScript")}
																</Button>
															)}
														</div>
														<output
															className={styles.hint}
															data-shop-saved={saved && saved === shownScript ? "" : undefined}
														>
															{draft
																? conflict === shownScript
																	? t("scriptConflict")
																	: t("saveBeforeBuild")
																: saved && saved === shownScript
																	? t("saved")
																	: null}
														</output>
														<TextArea
															className={styles.codeEditor}
															aria-label={shownScript ?? t("projectEditor")}
															monospace
															rows={18}
															value={text}
															readOnly={saving}
															onKeyDown={(event) => {
																if (
																	(event.ctrlKey || event.metaKey) &&
																	event.key.toLowerCase() === "s"
																) {
																	event.preventDefault();
																	if (!running) void saveScript();
																}
															}}
															onChange={(event) => {
																if (shownScript)
																	changeDraft(shownScript, {
																		original: draft?.original ?? text,
																		text: event.currentTarget.value,
																	});
															}}
														/>
													</>
												)}
											</>
										)}
									</section>
								)}
								{tab === "details" && (
									<div className={styles.detailsTab}>
										<section className={styles.panelSection}>
											<label className={styles.panelTitle} htmlFor="shop-project-stage">
												{t("stageLabel")}
											</label>
											<select
												id="shop-project-stage"
												value={doc.status}
												disabled={!write}
												onChange={(event) => set({ status: event.currentTarget.value as ProjectStatus })}
											>
												{PROJECT_STATUSES.map((status) => (
													<option key={status} value={status}>
														{projectLabel(tr, status)}
													</option>
												))}
											</select>
											<span className={styles.hint} data-shop-stage-hint={doc.status}>
												{stageHint(tr, doc.status)}
											</span>
										</section>
										<section className={styles.panelSection}>
											<h3 className={styles.panelTitle}>{t("detailsFolder")}</h3>
											<Field
												label={t("fieldFolder")}
												hint={t("hintFolder")}
												value={doc.folder}
												editable={write !== undefined}
												marker="project-folder"
												save={saveField((next) => ({ folder: next.trim() }))}
											/>
											<Text className={styles.hint} data-shop-scanned={doc.scannedAt}>
												{scanned ? t("scanned", ago(doc.scannedAt)) : t("neverScanned")}
											</Text>
											{doc.scanError === "" ? null : <ErrorLine text={doc.scanError} />}
										</section>
										<section className={styles.panelSection}>
											<h3 className={styles.panelTitle}>{t("detailsBrief")}</h3>
											<Field
												label={t("fieldSummary")}
												value={doc.summary}
												multiline
												editable={write !== undefined}
												marker="project-summary"
												save={saveField((next) => ({ summary: next }))}
											/>
											<Field
												label={t("fieldTags")}
												hint={t("hintTags")}
												value={doc.tags}
												editable={write !== undefined}
												marker="project-tags"
												save={saveField((next) => ({ tags: next }))}
											/>
											<Field
												label={t("fieldNotes")}
												hint={t("hintNotes")}
												value={doc.notes}
												multiline
												editable={write !== undefined}
												marker="project-notes"
												save={saveField((next) => ({ notes: next }))}
											/>
										</section>
										<FileGroup title={t("filesRenders")} rows={doc.files.renders} marker="renders" />
										<FileGroup title={t("filesScripts")} rows={doc.files.scripts} marker="scripts" />
										<FileGroup title={t("filesBuilds")} rows={doc.files.builds} marker="builds" />
										<Text className={styles.hint}>{t("projectChatHint")}</Text>
									</div>
								)}
							</div>
						)}
					</aside>
				) : (
					<div className={styles.panelClosed}>
						{chat !== "" && (
							<button
								type="button"
								className={styles.chatLink}
								data-shop-open-chat=""
								aria-label={t("openChat")}
								title={t("openChat")}
								onClick={() => {
									setPanelOpen(true);
									setTab("chat");
								}}
							>
								<ChatBubbleIcon />
							</button>
						)}
						<button
							type="button"
							className={styles.panelToggle}
							data-shop-panel-toggle=""
							aria-label={t("showPanel")}
							title={t("showPanel")}
							onClick={() => setPanelOpen(true)}
						>
							<ChevronLeftIcon />
						</button>
					</div>
				)}
			</div>
			<div className={styles.dock} data-shop-dock="">
				{/* Dock: the Z slice. */}
				{model !== undefined && sliceOn && (
					<div className={styles.sliceBar} data-shop-slice="">
						<LayersIcon />
						<label className={styles.sliceLabel} htmlFor="shop-slice">
							{t("sliceHeight")}
						</label>
						<input
							id="shop-slice"
							type="range"
							min={0}
							max={sliceMax}
							step={0.5}
							value={Math.min(sliceZ, sliceMax)}
							onChange={(event) => setSliceZ(Number(event.currentTarget.value))}
						/>
						<span className={styles.sliceValue}>{`${sliceZ.toFixed(1)} mm`}</span>
					</div>
				)}

				{info !== undefined && (
					<div className={styles.infoRow} data-shop-model-info="">
						<span>{t("modelSize", info.size.map((n) => n.toFixed(1)).join(" × "))}</span>
						<span>{t("modelTriangles", info.triangles)}</span>
						<span className={info.fitsDual ? styles.fitOk : styles.fitBad}>
							{info.fitsDual ? t("modelFitsDual") : info.fitsSingle ? t("modelFitsSingle") : t("modelTooBig")}
						</span>
						{info.parts.length > 1 && <span>{t("modelBodies", info.parts.length)}</span>}
					</div>
				)}
				{/* Bottom-centre: the prompt. */}
				<div className={styles.composer} data-shop-composer="">
					<div className={styles.composerBox}>
						{write === undefined ? null : (
							<InspirationStrip files={files} root={root} inspiration={inspiration} />
						)}
						<div className={styles.composerRow}>
							<textarea
								className={styles.composerInput}
								aria-label={t("projectChat")}
								rows={2}
								disabled={write === undefined || asking}
								placeholder={t("projectChatPlaceholder")}
								value={prompt}
								onChange={(event) => setPrompt(event.currentTarget.value)}
								onKeyDown={(event) => {
									if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
										event.preventDefault();
										ask();
									}
								}}
							/>
							<div className={styles.composerButtons}>
								{write === undefined ? null : (
									<AttachImage inspiration={inspiration} label={t("attachImage")} />
								)}
								{write !== undefined && (
									<button
										type="button"
										className={styles.stageTool}
										data-shop-dictate=""
										aria-pressed={dictation.listening}
										disabled={!dictation.supported}
										title={dictation.supported ? undefined : t("speechUnsupported")}
										onClick={dictation.toggle}
									>
										{dictation.listening ? <StopCircleIcon /> : <MicGlyph />}
										{dictation.listening ? t("stopDictation") : t("dictate")}
									</button>
								)}
								{write !== undefined && (
									<button
										type="button"
										className={styles.actionButton}
										data-kind="primary"
										disabled={asking || prompt.trim() === ""}
										data-shop-ask=""
										onClick={ask}
									>
										<ArrowUpwardIcon />
										{asking ? t("asking") : t("ask")}
									</button>
								)}
							</div>
						</div>
					</div>
				</div>
			</div>
		</div>
	);
}

/** One group of files a scan found: a title with the count, and a row per file with its size and day. */
function FileGroup({
	title,
	rows,
	marker,
}: {
	readonly title: string;
	readonly rows: readonly ShopFile[];
	readonly marker: string;
}) {
	if (rows.length === 0) return null;
	return (
		<section className={styles.fileGroup} data-shop-files={marker}>
			<Text className={styles.sectionTitle}>{`${title} · ${rows.length}`}</Text>
			<ul className={styles.fileList}>
				{rows.map((file) => (
					<li key={file.path} className={styles.fileRow} data-shop-file={file.path}>
						<span className={styles.fileName}>{file.name}</span>
						<span className={styles.fileMeta}>{`${bytes(file.sizeBytes)} · ${day(file.modifiedAt)}`}</span>
					</li>
				))}
			</ul>
		</section>
	);
}
