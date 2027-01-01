// Reads GitHub for the SDLC pipeline: the signed-in account through the `gh` command line on This device, then two
// searches (open pull requests and open issues in the pipeline's scope) through GitHub's search API. Server code only:
// the token stays on the server, never in a snapshot or a page.

import { spawn } from "node:child_process";
import { epochOf } from "@earendil-works/pi-roam/v1";
import type { ItemType, PipelineSnapshot, WorkItem } from "./contract.ts";
import { findReceipts, missingReceipt } from "./receipts.ts";

/** What running a program printed: its exit code (null when a signal ended it) and its outputs. */
export type ProgramOutput = {
	readonly code: number | null;
	readonly stdout: Buffer;
	readonly stderr: Buffer;
};

/** How a program runs: its environment, its folder, its deadline (ms) and the most either output may print (bytes). */
export type ProgramOptions = {
	readonly env: Readonly<Record<string, string | undefined>>;
	readonly cwd: string;
	readonly timeoutMs: number;
	readonly maxBytes: number;
};

/** Why a program run failed: it could not start, ran past its deadline, or printed more than its bound. */
export class ProgramFailed extends Error {
	readonly reason: "start" | "long" | "much";

	constructor(reason: "start" | "long" | "much", text: string) {
		super(text);
		this.reason = reason;
	}
}

/** Runs `file` with `args`, its input closed, both outputs kept up to `maxBytes`; killed at its deadline. */
export function runProgram(file: string, args: readonly string[], options: ProgramOptions): Promise<ProgramOutput> {
	return new Promise((resolve, reject) => {
		let child: ReturnType<typeof spawn>;
		try {
			child = spawn(file, [...args], {
				env: { ...options.env },
				cwd: options.cwd,
				stdio: ["ignore", "pipe", "pipe"],
				windowsHide: true,
			});
		} catch {
			reject(new ProgramFailed("start", "the program could not be started"));
			return;
		}
		const out: Buffer[] = [];
		const err: Buffer[] = [];
		let size = 0;
		let settled = false;
		const finish = (settle: () => void) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			settle();
		};
		const fail = (reason: "start" | "long" | "much", text: string) => {
			finish(() => reject(new ProgramFailed(reason, text)));
			try {
				child.kill("SIGKILL");
			} catch {
				// Gone already.
			}
		};
		const timer = setTimeout(() => fail("long", "the program took too long to answer"), options.timeoutMs);
		child.stdout?.on("data", (chunk: Buffer) => {
			size += chunk.length;
			if (size > options.maxBytes) fail("much", "the program printed too much");
			else out.push(chunk);
		});
		child.stderr?.on("data", (chunk: Buffer) => {
			size += chunk.length;
			if (size > options.maxBytes) fail("much", "the program printed too much");
			else err.push(chunk);
		});
		child.on("error", () => fail("start", "the program could not be started"));
		child.on("close", (code) => {
			finish(() => resolve({ code, stdout: Buffer.concat(out), stderr: Buffer.concat(err) }));
		});
	});
}

/** How the pipeline reads GitHub: the program runner, the HTTP client, the environment and the clock; a test gives its own. */
export type GitHubDeps = {
	readonly run: (file: string, args: readonly string[], options: ProgramOptions) => Promise<ProgramOutput>;
	readonly fetch: typeof fetch;
	readonly env: Readonly<Record<string, string | undefined>>;
	readonly now: () => number;
};

/** What the pipeline really uses: `gh` on This device, this process's environment and GitHub's API. */
export const GITHUB_DEPS: GitHubDeps = {
	run: runProgram,
	fetch: (input, init) => fetch(input, init),
	env: process.env,
	now: () => Date.now(),
};

/** How long `gh auth token` may take. */
const GH_TIMEOUT_MS = 15_000;

/** How long one GitHub request may take. */
const FETCH_TIMEOUT_MS = 20_000;

