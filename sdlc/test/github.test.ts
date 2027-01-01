// Reading GitHub for the SDLC pipeline: the two searches, the mapping of items, the first read as the backlog, new
// items queued when automatic review is on, stale marks, and what a snapshot keeps when GitHub fails. No network:
// fake deps.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { epochOf, NO_TIME } from "@earendil-works/pi-roam/v1";
import { EMPTY_SNAPSHOT, type PipelineSnapshot } from "../contract.ts";
import { type GitHubDeps, itemOf, qualifierOf, refreshPipeline } from "../github.ts";

const NOW = Date.UTC(2026, 11, 30, 12, 0, 0);
const TOKEN = "gho_super_secret_token";

type Raw = Record<string, unknown>;

/** One raw search item, as GitHub's search API answers it. */
function raw(over: Raw = {}): Raw {
	return {
		html_url: "https://github.com/PaulKinlan/aifocus/issues/173",
		number: 173,
		title: "aifocus-cron got three consecutive 502s",
		created_at: "2026-12-28T09:00:00Z",
		updated_at: "2026-12-30T09:28:29Z",
		repository_url: "https://api.github.com/repos/PaulKinlan/aifocus",
		user: { login: "PaulKinlan", type: "User" },
		labels: [{ name: "bug" }],
		...over,
	};
}

/** A pull request raw item. */
function pull(over: Raw = {}): Raw {
	return raw({
		html_url: "https://github.com/PaulKinlan/ring-world/pull/7577",
		repository_url: "https://api.github.com/repos/PaulKinlan/ring-world",
		number: 7577,
		title: "Pin the SwiftShader Vulkan driver",
		pull_request: { url: "https://api.github.com/repos/PaulKinlan/ring-world/pulls/7577" },
		draft: false,
		...over,
	});
}

/** A response with a JSON body. */
function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
	return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

/** Deps whose `gh auth token` answers `token`, and whose fetch calls `handler`. */
function depsOf(handler: (url: URL) => Response | Promise<Response>, token: string | null = TOKEN): GitHubDeps {
	return {
		run: async (file, args) => {
			assert.equal(file, "gh");
			assert.deepEqual([...args], ["auth", "token"]);
			return token === null
				? { code: 1, stdout: Buffer.alloc(0), stderr: Buffer.from("no oauth token") }
				: { code: 0, stdout: Buffer.from(`${token}\n`), stderr: Buffer.alloc(0) };
		},
		fetch: async (input, init) => {
			const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
			assert.ok(init?.signal, "every request carries a deadline");
			return handler(url);
		},
		env: { GITHUB_API_URL: "https://api.test", HOME: "/home/test" },
		now: () => NOW,
	};
}

describe("mapping items and scopes", () => {
	it("names an item by its repository and number, tells an issue from a pull request and spots bots", () => {
		const issue = itemOf(raw(), "issue");
		assert.equal(issue?.id, "PaulKinlan/aifocus#173");
		assert.equal(issue?.type, "issue");
		assert.equal(issue?.bot, false);
		assert.deepEqual(issue?.labels, ["bug"]);
		assert.equal(issue?.createdAt, Date.parse("2026-12-28T09:00:00Z"));
		const pr = itemOf(pull({ draft: true, user: { login: "dependabot[bot]", type: "Bot" } }), "pr");
		assert.equal(pr?.type, "pr");
		assert.equal(pr?.draft, true);
		assert.equal(pr?.bot, true);
		assert.equal(itemOf(raw({ draft: true }), "issue")?.draft, false, "an issue is never a draft");
		assert.equal(itemOf(raw({ html_url: undefined }), "issue"), undefined);
		assert.equal(itemOf(raw({ updated_at: "not a date" }), "issue"), undefined);
	});

	it("turns the scope into a search qualifier and replaces @me", () => {
		assert.equal(qualifierOf("", "PaulKinlan"), "user:PaulKinlan");
		assert.equal(qualifierOf("@me", "PaulKinlan"), "user:PaulKinlan");
		assert.equal(qualifierOf("org:acme repo:acme/app", "PaulKinlan"), "org:acme repo:acme/app");
		assert.equal(qualifierOf("user:@me", "PaulKinlan"), "user:PaulKinlan");
		assert.equal(qualifierOf("", ""), "");
	});
});

