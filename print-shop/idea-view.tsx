// An idea's page: its studio. A dark stage shows the idea's brief — its headline, scores, tags and notes — with the
// stage pills floating over it and a prompt box at the bottom: ask the idea's chat (an agent in the modelling workspace)
// to design and build it. The panel on the right holds its fields, saved as you go.

import { Text } from "@earendil-works/elanor-react";
import {
	ArrowUpwardIcon,
	ChatBubbleIcon,
	ChevronLeftIcon,
	ChevronRightIcon,
	ErrorLine,
	StopCircleIcon,
	type ThingViewProps,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { ChatTranscript } from "./chat-panel.tsx";
import { IDEA_STATUSES, type IdeaChange, type IdeaKind, type IdeaStatus } from "./contract.ts";
import { useDictation } from "./dictation.ts";
import { type ChipTone, Field, ScoreRow } from "./fields.tsx";
import { useFiles } from "./file-access.tsx";
import { MicGlyph } from "./glyphs.tsx";
import { AttachImage, InspirationStrip, useInspiration } from "./inspiration.tsx";
import { messages } from "./messages.ts";
import { useWorkshopRoot } from "./project-view.tsx";
import styles from "./shop.module.css";

/** What the view reads: its registration's `read` (`web.tsx`), there in `held.data` from the first render. */
export const IDEA_READ = ["doc", "work"] as const;

/** The tint of each status' chip: a shipped idea is done, one being built is in flight. */
export const IDEA_TONE: Record<IdeaStatus, ChipTone> = {
	spark: "neutral",
	exploring: "neutral",
	planned: "neutral",
	building: "warning",
	shipped: "positive",
	parked: "neutral",
};

/** The message naming an idea's status. */
export function ideaLabel(t: (key: string) => string, status: string): string {
	switch (status) {
		case "spark":
			return t("statusSpark");
		case "exploring":
			return t("statusExploring");
		case "planned":
			return t("statusPlanned");
		case "building":
			return t("statusBuilding");
		case "shipped":
			return t("statusShipped");
		case "parked":
			return t("statusParked");
		default:
			return status;
	}
}

/** What an idea's status means, in a line below the selector. */
function ideaHint(t: (key: string) => string, status: string): string {
	switch (status) {
		case "spark":
			return t("ideaHintSpark");
		case "exploring":
			return t("ideaHintExploring");
		case "planned":
			return t("ideaHintPlanned");
		case "building":
			return t("ideaHintBuilding");
		case "shipped":
			return t("ideaHintShipped");
		case "parked":
			return t("ideaHintParked");
		default:
			return "";
	}
}

/** One 0–5 score as a meter over the stage: its label, its bars and the number. */
function Meter(props: { readonly label: string; readonly value: number; readonly kind: "impact" | "effort" }) {
	return (
		<div className={styles.ideaMeter} data-shop-meter={props.kind}>
			<span>{`${props.label} · ${props.value}/5`}</span>
			<span className={styles.ideaMeterTrack} aria-hidden="true">
				<span
					className={styles.ideaMeterFill}
					data-kind={props.kind}
					style={{ inlineSize: `${(Math.max(0, Math.min(5, props.value)) / 5) * 100}%` }}
				/>
			</span>
		</div>
	);
}

/** An idea: its studio — the brief on the stage, the prompt box to have it designed and built, and its fields. */
export function IdeaScreen({ held, workspace }: ThingViewProps<typeof IdeaKind, typeof IDEA_READ>) {
	const { doc, work } = held.data;
	const write = held.can.write; // undefined without Write
	const action = useAction(held);

	const { t } = useMessages(messages);
	const tr = t as unknown as (key: string) => string;
	const set = (change: IdeaChange) => {
		if (write !== undefined) void action.run((ctx) => write.update(change, ctx));
	};
	const saveField =
		(toChange: (next: string) => IdeaChange) =>
		async (next: string): Promise<boolean> => {
			if (write === undefined) return false;
			const result = await action.overlap((ctx) => write.update(toChange(next), ctx));
			return result.kind === "done";
		};
	const files = useFiles(workspace);
	const root = useWorkshopRoot();
	const inspiration = useInspiration(files, root);
	const dictation = useDictation((heard) =>
		setPrompt((cur) => (cur.trim() === "" ? heard : `${cur.trimEnd()} ${heard}`)),
	);
	const [panelOpen, setPanelOpen] = useState(true);
	const [prompt, setPrompt] = useState("");
	const [asking, setAsking] = useState(false);
	const [tab, setTab] = useState<"brief" | "chat">(work.chat === "" ? "brief" : "chat");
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
	const lines = doc.pitch
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line !== "");
	const headline = lines[0] ?? "";
	const rest = lines.slice(1).join("\n");
	const tags = doc.tags
		.split(",")
		.map((tag) => tag.trim())
		.filter((tag) => tag !== "");
	return (
		<div className={styles.editor} data-idea={doc.status}>
			<div className={styles.canvas}>
				{/* ---- The stage: the idea brief ---- */}
				<div className={`${styles.stage} ${styles.ideaStage}`} data-shop-idea-stage="">
					<div className={styles.ideaBlueprint} aria-hidden="true" />
					{/* The brief, in the middle of the stage. */}
					<div className={styles.ideaBrief} data-shop-brief="">
						{headline === "" ? (
							<p className={styles.ideaHeadline}>{t("ideaNoPitch")}</p>
						) : (
							<h2 className={styles.ideaHeadline}>{headline}</h2>
						)}
						{rest !== "" && <p className={styles.ideaPitchRest}>{rest}</p>}
						<div className={styles.ideaMeters}>
							<Meter label={t("fieldImpact")} value={doc.impact} kind="impact" />
							<Meter label={t("fieldEffort")} value={doc.effort} kind="effort" />
						</div>
						{tags.length > 0 && (
							<div className={styles.ideaTags}>
								{tags.map((tag) => (
									<span key={tag} className={styles.ideaTag}>
										{tag}
									</span>
								))}
							</div>
						)}
						{doc.notes !== "" && <p className={styles.ideaNote}>{doc.notes}</p>}
					</div>

					{action.error !== undefined && (
						<div className={styles.stageError} data-shop-stage-error="">
							<ErrorLine text={action.error} />
						</div>
					)}
				</div>

				{/* ---- The panel: the brief's fields, and the chat where the design is made ---- */}
				{panelOpen ? (
					<aside className={styles.panel} data-shop-panel={`idea-${tab}`}>
						<div className={styles.tabs} role="tablist" aria-label={t("projectPanel")}>
							{(["brief", "chat"] as const).map((name) => {
								const active = tab === name;
								return (
									<button
										key={name}
										type="button"
										role="tab"
										aria-selected={active}
										data-shop-tab={name}
										onClick={() => setTab(name)}
									>
										{name === "brief" ? t("briefTab") : t("chatTab")}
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
							<div className={styles.panelChatBody}>
								{chat === "" ? (
									<Text className={styles.hint}>{t("ideaChatHint")}</Text>
								) : (
									<ChatTranscript session={chat} />
								)}
							</div>
						) : (
							<div className={styles.panelBody}>
								<section className={styles.panelSection}>
									<label className={styles.panelTitle} htmlFor="shop-idea-stage">
										{t("stageLabel")}
									</label>
									<select
										id="shop-idea-stage"
										value={doc.status}
										disabled={!write}
										onChange={(event) => set({ status: event.currentTarget.value as IdeaStatus })}
									>
										{IDEA_STATUSES.map((status) => (
											<option key={status} value={status}>
												{ideaLabel(tr, status)}
											</option>
										))}
									</select>
									<span className={styles.hint} data-shop-idea-hint={doc.status}>
										{ideaHint(tr, doc.status)}
									</span>
								</section>
								<Field
									label={t("fieldPitch")}
									hint={t("hintPitch")}
									value={doc.pitch}
									multiline
									editable={write !== undefined}
									marker="idea-pitch"
									save={saveField((next) => ({ pitch: next }))}
								/>
								<ScoreRow
									label={t("fieldImpact")}
									value={doc.impact}
									editable={write !== undefined}
									onPick={(value) => set({ impact: value })}
									marker="idea-impact"
								/>
								<ScoreRow
									label={t("fieldEffort")}
									value={doc.effort}
									editable={write !== undefined}
									onPick={(value) => set({ effort: value })}
									marker="idea-effort"
								/>
								<Field
									label={t("fieldTags")}
									hint={t("hintTags")}
									value={doc.tags}
									editable={write !== undefined}
									marker="idea-tags"
									save={saveField((next) => ({ tags: next }))}
								/>
								<Field
									label={t("fieldNotes")}
									hint={t("hintNotes")}
									value={doc.notes}
									multiline
									editable={write !== undefined}
									marker="idea-notes"
									save={saveField((next) => ({ notes: next }))}
								/>
								<Text className={styles.hint}>{write === undefined ? t("readOnly") : t("saveHint")}</Text>
								<Text className={styles.hint}>{t("ideaChatHint")}</Text>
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
				{/* Bottom-centre: the prompt to have it designed and built, with images as inspiration. */}
				<div className={styles.composer} data-shop-composer="">
					<div className={styles.composerBox}>
						{write === undefined ? null : (
							<InspirationStrip files={files} root={root} inspiration={inspiration} />
						)}
						<div className={styles.composerRow}>
							<textarea
								className={styles.composerInput}
								aria-label={t("ideaPrompt")}
								rows={2}
								disabled={write === undefined || asking}
								placeholder={t("ideaPromptPlaceholder")}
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