/** How many items one search returns: GitHub's most per page. */
const SEARCH_MAX = 100;
/** GitHub Search exposes only its first thousand matches, even when total_count is higher. */
const SEARCH_PAGES = 10;

/** The most `gh auth token` may print. */
const TOKEN_MAX = 4 * 1024;

/** What a search answer carries that the pipeline reads; the rest is GitHub's. */
type SearchItem = {
	readonly html_url?: unknown;
	readonly number?: unknown;
	readonly title?: unknown;
	readonly draft?: unknown;
	readonly created_at?: unknown;
	readonly updated_at?: unknown;
	readonly repository_url?: unknown;
	readonly labels?: unknown;
	readonly user?: { readonly login?: unknown; readonly type?: unknown } | null;
	readonly node_id?: unknown;
	readonly head?: { readonly sha?: unknown };
	readonly base?: { readonly sha?: unknown };
};

/** What a search's JSON body carries that the pipeline reads. */
type SearchBody = { readonly items?: unknown; readonly total_count?: unknown; readonly incomplete_results?: unknown };

/** The API's base address: GitHub's, or `GITHUB_API_URL` where one is set (a test's, an enterprise's). */
function apiBase(env: Readonly<Record<string, string | undefined>>): string {
	return (env.GITHUB_API_URL ?? "https://api.github.com").replace(/\/+$/, "");
}

/** The headers every GitHub request sends. */
function headers(token: string): Record<string, string> {
	return {
		Accept: "application/vnd.github+json",
		Authorization: `Bearer ${token}`,
		"User-Agent": "pi-roam-sdlc",
		"X-GitHub-Api-Version": "2022-11-28",
	};
}

/** The token `gh` holds on This device, or the words saying why there is none. */
type Token = { readonly ok: true; readonly token: string } | { readonly ok: false; readonly error: string };

/** Reads the token `gh` is signed in with, without ever logging or answering it. */
async function readToken(deps: GitHubDeps): Promise<Token> {
	try {
		const out = await deps.run("gh", ["auth", "token"], {
			env: deps.env,
			cwd: deps.env.HOME ?? "/",
			timeoutMs: GH_TIMEOUT_MS,
			maxBytes: TOKEN_MAX,
		});
		const token = out.stdout.toString("utf8").trim();
		if (out.code !== 0 || token === "") {
			return {
				ok: false,
				error: "GitHub is not signed in on This device: run `gh auth login` in a terminal, then refresh.",
			};
		}
		return { ok: true, token };
	} catch (error) {
		const why = error instanceof ProgramFailed ? error.message : "GitHub's command line (gh) failed.";
		return { ok: false, error: `Could not read the GitHub sign-in: ${why}. Is gh installed and on PATH?` };
	}
}

/** What one search answered: its raw items, or why it failed in words a person reads. */
type Outcome =
	| {
			readonly ok: true;
			readonly items: readonly SearchItem[];
			readonly total?: number;
			readonly incomplete: boolean;
			readonly next: boolean;
	  }
	| { readonly ok: false; readonly error: string };

/** Runs one GitHub issue search. */
async function searchPage(deps: GitHubDeps, token: string, query: string, page: number): Promise<Outcome> {
	const url = `${apiBase(deps.env)}/search/issues?q=${encodeURIComponent(query)}&sort=updated&order=desc&per_page=${SEARCH_MAX}&page=${page}`;
	try {
		const response = await deps.fetch(url, {
			headers: headers(token),
			signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
		});
		if (response.status === 401) {
			return {
				ok: false,
				error: "GitHub refused the sign-in: run `gh auth login` in a terminal, then refresh.",
			};
		}
		if (response.status === 403 || response.status === 429) {
			if (response.headers.get("x-ratelimit-remaining") === "0") {
				return { ok: false, error: "GitHub's search rate limit is reached: try again in a minute." };
			}
			return { ok: false, error: `GitHub refused the search (${response.status}).` };
		}
		if (!response.ok) return { ok: false, error: `GitHub answered ${response.status} to the search.` };
		const body = (await response.json()) as SearchBody;
		if (!Array.isArray(body.items)) return { ok: false, error: "GitHub's answer had no list of items." };
		return {
			ok: true,
			items: body.items,
			...(typeof body.total_count === "number" ? { total: body.total_count } : {}),
			incomplete: body.incomplete_results === true,
			next: /rel="next"/.test(response.headers.get("link") ?? ""),
		};
	} catch (error) {
		const why = error instanceof Error ? error.message : "the request failed";
		return { ok: false, error: `GitHub could not be reached: ${why}` };
	}
}

