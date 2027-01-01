// The code dashboard on the server: the board's document (the last scan, what the reader dismissed, a value per board
// that the base stores, versions and retires with the board), the `refresh` that scans `~/Code` and GitHub again on
// This device, `start`, which starts a chat (session) for an action in its project's folder, and the dismisses of
// actions and focus recommendations. The things layer admits callers; nothing here checks whether they may see a
// board.

import { stat } from "node:fs/promises";
import { join } from "node:path";
import {
	type Ctx,
	defineFacet,
	epochOf,
	invalid,
	NO_TIME,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import {
	makeWorkspace,
	OneThing,
	ServerRuntime,
	serveSelections,
	Things,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	AllBoards,
	actionKey,
	BoardDoc,
	BoardKind,
	CHUNK_SIZE,
	type DismissActionAnswer,
	EMPTY_BOARD,
	type PreviewAnswer,
	type RefreshAnswer,
	type StartAnswer,
	type StartFocusAnswer,
	type WorkLink,
	type WorkOnAnswer,
} from "./contract.ts";
import { codeDashboardPlugin } from "./plugin.ts";
import { BOARD_DEPS, type BoardDeps } from "./scan.ts";

/** A board's document: the last scan's JSON in pieces, the dismisses and the last error. */
const BoardValue = codeDashboardPlugin.thingValue(BoardKind, "board-doc", {
	version: 4,
	schema: BoardDoc,
	empty: EMPTY_BOARD,
	migrate: (old) => {
		const before = (typeof old === "object" && old !== null ? old : {}) as Partial<BoardDoc>;
		return {
			work: before.work ?? [],
			scannedAt: before.scannedAt ?? NO_TIME,
			chunks: Array.isArray(before.chunks) ? before.chunks : [],
			error: typeof before.error === "string" ? before.error : "",
			dismissed: Array.isArray(before.dismissed) ? before.dismissed : [],
			// Versions 1 and 2 kept the ticked-off action ids in `done`; the checklist is gone — an action is started or
			// dismissed now — so those ticks are let go.
			dismissedActions: Array.isArray(before.dismissedActions) ? before.dismissedActions : [],
		} as BoardDoc;
	},
});

/** Splits the scan's JSON into pieces of at most `CHUNK_SIZE` characters. */
export function chunkScan(json: string): string[] {
	const chunks: string[] = [];
	for (let at = 0; at < json.length; at += CHUNK_SIZE) chunks.push(json.slice(at, at + CHUNK_SIZE));
	return chunks;
}

/** How many projects a scan's JSON holds: its `count`, or its `projects` list's length. */
export function countProjects(json: string): number {
	const parsed: unknown = JSON.parse(json);
	if (typeof parsed !== "object" || parsed === null) return 0;
	const scan = parsed as { count?: unknown; projects?: unknown };
	if (typeof scan.count === "number") return Math.max(0, Math.floor(scan.count));
	if (Array.isArray(scan.projects)) return scan.projects.length;
	return 0;
}

/** What a message from a failed scan says in the doc: short enough for the doc's `error`. */
function why(err: unknown): string {
	const text = err instanceof Error ? err.message : String(err);
	return text.slice(0, 2_000);
}

/** One focus recommendation from the scan's JSON: what it is, why, and the repositories it names. */
type Focus = { readonly title: string; readonly why: string; readonly repos: readonly string[] };

/** The focus recommendations in a board's scan, as its stored chunks hold them. */
function focusOf(doc: BoardDoc): Focus[] {
	let scan: unknown;
	try {
		scan = JSON.parse(doc.chunks.join(""));
	} catch {
		return [];
	}
	if (typeof scan !== "object" || scan === null || !Array.isArray((scan as { focus?: unknown }).focus)) return [];
	const out: Focus[] = [];
	for (const item of (scan as { focus: unknown[] }).focus) {
		if (typeof item !== "object" || item === null) continue;
		const f = item as { title?: unknown; why?: unknown; repos?: unknown };
		if (typeof f.title !== "string" || f.title === "") continue;
		out.push({
			title: f.title.slice(0, 400),
			why: typeof f.why === "string" ? f.why : "",
			repos: Array.isArray(f.repos) ? f.repos.filter((r): r is string => typeof r === "string" && r !== "") : [],
		});
	}
	return out;
}

/** One action from the scan's JSON, with the project it belongs to. */
export type BoardAction = {
	readonly id: string;
	readonly project: string;
	readonly title: string;
	readonly branch: string;
	readonly kind: string;
	readonly label: string;
	readonly detail: string;
	readonly url: string;
};

/** The actions in a board's scan, as its stored chunks hold them. */
export function actionsOf(doc: BoardDoc): BoardAction[] {
	let scan: unknown;
	try {
		scan = JSON.parse(doc.chunks.join(""));
	} catch {
		return [];
	}
	if (typeof scan !== "object" || scan === null || !Array.isArray((scan as { projects?: unknown }).projects))
		return [];
	const out: BoardAction[] = [];
	for (const item of (scan as { projects: unknown[] }).projects) {
		if (typeof item !== "object" || item === null) continue;
		const p = item as { name?: unknown; title?: unknown; br?: unknown; actions?: unknown };
		if (typeof p.name !== "string" || !Array.isArray(p.actions)) continue;
		for (const each of p.actions) {
			if (typeof each !== "object" || each === null) continue;
			const a = each as { id?: unknown; kind?: unknown; label?: unknown; detail?: unknown; url?: unknown };
			if (typeof a.id !== "string" || typeof a.label !== "string") continue;
			out.push({
				id: a.id,
				project: p.name,
				title: typeof p.title === "string" ? p.title : p.name,
				branch: typeof p.br === "string" ? p.br : "",
				kind: typeof a.kind === "string" ? a.kind : "",
				label: a.label,
				detail: typeof a.detail === "string" ? a.detail : "",
				url: typeof a.url === "string" ? a.url : "",
			});
		}
	}
	return out;
}

/** The name of the chat started for an action: the project and as much of the action as fits. */
export function sessionNameForAction(action: BoardAction): string {
	const full = `${action.project} — ${action.label.replace(/\s+/g, " ").trim()}`;
	return full.length <= 90 ? full : `${full.slice(0, 89).trimEnd()}…`;
}

/** The words for what kind of thing an action is, as the first message says it. */
const KIND_WORDS: Record<string, string> = {
	dirty: "uncommitted changes",
	unpushed: "unpushed commits",
	behind: "commits behind the remote",
	pr: "an open pull request",
	ci: "a failing CI workflow",
	bead: "an open Bead",
	issue: "a GitHub issue assigned to me",
};

/** The first message of the chat started for an action, from the person: the action, where the project is, and what
 * the agent is asked to do — look at what it actually needs, say what it would do, check anything destructive, and
 * get it done. */
export function promptForAction(action: BoardAction, folder: string | undefined): string {
	const lines = [
		`Let's work on this action from my Code dashboard, for ${action.project} — ${action.title}:`,
		"",
		`${KIND_WORDS[action.kind] === undefined ? action.kind : KIND_WORDS[action.kind]}: ${action.label}`,
		...(action.detail === "" ? [] : [`(${action.detail})`]),
		...(action.url === "" ? [] : ["", action.url]),
		"",
	];
	if (folder === undefined) {
		lines.push(
			`There's no folder for ${action.project} under ~/Code here; work where makes sense and tell me where.`,
		);
	} else {
		lines.push(`The project is here: \`${folder}\`${action.branch === "" ? "" : ` (branch \`${action.branch}\`)`}.`);
	}
	lines.push(
		"",
		"Look at what it actually needs first — git status, git log, the pull request, issue or Bead it names, the failing check's logs — then tell me what you'd do. Check with me before anything destructive or irreversible (rewriting history, force-pushing, deleting files or branches, closing issues). Then get it done, and say what changed and how you checked it.",
	);
	return lines.join("\n");
}

/** The first message of the session started for a focus recommendation. */
function focusPrompt(focus: Focus, folder: string | undefined): string {
	const lines = [
		`Let's work on this recommendation from the Code dashboard:`,
		"",
		focus.title,
		"",
		...(focus.why === "" ? [] : [focus.why, ""]),
		...(focus.repos.length === 0 ? [] : [`Repositories named: ${focus.repos.join(", ")}.`, ""]),
	];
	if (folder === undefined) {
		lines.push(
			focus.repos.length === 0
				? "No repository was named; ask which one to work in if it matters."
				: `No local clone of the named repositories was found under ~/Code yet; clone what you need first.`,
		);
	} else {
		lines.push(`The repository is cloned here: \`${folder}\`.`);
	}
	lines.push(
		"",
		"Investigate this in the repositories, work out what needs doing, and get it done: make the fixes, commit or land what is safe to land, and check with me first before anything destructive or ambiguous. Then tell me what you found and what you did.",
	);
	return lines.join("\n");
}

/** One GitHub item that needs the reader, as the scan's "needs you on GitHub" list holds it. */
export type InboxItem = {
	readonly id: string;
	readonly repo: string;
	readonly number: number;
	readonly type: string;
	readonly title: string;
	readonly url: string;
	readonly author: string;
	readonly updatedAt: string;
	readonly draft: boolean;
	readonly reasons: readonly string[];
	/** The folder name of the project in `~/Code` whose repository this is, when there is one. */
	readonly project: string | null;
};

/** The GitHub items needing the reader in a board's scan. */
export function inboxOf(doc: BoardDoc): InboxItem[] {
	let scan: unknown;
	try {
		scan = JSON.parse(doc.chunks.join(""));
	} catch {
		return [];
	}
	if (typeof scan !== "object" || scan === null || !Array.isArray((scan as { inbox?: unknown }).inbox)) return [];
	const out: InboxItem[] = [];
	for (const each of (scan as { inbox: unknown[] }).inbox) {
		if (typeof each !== "object" || each === null) continue;
		const i = each as Record<string, unknown>;
		if (typeof i.id !== "string" || typeof i.title !== "string") continue;
		out.push({
			id: i.id,
			repo: typeof i.repo === "string" ? i.repo : "",
			number: typeof i.number === "number" ? i.number : 0,
			type: i.type === "pr" ? "pr" : "issue",
			title: i.title,
			url: typeof i.url === "string" ? i.url : "",
			author: typeof i.author === "string" ? i.author : "",
			updatedAt: typeof i.updatedAt === "string" ? i.updatedAt : "",
			draft: i.draft === true,
			reasons: Array.isArray(i.reasons) ? i.reasons.filter((r): r is string => typeof r === "string") : [],
			project: typeof i.project === "string" && i.project !== "" ? i.project : null,
		});
	}
	return out;
}

/** The words for why a GitHub item needs the reader, as the first message says them. */
const REASON_WORDS: Record<string, string> = {
	"review-requested": "review requested from you",
	assigned: "assigned to you",
	"changes-requested": "changes requested on your pull request",
	failing: "checks failing on your pull request",
};

/** The repository's own name (the part after the owner). */
function repoNameOf(repo: string): string {
	return repo.split("/").at(-1) ?? repo;
}

/** The name of the chat started for a GitHub item: the repository, its number and the start of the title. */
export function sessionNameForItem(item: InboxItem): string {
	const full = `${repoNameOf(item.repo)} #${item.number} — ${item.title.replace(/\s+/g, " ").trim()}`;
	return full.length <= 90 ? full : `${full.slice(0, 89).trimEnd()}…`;
}

/** The first message of the chat started for a GitHub item: what the item is and why it's here, where the repository
 * is cloned, and what the agent is asked to do — analyse it in the repository, then work out next steps and check
 * them before changing anything. */
export function promptForItem(item: InboxItem, folder: string | undefined): string {
	const noun = item.type === "pr" ? "pull request" : "issue";
	const why = item.reasons.map((reason) => REASON_WORDS[reason] ?? reason).join(", ");
	const about = [why, item.author === "" ? undefined : `opened by ${item.author}`, item.draft ? "a draft" : undefined]
		.filter((part): part is string => part !== undefined)
		.join("; ");
	const lines = [
		`Let's work on ${item.repo}#${item.number} — ${item.title}`,
		"",
		item.url,
		`It's an open ${noun} in ${item.repo}: ${about}.`,
		"",
	];
	if (folder === undefined) {
		lines.push(
			`There's no folder for ${item.repo} under ~/Code here yet. Clone it first (\`gh repo clone ${item.repo} ~/Code/${repoNameOf(item.repo)}\`), then work in the clone.`,
		);
	} else {
		lines.push(`The repository is here: \`${folder}\`.`);
	}
	lines.push(
		"",
		`Analyse it in the context of the repository: read the ${noun} and its comments (\`gh ${item.type === "pr" ? "pr" : "issue"} view ${item.number} --repo ${item.repo} --comments\`), read the code it touches and the related files, and work out what's actually going on. Then tell me what you found and lay out the next steps you'd take — check the plan with me before changing anything.`,
	);
	return lines.join("\n");
}

/** The folder of project `name` under the home folder's Code folder, when it exists. */
async function codeFolder(runtime: { readonly value: ServerRuntime }, name: string): Promise<string | undefined> {
	const folder = join(String(runtime.value.home), "Code", name);
	const found = await stat(folder).catch(() => undefined);
	return found?.isDirectory() === true ? folder : undefined;
}

/** Where the first repository a focus recommendation names is cloned, if its folder exists. */
async function focusFolder(
	runtime: { readonly value: ServerRuntime },
	repos: readonly string[],
): Promise<string | undefined> {
	for (const repo of repos) {
		const found = await codeFolder(runtime, repo);
		if (found !== undefined) return found;
	}
	return undefined;
}

/** What starting a chat would do: its name, the folder it works in ("" for a scratch folder) and its first message. */
export type SessionPlan = { readonly name: string; readonly folder: string; readonly prompt: string };

/** The plan for starting work on an action. */
async function planForAction(runtime: { readonly value: ServerRuntime }, action: BoardAction): Promise<SessionPlan> {
	const folder = await codeFolder(runtime, action.project);
	return { name: sessionNameForAction(action), folder: folder ?? "", prompt: promptForAction(action, folder) };
}

/** The plan for starting work on a GitHub item. */
async function planForItem(runtime: { readonly value: ServerRuntime }, item: InboxItem): Promise<SessionPlan> {
	const folder = item.project === null ? undefined : await codeFolder(runtime, item.project);
	return { name: sessionNameForItem(item), folder: folder ?? "", prompt: promptForItem(item, folder) };
}

/** The plan for starting a session for a focus recommendation. */
async function planForFocus(runtime: { readonly value: ServerRuntime }, focus: Focus): Promise<SessionPlan> {
	const folder = await focusFolder(runtime, focus.repos);
	return { name: focus.title, folder: folder ?? "", prompt: focusPrompt(focus, folder) };
}

/**
 * Starts a chat (session) for the principal in Pi, working in `folder` on This device when one is given (else a
 * scratch folder), named `name`, and sends its agent `prompt` as the caller's first message. Answers the session.
 */
async function startSession(
	runtime: { readonly value: ServerRuntime },
	ctx: Ctx<PiRoamPrincipal>,
	options: {
		readonly onCreated: (session: SessionId) => Promise<void>;
		readonly name: string;
		readonly prompt: string;
		readonly folder: string | undefined;
	},
): Promise<SessionId> {
	const device = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value as unknown as MachineId;
	if (device === "") throw invalid("args", "code-dashboard: This device is missing");
	const things = await ctx.get(Things, {});
	const pi = await things.pi({}, ctx);
	const principal = ctx.principal;
	const by =
		principal?.kind === "person"
			? ({ kind: "person", person: principal.person } as const)
			: principal?.kind === "worker"
				? ({ kind: "agent", session: principal.session } as const)
				: ({ kind: "plugin", plugin: codeDashboardPlugin.name, name: "Code dashboard" } as const);
	const author =
		principal?.kind === "person"
			? ({ kind: "person", person: principal.person, name: principal.name } as const)
			: principal?.kind === "worker"
				? ({ kind: "agent", session: principal.session, name: "Pi" } as const)
				: ({ kind: "plugin", plugin: codeDashboardPlugin.name, name: "Code dashboard" } as const);
	const input =
		options.folder === undefined
			? { location: null }
			: { location: { kind: "folder" as const, location: { machine: device, folder: options.folder } } };
	const { workspace } = await makeWorkspace(
		things,
		SessionWorkspace,
		{ workspace: pi, name: options.name.slice(0, 200), input, by },
		ctx,
	);
	const session = sessionOf(workspace);
	await options.onCreated(session);
	await runtime.value.host.root(async (root) => {
		const control = await root.get(SessionControl, { session });
		await control.send({ text: options.prompt, author, requestId: uuidv7(), whenBusy: "followUp" }, root);
	}, ctx);
	return session;
}

/** The board kind's server facet, scanning through `deps` (a test gives its own). */
export function boardFacet(deps: BoardDeps = BOARD_DEPS) {
	return defineFacet((host) => {
		serveSelections(host, [AllBoards]);
		// One scan at a time per board: two views pressing Scan together wait on the same scan.
		const launches = new Map<string, Promise<WorkLink>>();
		const scanning = new Map<string, Promise<string>>();
		thingServer(host, BoardKind, {
			values: [BoardValue],
			implement: ({ thing, self }) => {
				const doc = BoardValue.at(self, thing);
				const runtime = self.registry(ServerRuntime);
				// Join concurrent starts across tabs. Persist the link before sending, so a failed send can be recovered in the chat.
				const launch = async (key: string, plan: SessionPlan, ctx: Ctx<PiRoamPrincipal>) => {
					const lock = JSON.stringify([thing, key]);
					const existing = doc.value.value.work.find((link) => link.key === key);
					const active = launches.get(lock);
					if (active) return active;
					if (existing) return existing;
					const create = async () => {
						const linkFor = (session: SessionId): WorkLink => ({
							session,
							key,
							name: plan.name,
							startedAt: epochOf(Date.now()),
						});
						const session = await startSession(runtime, ctx, {
							name: plan.name,
							prompt: plan.prompt,
							folder: plan.folder || undefined,
							onCreated: async (id) => {
								const link = linkFor(id);
								await doc.update((current) => ({ ...current, work: [link, ...current.work] }), ctx);
							},
						});
						return linkFor(session);
					};
					const pending = create().finally(() => launches.delete(lock));
					launches.set(lock, pending);
					return pending;
				};
				const scan = (): Promise<string> => {
					let read = scanning.get(thing);
					if (read === undefined) {
						read = deps.scan().finally(() => scanning.delete(thing));
						scanning.set(thing, read);
					}
					return read;
				};
				return {
					doc: () => doc.value,
					unlink: async ({ session }, ctx) => {
						let removed = false;
						await doc.update((current) => {
							const work = current.work.filter(
								(link) => link.session !== session || launches.has(JSON.stringify([thing, link.key])),
							);
							removed = work.length !== current.work.length;
							return { ...current, work };
						}, ctx);
						return { removed };
					},
					refresh: async (ctx): Promise<RefreshAnswer> => {
						let json: string;
						try {
							json = await scan();
						} catch (err) {
							// The last scan stays; the doc says what went wrong.
							await doc.update((current) => ({ ...current, error: why(err) }), ctx);
							return { projects: 0 };
						}
						let projects: number;
						try {
							const snapshot = JSON.parse(json);
							if (
								!Array.isArray(snapshot?.projects) ||
								!Array.isArray(snapshot.focus) ||
								!Array.isArray(snapshot.inbox) ||
								snapshot.count !== snapshot.projects.length ||
								!snapshot.projects.every(
									(project: { name?: unknown; actions?: unknown } | null) =>
										typeof project?.name === "string" && Array.isArray(project.actions),
								)
							) {
								throw new Error("Incomplete dashboard scan. Check the scan output and try again.");
							}
							projects = snapshot.projects.length;
						} catch (err) {
							await doc.update((current) => ({ ...current, error: why(err) }), ctx);
							return { projects: 0 };
						}
						await doc.update(
							(current) => ({ ...current, scannedAt: epochOf(Date.now()), chunks: chunkScan(json), error: "" }),
							ctx,
						);
						return { projects };
					},
					preview: async ({ target, id }): Promise<PreviewAnswer> => {
						if (target === "action") {
							const action = actionsOf(doc.value.value).find((each) => each.id === id);
							if (action === undefined) {
								throw invalid(
									"args",
									"code-dashboard: this board's scan does not list that action; scan again",
								);
							}
							return await planForAction(runtime, action);
						}
						if (target === "item") {
							const item = inboxOf(doc.value.value).find((each) => each.id === id);
							if (item === undefined) {
								throw invalid("args", "code-dashboard: this board's scan does not list that item; scan again");
							}
							return await planForItem(runtime, item);
						}
						const focus = focusOf(doc.value.value).find((each) => each.title === id);
						if (focus === undefined) {
							throw invalid(
								"args",
								"code-dashboard: this board's scan does not list that focus item; scan again",
							);
						}
						return await planForFocus(runtime, focus);
					},
					start: async ({ id }, ctx): Promise<StartAnswer> => {
						const action = actionsOf(doc.value.value).find((each) => each.id === id);
						if (action === undefined) {
							throw invalid("args", "code-dashboard: this board's scan does not list that action; scan again");
						}
						const plan = await planForAction(runtime, action);
						const { session } = await launch(actionKey(action.project, action.branch, action), plan, ctx);
						return { session, folder: plan.folder };
					},
					dismissAction: async ({ id, on }, ctx): Promise<DismissActionAnswer> => {
						let count = 0;
						await doc.update((current) => {
							const has = current.dismissedActions.includes(id);
							const next =
								on === has
									? [...current.dismissedActions]
									: on
										? [...current.dismissedActions, id]
										: current.dismissedActions.filter((each) => each !== id);
							count = next.length;
							return { ...current, dismissedActions: next };
						}, ctx);
						return { dismissed: count };
					},
					workOn: async ({ item }, ctx): Promise<WorkOnAnswer> => {
						const found = inboxOf(doc.value.value).find((each) => each.id === item);
						if (found === undefined) {
							throw invalid("args", "code-dashboard: this board's scan does not list that item; scan again");
						}
						const plan = await planForItem(runtime, found);
						const { session } = await launch(`item:${item.toLowerCase()}`, plan, ctx);
						return { session, folder: plan.folder };
					},
					startFocus: async ({ title }, ctx): Promise<StartFocusAnswer> => {
						const found = focusOf(doc.value.value).find((each) => each.title === title);
						if (found === undefined) {
							throw invalid(
								"args",
								"code-dashboard: this board's scan does not list that focus item; scan again",
							);
						}
						const plan = await planForFocus(runtime, found);
						const { session } = await launch(`focus:${title}`, plan, ctx);
						return { session };
					},
					dismissFocus: async ({ title, dismissed }, ctx) => {
						let count = 0;
						await doc.update((current) => {
							const has = current.dismissed.includes(title);
							const next =
								dismissed === has
									? [...current.dismissed]
									: dismissed
										? [...current.dismissed, title]
										: current.dismissed.filter((each) => each !== title);
							count = next.length;
							return { ...current, dismissed: next };
						}, ctx);
						return { dismissed: count };
					},
				};
			},
		});
	});
}

export default boardFacet();
