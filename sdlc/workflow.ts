import type { ActionState, PipelineSettings, RepoPolicy, WorkItem } from "./contract.ts";

/** Shared by dispatch and the board. Explicit requests are FIFO ahead of automatic intake. */
export function reviewQueue(items: readonly WorkItem[], settings: PipelineSettings) {
	return items
		.filter(
			(i) =>
				i.status === "new" &&
				(i.reviewRequestedAt !== undefined || settings.autoReview) &&
				!pendingSteps(i) &&
				!policyBlock(settings, i.repo, "review"),
		)
		.sort(
			(a, b) =>
				(a.reviewRequestedAt ?? Infinity) - (b.reviewRequestedAt ?? Infinity) ||
				b.updatedAt - a.updatedAt ||
				a.repo.localeCompare(b.repo) ||
				b.number - a.number,
		);
}
export function stalled(action: ActionState): boolean {
	return action.status === "blocked" || action.status === "failed";
}

export function pendingSteps(item: WorkItem): boolean {
	return item.actions.some((a) => a.status === "running" || a.status === "queued" || a.status === "waiting");
}

/** Check persisted queues too: older snapshots may have queued a step behind a failure. */
export function runnableStep(item: WorkItem): ActionState | undefined {
	if (item.status === "ignored" || item.actions.some((a) => a.status === "running")) return undefined;
	const head = item.actions.find((a) => a.status !== "done");
	return head?.status === "queued" ? head : undefined;
}

/** Revision line agreed with the lead and landing prompts. */
export function reviewedRevision(summary: string) {
	const match = /^Reviewed head: ([a-f0-9]{40}); base: ([a-f0-9]{40})(?:\r?\n|$)/i.exec(summary);
	return match ? { head: match[1].toLowerCase(), base: match[2].toLowerCase() } : undefined;
}

/** Policy shared by manual and automatic claims. Never rely solely on the lead's prompt. */
export function actionBlock(item: WorkItem, kind: ActionState["kind"], settings?: PipelineSettings) {
	return safetyBlock(item, kind, settings) ?? retryBlock(item, kind);
}
export function safetyBlock(
	item: WorkItem,
	kind: ActionState["kind"],
	settings?: PipelineSettings,
): string | undefined {
	const denied = policyBlock(settings, item.repo, kind);
	if (denied) return denied;
	if (item.status === "ignored" || item.status === "reviewing")
		return "Restore the item or finish its current review first.";
	if (kind === "publish" && item.actions.some((a) => a.kind === "publish" && a.status === "done"))
		return "This report has already been posted.";
	if (kind === "work") {
		if (item.status === "new" && item.reviewRequestedAt !== undefined)
			return "Wait for the requested review before starting work.";
		if (item.type !== "issue") return "Work is for issues only.";
		if (item.status === "working") return "This issue already has a work session.";
		return undefined;
	}
	if (kind !== "publish" && item.type !== "pr") return "Fix and land are for pull requests only.";
	if (item.status !== "reviewed" || !item.review) return "Review the item first.";
	if (item.stale || (item.headSha && item.reviewedSha !== item.headSha)) return "Review the current revision first.";
	if (item.actions.some((a) => a.kind === "fix" && a.status === "done"))
		return "Verify the result of the fix before another action.";
	if (kind === "land") {
		if (item.draft) return "Draft pull requests cannot land.";
		const revision = reviewedRevision(item.review.summary);
		if (
			!revision ||
			revision.head !== item.headSha ||
			revision.base !== item.baseSha ||
			item.reviewedSha !== item.headSha
		)
			return "Landing requires a review of the current head and base commits.";
		if (
			!["approve", "approve-with-comments"].includes(item.review.verdict) ||
			item.review.findings.some((f) => f.severity === "blocker" || f.severity === "high")
		)
			return "Resolve blocking review findings and re-review before landing.";
	}
	return undefined;
}

export const MAX_REVIEWS = 3;
export const MAX_ACTIONS = 2;
export function policyBlock(
	settings: PipelineSettings | undefined,
	repo: string,
	operation: RepoPolicy["deny"][number],
): string | undefined {
	if (
		settings?.repoPolicies?.some(
			(rule) => rule.repo.toLowerCase() === repo.toLowerCase() && rule.deny.includes(operation),
		)
	)
		return `Repository policy blocks ${operation} on ${repo}.`;
	return undefined;
}
export function validRepo(repo: string): boolean {
	return /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\/[a-z0-9._-]+$/i.test(repo) && ![".", ".."].includes(repo.split("/")[1]);
}