/** Only a complete, consistent result is allowed to remove items. Use page numbers, never send credentials to Link URLs. */
async function searchGitHub(deps: GitHubDeps, token: string, query: string, type: ItemType) {
	const items = new Map<string, FetchedItem>();
	const nodes = new Map<string, string>();
	let total: number | undefined;
	let error = "";
	for (let page = 1; page <= SEARCH_PAGES; page++) {
		const result = await searchPage(deps, token, query, page);
		if (!result.ok) {
			error = result.error;
			break;
		}
		if (result.incomplete || (total !== undefined && result.total !== undefined && total !== result.total))
			error = "GitHub returned an incomplete or changing result set.";
		total ??= result.total;
		const before = items.size;
		for (const raw of result.items) {
			const item = raw && itemOf(raw, type);
			if (!item || items.has(item.id)) {
				error = "GitHub returned missing or duplicate items.";
				continue;
			}
			items.set(item.id, item);
			if (type === "pr" && typeof raw.node_id === "string" && raw.node_id) nodes.set(item.id, raw.node_id);
		}
		const more = result.next || (total !== undefined ? items.size < total : result.items.length === SEARCH_MAX);
		if (!more || before === items.size) {
			if (more || (total !== undefined && items.size !== total))
				error = "GitHub returned fewer unique results than expected.";
			break;
		}
		if (page === SEARCH_PAGES)
			error = "GitHub search reached the 1,000-result limit. Narrow the scope to reconcile all items.";
	}
	return { items: [...items.values()], nodes, error };
}

function revision(head: unknown, base: unknown) {
	const valid = (sha: unknown): sha is string => typeof sha === "string" && /^[0-9a-f]{40}$/i.test(sha);
	return { ...(valid(head) ? { headSha: head } : {}), ...(valid(base) ? { baseSha: base } : {}) };
}

/** Search omits commit IDs. Fetch PR nodes in batches instead of making a request per pull.
 * Older hosts without node IDs get at most four individual lookups per refresh. */
async function revisions(
	deps: GitHubDeps,
	token: string,
	items: FetchedItem[],
	nodes: Map<string, string>,
	previous: PipelineSnapshot,
) {
	const old = new Map(previous.items.map((item) => [item.id, item]));
	const ids = new Map<string, FetchedItem>();
	const individual: FetchedItem[] = [];
	for (const item of items) {
		if (item.headSha && item.baseSha) continue;
		const prior = old.get(item.id);
		if (!item.headSha && !item.baseSha && prior?.updatedAt === item.updatedAt && prior.headSha && prior.baseSha) {
			Object.assign(item, revision(prior.headSha, prior.baseSha));
			continue;
		}
		const id = nodes.get(item.id);
		if (id) ids.set(id, item);
		else if (individual.length < 4) individual.push(item);
	}
	const base = apiBase(deps.env);
	const keys = [...ids.keys()];
	for (let i = 0; i < keys.length; i += 100) {
		try {
			const response = await deps.fetch(`${base.replace(/\/v3$/, "")}/graphql`, {
				method: "POST",
				headers: { ...headers(token), "Content-Type": "application/json" },
				signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
				body: JSON.stringify({
					query: "query($ids:[ID!]!){nodes(ids:$ids){id ... on PullRequest {headRefOid baseRefOid}}}",
					variables: { ids: keys.slice(i, i + 100) },
				}),
			});
			if (!response.ok) break;
			const body = (await response.json()) as {
				data?: { nodes?: ({ id: string; headRefOid?: unknown; baseRefOid?: unknown } | null)[] };
			};
			if (!Array.isArray(body.data?.nodes)) break;
			for (const node of body.data.nodes) {
				if (!node) continue;
				const item = ids.get(node.id);
				if (item) Object.assign(item, revision(node.headRefOid, node.baseRefOid));
			}
		} catch {
			break;
		}
	}
	await Promise.all(
		individual.map(async (item) => {
			try {
				const response = await deps.fetch(`${base}/repos/${item.repo}/pulls/${item.number}`, {
					headers: headers(token),
					signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
				});
				if (!response.ok) return;
				const body = (await response.json()) as SearchItem;
				Object.assign(item, revision(body.head?.sha, body.base?.sha));
			} catch {
				/* Revision metadata is optional; use timestamp staleness when unavailable. */
			}
		}),
	);
}

