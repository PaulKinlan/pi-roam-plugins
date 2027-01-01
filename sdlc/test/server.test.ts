// The SDLC pipeline kind on the server: Write refreshes from GitHub, records reviews, queues items, ignores and
// restores them and changes settings; a Viewer reads the snapshot and cannot change it.
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type SessionId, until } from "@earendil-works/pi-roam/v1";
import { type KindServer, kindServer, refused, within } from "@earendil-works/pi-roam/v1/testing";
import { PipelineKind, type WorkItem } from "../contract.ts";
import type { GitHubDeps } from "../github.ts";
import { sdlcPlugin } from "../plugin.ts";
import { migrateSnapshot, sdlcFacet, shouldPost } from "../server.ts";
import { actionBlock, nextActionItems, reviewQueue } from "../workflow.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const START = Date.UTC(2026, 11, 30, 12, 0, 0);

/** The clock the test controls. */
let now = START;

/** What the fake GitHub answers now. */
let issues: Record<string, unknown>[] = [];
let pulls: Record<string, unknown>[] = [];
let comments: unknown[] = [];
let checks: unknown[] = [];
let combined: Record<string, string> = {};

/** One raw issue at `number`. */
function issueRaw(number: number, over: Record<string, unknown> = {}) {
	return {
		html_url: `https://github.com/PaulKinlan/aifocus/issues/${number}`,
		number,
		title: `Issue ${number}`,
		created_at: "2026-12-28T09:00:00Z",
		updated_at: "2026-12-30T09:28:29Z",
		repository_url: "https://api.github.com/repos/PaulKinlan/aifocus",
		user: { login: "PaulKinlan", type: "User" },
		labels: [],
		...over,
	};
}

let beforeRead: (() => Promise<void>) | undefined;

/** GitHub's answers without a network: one account and the two searches. */
const github: GitHubDeps = {
	run: async () => {
		await beforeRead?.();
		return { code: 0, stdout: Buffer.from("gho_test\n"), stderr: Buffer.alloc(0) };
	},
	fetch: async (input) => {
		const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
		if (url.pathname === "/repos/PaulKinlan/aifocus/pulls/175") return Response.json(pulls[0]);
		if (url.pathname.endsWith("/status")) return Response.json(combined);
		if (url.pathname.endsWith("/check-runs")) return Response.json({ check_runs: checks });
		if (url.pathname.endsWith("/comments")) return Response.json(comments);
		if (url.pathname === "/user") return Response.json({ login: "PaulKinlan" });
		const q = url.searchParams.get("q") ?? "";
		return Response.json({ items: q.startsWith("is:pr") ? pulls : issues });
	},
	env: { GITHUB_API_URL: "https://api.test", HOME: "/home/test" },
	now: () => now,
};

/** No local clone in these tests. */
let launchCount = 0;
let failLaunch = false;
const work = {
	findClone: async () => undefined,
	launch: async () => {
		launchCount++;
		if (failLaunch) throw new Error("launcher offline");
		return { session: "01a2c879-9bda-72f9-bfba-273e8a602cdf" as SessionId, folder: "/tmp/test-worktree" };
	},
};

let k: KindServer<typeof PipelineKind>;
beforeEach(async () => {
	now = START;
	launchCount = 0;
	comments = [];
	checks = [];
	combined = {};
	failLaunch = false;
	issues = [];
	pulls = [];
	k = await kindServer(
		{ name: sdlcPlugin.name, root: ROOT, server: sdlcFacet({ github, work }, { schedule: false }) },
		PipelineKind,
		context,
	);
});
afterEach(() => k.close());

describe("the snapshot and refresh", () => {
	it("starts empty and is read by whoever may Read", async () => {
		const ann = await k.person("Ann");
		const pipeline = await k.thingIn(k.pi, "SDLC");
		await k.role(k.pi, pipeline, { kind: "person", person: ann.person }, "viewer");
		await k.holding(ann, k.pi, pipeline, async (ref, ctx) => {
			await until(
				ref.snapshot!,
				(snapshot) => snapshot.fetchedAt === 0 && snapshot.items.length === 0 && snapshot.error === "",
				within("the empty snapshot", ctx),
			);
		});
	});

	it("records the first read as the backlog, then queues new items when automatic review is on", async () => {
		issues = [issueRaw(173)];
		const ann = await k.person("Ann");
		const pipeline = await k.thingIn(k.pi, "SDLC");
		await k.role(k.pi, pipeline, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, pipeline, async (ref, ctx) => {
			const first = await ref.refresh!(ctx);
			assert.deepEqual(first, { total: 1, added: 1, queued: 0, error: "" });
			assert.equal(ref.snapshot!.value.items[0].status, "backlog");
			issues = [issueRaw(173), issueRaw(174, { title: "New" })];
			now += 60_000;
			const second = await ref.refresh!(ctx);
			assert.deepEqual(second, { total: 2, added: 1, queued: 1, error: "" });
			const byId = new Map(ref.snapshot!.value.items.map((item) => [item.id, item]));
			assert.equal(byId.get("PaulKinlan/aifocus#173")?.status, "backlog");
			assert.equal(byId.get("PaulKinlan/aifocus#174")?.status, "new");
		});
	});

	it("lets a Viewer read the snapshot and not refresh it", async () => {
		const ann = await k.person("Ann");
		const pipeline = await k.thingIn(k.pi, "SDLC");
		await k.role(k.pi, pipeline, { kind: "person", person: ann.person }, "viewer");
		await k.holding(ann, k.pi, pipeline, async (ref) => {
			assert.equal(ref.refresh, undefined);
			assert.equal(ref.recordReview, undefined);
		});
	});
});

