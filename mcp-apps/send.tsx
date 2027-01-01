import { type SessionId, uuidv7 } from "@earendil-works/pi-roam/v1";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import { useState } from "react";
import { messages } from "./contract.ts";
export type Draft = { text: string; finish: (sent: boolean) => void };
const NONE = [] as const;
// Only a click in the host page can forward text, never a postMessage by itself.
export function Review({ session, draft }: { session: SessionId; draft: Draft }) {
	const { t } = useMessages(messages);
	const main = useMainConversation(session);
	const feed = useHeld(
		AgentConversation,
		main.kind === "ready" ? { session, conversation: main.main } : undefined,
		NONE,
	);
	const sender = feed.kind === "ready" ? feed.held.can.send : undefined;
	const action = useAction(sender);
	const [sending, start] = useState(false);
	const [id] = useState(() => uuidv7());
	return (
		<div>
			<strong>{t("review")}</strong>
			<pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{draft.text}</pre>
			<button
				type="button"
				disabled={!sender || sending}
				onClick={() => {
					if (!sender) return;
					start(true);
					void action
						.run((ctx) => sender.submit({ parts: [draft.text], whenBusy: "followUp", requestId: id }, ctx))
						.then((answer) => draft.finish(answer.kind === "done"));
				}}
			>
				{t("send")}
			</button>{" "}
			<button type="button" disabled={sending} onClick={() => draft.finish(false)}>
				{t("cancel")}
			</button>
		</div>
	);
}
