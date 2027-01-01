// Read-only publication recovery. Nothing from GitHub except a verified result URL is persisted.
import type { ActionState, PipelineSnapshot, WorkItem } from "./contract.ts";
import type { GitHubDeps } from "./github.ts";
import { stopReason, validRepo } from "./workflow.ts";

export type Receipt = {
	item: string;
	attempt: string;
	session: string;
	report: number;
	started: number;
	finished: number;
	url: string;
	login: string;
};
export function missingReceipt(item: WorkItem) {
	const action = item.actions.find((a) => a.kind === "publish");
	if (
		!action ||
		!item.review ||
		item.status !== "reviewed" ||
		!action.session ||
		!action.attemptId ||
		!action.startedAt ||
		!action.finishedAt ||
		!["failed", "blocked"].includes(action.status) ||
		stopReason(action) !== "receipt" ||
		item.review.recordedAt > action.startedAt ||
		action.startedAt > action.finishedAt ||
		!validRepo(item.repo) ||
		!Number.isSafeInteger(item.number) ||
		item.number < 1 ||
		item.id !== `${item.repo}#${item.number}`
	)
		return;
	if (
		item.type === "pr" &&
		(!action.headSha || !/^[a-f0-9]{40}$/.test(action.headSha) || item.reviewedSha !== action.headSha)
	)
		return;
	return {
		item: item.id,
		attempt: action.attemptId,
		session: action.session,
		report: item.review.recordedAt,
		started: action.startedAt,
		finished: action.finishedAt,
	};
}

type Entry = {
	body?: string;
	user?: { login?: string };
	html_url?: string;
	state?: string;
	commit_id?: string;
	submitted_at?: string;
	created_at?: string;
	id?: number;
};
/** Read both review and fallback channels. An incomplete listing cannot prove a unique receipt. */
async function publication(
	deps: GitHubDeps,
	base: string,
	headers: Record<string, string>,
	login: string,
	pipeline: string,
	item: WorkItem,
) {
	const expected = missingReceipt(item);
	if (!expected) return;
	const marker = `<!-- sdlc-report:${pipeline}:${item.id}:${expected.report} -->`;
	const matches: string[] = [];
	for (const review of item.type === "pr" ? [true, false] : [false]) {
		const path = review ? `pulls/${item.number}/reviews` : `issues/${item.number}/comments`;
		const r = await deps.fetch(`${base}/repos/${item.repo}/${path}?per_page=100`, {
			headers,
			signal: AbortSignal.timeout(5000),
			redirect: "error",
		});
		if (!r.ok || r.headers.has("link")) return;
		const entries: Entry[] = await r.json();
		if (!Array.isArray(entries) || entries.length > 100) return;
		for (const row of entries) {
			if (typeof row.body !== "string" || !row.body.includes(marker)) continue;
			if (
				row.user?.login?.toLowerCase() !== login.toLowerCase() ||
				row.body.split("\n").filter((line) => line.trim() === marker).length !== 1 ||
				!Number.isSafeInteger(row.id) ||
				!row.id ||
				row.id < 1
			)
				return;
			const date = Date.parse((review ? row.submitted_at : row.created_at) ?? "");
			if (!Number.isFinite(date) || date < Math.floor(expected.started / 1000) * 1000 || date > expected.finished)
				return;
			const url = `https://github.com/${item.repo}/${item.type === "pr" ? "pull" : "issues"}/${item.number}#${review ? "pullrequestreview" : "issuecomment"}-${row.id}`;
			if (row.html_url !== url) return;
			if (review && (row.state !== "COMMENTED" || row.commit_id !== item.reviewedSha)) return;
			// PR fallback comments have no commit field. Require an explicit, matching revision line instead.
			if (
				!review &&
				item.type === "pr" &&
				!row.body.split("\n").some((line) => line.trim() === `Reviewed head: ${item.reviewedSha}`)
			)
				return;
			matches.push(url);
		}
	}
	if (matches.length === 1) return { ...expected, url: matches[0], login };
}
export async function findReceipts(
	deps: GitHubDeps,
	snapshot: PipelineSnapshot,
	pipeline: string,
	base: string,
	headers: Record<string, string>,
	login: string,
): Promise<Receipt[]> {
	if (!login || snapshot.login.toLowerCase() !== login.toLowerCase()) return [];
	const now = deps.now();
	const candidates = snapshot.items.filter((i) => {
		const a = missingReceipt(i);
		return a && now >= a.finished && now - a.finished < 86400000;
	});
	// Rotate through at most four pending receipts per refresh.
	const offset = Math.floor(now / (60000 * snapshot.settings.intervalMinutes)) % Math.max(1, candidates.length);
	const results = await Promise.all(
		[...candidates.slice(offset), ...candidates.slice(0, offset)]
			.slice(0, 4)
			.map((item) => publication(deps, base, headers, login, pipeline, item).catch(() => undefined)),
	);
	return results.filter((r) => r !== undefined);
}

/** Re-check the active attempt after network I/O. Retain the timeout detail without inventing a second attempt. */
export function reconcileReceipt(item: WorkItem, receipt: Receipt, login: string): ActionState | undefined {
	const expected = missingReceipt(item);
	if (
		!expected ||
		expected.item !== receipt.item ||
		expected.attempt !== receipt.attempt ||
		expected.session !== receipt.session ||
		expected.report !== receipt.report ||
		expected.started !== receipt.started ||
		expected.finished !== receipt.finished ||
		receipt.login.toLowerCase() !== login.toLowerCase()
	)
		return;
	const previous = item.actions.find((a) => a.kind === "publish")!;
	const { error: _error, ...rest } = previous;
	return {
		...rest,
		status: "done",
		reason: "receipt",
		url: receipt.url,
		summary:
			`Publication verified on GitHub after a missing acknowledgement. No repost. Original outcome: ${previous.status}. ${previous.summary ?? ""}`.slice(
				0,
				4000,
			),
	};
}
