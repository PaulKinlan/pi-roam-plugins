import { agentTool } from "@earendil-works/pi-roam/v1";
import { useMessages, useThing } from "@earendil-works/pi-roam/v1/web";
import { useMemo } from "react";
import { BOARD_READ, readScan, toRow } from "./board-view.tsx";
import { cardSource, type ResultProps, type TargetCall } from "./card-contract.ts";
import { defineResult, ResultFrame, useCardLocation } from "./card-web.tsx";
import type { BoardDoc } from "./contract.ts";
import { type BoardId, BoardKind } from "./contract.ts";
import styles from "./dashboard.module.css";
import { messages } from "./messages.ts";

export function targetOf(call: TargetCall) {
	const source = cardSource(call, agentTool(BoardKind.name, "make"));
	if (!source || typeof source.board !== "string" || !source.board) return undefined;
	return { thing: source.board as BoardId };
}
type Target = NonNullable<ReturnType<typeof targetOf>>;
export const registerResults = defineResult(BoardKind, ["refresh", "make"], targetOf, BoardResult);
export function BoardResult({ session, target }: ResultProps<Target>) {
	const { t } = useMessages(messages);
	const location = useCardLocation(BoardKind, session, target.thing);
	const hold = useThing(BoardKind, location.workspace, location.thing, BOARD_READ);
	return (
		<ResultFrame
			className={styles.transcriptResult}
			current={t("cardCurrent")}
			unavailable={t("cardUnavailable")}
			location={location}
			hold={hold}
		>
			{hold.kind === "ready" && <BoardSummary doc={hold.held.data.doc} />}
		</ResultFrame>
	);
}

// Only read the saved scan. Mounting a transcript must never trigger the dashboard's auto-scan.
export function BoardSummary({ doc }: { doc: BoardDoc }) {
	const { t } = useMessages(messages);
	const data = useMemo(() => {
		const scan = readScan(doc.chunks);
		if (!scan) return null;
		const dismissed = new Set(doc.dismissedActions);
		try {
			const rows = scan.projects.map((p) => toRow(p, dismissed));
			const focus = rows
				.filter((r) => r.openCount || r.ciRed || r.status === "fix")
				.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
				.slice(0, 3);
			return {
				projects: rows.length,
				open: rows.reduce((n, r) => n + r.openCount, 0),
				bots: rows.reduce((n, r) => n + r.botPulls, 0),
				inbox: scan.inbox?.length ?? 0,
				focus,
			};
		} catch {
			return null;
		}
	}, [doc.chunks, doc.dismissedActions]);
	return (
		<>
			{doc.error && <div>{t("cardStale")}</div>}
			{data ? (
				<>
					<div>{t("sub", data.projects, data.open, data.inbox, data.bots)}</div>
					{data.focus.length > 0 && (
						<details>
							<summary>{t("cardFocus")}</summary>
							<ul>
								{data.focus.map((row) => (
									<li key={row.name}>
										<strong>{row.name}</strong> ·{" "}
										{row.actions.find((a) => !doc.dismissedActions.includes(a.id))?.label ||
											row.next ||
											t("statusFix")}
									</li>
								))}
							</ul>
						</details>
					)}
				</>
			) : (
				<div>{t(doc.scannedAt ? "cardBroken" : "neverScanned")}</div>
			)}
		</>
	);
}
