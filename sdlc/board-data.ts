import type { PipelineSnapshot, WorkItem } from "./contract.ts";
import { pendingSteps, stalled } from "./workflow.ts";

export const views = [
	"inbox",
	"inFlight",
	"workList",
	"recurring",
	"activity",
	"agentsView",
	"missions",
	"insights",
] as const;
export type BoardView = (typeof views)[number];

/** Only unresolved decisions. A failed step can have later steps waiting behind it. */
export function decision(item: WorkItem) {
	if (item.status === "ignored" || item.status === "reviewing" || item.actions.some((a) => a.status === "running"))
		return;
	if (item.status === "failed" || item.actions.some(stalled)) return "blocked";
	if (pendingSteps(item) || item.status !== "reviewed" || !item.review) return;
	if (item.actions.some((a) => a.kind === "land" && a.status === "done")) return;
	if (item.replyFrom) return "respond";
	if (item.actions.some((a) => a.kind === "work" && a.status === "done" && !a.planOnly)) return;
	if (
		item.stale ||
		item.actions.some((a) => a.kind === "fix" && a.status === "done") ||
		(item.headSha && item.reviewedSha !== item.headSha)
	)
		return "recheck";

	if (
		item.type === "pr" &&
		(item.review.findings.some((f) => f.severity === "blocker" || f.severity === "high") ||
			item.review.verdict === "request-changes")
	)
		return "resolve";
	if (item.review.verdict === "fix") return "implement";
	if (!item.actions.some((a) => a.kind === "publish" && a.status === "done")) return "report";
	if (item.type === "pr" && !item.draft && ["approve", "approve-with-comments"].includes(item.review.verdict))
		return "landingCheck";
}
export const decisions = ["blocked", "respond", "recheck", "resolve", "implement", "report", "landingCheck"] as const;
export function inbox(items: readonly WorkItem[]) {
	const buckets = new Map(decisions.map((key) => [key, [] as WorkItem[]]));
	for (const item of items) {
		const reason = decision(item);
		if (reason) buckets.get(reason)?.push(item);
	}
	return [...buckets.values()].flat();
}
export function attempts(snapshot: PipelineSnapshot) {
	return [
		...(snapshot.retiredActions ?? []),
		...snapshot.items.flatMap((item) => (item.actionHistory ?? []).map((attempt) => ({ item: item.id, attempt }))),
	].sort((a, b) => (b.attempt.finishedAt ?? 0) - (a.attempt.finishedAt ?? 0));
}