/** The signed-in account's login, when GitHub names it. */
async function readLogin(deps: GitHubDeps, token: string): Promise<string | undefined> {
	try {
		const response = await deps.fetch(`${apiBase(deps.env)}/user`, {
			headers: headers(token),
			signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
		});
		if (!response.ok) return undefined;
		const body = (await response.json()) as { readonly login?: unknown };
		return typeof body.login === "string" && body.login !== "" ? body.login : undefined;
	} catch {
		return undefined;
	}
}

/** `owner/repo` from a search item's `repository_url`. */
export function repoOf(repositoryUrl: string): string | undefined {
	const marker = "/repos/";
	const at = repositoryUrl.indexOf(marker);
	if (at === -1) return undefined;
	const repo = repositoryUrl.slice(at + marker.length).replace(/\/+$/, "");
	return repo === "" ? undefined : repo;
}

/** One raw search item as the pipeline keeps it (before its place in the pipeline is decided), or `undefined` for an
 * item missing what the list shows. */
export type FetchedItem = {
	readonly id: string;
	readonly repo: string;
	readonly number: number;
	readonly type: ItemType;
	readonly title: string;
	readonly url: string;
	readonly author: string;
	readonly bot: boolean;
	readonly draft: boolean;
	readonly labels: readonly string[];
	readonly createdAt: number;
	readonly updatedAt: number;
	readonly headSha?: string;
	readonly baseSha?: string;
};

/** Parses one search item; `type` is the search's kind (`pr` or `issue`). */
export function itemOf(raw: SearchItem, type: ItemType): FetchedItem | undefined {
	const url = typeof raw.html_url === "string" ? raw.html_url : undefined;
	const repo = typeof raw.repository_url === "string" ? repoOf(raw.repository_url) : undefined;
	const number = typeof raw.number === "number" ? raw.number : undefined;
	const title = typeof raw.title === "string" ? raw.title : undefined;
	const updatedAt = typeof raw.updated_at === "string" ? Date.parse(raw.updated_at) : Number.NaN;
	const createdAt = typeof raw.created_at === "string" ? Date.parse(raw.created_at) : updatedAt;
	if (
		url === undefined ||
		repo === undefined ||
		number === undefined ||
		!Number.isSafeInteger(number) ||
		number < 1 ||
		title === undefined ||
		!Number.isFinite(updatedAt) ||
		!Number.isFinite(createdAt)
	) {
		return undefined;
	}
	const login = typeof raw.user?.login === "string" ? raw.user.login : "";
	const bot = raw.user?.type === "Bot" || login.endsWith("[bot]");
	const labels: string[] = [];
	if (Array.isArray(raw.labels)) {
		for (const label of raw.labels) {
			const name = typeof label === "object" && label !== null && "name" in label ? label.name : undefined;
			if (typeof name === "string" && name !== "" && labels.length < 20) labels.push(name);
		}
	}
	return {
		...(type === "pr" ? revision(raw.head?.sha, raw.base?.sha) : {}),
		id: `${repo}#${number}`,
		repo,
		number,
		type,
		title,
		url,
		author: login,
		bot,
		draft: type === "pr" && raw.draft === true,
		labels,
		createdAt,
		updatedAt,
	};
}

