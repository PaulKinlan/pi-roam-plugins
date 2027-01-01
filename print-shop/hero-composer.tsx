// The print shop's prompt box at the top of its home: type, speak or add images — it makes a new idea of the shop and
// asks the idea's chat (an agent in the modelling workspace) to design and build it.

import { Text } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ArrowUpwardIcon,
	StopCircleIcon,
	useAction,
	useLinks,
	useMakeIn,
	useMessages,
	useThing,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import { type IdeaId, IdeaKind } from "./contract.ts";
import { useDictation } from "./dictation.ts";
import { useFiles } from "./file-access.tsx";
import { MicGlyph } from "./glyphs.tsx";
import { AttachImage, InspirationStrip, useInspiration } from "./inspiration.tsx";
import { messages } from "./messages.ts";
import { useWorkshopRoot } from "./project-view.tsx";
import styles from "./shop.module.css";

/** The home's prompt box: what to make (typed or spoken) and images as inspiration; Start makes an idea and begins it. */
export function IdeaComposer({ workspace }: { readonly workspace: WorkspaceId }) {
	const { t } = useMessages(messages);
	const makeIn = useMakeIn();
	const action = useAction();
	const files = useFiles(workspace);
	const root = useWorkshopRoot();
	const inspiration = useInspiration(files, root);
	const [text, setText] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | undefined>(undefined);
	const [starting, setStarting] = useState<{ readonly idea: IdeaId; readonly text: string } | undefined>(undefined);
	const dictation = useDictation((heard) =>
		setText((cur) => (cur.trim() === "" ? heard : `${cur.trimEnd()} ${heard}`)),
	);

	const submit = async () => {
		const typed = text.trim();
		if (typed === "" || busy || starting !== undefined) return;
		setBusy(true);
		setError(undefined);
		const note = inspiration.note();
		const result = await action.run((ctx) =>
			makeIn(
				workspace,
				IdeaKind,
				{ name: typed.split("\n")[0].slice(0, 80), input: { pitch: typed.slice(0, 2_000) } },
				ctx,
			),
		);
		setBusy(false);
		if (result.kind === "done") {
			setStarting({ idea: result.value.thing as unknown as IdeaId, text: `${typed}${note}` });
			setText("");
			inspiration.clear();
		} else if (result.kind === "failed") {
			setError(result.error);
		}
	};

	return (
		<div className={styles.heroComposer} data-shop-hero-composer="">
			<textarea
				id="shop-hero-input"
				className={styles.heroInput}
				aria-label={t("heroPrompt")}
				rows={2}
				placeholder={t("heroPlaceholder")}
				value={text}
				onChange={(event) => setText(event.currentTarget.value)}
				onKeyDown={(event) => {
					if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
						event.preventDefault();
						void submit();
					}
				}}
			/>
			<InspirationStrip files={files} root={root} inspiration={inspiration} />
			<div className={styles.heroBar}>
				<div className={styles.chips}>
					<AttachImage inspiration={inspiration} label={t("attachImage")} onPage />
					<button
						type="button"
						className={styles.heroTool}
						data-shop-dictate=""
						aria-pressed={dictation.listening}
						disabled={!dictation.supported}
						title={dictation.supported ? undefined : t("speechUnsupported")}
						onClick={dictation.toggle}
					>
						{dictation.listening ? <StopCircleIcon /> : <MicGlyph />}
						{dictation.listening ? t("stopDictation") : t("dictate")}
					</button>
				</div>
				<button
					type="button"
					className={styles.actionButton}
					data-kind="primary"
					disabled={busy || text.trim() === "" || starting !== undefined}
					data-shop-start=""
					onClick={() => void submit()}
				>
					<ArrowUpwardIcon />
					{busy ? t("starting") : t("startIdea")}
				</button>
			</div>
			{error !== undefined && (
				<span className={styles.inspirationError} data-shop-hero-error="">
					{error}
				</span>
			)}
			<Text className={styles.hint}>{t("heroHint")}</Text>
			{starting !== undefined && (
				<StartWork
					workspace={workspace}
					idea={starting.idea}
					text={starting.text}
					onError={(message) => {
						setError(message);
						setStarting(undefined);
					}}
				/>
			)}
		</div>
	);
}

/** Asks the new idea's chat for its first design the moment the idea is held, then opens the idea's page (its chat). */
function StartWork({
	workspace,
	idea,
	text,
	onError,
}: {
	readonly workspace: WorkspaceId;
	readonly idea: IdeaId;
	readonly text: string;
	readonly onError: (message: string) => void;
}) {
	const hold = useThing(IdeaKind, workspace, idea, []);
	const action = useAction(hold.kind === "ready" ? hold.held : undefined);
	const links = useLinks();
	const started = useRef(false);
	useEffect(() => {
		if (hold.kind !== "ready" || started.current) return;
		const write = hold.held.can.write;
		if (write === undefined) return;
		started.current = true;
		void action
			.run((ctx) => write.prompt({ text }, ctx))
			.then((result) => {
				if (result.kind === "done") links.open({ kind: "thing", workspace, thing: idea });
				else if (result.kind === "failed") onError(result.error);
			});
	}, [hold, action, links, workspace, idea, text, onError]);
	return null;
}