describe("reading GitHub", () => {
	it("runs the two searches and records the first read as the backlog", async () => {
		const asked: URL[] = [];
		const deps = depsOf((url) => {
			asked.push(url);
			if (url.pathname === "/user") return json({ login: "PaulKinlan" });
			const q = url.searchParams.get("q") ?? "";
			if (q.startsWith("is:pr")) return json({ items: [pull()] });
			if (q.startsWith("is:issue")) return json({ items: [raw()] });
			return json({ items: [] });
		});
		const snapshot = await refreshPipeline(deps, EMPTY_SNAPSHOT);
		assert.equal(snapshot.error, "");
		assert.equal(snapshot.fetchedAt, NOW);
		assert.equal(snapshot.login, "PaulKinlan");
		assert.deepEqual(
			snapshot.items.map((item) => [item.id, item.status]),
			[
				["PaulKinlan/aifocus#173", "backlog"],
				["PaulKinlan/ring-world#7577", "backlog"],
			],
		);
		const searches = asked.filter((url) => url.pathname === "/search/issues");
		assert.deepEqual(
			searches.map((url) => url.searchParams.get("q")),
			["is:pr is:open user:PaulKinlan", "is:issue is:open user:PaulKinlan"],
		);
	});

	it("queues new items after the first read when automatic review is on, and skips bots by default", async () => {
		let current: Raw[] = [raw()];
		let currentPulls: Raw[] = [];
		const deps = depsOf((url) => {
			if (url.pathname === "/user") return json({ login: "PaulKinlan" });
			const q = url.searchParams.get("q") ?? "";
			return json({ items: q.startsWith("is:pr") ? currentPulls : current });
		});
		const first = await refreshPipeline(deps, EMPTY_SNAPSHOT);
		assert.equal(first.items[0].status, "backlog");
		current = [
			...current,
			raw({ number: 174, html_url: "https://github.com/PaulKinlan/aifocus/issues/174", title: "New" }),
		];
		currentPulls = [pull({ user: { login: "dependabot[bot]", type: "Bot" } })];
		const second = await refreshPipeline(deps, first);
		const byId = new Map(second.items.map((item) => [item.id, item]));
		assert.equal(byId.get("PaulKinlan/aifocus#173")?.status, "backlog", "the baseline item stays in the backlog");
		assert.equal(byId.get("PaulKinlan/aifocus#174")?.status, "new", "a new human issue is queued");
		assert.equal(byId.get("PaulKinlan/ring-world#7577")?.status, "backlog", "a new bot pull request waits");

		const withBots: PipelineSnapshot = {
			...second,
			settings: { ...second.settings, autoReviewBots: true },
			items: second.items.filter((item) => item.id !== "PaulKinlan/ring-world#7577"),
		};
		const third = await refreshPipeline(deps, withBots);
		assert.equal(third.items.find((item) => item.id === "PaulKinlan/ring-world#7577")?.status, "new");
	});

	it("queues nothing automatically when automatic review is off", async () => {
		let current: Raw[] = [];
		const deps = depsOf((url) => {
			if (url.pathname === "/user") return json({ login: "PaulKinlan" });
			const q = url.searchParams.get("q") ?? "";
			return json({ items: q.startsWith("is:issue") ? current : [] });
		});
		const first = await refreshPipeline(deps, EMPTY_SNAPSHOT);
		current = [raw()];
		const second = await refreshPipeline(deps, {
			...first,
			settings: { ...first.settings, autoReview: false },
		});
		assert.equal(second.items[0].status, "backlog");
	});

	it("marks an item updated after its review as stale", async () => {
		let current: Raw[] = [raw()];
		const deps = depsOf((url) => {
			if (url.pathname === "/user") return json({ login: "PaulKinlan" });
			const q = url.searchParams.get("q") ?? "";
			return json({ items: q.startsWith("is:issue") ? current : [] });
		});
		const first = await refreshPipeline(deps, EMPTY_SNAPSHOT);
		const reviewed: PipelineSnapshot = {
			...first,
			items: first.items.map((item) => ({
				...item,
				status: "reviewed",
				review: {
					verdict: "fix",
					summary: "Worth fixing.",
					findings: [],
					reviewers: [],
					recordedAt: epochOf(NOW - 3_600_000),
				},
			})),
		};
		current = [raw({ updated_at: "2026-12-30T11:30:00Z" })];
		const second = await refreshPipeline(deps, reviewed);
		assert.equal(second.items[0].status, "reviewed", "a reviewed item is not queued again by refresh");
		assert.equal(second.items[0].stale, true);
	});

	it("keeps the last list and says why when GitHub fails, and when gh holds no sign-in", async () => {
		const offline = depsOf((url) =>
			url.pathname === "/user" ? json({ login: "PaulKinlan" }) : json({ message: "down" }, 500),
		);
		const first = await refreshPipeline(offline, EMPTY_SNAPSHOT);
		assert.match(first.error, /GitHub answered 500/);
		assert.equal(first.fetchedAt, NO_TIME);
		const signedOut = depsOf(() => json({ message: "no" }), null);
		const second = await refreshPipeline(signedOut, first);
		assert.match(second.error, /not signed in/);
		assert.equal(second.items.length, 0, "the list is kept (it was empty)");
	});

	it("keeps the failing search's previous items when only one search fails", async () => {
		let issueFails = false;
		let current: Raw[] = [raw()];
		const deps = depsOf((url) => {
			if (url.pathname === "/user") return json({ login: "PaulKinlan" });
			const q = url.searchParams.get("q") ?? "";
			if (q.startsWith("is:issue")) {
				if (issueFails) return json({ message: "down" }, 500);
				return json({ items: current });
			}
			return json({ items: [pull()] });
		});
		const first = await refreshPipeline(deps, EMPTY_SNAPSHOT);
		issueFails = true;
		current = [];
		const second = await refreshPipeline(deps, first);
		assert.match(second.error, /Some GitHub searches failed/);
		assert.ok(
			second.items.some((item) => item.id === "PaulKinlan/aifocus#173"),
			"the issue search's item stays",
		);
		assert.ok(
			second.items.some((item) => item.id === "PaulKinlan/ring-world#7577"),
			"the pull search's item is there",
		);
	});
});