/** The scope qualifier for a GitHub search: empty means every repository of the signed-in account; `@me` is
 * replaced by the login. */
export function qualifierOf(scope: string, login: string): string {
	const trimmed = scope.trim();
	if (trimmed === "" || trimmed === "me" || trimmed === "@me") return login === "" ? "" : `user:${login}`;
	return trimmed.replaceAll("@me", login);
}

/** Whether a newly seen item is queued for review now, given its bot flag and the settings. */
export function queueOnArrival(snapshot: PipelineSnapshot, bot: boolean): boolean {
	return snapshot.settings.autoReview && (!bot || snapshot.settings.autoReviewBots);
}

/** How a fetched item keeps its place and history from `previous`, the same item seen before. */
function keepPrevious(
	fetched: FetchedItem,
	previous: WorkItem | undefined,
	snapshot: PipelineSnapshot,
	now: number,
): WorkItem {
	const { draft, ...fields } = fetched;
	const item: WorkItem = {
		...(previous ?? {
			firstSeenAt: epochOf(now),
			statusAt: epochOf(now),
			status: snapshot.fetchedAt !== 0 && queueOnArrival(snapshot, fetched.bot) ? "new" : "backlog",
			actions: [],
		}),
		...fields,
		labels: [...fetched.labels],
		createdAt: epochOf(fetched.createdAt),
		updatedAt: epochOf(fetched.updatedAt),
	};
	if (draft) item.draft = true;
	else delete item.draft;
	// Never present a cached revision as current after a change we could not resolve.
	if (!fetched.headSha) delete item.headSha;
	if (!fetched.baseSha) delete item.baseSha;
	delete item.stale;
	if (previous?.review) {
		const stale =
			fetched.headSha && previous.reviewedSha
				? fetched.headSha !== previous.reviewedSha
				: previous.stale === true ||
					(fetched.updatedAt > previous.updatedAt && fetched.updatedAt > previous.review.recordedAt);
		if (stale) item.stale = true;
	}
	return item;
}

/** The searches' items folded into the snapshot's list: one per id, newest first. */
function mergeFetched(
	previous: PipelineSnapshot,
	now: number,
	groups: readonly { readonly type: ItemType; readonly items: readonly FetchedItem[] }[],
	keep: readonly ItemType[],
): WorkItem[] {
	const old = new Map(previous.items.map((item) => [item.id, item]));
	const byId = new Map<string, WorkItem>();
	for (const { items } of groups) {
		for (const [index, fetched] of items.entries()) {
			const item = keepPrevious(fetched, old.get(fetched.id), previous, now);
			// Expanding a formerly single-page search must not start hundreds of historical reviews.
			if (
				index >= SEARCH_MAX &&
				!old.has(item.id) &&
				fetched.updatedAt <= previous.fetchedAt &&
				item.status === "new"
			)
				item.status = "backlog";
			byId.set(item.id, item);
		}
	}
	for (const item of previous.items) {
		if (keep.includes(item.type) && !byId.has(item.id)) byId.set(item.id, item);
	}
	const merged = [...byId.values()];
	merged.sort((a, b) => b.updatedAt - a.updatedAt || a.repo.localeCompare(b.repo) || b.number - a.number);
	return merged;
}

// One bounded read per candidate. Comments catch edits to older replies; the timeline and
// lastEditedAt distinguish a publication from issue edits and other simultaneous activity.
const DISCUSSION_QUERY = `query($owner:String!, $repo:String!, $number:Int!, $since:DateTime!) {
 repository(owner:$owner, name:$repo) {
  issue(number:$number) {
   updatedAt lastEditedAt
   comments(last:20) {
    pageInfo { hasPreviousPage }
    nodes { id author { login } body createdAt updatedAt url }
   }
   timelineItems(first:20, since:$since) {
    pageInfo { hasNextPage }
    nodes { __typename ... on IssueComment { id } }
   }
  }
 }
}`;