describe("reviews and items", () => {
	it("records a review and marks the item Reviewed, with the recording time", async () => {
		issues = [issueRaw(173)];
		const ann = await k.person("Ann");
		const pipeline = await k.thingIn(k.pi, "SDLC");
		await k.role(k.pi, pipeline, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, pipeline, async (ref, ctx) => {
			await ref.refresh!(ctx);
			now += 5_000;
			await ref.recordReview!(
				{
					item: "PaulKinlan/aifocus#173",
					report: {
						verdict: "fix",
						summary: "Worth fixing; one small change.",
						fit: "strong",
						effort: "small",
						plan: "Change the timeout and add a test.",
						findings: [
							{
								reviewer: "feasibility",
								severity: "low",
								title: "One place to change",
								detail: "The timeout is set in one file.",
								file: "src/cron.ts",
								line: 12,
								suggestion: "Raise it and test.",
							},
						],
						reviewers: [{ role: "lead", summary: "Feasible." }],
					},
				},
				ctx,
			);
			const item = ref.snapshot!.value.items[0];
			assert.equal(item.status, "reviewed");
			assert.equal(item.review?.verdict, "fix");
			assert.equal(item.review?.fit, "strong");
			assert.equal(item.review?.effort, "small");
			assert.equal(item.review?.recordedAt, now);
			assert.equal(item.review?.findings[0].file, "src/cron.ts");
		});
	});

	it("refuses a report or ignore for an item the snapshot does not list", async () => {
		const ann = await k.person("Ann");
		const pipeline = await k.thingIn(k.pi, "SDLC");
		await k.role(k.pi, pipeline, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, pipeline, async (ref, ctx) => {
			await ref.refresh!(ctx);
			const blank = { verdict: "fix" as const, summary: "x", findings: [], reviewers: [] };
			await refused(ref.recordReview!({ item: "PaulKinlan/aifocus#999", report: blank }, ctx), "invalid");
			await refused(ref.ignore!({ item: "PaulKinlan/aifocus#999", ignored: true }, ctx), "invalid");
		});
	});

	it("ignores, restores and queues items; reviewAll queues the backlog and reviewed items", async () => {
		issues = [issueRaw(173), issueRaw(174, { title: "Second" })];
		const ann = await k.person("Ann");
		const pipeline = await k.thingIn(k.pi, "SDLC");
		await k.role(k.pi, pipeline, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, pipeline, async (ref, ctx) => {
			await ref.refresh!(ctx);
			await ref.ignore!({ item: "PaulKinlan/aifocus#173", ignored: true }, ctx);
			assert.equal(ref.snapshot!.value.items.find((item) => item.number === 173)?.status, "ignored");
			const queued = await ref.reviewAll!({}, ctx);
			assert.equal(queued.queued, 1, "only the item that was not ignored");
			assert.equal(ref.snapshot!.value.items.find((item) => item.number === 174)?.status, "new");
			assert.equal(ref.snapshot!.value.items.find((item) => item.number === 173)?.status, "ignored");
			await ref.ignore!({ item: "PaulKinlan/aifocus#173", ignored: false }, ctx);
			assert.equal(ref.snapshot!.value.items.find((item) => item.number === 173)?.status, "backlog");
		});
	});

	it("queues just the selected items and ignores or restores several at once", async () => {
		issues = [issueRaw(173), issueRaw(174, { title: "Second" }), issueRaw(175, { title: "Third" })];
		const ann = await k.person("Ann");
		const pipeline = await k.thingIn(k.pi, "SDLC");
		await k.role(k.pi, pipeline, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, pipeline, async (ref, ctx) => {
			await ref.refresh!(ctx);
			const queued = await ref.queue!({ items: ["PaulKinlan/aifocus#173", "PaulKinlan/aifocus#174"] }, ctx);
			assert.equal(queued.queued, 2);
			const byNumber = new Map(ref.snapshot!.value.items.map((item) => [item.number, item]));
			assert.equal(byNumber.get(173)?.status, "new");
			assert.equal(byNumber.get(174)?.status, "new");
			assert.equal(byNumber.get(175)?.status, "backlog", "an item not selected stays in the backlog");

			const ignored = await ref.ignoreMany!(
				{ items: ["PaulKinlan/aifocus#173", "PaulKinlan/aifocus#174"], ignored: true },
				ctx,
			);
			assert.equal(ignored.count, 2);
			const after = new Map(ref.snapshot!.value.items.map((item) => [item.number, item]));
			assert.equal(after.get(173)?.status, "ignored");
			assert.equal(after.get(174)?.status, "ignored");

			const restored = await ref.ignoreMany!(
				{ items: ["PaulKinlan/aifocus#173", "PaulKinlan/aifocus#174"], ignored: false },
				ctx,
			);
			assert.equal(restored.count, 2);
			const final = new Map(ref.snapshot!.value.items.map((item) => [item.number, item]));
			assert.equal(final.get(173)?.status, "backlog");
			assert.equal(final.get(174)?.status, "backlog");

			// An explicitly queued ignored item comes back.
			await ref.ignore!({ item: "PaulKinlan/aifocus#175", ignored: true }, ctx);
			const again = await ref.queue!({ items: ["PaulKinlan/aifocus#175"] }, ctx);
			assert.equal(again.queued, 1);
			assert.equal(new Map(ref.snapshot!.value.items.map((item) => [item.number, item])).get(175)?.status, "new");
		});
	});

	it("queues several next steps, waits them in order, cancels one and records do-er outcomes", async () => {
		issues = [issueRaw(173)];
		const ann = await k.person("Ann");
		const pipeline = await k.thingIn(k.pi, "SDLC");
		await k.role(k.pi, pipeline, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, pipeline, async (ref, ctx) => {
			await ref.refresh!(ctx);
			await refused(ref.queueAction!({ item: "PaulKinlan/aifocus#173", action: "publish" }, ctx), "invalid");
			await ref.recordReview!(
				{
					item: "PaulKinlan/aifocus#173",
					report: { verdict: "fix", summary: "Go ahead", reviewers: [], findings: [] },
				},
				ctx,
			);
			await ref.queueAction!({ item: "PaulKinlan/aifocus#173", action: "publish" }, ctx);
			let item = ref.snapshot!.value.items[0];
			assert.equal(item.actions.length, 1);
			assert.equal(item.actions[0].kind, "publish");
			assert.equal(item.actions[0].status, "queued");
			assert.equal(item.actions[0].queuedAt, now);

			// Queue all: publish is already queued, work is added waiting behind it.
			const all = await ref.queueActions!({ item: "PaulKinlan/aifocus#173", actions: ["publish", "work"] }, ctx);
			assert.equal(all.queued, 1);
			item = ref.snapshot!.value.items[0];
			assert.deepEqual(
				item.actions.map((action) => [action.kind, action.status]),
				[
					["publish", "queued"],
					["work", "waiting"],
				],
			);

			// Cancel just the waiting work; the queued publish stays.
			await ref.cancelAction!({ item: "PaulKinlan/aifocus#173", action: "work" }, ctx);
			item = ref.snapshot!.value.items[0];
			assert.deepEqual(
				item.actions.map((action) => [action.kind, action.status]),
				[["publish", "queued"]],
			);
			// Cancel the rest without naming one.
			await ref.cancelAction!({ item: "PaulKinlan/aifocus#173" }, ctx);
			assert.equal(ref.snapshot!.value.items[0].actions.length, 0);
			await refused(ref.cancelAction!({ item: "PaulKinlan/aifocus#173" }, ctx), "invalid");

			// Record a blocked publish; work must wait for a successful retry.
			await ref.queueActions!({ item: "PaulKinlan/aifocus#173", actions: ["publish", "work"] }, ctx);
			await refused(ref.startAction!({ item: "PaulKinlan/aifocus#999" }, ctx), "invalid");
			await ref.startAction!({ item: item.id }, ctx);
			const attemptId = ref.snapshot!.value.items[0].actions[0].attemptId!;
			now += 10_000;
			await ref.recordAction!(
				{
					item: "PaulKinlan/aifocus#173",
					action: "publish",
					attemptId,
					report: {
						outcome: "blocked",
						summary: "No comment permission.",
						url: "https://github.com/PaulKinlan/aifocus/issues/173",
					},
				},
				ctx,
			);
			item = ref.snapshot!.value.items[0];
			assert.deepEqual(
				item.actions.map((action) => [action.kind, action.status]),
				[
					["publish", "blocked"],
					["work", "waiting"],
				],
			);
			assert.equal(item.actions[0].summary, "No comment permission.");
			assert.equal(item.actions[0].url, "https://github.com/PaulKinlan/aifocus/issues/173");
			assert.equal(item.actions[0].finishedAt, now);
			const id = item.id;
			await refused(ref.startAction!({ item: id }, ctx), "invalid");
			assert.equal((await ref.reviewAll!({}, ctx)).queued, 0);
			assert.equal((await ref.queue!({ items: [id] }, ctx)).queued, 0);
			for (const outcome of ["failed", "done"] as const) {
				if (outcome === "failed") {
					await refused(ref.queueAction!({ item: id, action: "publish" }, ctx), "invalid");
					await refused(ref.queueActions!({ item: id, actions: ["publish"] }, ctx), "invalid");
				}
				await ref.queueAction!(
					{ item: id, action: "publish", ...(outcome === "failed" ? { retryReason: "Permission restored" } : {}) },
					ctx,
				);
				await ref.startAction!({ item: id }, ctx);
				const next = ref.snapshot!.value.items[0].actions[0].attemptId!;
				assert.notEqual(next, attemptId);
				await refused(
					ref.recordAction!(
						{ item: id, action: "publish", attemptId, report: { outcome: "done", summary: "late" } },
						ctx,
					),
					"invalid",
				);
				await ref.recordAction!(
					{ item: id, action: "publish", attemptId: next, report: { outcome, summary: "Retry" } },
					ctx,
				);
				assert.equal(ref.snapshot!.value.items[0].actions[1].status, outcome === "done" ? "queued" : "waiting");
			}
		});
	});

	it("claims once, fences expired attempts and keeps retry history across reviews", async () => {
		issues = [issueRaw(173), issueRaw(174)];
		const ann = await k.person("Ann");
		const pipeline = await k.thingIn(k.pi, "SDLC");
		await k.role(k.pi, pipeline, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, pipeline, async (ref, ctx) => {
			await ref.refresh!(ctx);
			const item = "PaulKinlan/aifocus#173";
			const other = "PaulKinlan/aifocus#174";
			const get = () => ref.snapshot!.value.items.find((i) => i.id === item)!;
			const args = { item, action: "work" as const };
			const report = { outcome: "done" as const, summary: "complete" };
			await refused(ref.queueAction!({ ...args, action: "land" }, ctx), "invalid");
			await ref.queueAction!(args, ctx);
			await ref.queueAction!({ ...args, item: other }, ctx);
			await refused(ref.recordAction!({ ...args, report }, ctx), "invalid");
			assert.equal(nextActionItems(ref.snapshot!.value.items).length, 1);
			const result = await Promise.allSettled([ref.startAction!({ item }, ctx), ref.startAction!({ item }, ctx)]);
			assert.equal(result.filter((r) => r.status === "fulfilled").length, 1);
			assert.equal(launchCount, 1);
			await refused(ref.startAction!({ item: other }, ctx), "invalid");
			await refused(ref.recordAction!({ ...args, report }, ctx), "invalid");
			const attemptId = get().actions[0].attemptId!;
			assert.ok(attemptId);
			now += 35 * 60_000;
			await ref.heartbeatAction!({ ...args, attemptId }, ctx);
			await ref.refresh!(ctx);
			now += 35 * 60_000;
			await ref.expireActions!({}, ctx);
			assert.equal(get().actions[0].status, "running");
			now += 25 * 60_000;
			await refused(ref.heartbeatAction!({ ...args, attemptId }, ctx), "invalid");
			await refused(ref.recordAction!({ ...args, attemptId, report }, ctx), "invalid");
			await ref.expireActions!({}, ctx);
			await ref.expireActions!({}, ctx);
			assert.equal(get().actionHistory?.length, 1);
			assert.equal(get().actions[0].status, "failed");
			await refused(ref.startWork!({ item }, ctx), "invalid");
			await refused(ref.queueAction!(args, ctx), "invalid");
			await ref.queueAction!(
				{ ...args, planOnly: true, retryReason: "Checked the session and GitHub: no PR was opened" },
				ctx,
			);
			const started = await ref.startAction!({ item }, ctx);
			assert.equal(get().status, "working");
			assert.deepEqual(await ref.startWork!({ item }, ctx), started);
			const retry = get().actions[0].attemptId!;
			await refused(ref.heartbeatAction!({ ...args, attemptId }, ctx), "invalid");
			await ref.recordAction!({ ...args, attemptId: retry, report }, ctx);
			await refused(ref.recordAction!({ ...args, attemptId: retry, report }, ctx), "invalid");
			await ref.queue!({ items: [item] }, ctx);
			await ref.refresh!(ctx);
			assert.deepEqual(
				get().actionHistory?.map((a) => a.status),
				["failed", "done"],
			);
			issues = [issueRaw(174)];
			await ref.refresh!(ctx);
			assert.equal(ref.snapshot!.value.retiredActions?.length, 2);
			issues = [issueRaw(173), issueRaw(174)];
			await ref.refresh!(ctx);
			assert.equal(get().actionHistory?.length, 2);
			failLaunch = true;
			await assert.rejects(ref.startAction!({ item: other }, ctx));
			assert.equal(ref.snapshot!.value.items.find((x) => x.id === other)?.actions[0].status, "failed");
		});
	});
	it("allows landing only for a non-draft, matching, approved revision", () => {
		const headSha = "a".repeat(40);
		const baseSha = "b".repeat(40);
		const item = {
			status: "reviewed",
			type: "pr",
			headSha,
			reviewedSha: headSha,
			baseSha,
			review: { summary: `Reviewed head: ${headSha}; base: ${baseSha}`, verdict: "approve", findings: [] },
			actions: [],
		} as unknown as WorkItem;
		assert.equal(actionBlock(item, "land"), undefined);
		for (const change of [
			{ draft: true },
			{ baseSha: headSha },
			{ reviewedSha: "b".repeat(40) },
			{ stale: true },
			{ headSha: "" },
		])
			assert.ok(actionBlock({ ...item, ...change }, "land"));
		assert.ok(actionBlock({ ...item, review: { ...item.review!, verdict: "request-changes" } }, "land"));
		assert.ok(actionBlock(item, "work"));
	});

	it("does not erase a claim when a slower GitHub refresh commits", async () => {
		issues = [issueRaw(173)];
		const ann = await k.person("Ann");
		const pipeline = await k.thingIn(k.pi, "SDLC");
		await k.role(k.pi, pipeline, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, pipeline, async (ref, ctx) => {
			await ref.refresh!(ctx);
			const item = "PaulKinlan/aifocus#173";
			await ref.queueAction!({ item, action: "work" }, ctx);
			const wait = Promise.withResolvers<void>();
			const read = Promise.withResolvers<void>();

			beforeRead = () => {
				read.resolve();
				return wait.promise;
			};
			try {
				const refreshing = ref.refresh!(ctx);
				await read.promise;
				await ref.startAction!({ item }, ctx);
				const active = ref.snapshot!.value.items[0].actions[0];
				assert.equal(active.status, "running");
				wait.resolve();
				await refreshing;
				assert.deepEqual(ref.snapshot!.value.items[0].actions[0], active);
			} finally {
				wait.resolve();
				beforeRead = undefined;
			}
		});
	});

	it("enforces case-insensitive repository denials on arrival, manual review, queued and direct action starts", async () => {
		const ann = await k.person("Ann");
		const pipeline = await k.thingIn(k.pi, "SDLC");
		await k.role(k.pi, pipeline, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, pipeline, async (ref, ctx) => {
			const item = "PaulKinlan/aifocus#173";
			await ref.refresh!(ctx);
			await ref.configure!({ repoPolicies: [{ repo: "paulkinlan/AIFOCUS", deny: ["review"] }] }, ctx);
			issues = [issueRaw(173)];
			assert.equal((await ref.refresh!(ctx)).queued, 0);
			assert.equal(ref.snapshot!.value.items[0].status, "backlog");
			assert.equal((await ref.reviewAll!({}, ctx)).queued, 0);
			assert.equal((await ref.queue!({ items: [item] }, ctx)).queued, 0);
			await refused(ref.review!({ item, force: true }, ctx), "invalid");
			await ref.queueAction!({ item, action: "work" }, ctx);
			await ref.configure!({ repoPolicies: [{ repo: "paulkinlan/AIFOCUS", deny: ["work"] }] }, ctx);
			const settings = await ref.configure!({ intervalMinutes: 6 }, ctx);
			assert.equal(settings.repoPolicies?.length, 1);
			assert.equal(nextActionItems(ref.snapshot!.value.items, settings).length, 0);
			await refused(ref.startAction!({ item }, ctx), "invalid");
			await refused(ref.queueActions!({ item, actions: ["work"] }, ctx), "invalid");
			await refused(ref.startWork!({ item }, ctx), "invalid");
			await refused(ref.configure!({ repoPolicies: [{ repo: "bad", deny: ["fix"] }] }, ctx), "invalid");
			await refused(
				ref.configure!(
					{
						repoPolicies: [
							{ repo: "a/b", deny: ["fix"] },
							{ repo: "A/B", deny: ["land"] },
						],
					},
					ctx,
				),
				"invalid",
			);
			assert.equal(launchCount, 0);
		});
	});
	it("respects zero capacity and atomically caps action dispatch across repositories", async () => {
		issues = [
			issueRaw(173),
			issueRaw(174, {
				repository_url: "https://api.github.com/repos/PaulKinlan/other",
				html_url: "https://github.com/PaulKinlan/other/issues/174",
			}),
		];
		const ann = await k.person("Ann");
		const pipeline = await k.thingIn(k.pi, "SDLC");
		await k.role(k.pi, pipeline, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, pipeline, async (ref, ctx) => {
			await ref.refresh!(ctx);
			const item = "PaulKinlan/aifocus#173";
			const other = "PaulKinlan/other#174";
			await ref.configure!({ maxReviews: 0, maxActions: 0 }, ctx);
			await refused(ref.review!({ item }, ctx), "invalid");
			await refused(ref.startWork!({ item }, ctx), "invalid");
			for (const id of [item, other]) await ref.queueAction!({ item: id, action: "work" }, ctx);
			await refused(ref.startAction!({ item }, ctx), "invalid");
			const items = ref.snapshot!.value.items;
			assert.equal(nextActionItems(items, ref.snapshot!.value.settings).length, 0);
			assert.equal(nextActionItems(items).length, 2);
			const settings = await ref.configure!({ maxActions: 1 }, ctx);
			assert.equal(settings.maxReviews, 0);
			assert.equal(nextActionItems(items, settings).length, 1);
			const attempts = await Promise.allSettled([item, other].map((id) => ref.startAction!({ item: id }, ctx)));
			assert.equal(attempts.filter((a) => a.status === "fulfilled").length, 1);
			assert.equal(launchCount, 1);
		});
	});
	it("stores settings and answers them", async () => {
		const ann = await k.person("Ann");
		const pipeline = await k.thingIn(k.pi, "SDLC");
		await k.role(k.pi, pipeline, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, pipeline, async (ref, ctx) => {
			const settings = await ref.configure!({ scope: "org:acme", autoReview: false, intervalMinutes: 30 }, ctx);
			assert.deepEqual(settings, {
				scope: "org:acme",
				autoReview: false,
				autoReviewBots: false,
				intervalMinutes: 30,
			});
			assert.deepEqual(ref.snapshot!.value.settings, settings);
		});
	});

	it("forbids starting work on a pull request", async () => {
		pulls = [
			{
				html_url: "https://github.com/PaulKinlan/ring-world/pull/7577",
				number: 7577,
				title: "A pull request",
				created_at: "2026-12-28T09:00:00Z",
				updated_at: "2026-12-30T09:28:29Z",
				repository_url: "https://api.github.com/repos/PaulKinlan/ring-world",
				user: { login: "Mearman", type: "User" },
				labels: [],
				pull_request: { url: "https://api.github.com/repos/PaulKinlan/ring-world/pulls/7577" },
			},
		];
		const ann = await k.person("Ann");
		const pipeline = await k.thingIn(k.pi, "SDLC");
		await k.role(k.pi, pipeline, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, pipeline, async (ref, ctx) => {
			await ref.refresh!(ctx);
			await refused(ref.startWork!({ item: "PaulKinlan/ring-world#7577" }, ctx), "invalid");
		});
	});
});