describe("paginated reconciliation", () => {
	const page = Array.from({ length: 100 }, (_, i) => raw({ number: i + 1 }));
	function issues(answer: (page: number) => Response) {
		return depsOf((url) => {
			if (url.pathname === "/user") return json({ login: "PaulKinlan" });
			if (!url.searchParams.get("q")?.startsWith("is:issue")) return json({ items: [], total_count: 0 });
			return answer(Number(url.searchParams.get("page")));
		});
	}
	it("reconciles after the final page, retaining workflow metadata and removing absent items", async () => {
		const first = await refreshPipeline(
			issues(() => json({ items: [raw({ number: 101 }), raw({ number: 102 })] })),
			EMPTY_SNAPSHOT,
		);
		first.items[0].status = "ignored";
		const asked: number[] = [];
		const result = await refreshPipeline(
			issues((n) => {
				asked.push(n);
				return json({ items: n === 1 ? page : [raw({ number: 102 })], total_count: 101 });
			}),
			first,
		);
		assert.deepEqual(asked, [1, 2]);
		assert.equal(result.error, "");
		assert.equal(result.items.length, 101);
		assert.equal(result.items.find((item) => item.number === 102)?.status, "ignored");
		assert.ok(!result.items.some((item) => item.number === 101));
	});
	it("keeps unseen work on timeout, missing pages, malformed items or overlapping pages", async () => {
		const first = await refreshPipeline(
			issues(() => json({ items: [raw()] })),
			EMPTY_SNAPSHOT,
		);
		for (const last of [
			json({}, 503),
			json({ items: [], total_count: 101 }),
			json({ items: [null] }),
			json({ items: [page[0]] }),
			json({ items: [raw({ number: 102 })], incomplete_results: true }),
		]) {
			const result = await refreshPipeline(
				issues((n) => (n === 1 ? json({ items: page, total_count: 101 }) : last)),
				first,
			);
			assert.ok(result.error);
			assert.ok(result.items.some((item) => item.number === 173));
			assert.ok(result.items.some((item) => item.number === 1));
		}
	});
	it("stops at the search cap and preserves old work outside the window", async () => {
		const first = await refreshPipeline(
			issues(() => json({ items: [raw({ number: 2000 })] })),
			EMPTY_SNAPSHOT,
		);
		let pages = 0;
		const result = await refreshPipeline(
			issues((n) => {
				pages++;
				return json({
					items: page.map((item, i) => ({ ...item, number: (n - 1) * 100 + i + 1 })),
					total_count: 1100,
				});
			}),
			first,
		);
		assert.equal(pages, 10);
		assert.match(result.error, /1,000/);
		assert.equal(result.items.length, 1001);
	});
});