type DiscussionComment = {
	id: string;
	author?: { login?: string } | null;
	body: string;
	createdAt: string;
	updatedAt: string;
	url: string;
};
type Discussion = {
	updatedAt: string;
	lastEditedAt: string | null;
	comments: { nodes: DiscussionComment[]; pageInfo: { hasPreviousPage: boolean } };
	timelineItems: { nodes: { __typename: string; id?: string }[]; pageInfo: { hasNextPage: boolean } };
};

function validLogin(login: unknown): login is string {
	return typeof login === "string" && /^[a-z0-9][a-z0-9_-]{0,99}(?:\[bot\])?$/i.test(login);
}

function classifyDiscussion(item: WorkItem, prior: WorkItem, issue: Discussion, login: string, pipeline?: string) {
	if (
		!item.review ||
		typeof issue.updatedAt !== "string" ||
		Date.parse(issue.updatedAt) !== item.updatedAt ||
		!Array.isArray(issue.comments.nodes)
	)
		return;
	const since = item.review.recordedAt;
	const marker = `<!-- sdlc-report:${pipeline}:${item.id}:${since} -->`;
	const reports = new Set<string>();
	let latest = 0;
	let reply: DiscussionComment | undefined;
	let onlyReports = true;
	for (const comment of issue.comments.nodes) {
		if (typeof comment.createdAt !== "string" || typeof comment.updatedAt !== "string") return;
		const created = Date.parse(comment.createdAt);
		const updated = Date.parse(comment.updatedAt);
		if (!Number.isFinite(created) || !Number.isFinite(updated) || created > updated || updated > item.updatedAt)
			return;
		if (updated < since) continue;
		const author = comment.author?.login;
		if (validLogin(author) && author.toLowerCase() !== login.toLowerCase()) {
			if (updated > since && (!reply || updated >= Date.parse(reply.updatedAt))) reply = comment;
			onlyReports = false;
		} else if (
			pipeline &&
			validLogin(author) &&
			created > since &&
			typeof comment.id === "string" &&
			comment.id &&
			typeof comment.body === "string" &&
			comment.body.split("\n").some((line) => line.trim() === marker)
		) {
			reports.add(comment.id);
			latest = Math.max(latest, updated);
		} else onlyReports = false;
	}
	if (reply?.author?.login) {
		item.replyFrom = reply.author.login;
		delete item.replyUrl;
		const prefix = `https://github.com/${item.repo}/issues/${item.number}#issuecomment-`;
		if (
			typeof reply.url === "string" &&
			reply.url.startsWith(prefix) &&
			/^[1-9]\d{0,19}$/.test(reply.url.slice(prefix.length))
		)
			item.replyUrl = reply.url;
		return;
	}
	const timeline = issue.timelineItems;
	if (
		!onlyReports ||
		latest !== item.updatedAt ||
		prior.replyFrom ||
		(prior.stale && prior.updatedAt < item.updatedAt) ||
		prior.title !== item.title ||
		JSON.stringify(prior.labels) !== JSON.stringify(item.labels) ||
		!(
			issue.lastEditedAt === null ||
			(typeof issue.lastEditedAt === "string" && Date.parse(issue.lastEditedAt) < since)
		) ||
		issue.comments.pageInfo.hasPreviousPage !== false ||
		timeline.pageInfo.hasNextPage !== false ||
		!timeline.nodes.length ||
		!timeline.nodes.every((event) => event.__typename === "IssueComment" && event.id && reports.delete(event.id)) ||
		reports.size
	)
		return;
	delete item.stale;
}

