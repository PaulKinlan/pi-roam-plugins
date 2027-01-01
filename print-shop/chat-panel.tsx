// The chat of an idea or a project, shown where it was asked: the session's live transcript (the transcript plugin's
// own Transcript, the same as the session view draws) inside the panel of the page.

import { Text } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import { Transcript } from "@earendil-works/pi-roam/v1/web/transcript";
import { messages } from "./messages.ts";
import styles from "./shop.module.css";

/** The session's main conversation as it happens: its rows and tool cards, live. */
export function ChatTranscript({ session }: { readonly session: string }) {
	const { t } = useMessages(messages);
	const main = useMainConversation(session as SessionId);
	if (main.kind === "loading") return <Text className={styles.hint}>{t("chatLoading")}</Text>;
	if (main.kind === "unavailable") return <Text className={styles.hint}>{t("chatUnavailable")}</Text>;
	if (main.kind === "failed") return <Text className={styles.hint}>{main.error}</Text>;
	return (
		<div className={styles.chatBox} data-shop-chat={session}>
			<Transcript session={session as SessionId} conversation={main.main} />
		</div>
	);
}