it("persists and clears the specialist model independently of its charter", async () => {
	const { AgentKind } = await import("../contract.ts");
	const { DEFAULT_AGENTS } = await import("../agents.ts");
	const a = await kindServer(
		{ name: sdlcPlugin.name, root: ROOT, server: sdlcFacet({ github, work }, { schedule: false }) },
		AgentKind,
		context,
	);
	try {
		const editor = await a.person("Editor");
		const profile = DEFAULT_AGENTS[0];
		const agent = await a.thingIn(a.pi, profile.title, profile);
		await a.role(a.pi, agent, { kind: "person", person: editor.person }, "editor");
		await a.holding(editor, a.pi, agent, async (ref, ctx) => {
			const model = { provider: "radius", model: "deepseek-v4.1-flash", thinking: "low" } as NonNullable<
				typeof profile.model
			>;
			await ref.setModel!({ model }, ctx);
			assert.deepEqual(ref.profile!.value.model, model);
			await ref.setModel!({}, ctx);
			assert.deepEqual(ref.profile!.value, profile);
		});
	} finally {
		await a.close();
	}
});

it("moves only untouched pagination backfill into backlog and keeps existing history", () => {
	const entry = { status: "new", actions: [], updatedAt: 1, firstSeenAt: 2000000, statusAt: 2000000 };
	const { items } = migrateSnapshot({
		settings: { intervalMinutes: 15 },
		items: [
			{ ...entry, firstSeenAt: 1 },
			...Array.from({ length: 101 }, () => ({ ...entry })),
			{ ...entry, statusAt: 2000001 },
			{ ...entry, status: "reviewing" },
			{ ...entry, updatedAt: 1999999 },
			{ ...entry, actionHistory: [{ kind: "publish", status: "done", queuedAt: 1 }] },
		],
	});
	assert.equal(items.filter((i) => i.status === "backlog").length, 101);
	assert.deepEqual(
		items.slice(-4).map((i) => i.status),
		["new", "reviewing", "new", "new"],
	);
	assert.equal(items.at(-1)?.actionHistory?.length, 1);
});
it("persists manual priority across refresh, deduplicates requests and does not launch on click", async () => {
	issues = [issueRaw(1), issueRaw(2)];
	const user = await k.person("User");
	const pipeline = await k.thingIn(k.pi, "SDLC");
	await k.role(k.pi, pipeline, { kind: "person", person: user.person }, "participant");
	await k.holding(user, k.pi, pipeline, async (ref, ctx) => {
		await ref.refresh!(ctx);
		issues.push(issueRaw(3));
		await ref.refresh!(ctx);
		const queue = () => reviewQueue(ref.snapshot!.value.items, ref.snapshot!.value.settings).map((i) => i.number);
		assert.deepEqual(queue(), [3]);
		for (const n of [1, 2, 1]) {
			now += 10;
			assert.equal(
				(await ref.queue!({ items: [`PaulKinlan/aifocus#${n}`] }, ctx)).queued,
				n === 1 && now > START + 10 ? 0 : 1,
			);
		}
		await ref.refresh!(ctx);
		assert.deepEqual(queue(), [1, 2, 3]);
		await ref.configure!({ autoReview: false }, ctx);
		assert.deepEqual(queue(), [1, 2]);
		assert.equal(launchCount, 0);
		const item = "PaulKinlan/aifocus#3";
		await ref.queueAction!({ item, action: "work", planOnly: true }, ctx);
		assert.equal(launchCount, 0);
		await ref.startAction!({ item }, ctx);
		assert.equal(launchCount, 1);
		const planning = ref.snapshot!.value.items.find((i) => i.id === item)!;
		assert.equal(planning.status, "working");
		assert.equal(planning.actions[0].planOnly, true);
	});
});
it("limits automatic publication to human editor opt-in and leaves historical reports alone", async () => {
	issues = [issueRaw(173)];
	const ann = await k.person("Ann");
	const pipeline = await k.thingIn(k.pi, "SDLC");
	await k.role(k.pi, pipeline, { kind: "person", person: ann.person }, "editor");
	const repo = "PaulKinlan/aifocus";
	await k.holding(ann, k.pi, pipeline, async (ref, ctx) => {
		await ref.refresh!(ctx);
		assert.equal(ref.snapshot!.value.autoPostRepos, undefined);
		await ref.setAutoPost!({ repo, enabled: true }, ctx);
		await ref.refresh!(ctx);
		assert.deepEqual(ref.snapshot!.value.autoPostRepos, [repo.toLowerCase()]);
		await ref.recordReview!(
			{ item: `${repo}#173`, report: { verdict: "fix", summary: "Manual report", reviewers: [], findings: [] } },
			ctx,
		);
		assert.deepEqual(ref.snapshot!.value.items[0].actions, []);
		const snapshot = ref.snapshot!.value;
		const item = snapshot.items[0];
		const before = { ...item, reviewStartedAt: item.updatedAt };
		assert.ok(shouldPost(snapshot, before, item));
		assert.ok(!shouldPost(snapshot, { ...before, reviewStartedAt: item.createdAt }, item));
		assert.ok(!shouldPost({ ...snapshot, autoPostRepos: [] }, before, item));
		assert.ok(
			!shouldPost(
				{ ...snapshot, settings: { ...snapshot.settings, repoPolicies: [{ repo, deny: ["publish"] }] } },
				before,
				item,
			),
		);
		const pr = { ...item, type: "pr" as const, headSha: "a".repeat(40) };
		assert.ok(!shouldPost(snapshot, pr, pr));
		assert.ok(shouldPost(snapshot, pr, { ...pr, reviewedSha: pr.headSha }));
		await ref.setAutoPost!({ repo, enabled: false }, ctx);
		assert.deepEqual(ref.snapshot!.value.autoPostRepos, []);
	});
	const session = "01a2c879-9bda-72f9-bfba-273e8a602cdf" as SessionId;
	await k.role(k.pi, pipeline, { kind: "agent", session }, "editor");
	await k.holding({ kind: "worker", session }, k.pi, pipeline, async (ref, ctx) => {
		await assert.rejects(ref.setAutoPost!({ repo, enabled: true }, ctx));
	});
});