async function discussions(
	deps: GitHubDeps,
	token: string,
	login: string,
	pipeline: string | undefined,
	previous: PipelineSnapshot,
	items: WorkItem[],
) {
	const old = new Map(previous.items.map((item) => [item.id, item]));
	const candidates = items.filter(
		(item) =>
			item.type === "issue" &&
			item.stale &&
			item.review &&
			item.updatedAt > item.review.recordedAt &&
			item.discussionCheckedAt !== item.updatedAt &&
			old.get(item.id) !== item &&
			/^[a-z0-9_-]+\/[a-z0-9_.-]+$/i.test(item.repo),
	);
	await Promise.all(
		candidates.slice(0, 4).map(async (item) => {
			const prior = old.get(item.id);
			if (!prior || !item.review || item.updatedAt < prior.updatedAt) return;
			const [owner, repo] = item.repo.split("/");
			try {
				const variables = {
					owner,
					repo,
					number: item.number,
					since: new Date(item.review.recordedAt).toISOString(),
				};
				const response = await deps.fetch(`${apiBase(deps.env).replace(/\/v3$/, "")}/graphql`, {
					method: "POST",
					redirect: "error",
					headers: { ...headers(token), "Content-Type": "application/json" },
					signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
					body: JSON.stringify({ query: DISCUSSION_QUERY, variables }),
				});
				if (!response.ok) return;
				const body = (await response.json()) as {
					errors?: unknown;
					data?: { repository?: { issue?: Discussion } };
				};
				const issue = body.data?.repository?.issue;
				if (!body.errors && issue) classifyDiscussion(item, prior, issue, login, pipeline);
			} catch {
				// Optional evidence: incomplete or unavailable data must not override timestamp staleness.
			} finally {
				item.discussionCheckedAt = item.updatedAt;
			}
		}),
	);
}

/**
 * Reads GitHub again: answers the snapshot to store. The first successful read records the open items as the backlog;
 * later new items are queued when automatic review is on. When GitHub can't be read, keeps the previous list and says
 * what went wrong in `error`; when one search fails, keeps that type's previous items and the other search's new ones.
 */
export async function refreshPipeline(
	deps: GitHubDeps,
	previous: PipelineSnapshot,
	pipeline?: string,
): Promise<PipelineSnapshot> {
	const attemptedAt = epochOf(deps.now());
	const token = await readToken(deps);
	if (!token.ok) return { ...previous, lastAttemptAt: attemptedAt, error: token.error };
	const authenticated = await readLogin(deps, token.token);
	const login = authenticated ?? previous.login;
	const qualifier = qualifierOf(previous.settings.scope, login);
	if (qualifier === "") {
		return { ...previous, lastAttemptAt: attemptedAt, error: "GitHub did not name the signed-in account." };
	}
	const queries: readonly { readonly type: ItemType; readonly query: string }[] = [
		{ type: "pr", query: `is:pr is:open ${qualifier}` },
		{ type: "issue", query: `is:issue is:open ${qualifier}` },
	];
	const outcomes = await Promise.all(
		queries.map(async ({ type, query }) => ({ type, outcome: await searchGitHub(deps, token.token, query, type) })),
	);
	const groups: { type: ItemType; items: FetchedItem[] }[] = [];
	const keep: ItemType[] = [];
	const errors: string[] = [];
	for (const { type, outcome } of outcomes) {
		if (outcome.error) {
			errors.push(`${type}: ${outcome.error}`);
			keep.push(type);
			if (!outcome.items.length) continue;
		}
		if (type === "pr") await revisions(deps, token.token, outcome.items, outcome.nodes, previous);
		groups.push({ type, items: outcome.items });
	}
	if (groups.length === 0) {
		return { ...previous, lastAttemptAt: attemptedAt, error: errors[0] ?? "GitHub returned nothing." };
	}
	const items = mergeFetched(previous, attemptedAt, groups, keep);
	if (validLogin(authenticated)) await discussions(deps, token.token, authenticated, pipeline, previous, items);
	return {
		...previous,
		items,
		fetchedAt: attemptedAt,
		lastAttemptAt: attemptedAt,
		login,
		error: errors.length > 0 ? `Some GitHub searches failed: ${errors[0]}` : "",
		settings: previous.settings,
	};
}