export const ACTION_TIMEOUT_MS = 60 * 60_000;
export function expired(action: ActionState, now: number): boolean {
	return (
		action.status === "running" &&
		now - (action.heartbeatAt ?? action.startedAt ?? action.queuedAt) >= ACTION_TIMEOUT_MS
	);
}

/** Oldest first, skipping busy repositories so a deep queue cannot starve other repositories. */
export function nextActionItems(items: readonly WorkItem[], settings?: PipelineSettings): WorkItem[] {
	const active = items.filter((item) => item.actions.some((a) => a.status === "running"));
	const repos = new Set(active.map((item) => item.repo.toLowerCase()));
	const picked: WorkItem[] = [];
	const queue = items
		.flatMap((item) => {
			const head = runnableStep(item);
			return head && !policyBlock(settings, item.repo, head.kind) ? [{ item, head }] : [];
		})
		.sort((a, b) => a.head.queuedAt - b.head.queuedAt);
	for (const { item } of queue) {
		if (picked.length + active.length >= (settings?.maxActions ?? MAX_ACTIONS)) break;
		const key = item.repo.toLowerCase();
		if (repos.has(key)) continue;
		repos.add(key);
		picked.push(item);
	}
	return picked;
}

/** Classify legacy reports conservatively. A classification can only add a stop, never grant permission. */
export function stopReason(
	a: Pick<ActionState, "reason" | "summary" | "status">,
): NonNullable<ActionState["reason"]> | undefined {
	const text = a.summary ?? "";
	if (/no heartbeat|unknown external outcome/i.test(text)) return "receipt";
	if (a.reason) return a.reason;
	if (/no comment permission|permission denied/i.test(text)) return "permission";
	if (/mergeable.{0,8}conflicting|merge conflict|reports conflicting|merge-tree.*conflict/i.test(text))
		return "conflict";
	if (/superseded|already merged/i.test(text)) return "superseded";
	if (/no implementation (scope|target)|tracking issue|(recurring|ongoing) audit log/i.test(text)) return "scope";
	if (/singletonSocket|socket path too long|ENOSPC/i.test(text)) return "environment";
	if (/failed mandatory fresh verifier|verifier (found|rejected|failed|failure)/i.test(text)) return "verifier";
	if (/baseline.{0,30}(repair|failure)|unrelated test failure|test gate blocked on unchanged/i.test(text))
		return "baseline";
	return a.status === "blocked" ? "other" : undefined;
}
const recovery = {
	conflict: "Resolve the branch conflict first. Check the head and base before retrying.",
	scope: "Tracking only. Identify a concrete implementation task before retrying.",
	superseded: "Work may already be delivered. Check the linked change and remaining scope.",
	environment: "Repair the environment and check the failed prerequisite first.",
	baseline: "Compare the failing test on the base and candidate before retrying.",
	verifier: "Resume from the candidate and reproduce the verifier’s failing case.",
	receipt: "Outcome unknown. Check the session and GitHub for an existing result before retrying.",
	permission: "Confirm access has been restored before retrying.",
	other: "Check the previous blocker and describe what changed before retrying.",
};
export function retryBlock(item: WorkItem, kind: ActionState["kind"]) {
	const current = item.actions.find((a) => a.kind === kind);
	if (current?.status === "done") return;
	const last = current && stalled(current) ? current : item.actionHistory?.findLast((a) => a.kind === kind);
	if (!last || !stalled(last)) return;
	const reason = stopReason(last);
	if (!reason) {
		// One unclassified failure may be transient. Do not repeat it indefinitely.
		const history = item.actionHistory?.filter((a) => a.kind === kind) ?? [];
		if (
			history.length >= 2 &&
			history.at(-2)?.status === "failed" &&
			history.at(-2)?.headSha === last.headSha &&
			item.headSha === last.headSha
		)
			return recovery.other;
		return;
	}
	if (
		!["receipt", "permission", "environment"].includes(reason) &&
		item.type === "pr" &&
		last.headSha &&
		item.headSha &&
		last.headSha !== item.headSha
	)
		return;
	if (reason === "conflict" && last.baseSha && item.baseSha && last.baseSha !== item.baseSha) return;
	if (kind === "land" && reason === "other" && last.summary?.startsWith("CI diagnosis:"))
		return "Check the failing CI run and confirm it has passed before retrying landing.";
	return recovery[reason];
}
export function completedFix(item: WorkItem) {
	return item.actions.find((a) => a.kind === "fix" && a.status === "done");
}
export function fixTarget(item: WorkItem) {
	const fix = completedFix(item);
	if (!fix) return;
	if (!item.headSha || !item.baseSha || (fix.pushedSha && item.headSha === fix.headSha)) return "waiting";
	if (item.headSha === fix.headSha) return "review";
	return fix.pushedSha === item.headSha ? "verify" : "review";
}
