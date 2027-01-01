import assert from "node:assert/strict";
import { it } from "node:test";
import { epochOf, type SessionId } from "@earendil-works/pi-roam/v1";
import { type ActionState, EMPTY_SNAPSHOT, type PipelineSnapshot, type WorkItem } from "../contract.ts";
import { type GitHubDeps, readPublicationReceipts } from "../github.ts";
import { applyReceipts } from "../server.ts";
import { actionBlock } from "../workflow.ts";

const now = Date.UTC(2026, 11, 31, 14),
	head = "a".repeat(40),
	base = "b".repeat(40),
	repo = "PaulKinlan/widget",
	login = "PaulKinlan",
	pipeline = "pipeline-1";
const submitted_at = new Date(now - 5000).toISOString();
const marker = `<!-- sdlc-report:${pipeline}:${repo}#7:${now - 20000} -->`;
const entry = {
	id: 123,
	user: { login },
	body: `Review\n${marker}`,
	commit_id: head,
	submitted_at,
	state: "COMMENTED",
	html_url: `https://github.com/${repo}/pull/7#pullrequestreview-123`,
};
function make(type: "pr" | "issue" = "pr"): PipelineSnapshot {
	const failed: ActionState = {
		kind: "publish",
		status: "failed",
		reason: "receipt",
		attemptId: "try-1",
		session: "session" as SessionId,
		summary: "No heartbeat for 60 minutes.",
		error: "No heartbeat",
		queuedAt: epochOf(now - 14000),
		startedAt: epochOf(now - 10000),
		finishedAt: epochOf(now - 1000),
		...(type === "pr" ? { headSha: head, baseSha: base } : {}),
	};
	const item: WorkItem = {
		id: `${repo}#7`,
		number: 7,
		repo,
		type,
		status: "reviewed",
		title: "Example",
		url: "https://github.com/",
		author: login,
		bot: false,
		labels: [],
		createdAt: epochOf(1),
		updatedAt: epochOf(1),
		firstSeenAt: epochOf(1),
		statusAt: epochOf(1),
		...(type === "pr" ? { headSha: head, baseSha: base, reviewedSha: head } : {}),
		review: { summary: "Review", findings: [], reviewers: [], recordedAt: epochOf(now - 20000), verdict: "approve" },
		actions: [failed],
		actionHistory: [failed],
	};
	return { ...EMPTY_SNAPSHOT, login, items: [item] };
}
function github(reviews: unknown[], comments: unknown[] = [], account = login, partial = false) {
	const calls: string[] = [];
	const deps: GitHubDeps = {
		now: () => now,
		env: {},
		run: async () => ({ code: 0, stdout: Buffer.from("fake"), stderr: Buffer.alloc(0) }),
		fetch: async (input, init) => {
			const path = new URL(String(input)).pathname;
			calls.push(`${init?.method ?? "GET"} ${path}`);
			if (path === "/user") return Response.json({ login: account });
			const headers = new Headers();
			if (partial) headers.set("link", "more");
			return Response.json(path.endsWith("/reviews") ? reviews : comments, { headers });
		},
	};
	return { deps, calls };
}
it("recovers exactly one timed out attempt without reposting, double counting or accepting another attempt", async () => {
	const snapshot = make(),
		{ deps, calls } = github([entry]);
	const receipts = await readPublicationReceipts(deps, snapshot, pipeline);
	assert.equal(receipts.length, 1);
	assert.deepEqual(calls, ["GET /user", `GET /repos/${repo}/pulls/7/reviews`, `GET /repos/${repo}/issues/7/comments`]);
	const recovered = applyReceipts(snapshot, receipts);
	const item = recovered.items[0];
	assert.equal(item.actions[0].status, "done");
	assert.equal(item.actions[0].url, entry.html_url);
	assert.equal(item.actionHistory?.length, 1);
	assert.match(item.actionHistory![0].summary!, /No heartbeat/);
	assert.match(actionBlock(item, "publish")!, /already/);
	assert.deepEqual(applyReceipts(recovered, receipts), recovered);
	for (const changed of ["report", "attempt", "account", "waiting"] as const) {
		const other = make();
		const i = other.items[0];
		if (changed === "report") i.review!.recordedAt = epochOf(now);
		if (changed === "attempt") i.actions[0].attemptId = "other";
		if (changed === "account") other.login = "Another";
		if (changed === "waiting") {
			i.stale = true;
			i.actions.push({ kind: "fix", status: "waiting", queuedAt: epochOf(now) });
		}
		assert.equal(applyReceipts(other, receipts).items[0].actions[0].status, "failed");
	}
});
it("keeps incomplete, ambiguous, wrong account, revision and superseded receipts blocked", async () => {
	for (const patch of [
		{ user: { login: "other" } },
		{ state: "APPROVED" },
		{ commit_id: base },
		{ body: "not the marker" },
		{ body: `quoted: ${marker}` },
		{ html_url: "https://example.org" },
		{ submitted_at: new Date(now - 60000).toISOString() },
	])
		assert.deepEqual(await readPublicationReceipts(github([{ ...entry, ...patch }]).deps, make(), pipeline), []);
	for (const { deps } of [github([entry, entry]), github([entry], [], "other"), github([entry], [], login, true)])
		assert.deepEqual(await readPublicationReceipts(deps, make(), pipeline), []);
	const legacy = make();
	delete legacy.items[0].actions[0].attemptId;
	const { deps, calls } = github([entry]);
	assert.deepEqual(await readPublicationReceipts(deps, legacy, pipeline), []);
	assert.equal(calls.length, 0);
});
it("matches issue comments and only revision-stamped PR fallback comments", async () => {
	const comment = {
		id: 999,
		created_at: submitted_at,
		user: { login },
		body: marker,
		html_url: `https://github.com/${repo}/issues/7#issuecomment-999`,
	};
	assert.equal((await readPublicationReceipts(github([], [comment]).deps, make("issue"), pipeline)).length, 1);
	const fallback = { ...comment, html_url: comment.html_url.replace("/issues/", "/pull/") };
	assert.equal((await readPublicationReceipts(github([], [fallback]).deps, make(), pipeline)).length, 0);
	fallback.body = `Reviewed head: ${head}\n${marker}`;
	assert.equal((await readPublicationReceipts(github([], [fallback]).deps, make(), pipeline)).length, 1);
	assert.equal((await readPublicationReceipts(github([entry], [fallback]).deps, make(), pipeline)).length, 0);
});
