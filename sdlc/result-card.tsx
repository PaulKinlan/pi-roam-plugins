import { useMessages, useThing } from "@earendil-works/pi-roam/v1/web";
import { cardSource, type ResultProps, type TargetCall } from "./card-contract.ts";
import { defineResult, ResultFrame, useCardLocation } from "./card-web.tsx";
import type { PipelineSnapshot } from "./contract.ts";
import { type PipelineId, PipelineKind } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./sdlc.module.css";
import { PIPELINE_READ, STATUS_LABEL } from "./sdlc-view.tsx";

export function targetOf(call: TargetCall) {
	const source = cardSource(call);
	if (!source || typeof source.pipeline !== "string" || !source.pipeline) return undefined;
	return {
		thing: source.pipeline as PipelineId,
		item: typeof source.item === "string" ? source.item : undefined,
		status: typeof source.status === "string" ? source.status : undefined,
		type: typeof source.type === "string" ? source.type : undefined,
		limit: typeof source.limit === "number" ? Math.min(5, Math.max(1, source.limit)) : 5,
	};
}
type Target = NonNullable<ReturnType<typeof targetOf>>;
export const registerResults = defineResult(PipelineKind, ["refresh", "inspect"], targetOf, PipelineResult);
export function PipelineResult({ session, target }: ResultProps<Target>) {
	const { t } = useMessages(messages);
	const location = useCardLocation(PipelineKind, session, target.thing);
	const hold = useThing(PipelineKind, location.workspace, location.thing, PIPELINE_READ);
	return (
		<ResultFrame
			className={styles.transcriptResult}
			current={t("cardCurrent")}
			unavailable={t("cardUnavailable")}
			location={location}
			hold={hold}
		>
			{hold.kind === "ready" && <PipelineSummary snapshot={hold.held.data.snapshot} target={target} />}
		</ResultFrame>
	);
}

// Mirror inspect's filters and order, but bound the preview even for a large requested limit.
export function PipelineSummary({ snapshot, target }: { snapshot: PipelineSnapshot; target: Target }) {
	const { t } = useMessages(messages);
	const items = snapshot.items.filter(
		(item) =>
			(target.item === undefined || target.item === item.id) &&
			(target.type === undefined || target.type === item.type) &&
			(target.status === undefined || target.status === item.status),
	);
	const preview = items.slice(0, target.limit);
	return (
		<>
			{snapshot.error && <div>{t("cardStale")}</div>}
			{!snapshot.fetchedAt ? (
				<div>{t("cardNever")}</div>
			) : preview.length === 0 ? (
				<div>{t(snapshot.items.length ? "emptyFilter" : "empty")}</div>
			) : (
				<>
					<div>{t("cardItems", preview.length, items.length)}</div>
					{preview.map((item) => (
						<details key={item.id}>
							<summary>
								<strong>{item.title}</strong> · {t(STATUS_LABEL[item.status])}
							</summary>
							<div>
								{item.repo} #{item.number} · @{item.author}
							</div>
							{item.review && <div>{item.review.summary}</div>}
						</details>
					))}
				</>
			)}
		</>
	);
}