describe("PR revisions", () => {
	const head = "a".repeat(40),
		base = "b".repeat(40),
		changed = "c".repeat(40);
	it("batches nodes, caches unchanged metadata, and distinguishes comments from pushes", async () => {
		let sha = head,
			updated = "2026-12-30T09:28:29Z",
			calls = 0;
		const deps = depsOf((url) => {
			if (url.pathname === "/user") return json({ login: "PaulKinlan" });
			if (url.pathname === "/graphql") {
				calls++;
				return json({
					data: {
						nodes: [
							{ id: "other", headRefOid: changed, baseRefOid: base },
							{ id: "pr", headRefOid: sha, baseRefOid: base },
						],
					},
				});
			}
			return json({
				items: url.searchParams.get("q")?.startsWith("is:pr")
					? [pull({ node_id: "pr", updated_at: updated }), pull({ number: 7576, node_id: "other" })]
					: [],
			});
		});
		const first = await refreshPipeline(deps, EMPTY_SNAPSHOT);
		assert.equal(first.items[0].headSha, head);
		assert.equal(first.items[0].baseSha, base);
		assert.equal(calls, 1);
		const reviewed = await refreshPipeline(deps, first);
		assert.equal(calls, 1);
		reviewed.items[0].reviewedSha = head;
		reviewed.items[0].review = {
			verdict: "approve-with-comments",
			summary: "OK",
			findings: [],
			reviewers: [],
			recordedAt: epochOf(NOW),
		};
		updated = "2026-12-30T13:00:00Z";
		const comment = await refreshPipeline(deps, reviewed);
		assert.equal(comment.items[0].stale, undefined);
		assert.equal(comment.items[0].reviewedSha, head);
		sha = changed;
		updated = "2026-12-30T14:00:00Z";
		const push = await refreshPipeline(deps, comment);
		assert.equal(push.items[0].stale, true);
		assert.equal(push.items[0].headSha, changed);
	});
	it("bounds individual lookups and falls back to timestamp staleness on lookup failure", async () => {
		let fail = false,
			calls = 0;
		const deps = depsOf((url) => {
			if (url.pathname === "/user") return json({ login: "PaulKinlan" });
			if (url.pathname.startsWith("/repos/")) {
				calls++;
				return fail ? json({}, 503) : json({ head: { sha: head }, base: { sha: base } });
			}
			return json({
				items: url.searchParams.get("q")?.startsWith("is:pr")
					? Array.from({ length: 20 }, (_, i) =>
							pull({ number: 20 - i, ...(fail ? { updated_at: "2026-12-30T14:00:00Z" } : {}) }),
						)
					: [],
			});
		});
		const first = await refreshPipeline(deps, EMPTY_SNAPSHOT);
		assert.equal(calls, 4);
		assert.equal(first.items[0].headSha, head);
		first.items[0].reviewedSha = head;
		first.items[0].review = {
			verdict: "approve-with-comments",
			summary: "OK",
			findings: [],
			reviewers: [],
			recordedAt: epochOf(NOW),
		};
		fail = true;
		const result = await refreshPipeline(deps, first);
		assert.equal(result.items.length, 20);
		assert.equal(result.items[0].headSha, undefined);
		assert.equal(result.items[0].stale, true);
	});
});

