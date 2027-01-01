// Reading GitHub for the inbox: the searches, the mapping of their items, the merge across searches, and what a
// snapshot keeps when GitHub answers, when one search fails and when `gh` holds no sign-in. No network: fake deps.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { epochOf } from "@earendil-works/pi-roam/v1";
import { EMPTY_SNAPSHOT, type InboxItem, type InboxSnapshot } from "../contract.ts";
import { type GitHubDeps, INBOX_SEARCHES, itemOf, mergeItems, refreshInbox, repoOf } from "../github.ts";

const NOW = Date.UTC(2026, 11, 30, 12, 0, 0);
const TOKEN = "gho_super_secret_token";

type Raw = Record<string, unknown>;

/** One raw search item, as GitHub's search API answers it. */
function raw(over: Raw = {}): Raw {
	return {
		html_url: "https://github.com/PaulKinlan/aifocus/issues/173",
		number: 173,
		title: "aifocus-cron got three consecutive 502s",
		updated_at: "2026-12-30T09:28:29Z",
		repository_url: "https://api.github.com/repos/PaulKinlan/aifocus",
		user: { login: "PaulKinlan" },
		...over,
	};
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

describe("mapping items", () => {
	it("names an item by its repository and number, and tells an issue from a pull request", () => {
		assert.equal(repoOf("https://api.github.com/repos/PaulKinlan/aifocus"), "PaulKinlan/aifocus");
		assert.equal(repoOf("https://github.com/PaulKinlan/aifocus"), undefined);
		const issue = itemOf(raw(), "assigned");
		assert.equal(issue?.id, "PaulKinlan/aifocus#173");
		assert.equal(issue?.type, "issue");
		assert.deepEqual(issue?.reasons, ["assigned"]);
		assert.equal(issue?.updatedAt, Date.parse("2026-12-30T09:28:29Z"));
		const pull = itemOf(
			raw({
				html_url: "https://github.com/PaulKinlan/ring-world/pull/7577",
				pull_request: { url: "https://api.github.com/repos/PaulKinlan/ring-world/pulls/7577" },
				draft: false,
			}),
			"review-requested",
		);
		assert.equal(pull?.type, "pr");
		assert.equal(pull?.draft, undefined);
		const draft = itemOf(raw({ pull_request: { url: "https://api.github.com/x" }, draft: true }), "failing");
		assert.equal(draft?.draft, true);
	});

	it("skips an item missing what the list shows", () => {
		assert.equal(itemOf(raw({ html_url: undefined }), "assigned"), undefined);
		assert.equal(itemOf(raw({ updated_at: "not a date" }), "assigned"), undefined);
		assert.equal(itemOf({}, "assigned"), undefined);
	});

	it("keeps one entry per item across searches, every reason once, newest first", () => {
		const newer: InboxItem = {
			id: "PaulKinlan/ring-world#7577",
			repo: "PaulKinlan/ring-world",
			number: 7577,
			type: "pr",
			title: "Pin the SwiftShader Vulkan driver",
			url: "https://github.com/PaulKinlan/ring-world/pull/7577",
			author: "Mearman",
			updatedAt: epochOf(NOW - 60_000),
			reasons: ["review-requested"],
		};
		const older: InboxItem = {
			id: "PaulKinlan/aifocus#173",
			repo: "PaulKinlan/aifocus",
			number: 173,
			type: "issue",
			title: "aifocus-cron got three consecutive 502s",
			url: "https://github.com/PaulKinlan/aifocus/issues/173",
			author: "PaulKinlan",
			updatedAt: epochOf(NOW - 3_600_000),
			reasons: ["assigned"],
		};
		const merged = mergeItems([
			{ reason: "assigned", items: [older, newer] },
			{ reason: "review-requested", items: [newer] },
			{ reason: "failing", items: [newer, newer] },
		]);
		assert.deepEqual(
			merged.map((item) => item.id),
			["PaulKinlan/ring-world#7577", "PaulKinlan/aifocus#173"],
		);
		assert.deepEqual(merged[0].reasons, ["review-requested", "assigned", "failing"], "reasons in the list's order");
		assert.deepEqual(merged[1].reasons, ["assigned"]);
	});
});

describe("reading GitHub", () => {
	it("runs the four searches as the signed-in account and folds their items into the snapshot", async () => {
		const asked: URL[] = [];
		const deps = depsOf((url) => {
			asked.push(url);
			if (url.pathname === "/user") return json({ login: "PaulKinlan" });
			const q = url.searchParams.get("q") ?? "";
			if (q.includes("review-requested")) {
				return json({
					items: [
						raw({
							html_url: "https://github.com/PaulKinlan/ring-world/pull/7577",
							repository_url: "https://api.github.com/repos/PaulKinlan/ring-world",
							number: 7577,
							title: "Pin the SwiftShader Vulkan driver",
							updated_at: "2026-12-30T10:00:00Z",
							pull_request: { url: "https://api.github.com/repos/PaulKinlan/ring-world/pulls/7577" },
						}),
					],
				});
			}
			if (q.includes("assignee")) return json({ items: [raw()] });
			return json({ items: [] });
		});
		const snapshot = await refreshInbox(deps, EMPTY_SNAPSHOT);
		assert.equal(snapshot.error, "");
		assert.equal(snapshot.fetchedAt, NOW);
		assert.equal(snapshot.login, "PaulKinlan");
		assert.deepEqual(
			snapshot.items.map((item) => [item.id, item.type, item.reasons]),
			[
				["PaulKinlan/ring-world#7577", "pr", ["review-requested"]],
				["PaulKinlan/aifocus#173", "issue", ["assigned"]],
			],
		);
		const searches = asked.filter((url) => url.pathname === "/search/issues");
		assert.equal(searches.length, INBOX_SEARCHES.length);
		assert.deepEqual(
			searches.map((url) => url.searchParams.get("q")),
			INBOX_SEARCHES.map((search) => search.query),
		);
		for (const url of searches) {
			assert.equal(url.origin, "https://api.test");
			assert.equal(url.searchParams.get("per_page"), "100");
			assert.equal(url.searchParams.get("sort"), "updated");
		}
		assert.ok(!JSON.stringify(snapshot).includes(TOKEN), "the token never reaches the snapshot");
	});

	it("keeps the last list and says why when GitHub is not signed in", async () => {
		const previous: InboxSnapshot = {
			...EMPTY_SNAPSHOT,
			items: [itemOf(raw(), "assigned")!],
			fetchedAt: epochOf(NOW - 1000),
			login: "PaulKinlan",
		};
		const snapshot = await refreshInbox(
			depsOf(() => json({}), null),
			previous,
		);
		assert.match(snapshot.error, /gh auth login/);
		assert.deepEqual(snapshot.items, previous.items, "the last list stays");
		assert.equal(snapshot.fetchedAt, previous.fetchedAt, "the last read's time stays");
		assert.equal(snapshot.login, previous.login);
	});

	it("keeps the items of the searches that answered when one fails", async () => {
		const deps = depsOf((url) => {
			if (url.pathname === "/user") return json({ login: "PaulKinlan" });
			const q = url.searchParams.get("q") ?? "";
			if (q.includes("review-requested")) return json({ message: "Server Error" }, 500);
			if (q.includes("assignee")) return json({ items: [raw()] });
			return json({ items: [] });
		});
		const snapshot = await refreshInbox(deps, EMPTY_SNAPSHOT);
		assert.match(snapshot.error, /Some GitHub searches failed/);
		assert.deepEqual(
			snapshot.items.map((item) => item.id),
			["PaulKinlan/aifocus#173"],
		);
	});

	it("keeps the last list and names the rate limit when GitHub refuses the searches", async () => {
		const previous: InboxSnapshot = {
			...EMPTY_SNAPSHOT,
			items: [itemOf(raw(), "assigned")!],
			fetchedAt: epochOf(NOW - 1000),
		};
		const deps = depsOf((url) =>
			url.pathname === "/user"
				? json({ login: "PaulKinlan" })
				: json({ message: "API rate limit exceeded" }, 403, { "x-ratelimit-remaining": "0" }),
		);
		const snapshot = await refreshInbox(deps, previous);
		assert.match(snapshot.error, /rate limit/);
		assert.deepEqual(snapshot.items, previous.items);
	});
});