for (const mode of ["manual", "confirmed", "different", "lagging"] as const)
	it(`fix handoff checks live GitHub evidence: ${mode}`, async () => {
		const head = "a".repeat(40),
			base = "b".repeat(40),
			pushed = "c".repeat(40);
		pulls = [
			issueRaw(175, {
				state: "open",
				html_url: "https://github.com/PaulKinlan/aifocus/pull/175",
				head: { sha: head },
				base: { sha: base },
			}),
		];
		const ann = await k.person("Ann");
		const pipeline = await k.thingIn(k.pi, "SDLC");
		await k.role(k.pi, pipeline, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, pipeline, async (ref, ctx) => {
			await ref.refresh!(ctx);
			const get = () => ref.snapshot!.value.items[0];
			const item = get().id;
			const draft = {
				verdict: "request-changes" as const,
				summary: `Reviewed head: ${head}; base: ${base}`,
				findings: [],
				reviewers: [],
			};
			await ref.recordReview!({ item, report: draft }, ctx);
			await ref.queueAction!({ item, action: "fix", verifyAfterFix: mode !== "manual" }, ctx);
			await ref.startAction!({ item }, ctx);
			const attemptId = get().actions[0].attemptId!;
			const actual = mode === "different" ? "d".repeat(40) : mode === "lagging" ? head : pushed;
			pulls[0].head = { sha: actual };
			now += 100;
			await ref.recordAction!(
				{ item, action: "fix", attemptId, report: { outcome: "done", summary: "pushed", pushedSha: pushed } },
				ctx,
			);
			assert.equal(get().headSha, actual);
			assert.equal(get().actionHistory?.[0].pushedSha, pushed);
			assert.ok(actionBlock(get(), "land"));
			if (mode === "lagging") {
				assert.equal(get().status, "reviewed");
				assert.equal((await ref.queue!({ items: [item] }, ctx)).queued, 0);
				pulls[0].head = { sha: pushed };
				now += 5000;
				await ref.refresh!(ctx);
			} else if (mode !== "confirmed") {
				assert.equal(get().status, "reviewed");
				assert.equal(get().verificationSha, undefined);
				return;
			}
			assert.equal(get().status, "new");
			assert.equal(get().verificationSha, pushed);
			assert.equal(get().review?.summary, draft.summary);
			assert.equal((await ref.queue!({ items: [item] }, ctx)).queued, 0);
			await refused(ref.recordReview!({ item, report: draft }, ctx), "invalid");
			pulls[0].base = { sha: "e".repeat(40) };
			await refused(
				ref.recordReview!({ item, report: { ...draft, summary: `Reviewed head: ${pushed}; base: ${base}` } }, ctx),
				"invalid",
			);
			assert.equal(get().verificationSha, pushed);
			pulls[0].base = { sha: base };
			await ref.recordReview!(
				{ item, report: { ...draft, summary: `Reviewed head: ${pushed}; base: ${base}` } },
				ctx,
			);
			assert.equal(get().verificationSha, undefined);
			assert.equal(get().reviewedSha, pushed);
			assert.equal(get().actionHistory?.length, 1);
		});
	});

