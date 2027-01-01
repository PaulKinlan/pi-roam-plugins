import { agentTool } from "@earendil-works/pi-roam/v1";
import { useMessages, useThing } from "@earendil-works/pi-roam/v1/web";
import { cardSource, type ResultProps, type TargetCall } from "./card-contract.ts";
import { defineResult, ResultFrame, useCardLocation } from "./card-web.tsx";
import { type InboxId, InboxKind, type InboxSnapshot } from "./contract.ts";
import styles from "./inbox.module.css";
import { INBOX_READ, REASON_LABEL } from "./inbox-view.tsx";
import { messages } from "./messages.ts";

export function targetOf(call: TargetCall) {
	const id = cardSource(call, agentTool(InboxKind.name, "make"))?.inbox;
	return typeof id === "string" && id ? { thing: id as InboxId } : undefined;
}
export const registerResults = defineResult(InboxKind, ["make", "refresh"], targetOf, InboxResult);

// Unlike InboxScreen, never refresh on mount or on a timer: reading history must not contact GitHub.
export function InboxResult({ session, target }: ResultProps<{ thing: InboxId }>) {
	const { t } = useMessages(messages);
	const location = useCardLocation(InboxKind, session, target.thing);
	const hold = useThing(InboxKind, location.workspace, location.thing, INBOX_READ);
	return (
		<ResultFrame
			location={location}
			hold={hold}
			className={styles.transcriptResult}
			current={t("cardCurrent")}
			unavailable={t("cardUnavailable")}
		>
			{hold.kind === "ready" && <InboxSummary snapshot={hold.held.data.snapshot} />}
		</ResultFrame>
	);
}

export function InboxSummary({ snapshot }: { snapshot: InboxSnapshot }) {
	const { t } = useMessages(messages);
	const preview = snapshot.items.slice(0, 3);
	return (
		<>
			{snapshot.error && <div>{t("cardStale")}</div>}
			{preview.length > 0 ? (
				<>
					<div>{t("cardPreview", preview.length, snapshot.items.length)}</div>
					{preview.map((item) => (
						<details key={item.id}>
							<summary>
								<strong>{item.title}</strong> ·{" "}
								{item.reasons.map((reason) => t(REASON_LABEL[reason])).join(" · ")}
							</summary>
							<div>
								{t(item.type)} · {item.id}
								{item.draft ? ` · ${t("draft")}` : ""}
								{item.author ? ` · @${item.author}` : ""}
							</div>
						</details>
					))}
				</>
			) : (
				!snapshot.error && <div>{t(snapshot.fetchedAt ? "empty" : "notChecked")}</div>
			)}
		</>
	);
}
