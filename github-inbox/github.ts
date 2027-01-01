// Reads GitHub for the inbox: the signed-in account through the `gh` command line on This device, then the searches
// that name the issues and pull requests waiting on it, through GitHub's search API. Server code only: the token stays
// on the server, never in a snapshot or a page.

import { spawn } from "node:child_process";
import { epochOf } from "@earendil-works/pi-roam/v1";
import type { InboxItem, InboxReason, InboxSnapshot } from "./contract.ts";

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

/** How the inbox reads GitHub: the program runner, the HTTP client, the environment and the clock; a test gives its own. */
export type GitHubDeps = {
	readonly run: (file: string, args: readonly string[], options: ProgramOptions) => Promise<ProgramOutput>;
	readonly fetch: typeof fetch;
	readonly env: Readonly<Record<string, string | undefined>>;
	readonly now: () => number;
};

/** What the inbox really uses: `gh` on This device, this process's environment and GitHub's API. */
export const GITHUB_DEPS: GitHubDeps = {
	run: runProgram,
	fetch: (input, init) => fetch(input, init),
	env: process.env,
	now: () => Date.now(),
};

/** One search the inbox runs: why the items it finds need the reader, and its GitHub search query. */
export type InboxSearch = { readonly reason: InboxReason; readonly query: string };

/** The searches: what needs the reader, by reason. `@me` is the account `gh` is signed in as. */
export const INBOX_SEARCHES: readonly InboxSearch[] = [
	{ reason: "review-requested", query: "is:pr is:open review-requested:@me" },
	{ reason: "assigned", query: "is:open assignee:@me" },
	{ reason: "changes-requested", query: "is:pr is:open author:@me review:changes-requested" },
	{ reason: "failing", query: "is:pr is:open author:@me status:failure" },
];

/** The reasons in the order the view lists them. */
export const REASON_ORDER: readonly InboxReason[] = ["review-requested", "assigned", "changes-requested", "failing"];

/** How long `gh auth token` may take. */
const GH_TIMEOUT_MS = 15_000;

/** How long one GitHub request may take. */
const FETCH_TIMEOUT_MS = 20_000;

/** How many items one search returns: GitHub's most per page. */
const SEARCH_MAX = 100;

/** The most `gh auth token` may print. */
const TOKEN_MAX = 4 * 1024;

/** What one search's answer carries that the inbox reads; the rest is GitHub's. */
type SearchItem = {
	readonly html_url?: unknown;
	readonly number?: unknown;
	readonly title?: unknown;
	readonly draft?: unknown;
	readonly updated_at?: unknown;
	readonly repository_url?: unknown;
	readonly user?: { readonly login?: unknown } | null;
	readonly pull_request?: unknown;
};

/** What a search's JSON body carries that the inbox reads. */
type SearchBody = { readonly items?: unknown; readonly message?: unknown };

/** The API's base address: GitHub's, or `GITHUB_API_URL` where one is set (a test's, an enterprise's). */
function apiBase(env: Readonly<Record<string, string | undefined>>): string {
	return (env.GITHUB_API_URL ?? "https://api.github.com").replace(/\/+$/, "");
}

/** The headers every GitHub request sends. */
function headers(token: string): Record<string, string> {
	return {
		Accept: "application/vnd.github+json",
		Authorization: `Bearer ${token}`,
		"User-Agent": "pi-roam-github-inbox",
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
	| { readonly ok: true; readonly items: readonly SearchItem[] }
	| { readonly ok: false; readonly error: string };

/** Runs one GitHub issue search. */
async function searchGitHub(deps: GitHubDeps, token: string, query: string): Promise<Outcome> {
	const url = `${apiBase(deps.env)}/search/issues?q=${encodeURIComponent(query)}&sort=updated&order=desc&per_page=${SEARCH_MAX}`;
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
		return { ok: true, items: body.items as readonly SearchItem[] };
	} catch (error) {
		const why = error instanceof Error ? error.message : "the request failed";
		return { ok: false, error: `GitHub could not be reached: ${why}` };
	}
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

/** One raw search item as the inbox keeps it, with `reason`; `undefined` for an item missing what the list shows. */
export function itemOf(raw: SearchItem, reason: InboxReason): InboxItem | undefined {
	const url = typeof raw.html_url === "string" ? raw.html_url : undefined;
	const repo = typeof raw.repository_url === "string" ? repoOf(raw.repository_url) : undefined;
	const number = typeof raw.number === "number" ? raw.number : undefined;
	const title = typeof raw.title === "string" ? raw.title : undefined;
	const updatedAt = typeof raw.updated_at === "string" ? Date.parse(raw.updated_at) : Number.NaN;
	if (
		url === undefined ||
		repo === undefined ||
		number === undefined ||
		title === undefined ||
		!Number.isFinite(updatedAt)
	) {
		return undefined;
	}
	const isPull = raw.pull_request !== undefined && raw.pull_request !== null;
	const item: InboxItem = {
		id: `${repo}#${number}`,
		repo,
		number,
		type: isPull ? "pr" : "issue",
		title,
		url,
		author: typeof raw.user?.login === "string" ? raw.user.login : "",
		updatedAt: epochOf(updatedAt),
		reasons: [reason],
	};
	if (isPull && raw.draft === true) item.draft = true;
	return item;
}

/** Folds the searches' items into one list: one entry per item with every reason that found it, newest first. */
export function mergeItems(
	groups: readonly { readonly reason: InboxReason; readonly items: readonly InboxItem[] }[],
): InboxItem[] {
	const byId = new Map<string, InboxItem>();
	for (const { reason, items } of groups) {
		for (const item of items) {
			const seen = byId.get(item.id);
			if (seen === undefined) byId.set(item.id, { ...item, reasons: [reason] });
			else if (!seen.reasons.includes(reason)) seen.reasons.push(reason);
		}
	}
	const merged = [...byId.values()];
	for (const item of merged) {
		item.reasons.sort((a, b) => REASON_ORDER.indexOf(a) - REASON_ORDER.indexOf(b));
	}
	merged.sort((a, b) => b.updatedAt - a.updatedAt || a.repo.localeCompare(b.repo) || b.number - a.number);
	return merged;
}

/**
 * Reads GitHub again: answers the snapshot to store. When GitHub can't be read, keeps `previous`'s list and account and
 * says what went wrong in `error`; when some searches failed, keeps the items of those that answered.
 */
export async function refreshInbox(deps: GitHubDeps, previous: InboxSnapshot): Promise<InboxSnapshot> {
	const token = await readToken(deps);
	if (!token.ok) return { ...previous, error: token.error };
	const [login, outcomes] = await Promise.all([
		readLogin(deps, token.token),
		Promise.all(
			INBOX_SEARCHES.map(async ({ reason, query }) => ({
				reason,
				outcome: await searchGitHub(deps, token.token, query),
			})),
		),
	]);
	const groups: { reason: InboxReason; items: InboxItem[] }[] = [];
	const errors: string[] = [];
	for (const { reason, outcome } of outcomes) {
		if (!outcome.ok) {
			errors.push(outcome.error);
			continue;
		}
		const items: InboxItem[] = [];
		for (const raw of outcome.items) {
			const item = itemOf(raw, reason);
			if (item !== undefined) items.push(item);
		}
		groups.push({ reason, items });
	}
	if (groups.length === 0) {
		return { ...previous, error: errors[0] ?? "GitHub returned nothing." };
	}
	return {
		items: mergeItems(groups),
		fetchedAt: epochOf(deps.now()),
		login: login ?? previous.login,
		error: errors.length > 0 ? `Some GitHub searches failed: ${errors[0]}` : "",
	};
}