it("holds unchanged blockers after a review and never interprets a changed head as an external receipt", () => {
	const sha = "a".repeat(40);
	const prior = {
		kind: "fix" as const,
		status: "blocked" as const,
		headSha: sha,
		baseSha: "b".repeat(40),
		queuedAt: 0,
		summary: "GitHub reports CONFLICTING",
	};
	const pr = {
		type: "pr",
		status: "reviewed",
		actions: [],
		actionHistory: [prior],
		headSha: sha,
		reviewedSha: sha,
		baseSha: prior.baseSha,
		review: {},
	} as unknown as WorkItem;
	assert.match(actionBlock(pr, "fix")!, /conflict/);
	assert.equal(actionBlock({ ...pr, baseSha: "d".repeat(40) }, "fix"), undefined);
	const next = "e".repeat(40);
	assert.equal(actionBlock({ ...pr, headSha: next, reviewedSha: next }, "fix"), undefined);
	assert.match(
		actionBlock(
			{
				...pr,
				headSha: next,
				reviewedSha: next,
				actionHistory: [{ ...pr.actionHistory![0], kind: "publish", summary: "No heartbeat for 60 minutes." }],
			},
			"publish",
		)!,
		/Outcome unknown/,
	);
});

for (const mode of ["conflict", "ci", "deployment", "moved", "closed"] as const)
	it(`preflight: ${mode} never accepts a successful write`, async () => {
		const head = "a".repeat(40),
			base = "b".repeat(40);
		pulls = [
			issueRaw(175, {
				state: "open",
				html_url: "https://github.com/PaulKinlan/aifocus/pull/175",
				head: { sha: head },
				base: { sha: base },
				mergeable: mode !== "conflict",
			}),
		];
		const ann = await k.person("Ann");
		const pipeline = await k.thingIn(k.pi, "SDLC");
		await k.role(k.pi, pipeline, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, pipeline, async (ref, ctx) => {
			await ref.refresh!(ctx);
			const get = () => ref.snapshot!.value.items[0];
			const item = get().id;
			await ref.recordReview!(
				{
					item,
					report: {
						verdict: "approve",
						summary: `Reviewed head: ${head}; base: ${base}`,
						findings: [],
						reviewers: [],
					},
				},
				ctx,
			);
			const action = mode === "ci" || mode === "deployment" ? "land" : "fix";
			await ref.queueAction!({ item, action }, ctx);
			if (mode === "deployment") combined = { sha: head, state: "failure" };
			else checks = [{ status: "completed", head_sha: head, conclusion: "failure" }];
			if (mode === "moved") pulls[0].head = { sha: "f".repeat(40) };
			if (mode === "closed") pulls[0].state = "closed";
			if (mode === "closed" || mode === "moved") {
				await refused(ref.startAction!({ item }, ctx), "invalid");
				assert.equal(launchCount, 0);
				assert.equal(get().actions[0].status, "blocked");
				return;
			}
			await ref.startAction!({ item }, ctx);
			const a = get().actions[0];
			assert.equal(a.reason, action === "land" ? "other" : "conflict");
			const attemptId = a.attemptId!;
			await refused(
				ref.recordAction!({ item, action, attemptId, report: { outcome: "done", summary: "incorrect" } }, ctx),
				"invalid",
			);
			await ref.recordAction!(
				{ item, action, attemptId, report: { outcome: "blocked", summary: "path or run evidence" } },
				ctx,
			);
			assert.equal(get().actions[0].status, "blocked");
			assert.match(actionBlock(get(), action)!, action === "land" ? /CI run/ : /conflict/);
		});
	});