describe("issue discussion after review", () => {
	const recordedAt = epochOf(NOW - 3600000);
	const updatedAt = "2026-12-30T11:30:00Z";
	const url = "https://github.com/PaulKinlan/aifocus/issues/173#issuecomment-123";
	const report = {
		id: "one",
		author: { login: "paulkinlan" },
		createdAt: updatedAt,
		updatedAt,
		url,
		body: `Report\n<!-- sdlc-report:pipe:PaulKinlan/aifocus#173:${recordedAt} -->`,
	};
	const discussion = {
		updatedAt,
		lastEditedAt: null,
		comments: { nodes: [report], pageInfo: { hasPreviousPage: false } },
		timelineItems: { nodes: [{ __typename: "IssueComment", id: "one" }], pageInfo: { hasNextPage: false } },
	};
	async function run(issue: unknown, authenticated = true, count = 1) {
		let requests = 0;
		let changed = false;
		const deps = depsOf((u) => {
			if (u.pathname === "/user") return json(authenticated || !changed ? { login: "PaulKinlan" } : {});
			if (u.pathname === "/graphql") {
				requests++;
				return json({ data: { repository: { issue } } });
			}
			return json({
				items: u.searchParams.get("q")?.startsWith("is:issue")
					? Array.from({ length: count }, (_, i) =>
							raw({ number: 173 + i, ...(changed ? { updated_at: updatedAt } : {}) }),
						)
					: [],
			});
		});
		const first = await refreshPipeline(deps, EMPTY_SNAPSHOT, "pipe");
		assert.equal(requests, 0);
		for (const item of first.items) {
			item.status = "reviewed";
			item.review = { verdict: "fix", summary: "Review", findings: [], reviewers: [], recordedAt };
		}
		changed = true;
		const next = await refreshPipeline(deps, first, "pipe");
		const before = requests;
		await refreshPipeline(deps, next, "pipe");
		if (count === 1) assert.equal(requests, before);
		return { item: next.items[0], requests: before };
	}
	it("clears only the authenticated publisher's exact marker with complete matching evidence", async () => {
		assert.equal((await run(discussion)).item.stale, undefined);
		for (const issue of [
			null,
			{ ...discussion, lastEditedAt: updatedAt },
			{
				...discussion,
				timelineItems: {
					...discussion.timelineItems,
					nodes: [...discussion.timelineItems.nodes, { __typename: "LabeledEvent" }],
				},
			},
			{ ...discussion, comments: { ...discussion.comments, pageInfo: { hasPreviousPage: true } } },
			{
				...discussion,
				comments: { ...discussion.comments, nodes: [{ ...report, body: report.body.replace("pipe:", "other:") }] },
			},
		])
			assert.equal((await run(issue)).item.stale, true);
		const cached = await run(discussion, false);
		assert.equal(cached.item.stale, true);
		assert.equal(cached.requests, 0);
	});
	it("keeps external replies even before a report, ignoring forged markers and unsafe URLs", async () => {
		for (const link of [url, "https://evil.example/#issuecomment-123"]) {
			const external = {
				...report,
				id: "two",
				author: { login: "alice" },
				url: link,
				createdAt: "2026-12-30T11:10:00Z",
				updatedAt: "2026-12-30T11:10:00Z",
			};
			const { item } = await run({ ...discussion, comments: { ...discussion.comments, nodes: [external, report] } });
			assert.equal(item.stale, true);
			assert.equal(item.replyFrom, "alice");
			assert.equal(item.replyUrl, link === url ? url : undefined);
			assert.ok(!JSON.stringify(item).includes("sdlc-report"));
		}
	});
	it("limits discussion lookups per refresh", async () => assert.equal((await run(null, true, 12)).requests, 4));
});