/** Read a single PR after a push. Never treat an agent-supplied SHA as remote evidence. */
export async function readPullRevision(deps: GitHubDeps, item: WorkItem) {
	const state = await pullState(deps, item);
	if (state) return { headSha: state.headSha, baseSha: state.baseSha };
}
async function pullState(deps: GitHubDeps, item: WorkItem, checks = false) {
	if (item.type !== "pr" || !/^[-\w]+\/[\w.-]+$/.test(item.repo) || !Number.isSafeInteger(item.number)) return;
	const token = await readToken(deps);
	if (!token.ok) return;
	try {
		const response = await deps.fetch(`${apiBase(deps.env)}/repos/${item.repo}/pulls/${item.number}`, {
			headers: headers(token.token),
			redirect: "error",
			signal: AbortSignal.timeout(8000),
		});
		if (!response.ok) return;
		const body = (await response.json()) as SearchItem & {
			state: string;
			mergeable?: boolean;
			mergeable_state?: string;
		};
		if (body.state !== "open" || body.number !== item.number) return;
		const { headSha, baseSha } = revision(body.head?.sha, body.base?.sha);
		if (!headSha || !baseSha) return;
		const conflict = body.mergeable === false || body.mergeable_state === "dirty";
		let failedCheck = false;
		if (checks && !conflict && headSha === item.headSha && baseSha === item.baseSha) {
			// GitHub Actions and external deployment providers use distinct APIs. Only trust a failure on this exact tip.
			const read = async (suffix: string) => {
				try {
					const r = await deps.fetch(`${apiBase(deps.env)}/repos/${item.repo}/commits/${headSha}/${suffix}`, {
						headers: headers(token.token),
						redirect: "error",
						signal: AbortSignal.timeout(5000),
					});
					if (r.ok)
						return (await r.json()) as {
							sha?: string;
							state?: string;
							check_runs?: { head_sha: string; status: string; conclusion: string }[];
						};
				} catch {
					/* The landing worker still must verify every gate. */
				}
			};
			const [runs, status] = await Promise.all([
				read("check-runs?filter=latest&per_page=100"),
				read("status?per_page=1"),
			]);
			failedCheck =
				(status?.sha === headSha && (status.state === "failure" || status.state === "error")) ||
				(Array.isArray(runs?.check_runs) &&
					runs.check_runs.some(
						(c) =>
							c?.head_sha === headSha &&
							c.status === "completed" &&
							["failure", "timed_out", "action_required", "startup_failure"].includes(c.conclusion),
					));
		}
		return { headSha, baseSha, conflict, failedCheck };
	} catch {
		/* The next normal refresh can supply the missing evidence. */
	}
}

/** Refresh and expiry use current authenticated identity, never a cached login on its own. */
export async function readPublicationReceipts(deps: GitHubDeps, snapshot: PipelineSnapshot, pipeline: string) {
	if (!snapshot.items.some((item) => missingReceipt(item))) return [];
	const token = await readToken(deps);
	if (!token.ok) return [];
	const login = await readLogin(deps, token.token);
	if (!validLogin(login)) return [];
	return findReceipts(deps, snapshot, pipeline, apiBase(deps.env), headers(token.token), login);
}

/** Positive failures route to diagnosis. Unknown or partial check data never grants a landing decision. */
export async function preflightPull(deps: GitHubDeps, item: WorkItem, kind: "fix" | "land") {
	const state = await pullState(deps, item, kind === "land");
	if (!state) return "unknown";
	if (state.headSha !== item.headSha || state.baseSha !== item.baseSha) return "changed";
	if (state.conflict) return "conflict";
	if (state.failedCheck) return "ci";
}