it("checks a timed out issue publication at expiry and only resumes a waiting step after refresh", async () => {
	issues = [issueRaw(173)];
	const ann = await k.person("Ann");
	const pipeline = await k.thingIn(k.pi, "SDLC");
	await k.role(k.pi, pipeline, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, pipeline, async (ref, ctx) => {
		await ref.refresh!(ctx);
		const get = () => ref.snapshot!.value.items[0];
		const item = get().id;
		await ref.recordReview!({ item, report: { verdict: "fix", summary: "fix", findings: [], reviewers: [] } }, ctx);
		await ref.queueActions!({ item, actions: ["publish", "work"] }, ctx);
		await ref.startAction!({ item }, ctx);
		comments = [
			{
				id: 123,
				user: { login: "PaulKinlan" },
				created_at: new Date(now + 5000).toISOString(),
				body: `report\n<!-- sdlc-report:${pipeline}:${item}:${now} -->`,
				html_url: "https://github.com/PaulKinlan/aifocus/issues/173#issuecomment-123",
			},
		];
		now += 61 * 60000;
		await ref.expireActions!({}, ctx);
		assert.deepEqual(
			get().actions.map((a) => a.status),
			["failed", "waiting"],
		);
		await ref.refresh!(ctx);
		assert.deepEqual(
			get().actions.map((a) => a.status),
			["done", "queued"],
		);
		assert.equal(get().actionHistory?.length, 1);
		assert.equal(launchCount, 1);
		await refused(ref.queueAction!({ item, action: "publish" }, ctx), "invalid");
	});
});
