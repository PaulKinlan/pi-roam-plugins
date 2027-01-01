import { registerMissionServer } from "./mission-server.ts";
import { type Receipt, reconcileReceipt } from "./receipts.ts";
// The SDLC pipeline kind on the server: its snapshot is a value per pipeline that the base stores, versions and
// retires with it. The methods read GitHub through the account's `gh` sign-in, start reviewer sessions (the agent
// coordinates specialist subagents and calls `recordReview`), record reports, queue reviews, and start work on
// issues. A background pass on the server checks GitHub on each pipeline's rhythm and keeps a few reviews running at
// once, so new work is reviewed without anyone opening the board.

import { join } from "node:path";
import {
	type Ctx,
	contribute,
	defineFacet,
	epochOf,
	type FacetHost,
	forbidden,
	invalid,
	NO_TIME,
	type PiRoamPrincipal,
	reportError,
	type SessionId,
	type Source,
	sessionOf,
	sleep,
	ThingsList,
	until,
	uuidv7,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import {
	callerKey,
	makeThing,
	makeWorkspace,
	OneThing,
	ServerRuntime,
	SessionAccess,
	Things,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import { AgentKind as SessionAgent, SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { DEFAULT_AGENTS, profileHome } from "./agents.ts";
import { GRACE, registerRun, scratchInstructions, sweepRuns } from "./cleanup.ts";
import { defaultCloneRoots, findClone } from "./clone.ts";
import {
	type ActionKind,
	type ActionReport,
	type ActionState,
	AgentKind,
	type AgentProfile,
	AgentProfile as AgentProfileSchema,
	type AgentSessionAnswer,
	type PipelineId,
	PipelineKind,
	type PipelineSettings,
	PipelineSnapshot,
	type RefreshAnswer,
	type ReviewAnswer,
	type ReviewDraft,
	type ReviewReport,
	type WorkItem,
	type WorkOnAnswer,
} from "./contract.ts";
import {
	activeCycle,
	addReviewSet,
	bindCycle,
	CYCLE_ROLES,
	CYCLE_TIMEOUT,
	claimCycle,
	completeCycle,
	cyclePrompt,
	dueCycle,
	failCycle,
	requestCycle,
	resolveFinding,
	reviewSlots,
	setCycle,
} from "./cycles.ts";
import {
	GITHUB_DEPS,
	type GitHubDeps,
	preflightPull,
	readPublicationReceipts,
	readPullRevision,
	refreshPipeline,
} from "./github.ts";
import { isolatedWorktree } from "./isolation.ts";
import { monitorEvidence } from "./monitor.ts";
import { sdlcPlugin } from "./plugin.ts";
import {
	ACTION_PROFILE,
	type AgentModels,
	actionPromptFor,
	actionSessionName,
	agentSessionPrompt,
	diagnosisPrompt,
	ISSUE_ROLES,
	PR_ROLES,
	repoNameOf,
	reviewPromptFor,
	reviewSessionName,
	triagePromptFor,
	workPromptFor,
	workSessionName,
} from "./work.ts";
import {
	actionBlock,
	expired,
	fixTarget,
	MAX_ACTIONS,
	nextActionItems,
	pendingSteps,
	policyBlock,
	retryBlock,
	reviewedRevision,
	reviewQueue,
	runnableStep,
	safetyBlock,
	stalled,
	stopReason,
	validRepo,
} from "./workflow.ts";

/** The workflow order of next actions: publish the report, start/fix the work, then land. */
const ACTION_ORDER: readonly ActionKind[] = ["publish", "work", "fix", "land"];

/**
 * Next actions in workflow order with one runnable head: done actions do not block, a running action holds the next
 * one waiting, a blocked or failed action stops later steps from starting, and only the first pending action is queued.
 */
function normalizeActions(list: readonly ActionState[]): ActionState[] {
	const byKind = new Map<ActionKind, ActionState>();
	for (const action of list) byKind.set(action.kind, action);
	const ordered: ActionState[] = [];
	for (const kind of ACTION_ORDER) {
		const action = byKind.get(kind);
		if (action !== undefined) ordered.push(action);
	}
	let gate = !ordered.some((action) => action.status === "running");
	return ordered.map((action) => {
		if (action.status === "done") return action;
		if (action.status === "running" || stalled(action)) {
			gate = false;
			return action;
		}
		const next: ActionState = { ...action, status: gate ? "queued" : "waiting" };
		gate = false;
		return next;
	});
}

/** Adds or re-queues next actions on `item`, returning the item and how many were queued. */
function queueNextActions(
	item: WorkItem,
	kinds: readonly ActionKind[],
	now: number,
	settings: PipelineSettings,
	retryReason?: string,
	verifyAfterFix = false,
): { readonly item: WorkItem; readonly queued: number } {
	if (item.status === "reviewing") throw invalid("args", "sdlc: wait for the current review before queueing actions");
	const byKind = new Map<ActionKind, ActionState>();
	for (const action of item.actions ?? []) byKind.set(action.kind, action);
	let queued = 0;
	for (const kind of kinds) {
		const block = safetyBlock(item, kind, settings) ?? (!retryReason ? retryBlock(item, kind) : undefined);
		if (block) throw invalid("args", `sdlc: ${block}`);
		const existing = byKind.get(kind);
		if (
			existing !== undefined &&
			(existing.status === "queued" || existing.status === "waiting" || existing.status === "running")
		) {
			continue;
		}
		byKind.set(kind, {
			kind,
			status: "queued",
			queuedAt: epochOf(now),
			...(retryReason ? { retryReason } : {}),
			...(verifyAfterFix ? { verifyAfterFix: true } : {}),
		});
		queued += 1;
	}
	const actions = normalizeActions([...byKind.values()]);
	return { item: { ...item, actions }, queued };
}

/** v1/v2 used a single action, v3/v4 an array. v5 seeds history without inventing IDs for active legacy workers. */
export function migrateSnapshot(old: unknown, from = 5): PipelineSnapshot {
	if (from >= 6) return old as PipelineSnapshot;
	const snapshot = old as PipelineSnapshot;
	const rawItems = (old as { items?: Array<Record<string, unknown>> }).items ?? [];
	const items = rawItems.map((raw) => {
		const action = raw.action as ActionState | undefined;
		const existing = Array.isArray(raw.actions) ? (raw.actions as ActionState[]) : [];
		const { action: _legacy, ...rest } = raw;
		const actions = normalizeActions(action !== undefined ? [action] : existing);
		const history = Array.isArray(raw.actionHistory)
			? raw.actionHistory
			: actions.filter((a) => a.status === "done" || stalled(a));
		return { ...rest, actions, ...(history.length ? { actionHistory: history } : {}) } as unknown as WorkItem;
	});
	// v5 expanded beyond 100 results per kind. Reclassify only untouched historical
	// auto-entries from a large backfill, never a user queue decision or started attempt.
	const batches = new Map<number, number>();
	for (const item of items) batches.set(item.firstSeenAt, (batches.get(item.firstSeenAt) ?? 0) + 1);
	const earliest = Math.min(...batches.keys());
	for (const item of items) {
		if (
			item.firstSeenAt > earliest &&
			(batches.get(item.firstSeenAt) ?? 0) > 100 &&
			item.status === "new" &&
			item.statusAt === item.firstSeenAt &&
			!item.review &&
			!item.session &&
			!item.actions.length &&
			!item.actionHistory?.length &&
			item.updatedAt < item.firstSeenAt - snapshot.settings.intervalMinutes * 60000
		)
			item.status = "backlog";
	}
	return { ...snapshot, items };
}

/** A pipeline's snapshot: empty until the first read. */
const Snapshot = sdlcPlugin.thingValue(PipelineKind, "snapshot", {
	version: 10,
	schema: PipelineSnapshot,
	// Version 1 had no next action; version 2 had one optional action; version 3/4 store an ordered actions list.
	migrate: migrateSnapshot,
	empty: {
		items: [],
		fetchedAt: NO_TIME,
		lastAttemptAt: NO_TIME,
		login: "",
		error: "",
		settings: { scope: "", autoReview: true, autoReviewBots: false, intervalMinutes: 15 },
	},
});

/** An SDLC agent's profile: its state. */
const Profile = sdlcPlugin.thingValue(AgentKind, "profile", {
	version: 4,
	schema: AgentProfileSchema,
	// v1/v2 profiles have no model override and inherit the existing session default.
	migrate: (old) => old as AgentProfile,
	empty: {
		title: "SDLC agent",
		role: "lead",
		tagline: "",
		charter: "",
		skills: [],
		output: "",
	},
});

/** How long a review may run before the scheduler marks it failed and lets it be retried. */
const REVIEW_TIMEOUT_MS = 45 * 60_000;

/** How often the scheduler looks at the pipelines. */
const SCHEDULER_TICK_MS = 3_000;

/** What a review needs besides GitHub: where a repository's local clone is looked for (a test gives its own). */
export type WorkDeps = {
	/** Optional launcher for isolated server tests. */
	readonly launch?: (item: WorkItem, action: ActionKind, attemptId: string) => Promise<ReviewAnswer>;
	readonly findClone: (repo: string) => Promise<string | undefined>;
};

/** The real work dependencies: the usual clone folders under the home folder. */
export const WORK_DEPS: WorkDeps = { findClone: (repo) => findClone(repo, defaultCloneRoots()) };

/** What the server facet needs: GitHub and local clones. */
export type SdlcDeps = { readonly github: GitHubDeps; readonly work: WorkDeps };

/** What the plugin really uses. */
export const SDLC_DEPS: SdlcDeps = { github: GITHUB_DEPS, work: WORK_DEPS };

/** The input a pipeline is made with: settings, each optional. */
type PipelineInput = Partial<PipelineSettings>;

function checkedSettings(settings: PipelineSettings): PipelineSettings {
	const seen = new Set<string>();
	for (const { repo, deny } of settings.repoPolicies ?? []) {
		const key = repo.toLowerCase();
		if (!validRepo(repo) || seen.has(key) || new Set(deny).size !== deny.length)
			throw invalid("args", "sdlc: expected unique owner/repository rules and operations");
		seen.add(key);
	}
	return settings;
}
function initialSnapshot(input: PipelineInput): PipelineSnapshot {
	const settings = checkedSettings({
		scope: "",
		autoReview: true,
		autoReviewBots: false,
		intervalMinutes: 15,
		...input,
	});
	return { items: [], fetchedAt: NO_TIME, lastAttemptAt: NO_TIME, login: "", error: "", settings };
}

/** This device's machine id: the one thing of This device's kind. */
async function thisDevice(ctx: Ctx<PiRoamPrincipal>): Promise<MachineId> {
	const device = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value;
	if (device === "") throw invalid("args", "sdlc: This device is missing");
	return device as unknown as MachineId;
}

/** Who a session is made by, from the principal that asked. */
function sourceOf(principal: PiRoamPrincipal | undefined): Source {
	if (principal?.kind === "person") return { kind: "person", person: principal.person };
	if (principal?.kind === "worker") return { kind: "agent", session: principal.session };
	return { kind: "plugin", plugin: sdlcPlugin.name, name: "SDLC" };
}

/** The author a message to a session comes from. */
function authorOf(principal: PiRoamPrincipal | undefined) {
	if (principal?.kind === "person") return { kind: "person" as const, person: principal.person, name: principal.name };
	if (principal?.kind === "worker") return { kind: "agent" as const, session: principal.session, name: "Pi" };
	return { kind: "plugin" as const, plugin: sdlcPlugin.name, name: "SDLC" };
}

/** A review's or work's folder: the local clone when one is found, else none (a scratch folder). */
function locationFor(folder: string | undefined, device: MachineId, model: AgentProfile["model"]) {
	return {
		location: folder === undefined ? null : { kind: "folder" as const, location: { machine: device, folder } },
		...(model ? { model } : {}),
	};
}

/** The children of workspace `parent` (live, read once). */
async function childWorkspaces(ctx: Ctx<PiRoamPrincipal>, parent: WorkspaceId) {
	const ref = await ctx.get(Workspace, { workspace: parent });
	const watched = await ref.children.watch(ctx);
	const rows = watched.value.rows;
	await watched.stop();
	return rows;
}

/** Project makes under way, keyed by parent and name, so two callers don't make the same group twice. */
const projectMakes = new Map<string, Promise<WorkspaceId>>();

/** Projects are grouped under Pi's "SDLC" project and below it. */
const SDLC_PROJECT = "SDLC";

/** The folder group projects start in: the home folder's Code folder. */
function codeFolder(runtime: { readonly value: ServerRuntime }): string {
	return join(String(runtime.value.home), "Code");
}

/** The existing project `name` right below `parent`, or makes it there. */
async function ensureProject(
	ctx: Ctx<PiRoamPrincipal>,
	parent: WorkspaceId,
	name: string,
	folder: string,
): Promise<WorkspaceId> {
	const found = (await childWorkspaces(ctx, parent)).find(
		(child) => child.kind === "pi.coding.project" && child.name === name,
	);
	if (found !== undefined) return found.workspace;
	const key = `${parent}\n${name}`;
	const making = projectMakes.get(key);
	if (making !== undefined) return making;
	const make = (async () => {
		// Another caller may have made it while this one waited.
		const again = (await childWorkspaces(ctx, parent)).find(
			(child) => child.kind === "pi.coding.project" && child.name === name,
		);
		if (again !== undefined) return again.workspace;
		const ref = await ctx.get(Workspace, { workspace: parent });
		const maker = withTicks(ref, "make");
		if (maker === undefined) {
			throw invalid("args", `sdlc: cannot make the project group "${name}" under this place`);
		}
		const made = await maker.makeWorkspace({ kind: "pi.coding.project" as never, name, input: { folder } }, ctx);
		return made.workspace;
	})().finally(() => projectMakes.delete(key));
	projectMakes.set(key, make);
	return make;
}

/** The umbrella "SDLC" project at Pi (made if it isn't there yet). */
async function ensureSdlcProject(
	ctx: Ctx<PiRoamPrincipal>,
	runtime: { readonly value: ServerRuntime },
): Promise<WorkspaceId> {
	const things = await ctx.get(Things, {});
	const pi = await things.pi({}, ctx);
	const found = (await childWorkspaces(ctx, pi)).find(
		(child) => child.kind === "pi.coding.project" && child.name === SDLC_PROJECT,
	);
	if (found !== undefined) return found.workspace;
	return ensureProject(ctx, pi, SDLC_PROJECT, codeFolder(runtime));
}

/** The project group for a repository: SDLC › <repository>. */
async function ensureRepoProject(
	ctx: Ctx<PiRoamPrincipal>,
	runtime: { readonly value: ServerRuntime },
	repo: string,
	folder: string | undefined,
): Promise<WorkspaceId> {
	const sdlc = await ensureSdlcProject(ctx, runtime);
	return ensureProject(ctx, sdlc, repoNameOf(repo), folder ?? codeFolder(runtime));
}

/** The project group for a specialist agent's sessions: SDLC › Agents › <agent title>. */
async function ensureAgentProject(
	ctx: Ctx<PiRoamPrincipal>,
	runtime: { readonly value: ServerRuntime },
	title: string,
): Promise<WorkspaceId> {
	const sdlc = await ensureSdlcProject(ctx, runtime);
	const agents = await ensureProject(ctx, sdlc, "Agents", codeFolder(runtime));
	return ensureProject(ctx, agents, title, codeFolder(runtime));
}

async function profileWorkspace(ctx: Ctx<PiRoamPrincipal>, pi: WorkspaceId) {
	const home = profileHome(pi, await childWorkspaces(ctx, pi));
	if (!home) throw invalid("args", "sdlc: multiple Pi Agents projects at Root");
	return home;
}

async function agentModels(
	ctx: Ctx<PiRoamPrincipal>,
	roles: readonly AgentProfile["role"][],
	requireProfile = false,
): Promise<AgentModels> {
	const things = await ctx.get(Things, {});
	const pi = await profileWorkspace(ctx, await things.pi({}, ctx));
	const list = await ctx.get(ThingsList, { workspace: pi, kind: AgentKind.name, from: "" });
	const watched = await list.list.watch(ctx);
	const rows = watched.value.rows.filter((row) => row.kind === AgentKind.name);
	await watched.stop();
	const models: AgentModels = {};
	await Promise.all(
		DEFAULT_AGENTS.filter((agent) => roles.includes(agent.role)).map(async (agent) => {
			const matches = rows.filter((row) => row.name === agent.title);
			if (matches.length > 1) throw invalid("args", `sdlc: ambiguous profile for ${agent.title}`);
			const row = matches[0];
			if (!row && requireProfile) throw invalid("args", `sdlc: missing profile for ${agent.title}`);
			if (!row) return;
			const ref = await ctx.get(AgentKind.contract, { workspace: pi, thing: row.thing });
			const profile = ref.profile?.value;
			if (!profile || profile.role !== agent.role)
				throw invalid("args", `sdlc: cannot read model for ${agent.title}`);
			if (profile.model) models[agent.role] = profile.model;
		}),
	);
	return models;
}

/** Starts a reviewer session for `item` and sends it its task. */
async function startReviewSession(
	item: WorkItem,
	beforeSend: (session: ReviewAnswer["session"]) => Promise<void>,
	pipeline: PipelineId,
	ctx: Ctx<PiRoamPrincipal>,
	runtime: { readonly value: ServerRuntime },
	deps: SdlcDeps,
): Promise<ReviewAnswer> {
	const folder = await deps.work.findClone(item.repo);
	const models = await agentModels(ctx, ["lead", ...(item.type === "pr" ? PR_ROLES : ISSUE_ROLES)]);
	const device = await thisDevice(ctx);
	const things = await ctx.get(Things, {});
	const parent = await ensureRepoProject(ctx, runtime, item.repo, folder);
	const by = sourceOf(ctx.principal);
	const { workspace } = await makeWorkspace(
		things,
		SessionWorkspace,
		{
			workspace: parent,
			name: reviewSessionName(item),
			input: locationFor(folder, device, models.lead),
			by,
		},
		ctx,
	);
	const session = sessionOf(workspace);
	await beforeSend(session);
	const scratch = await registerRun(pipeline, session);
	const text =
		item.type === "pr"
			? reviewPromptFor(item, pipeline, folder, models)
			: triagePromptFor(item, pipeline, folder, models);
	await runtime.value.host.root(async (root) => {
		const control = await root.get(SessionControl, { session });
		await control.send(
			{
				text: `${scratchInstructions(scratch)}\n${text}`,
				author: authorOf(ctx.principal),
				requestId: uuidv7(),
				whenBusy: "followUp",
			},
			root,
		);
	}, ctx);
	return { session, folder: folder ?? "" };
}

/** Starts a working session for issue `item` and sends it the issue and its triage, if any. */
async function startWorkSession(
	item: WorkItem,
	pipeline: PipelineId,
	attemptId: string,
	beforeSend: (started: ReviewAnswer) => Promise<void>,
	ctx: Ctx<PiRoamPrincipal>,
	runtime: { readonly value: ServerRuntime },
	deps: SdlcDeps,
): Promise<WorkOnAnswer> {
	const clone = await deps.work.findClone(item.repo);
	const folder = clone ? await isolatedWorktree(clone, item.id, attemptId) : clone;
	const models = await agentModels(ctx, ["implementation", "verifier"]);
	const device = await thisDevice(ctx);
	const things = await ctx.get(Things, {});
	const parent = await ensureRepoProject(ctx, runtime, item.repo, clone);
	const by = sourceOf(ctx.principal);
	const { workspace } = await makeWorkspace(
		things,
		SessionWorkspace,
		{
			workspace: parent,
			name: workSessionName(item),
			input: locationFor(folder, device, models.implementation),
			by,
		},
		ctx,
	);
	const session = sessionOf(workspace);
	await beforeSend({ session, folder: folder ?? "" });
	const scratch = await registerRun(
		pipeline,
		session,
		clone && folder && folder !== clone ? { source: clone, path: folder } : undefined,
	);
	await runtime.value.host.root(async (root) => {
		const control = await root.get(SessionControl, { session });
		await control.send(
			{
				text: `${scratchInstructions(scratch)}\n${workPromptFor(item, folder, item.review)}\nFor the independent verifier spawn use model: ${JSON.stringify(models.verifier ?? null)}.\nWhen finished, call tools.paul__sdlc__pipeline__record_action({pipeline:${JSON.stringify(pipeline)},item:${JSON.stringify(item.id)},action:"work",attemptId:${JSON.stringify(attemptId)},report:{outcome:"done",summary:"..."}}) using done, blocked or failed as appropriate. For long tasks renew every 20 minutes via heartbeat_action with the same arguments except report. Stop if refused.`,
				author: authorOf(ctx.principal),
				requestId: uuidv7(),
				whenBusy: "followUp",
			},
			root,
		);
	}, ctx);
	return { session, folder: folder ?? "" };
}

/** Starts a do-er session for `item` doing its queued action, and sends it its task. */
async function startActionSession(
	item: WorkItem,
	pipeline: PipelineId,
	action: ActionKind,
	attemptId: string,
	beforeSend: (started: ReviewAnswer) => Promise<void>,
	ctx: Ctx<PiRoamPrincipal>,
	runtime: { readonly value: ServerRuntime },
	deps: SdlcDeps,
): Promise<ReviewAnswer> {
	const clone = await deps.work.findClone(item.repo);
	const folder =
		clone && (action === "work" || action === "fix") ? await isolatedWorktree(clone, item.id, attemptId) : clone;
	const diagnosis = item.actions.find((a) => a.attemptId === attemptId)?.reason;
	const role =
		diagnosis === "conflict" ? "conflict-resolver" : diagnosis === "other" ? "ci-engineer" : ACTION_PROFILE[action];
	const models = await agentModels(
		ctx,
		diagnosis
			? [role]
			: [
					role,
					...(action === "fix" || action === "work" ? ["verifier" as const] : []),
					...(action === "publish" ? [] : ["ci-engineer" as const]),
					...(action === "fix" || action === "land" ? ["conflict-resolver" as const] : []),
				],
		!!diagnosis,
	);
	const device = await thisDevice(ctx);
	const things = await ctx.get(Things, {});
	const parent = await ensureRepoProject(ctx, runtime, item.repo, clone);
	const { workspace } = await makeWorkspace(
		things,
		SessionWorkspace,
		{
			workspace: parent,
			name: diagnosis
				? `Diagnose ${diagnosis === "conflict" ? "conflict" : "CI"}: ${item.id}`.slice(0, 96)
				: actionSessionName(item, action),
			input: locationFor(folder, device, models[role]),
			by: sourceOf(ctx.principal),
		},
		ctx,
	);
	const session = sessionOf(workspace);
	await beforeSend({ session, folder: folder ?? "" });
	const scratch = await registerRun(
		pipeline,
		session,
		clone && folder && folder !== clone ? { source: clone, path: folder } : undefined,
	);
	const task = diagnosis
		? diagnosisPrompt(
				item,
				pipeline,
				action,
				attemptId,
				diagnosis === "conflict" ? "conflict-resolver" : "ci-engineer",
			)
		: actionPromptFor(item, pipeline, folder, action, attemptId, models);
	const text = `${scratchInstructions(scratch)}\n${task}${!diagnosis && (action === "work" || action === "fix") ? `\nFor the independent verifier spawn use model: ${JSON.stringify(models.verifier ?? null)}.` : ""}\nFor longer work call tools.paul__sdlc__pipeline__heartbeat_action(${JSON.stringify({ pipeline, item: item.id, action, attemptId })}) every 20 minutes. Stop if refused. The attempt expires after 60 minutes of inactivity.`;
	await runtime.value.host.root(async (root) => {
		const control = await root.get(SessionControl, { session });
		await control.send({ text, author: authorOf(ctx.principal), requestId: uuidv7(), whenBusy: "followUp" }, root);
	}, ctx);
	return { session, folder: folder ?? "" };
}

/** Starts a session with an SDLC specialist agent, under SDLC › Agents › <agent title>. */
async function startAgentSession(
	profile: AgentProfile,
	args: { readonly folder?: string; readonly name?: string },
	ctx: Ctx<PiRoamPrincipal>,
	runtime: { readonly value: ServerRuntime },
): Promise<AgentSessionAnswer> {
	const device = await thisDevice(ctx);
	const things = await ctx.get(Things, {});
	const folder = args.folder ?? codeFolder(runtime);
	const parent = await ensureAgentProject(ctx, runtime, profile.title);
	const { workspace } = await makeWorkspace(
		things,
		SessionWorkspace,
		{
			workspace: parent,
			name: args.name ?? profile.title,
			input: locationFor(folder, device, profile.model),
			by: sourceOf(ctx.principal),
		},
		ctx,
	);
	const session = sessionOf(workspace);
	await runtime.value.host.root(async (root) => {
		const control = await root.get(SessionControl, { session });
		await control.send(
			{
				text: agentSessionPrompt(profile, folder),
				author: authorOf(ctx.principal),
				requestId: uuidv7(),
				whenBusy: "followUp",
			},
			root,
		);
	}, ctx);
	return { session, folder };
}

/** `item` reserved for review before binding the session: the previous error and stale mark cleared. */
function asReviewing(item: WorkItem, now: number, headSha?: string): WorkItem {
	if (pendingSteps(item) || item.status === "ignored")
		throw invalid("args", "sdlc: an action is pending or the item was ignored");
	const {
		session: _session,
		error: _error,
		stale: _stale,
		actions: _actions,
		reviewHeadSha: _previous,
		reviewRequestedAt: _requested,
		...rest
	} = item;
	return {
		...rest,
		status: "reviewing",
		statusAt: epochOf(now),
		reviewStartedAt: epochOf(now),
		...(headSha ? { reviewHeadSha: headSha } : {}),
		actions: [],
	};
}

/** `item` queued for review again: the previous error, session and start cleared. */
function asQueued(item: WorkItem, now: number, explicit = false): WorkItem {
	const { error: _error, reviewStartedAt: _started, session: _session, actions: _actions, ...rest } = item;
	if (fixTarget(item) && item.headSha && /^[a-f0-9]{40}$/i.test(item.headSha)) rest.verificationSha = item.headSha;
	return {
		...rest,
		...(explicit ? { reviewRequestedAt: epochOf(now) } : {}),
		status: "new",
		statusAt: epochOf(now),
		actions: [],
	};
}

/** `item` as Reviewed with `report`. */
function asReviewed(item: WorkItem, report: ReviewReport, now: number): WorkItem {
	if (pendingSteps(item) || item.status === "ignored")
		throw invalid("args", "sdlc: cannot overwrite pending actions or ignored items");
	const {
		error: _error,
		stale: _stale,
		reviewStartedAt: _started,
		actions: _actions,
		reviewHeadSha,
		reviewedSha: _old,
		verificationSha: _verified,
		discussionCheckedAt: _checked,
		replyFrom: _replyFrom,
		replyUrl: _replyUrl,
		reviewRequestedAt: _requested,
		...rest
	} = item;
	const reviewedSha =
		item.type === "pr"
			? (reviewedRevision(report.summary)?.head ?? (item.status === "reviewing" ? reviewHeadSha : undefined))
			: undefined;
	return {
		...rest,
		status: "reviewed",
		statusAt: epochOf(now),
		review: report,
		actions: [],
		...(reviewedSha ? { reviewedSha } : {}),
		...(reviewedSha && reviewedSha !== item.headSha ? { stale: true } : {}),
	};
}

/** Called only on completion by the assigned worker, never on historical refresh. */
export function shouldPost(snapshot: PipelineSnapshot, before: WorkItem, reviewed: WorkItem): boolean {
	if (
		before.verificationSha ||
		!snapshot.autoPostRepos?.includes(before.repo.toLowerCase()) ||
		actionBlock(reviewed, "publish", snapshot.settings)
	)
		return false;
	return before.type === "pr"
		? !!before.headSha && reviewed.reviewedSha === before.headSha
		: before.reviewStartedAt !== undefined && before.updatedAt <= before.reviewStartedAt;
}
/** `item` whose review failed with `error`. */
function asFailed(item: WorkItem, error: string, now: number): WorkItem {
	const { reviewStartedAt: _started, stale: _stale, ...rest } = item;
	return { ...rest, status: "failed", statusAt: epochOf(now), error };
}

/** `item` ignored, or restored from ignored. */
function asIgnored(item: WorkItem, ignored: boolean, now: number): WorkItem {
	const { reviewRequestedAt: _requested, ...remaining } = item;
	if (ignored) return { ...remaining, status: "ignored", statusAt: epochOf(now) };
	const status = item.review !== undefined ? "reviewed" : "backlog";
	return { ...item, status, statusAt: epochOf(now) };
}

/** A stored review from the draft the agent recorded, with its time. */
function reportOf(draft: ReviewDraft, now: number): ReviewReport {
	const report: ReviewReport = {
		verdict: draft.verdict,
		summary: draft.summary,
		findings: draft.findings,
		reviewers: draft.reviewers,
		recordedAt: epochOf(now),
	};
	if (draft.fit !== undefined) report.fit = draft.fit;
	if (draft.effort !== undefined) report.effort = draft.effort;
	if (draft.plan !== undefined && draft.plan.trim() !== "") report.plan = draft.plan;
	return report;
}

/** Why an error is worth telling a person, in one line. */
function errorText(error: unknown): string {
	const text = error instanceof Error ? error.message : String(error);
	return text.length > 400 ? `${text.slice(0, 399)}…` : text;
}

/** Snapshot.update serializes these transitions; no session or Git work happens inside a transaction. */
function editItem(cur: PipelineSnapshot, id: string, edit: (item: WorkItem) => WorkItem): PipelineSnapshot {
	const at = cur.items.findIndex((x) => x.id === id);
	if (at < 0) throw invalid("args", "sdlc: unknown pipeline item");
	const items = cur.items.slice();
	items[at] = edit(items[at]);
	return { ...cur, items };
}
function replaceStep(item: WorkItem, next: ActionState): WorkItem {
	return { ...item, actions: normalizeActions(item.actions.map((a) => (a.kind === next.kind ? next : a))) };
}
function finishStep(item: WorkItem, current: ActionState, report: ActionReport, now: number): WorkItem {
	const summary = (
		(current.reason === "other" && current.kind === "land" ? "CI diagnosis: " : "") + report.summary
	).slice(0, 4000);
	const reason = report.outcome === "done" ? undefined : stopReason({ ...report, status: report.outcome });
	const done: ActionState = {
		...current,
		status: report.outcome,
		...(reason ? { reason } : {}),
		...(report.pushedSha &&
		current.kind === "fix" &&
		report.outcome === "done" &&
		/^[0-9a-f]{40}$/i.test(report.pushedSha)
			? { pushedSha: report.pushedSha.toLowerCase() }
			: {}),
		finishedAt: epochOf(now),
		summary,
		...(report.url ? { url: report.url } : {}),
		...(report.outcome !== "done" ? { error: summary.slice(0, 2000) } : {}),
	};
	const result = replaceStep(item, done);
	result.actionHistory = [...(item.actionHistory ?? []), done].slice(-50);
	if (current.kind === "work" && item.status === "working") {
		result.status = item.review ? "reviewed" : "backlog";
		result.statusAt = epochOf(now);
	}
	return result;
}
function requireLease(
	item: WorkItem,
	kind: ActionKind,
	attemptId: string | undefined,
	now: number,
	ctx: Ctx<PiRoamPrincipal>,
): ActionState {
	const current = item.actions.find((a) => a.kind === kind);
	const worker = ctx.principal?.kind === "worker" ? ctx.principal.session : undefined;
	if (
		!current ||
		current.status !== "running" ||
		current.attemptId !== attemptId ||
		expired(current, now) ||
		(worker !== undefined && worker !== current.session) ||
		(!attemptId && !worker)
	)
		throw invalid("args", "sdlc: not the active action attempt or its lease has expired");
	return current;
}
/** A GitHub read can overlap an action transition. Never roll back committed local state. */
function mergeRefresh(cur: PipelineSnapshot, previous: PipelineSnapshot, next: PipelineSnapshot): PipelineSnapshot {
	if (cur.lastAttemptAt > next.lastAttemptAt || cur.settings.scope !== previous.settings.scope) return cur;
	const local = new Map(cur.items.map((item) => [item.id, item]));
	const archive = new Map<string, ActionState[]>();
	for (const { item, attempt } of cur.retiredActions ?? []) {
		const history = archive.get(item) ?? [];
		history.push(attempt);
		archive.set(item, history);
	}

	const items = next.items.map((remote) => {
		const item = local.get(remote.id);
		if (!item) {
			if (remote.status === "new" && policyBlock(cur.settings, remote.repo, "review"))
				remote = { ...remote, status: "backlog" };
			const history = archive.get(remote.id);
			archive.delete(remote.id);
			return history ? { ...remote, actionHistory: history.slice(-50) } : remote;
		}
		local.delete(remote.id);
		// A poll begun before a targeted push check must not roll the observed revision back.
		if (
			item.type === "pr" &&
			item.actions.some(
				(a) =>
					a.kind === "fix" &&
					a.status === "done" &&
					a.finishedAt !== undefined &&
					a.finishedAt >= next.lastAttemptAt,
			) &&
			remote.headSha !== item.headSha
		)
			return item;
		if (
			item.verificationSha &&
			previous.items.find((x) => x.id === item.id)?.verificationSha !== item.verificationSha
		)
			return item;
		const merged = { ...remote, status: item.status, statusAt: item.statusAt, actions: item.actions };
		for (const key of [
			"review",
			"reviewStartedAt",
			"reviewRequestedAt",
			"reviewHeadSha",
			"reviewedSha",
			"verificationSha",
			"workFolder",
			"actionHistory",
			"session",
			"error",
		] as const) {
			delete merged[key];
			if (item[key] !== undefined) Object.assign(merged, { [key]: item[key] });
		}
		// Discussion evidence belongs only to the review and update that were checked.
		if (item.type === "issue") {
			if (
				remote.review?.recordedAt === item.review?.recordedAt &&
				remote.updatedAt >= item.updatedAt &&
				remote.status === item.status &&
				remote.statusAt === item.statusAt
			)
				return merged;
			if (remote.updatedAt < item.updatedAt) return item;
			delete merged.replyFrom;
			delete merged.replyUrl;
			delete merged.discussionCheckedAt;
		}
		delete merged.stale;
		if (
			item.review &&
			(merged.headSha && item.reviewedSha
				? merged.headSha !== item.reviewedSha
				: item.stale || (merged.updatedAt > item.updatedAt && merged.updatedAt > item.review.recordedAt))
		)
			merged.stale = true;
		// A lagging API response can catch up on a later poll. Only an opted-in, still-active fix qualifies.
		if (
			merged.status === "reviewed" &&
			merged.headSha &&
			merged.baseSha &&
			fixTarget(merged) === "verify" &&
			!next.error
		)
			return handoffFix(merged, { headSha: merged.headSha, baseSha: merged.baseSha }, cur.settings, next.fetchedAt);
		return merged;
	});
	// Closed or out-of-window items may finish an existing lease, but never start another one by accident.
	for (const item of local.values()) {
		if (item.actions.some((a) => a.status === "running")) items.push({ ...item, status: "ignored", stale: true });
		else if (item.actionHistory?.length) archive.set(item.id, item.actionHistory);
	}
	const retiredActions = Array.from(archive)
		.flatMap(([item, history]) => history.map((attempt) => ({ item, attempt })))
		.sort((a, b) => (a.attempt.finishedAt ?? 0) - (b.attempt.finishedAt ?? 0))
		.slice(-200);
	return {
		...cur,
		fetchedAt: next.fetchedAt,
		lastAttemptAt: next.lastAttemptAt,
		error: next.error,
		login: next.login,
		items,
		retiredActions,
	};
}

/** The server facet with the dependencies given; `schedule: false` leaves the background pass out (tests). */
export function sdlcFacet(deps: SdlcDeps, options: { readonly schedule?: boolean } = {}) {
	return defineFacet((host: FacetHost<PiRoamPrincipal>) => {
		registerMissionServer(host);
		// One read at a time per pipeline: two views opening together wait on the same refresh.
		const reading = new Map<string, Promise<[PipelineSnapshot, Receipt[]]>>();
		if (options.schedule !== false) {
			serveScheduler(host, deps);
			serveCleanup(host);
		}
		thingServer(host, PipelineKind, {
			values: [Snapshot],
			implement: ({ thing, self }) => {
				const snapshot = Snapshot.at(self, thing);
				const runtime = self.registry(ServerRuntime);
				const launch = async (id: string, direct: boolean, ctx: Ctx<PiRoamPrincipal>): Promise<ReviewAnswer> => {
					const attemptId = uuidv7();
					let claim: ActionKind | undefined;
					let refused: string | undefined;
					await snapshot.update(
						(cur) =>
							editItem(cur, id, (item) => {
								if (direct) {
									if (item.type !== "issue" || pendingSteps(item) || item.status === "working")
										throw invalid("args", "sdlc: start work requires an available issue");
									item = queueNextActions(item, ["work"], deps.github.now(), cur.settings).item;
								}
								const head = runnableStep(item);
								if (!head || (direct && head.kind !== "work")) throw invalid("args", "sdlc: no runnable step");
								const running = cur.items.filter((x) => x.actions.some((a) => a.status === "running"));
								if (
									running.length >= (cur.settings.maxActions ?? MAX_ACTIONS) ||
									running.some((x) => x.repo.toLowerCase() === item.repo.toLowerCase())
								)
									throw invalid("args", "sdlc: pipeline or repository is busy");
								const now = deps.github.now();
								const current: ActionState = {
									...head,
									...(direct ? { planOnly: true } : {}),
									status: "running",
									attemptId,
									startedAt: epochOf(now),
									heartbeatAt: epochOf(now),
									...(item.headSha ? { headSha: item.headSha } : {}),
									...(item.baseSha ? { baseSha: item.baseSha } : {}),
								};
								refused =
									safetyBlock(item, head.kind, cur.settings) ??
									(!head.retryReason ? retryBlock(item, head.kind) : undefined);
								if (refused && !head.retryReason && retryBlock(item, head.kind)) {
									const previous = item.actionHistory?.findLast((a) => a.kind === head.kind);
									if (previous) return replaceStep(item, previous);
								}
								if (refused) return finishStep(item, current, { outcome: "blocked", summary: refused }, now);
								claim = head.kind;
								return replaceStep(item, current);
							}),
						ctx,
					);
					if (!claim) throw invalid("args", refused ?? "sdlc: claim failed");
					// Never retain a transaction overlay past snapshot.update.
					const kind = claim;
					const claimedItem = snapshot.value.value.items.find(
						(x) => x.id === id && x.actions.some((a) => a.status === "running" && a.attemptId === attemptId),
					);
					if (!claimedItem) throw invalid("args", "sdlc: claim no longer active");
					let item = claimedItem;
					// Bind the lease to the new session before it sees its first task, including very fast completions.
					const planning = kind === "work" && item.actions.some((a) => a.attemptId === attemptId && a.planOnly);
					const bind = async (started: ReviewAnswer) => {
						await snapshot.update(
							(cur) =>
								editItem(cur, id, (latest) => {
									const now = deps.github.now();
									const active = latest.actions.find(
										(a) => a.attemptId === attemptId && a.status === "running",
									);
									if (
										!active ||
										expired(active, now) ||
										latest.headSha !== active.headSha ||
										latest.baseSha !== active.baseSha ||
										(active.retryReason ? safetyBlock : actionBlock)(latest, kind, cur.settings)
									)
										throw invalid("args", "sdlc: lease or item changed before dispatch");
									const updated = replaceStep(latest, {
										...active,
										session: started.session,
										heartbeatAt: epochOf(now),
									});
									return planning
										? {
												...updated,
												status: "working",
												session: started.session,
												statusAt: epochOf(now),
												workFolder: started.folder,
											}
										: updated;
								}),
							ctx,
						);
					};
					try {
						if (kind === "fix" || kind === "land") {
							const route = await preflightPull(deps.github, item, kind);
							if (route) {
								await snapshot.update(
									(cur) =>
										editItem(cur, id, (latest) => {
											const active = latest.actions.find(
												(a) =>
													a.kind === kind &&
													a.attemptId === attemptId &&
													a.status === "running" &&
													!a.session,
											);
											if (!active || expired(active, deps.github.now()))
												throw invalid("args", "sdlc: preflight claim lost");
											if (route === "changed" || route === "unknown")
												return finishStep(
													latest,
													active,
													{
														outcome: "blocked",
														reason: route === "unknown" ? "environment" : "superseded",
														summary:
															route === "unknown"
																? "Could not confirm an open PR and its live head/base on GitHub. Check access and refresh."
																: "GitHub revision changed before dispatch. Refresh and review the current revision.",
													},
													deps.github.now(),
												);
											return replaceStep(latest, {
												...active,
												reason: route === "ci" ? "other" : "conflict",
											});
										}),
									ctx,
								);
								if (route === "changed" || route === "unknown")
									throw invalid("args", "sdlc: live PR preflight did not match; check the blocked step");
								const updated = snapshot.value.value.items.find(
									(i) =>
										i.id === id &&
										i.actions.some(
											(a) =>
												a.attemptId === attemptId &&
												a.status === "running" &&
												a.reason === (route === "ci" ? "other" : "conflict"),
										),
								);
								if (!updated) throw invalid("args", "sdlc: diagnostic claim lost");
								item = updated;
							}
						}
						if (deps.work.launch) {
							const result = await deps.work.launch(item, kind, attemptId);
							await bind(result);
							return result;
						}
						return planning
							? await startWorkSession(item, thing, attemptId, bind, ctx, runtime, deps)
							: await startActionSession(item, thing, kind, attemptId, bind, ctx, runtime, deps);
					} catch (error) {
						await snapshot.update(
							(cur) =>
								editItem(cur, id, (latest) => {
									const active = latest.actions.find(
										(a) => a.attemptId === attemptId && a.status === "running",
									);
									return active
										? finishStep(
												latest,
												active,
												{ outcome: "failed", summary: `Could not start the action: ${errorText(error)}` },
												deps.github.now(),
											)
										: latest;
								}),
							ctx,
						);
						throw error;
					}
				};
				return {
					snapshot: () => snapshot.value,
					setAutoPost: async ({ repo, enabled }, ctx) => {
						if (ctx.principal?.kind !== "person")
							throw forbidden("sdlc: only a person may change automatic publishing");
						if (!validRepo(repo)) throw invalid("args", "Invalid repository");
						await snapshot.update((cur) => {
							const repos = new Set(cur.autoPostRepos ?? []);
							const name = repo.toLowerCase();
							if (enabled) {
								if (
									!cur.items.some((i) => i.repo.toLowerCase() === name) ||
									policyBlock(cur.settings, repo, "publish")
								)
									throw invalid("args", "Cannot publish to that repository");
								repos.add(name);
							} else repos.delete(name);
							return { ...cur, autoPostRepos: [...repos] };
						}, ctx);
						return {};
					},
					addReviewSet: async ({ repo }, ctx) => {
						if (ctx.principal?.kind !== "person") throw forbidden("sdlc: a person must enable recurring reviews");
						await snapshot.update((cur) => addReviewSet(cur, repo, deps.github.now()), ctx);
						return {};
					},
					setCycle: async (config, ctx) => {
						// An editor's worker may prepare a schedule, but only a person can authorize spending.
						if (ctx.principal?.kind !== "person" && (ctx.principal?.kind !== "worker" || config.enabled))
							throw forbidden("sdlc: a person must enable recurring reviews");
						await snapshot.update((cur) => setCycle(cur, config, deps.github.now()), ctx);
						return {};
					},
					runCycle: async (key, ctx) => {
						if (ctx.principal?.kind !== "person") throw forbidden("sdlc: manual runs require a person");
						await snapshot.update((cur) => requestCycle(cur, key, deps.github.now()), ctx);
						return {};
					},
					resolveFinding: async ({ runId, index, disposition }, ctx) => {
						if (ctx.principal?.kind !== "person") throw forbidden("sdlc: resolving findings requires a person");
						await snapshot.update((cur) => resolveFinding(cur, runId, index, disposition), ctx);
						return {};
					},
					recordCycle: async ({ runId, report }, ctx) => {
						if (ctx.principal?.kind !== "worker") throw forbidden("sdlc: only the assigned worker may report");
						const session = ctx.principal.session;
						await snapshot.update((cur) => completeCycle(cur, runId, session, report, deps.github.now()), ctx);
						return {};
					},
					tickCycles: async (_args, ctx) => {
						if (ctx.principal?.kind !== "server") throw forbidden("sdlc: scheduler only");
						const id = uuidv7();
						await snapshot.update((cur) => {
							const now = deps.github.now();
							const active = activeCycle(cur);
							if (active && now - active.startedAt >= CYCLE_TIMEOUT)
								return failCycle(cur, active.id, "No report within 45 minutes.", now);
							return claimCycle(cur, id, now);
						}, ctx);
						const claimed = snapshot.value.value;
						const run = activeCycle(claimed);
						if (!run || run.id !== id) return {};
						const { repo, area } = run;
						try {
							const role = CYCLE_ROLES[area];
							const models = await agentModels(ctx, [role], true);
							const folder = await deps.work.findClone(repo);
							let evidence = "No telemetry supplied.";
							if (area === "cost" || area === "production") {
								const unavailable =
									"Monitoring unavailable. State evidence gaps; do not infer production health or spend.";
								evidence = (await monitorEvidence(repo, area).catch(() => unavailable)) || unavailable;
							}
							const parent = await ensureRepoProject(ctx, runtime, repo, folder);
							const things = await ctx.get(Things, {});
							const { workspace } = await makeWorkspace(
								things,
								SessionWorkspace,
								{
									workspace: parent,
									name: `${area} review · ${repo}`,
									input: locationFor(folder, await thisDevice(ctx), models[role]),
									by: sourceOf(ctx.principal),
								},
								ctx,
							);
							const session = sessionOf(workspace);
							await snapshot.update(
								(cur) =>
									bindCycle(
										cur,
										id,
										session,
										deps.github.now(),
										area === "cost" || area === "production" ? evidence : undefined,
									),
								ctx,
							);
							const previous = claimed.cycleRuns?.find(
								(r) =>
									r.repo.toLowerCase() === repo.toLowerCase() && r.area === area && r.report?.findings.length,
							);
							const text = cyclePrompt(thing, run, folder, evidence, previous);
							await runtime.value.host.root(async (root) => {
								const control = await root.get(SessionControl, { session });
								await control.send(
									{ text, author: authorOf(ctx.principal), requestId: id, whenBusy: "followUp" },
									root,
								);
							}, ctx);
						} catch {
							await snapshot.update(
								(cur) =>
									failCycle(
										cur,
										id,
										"Could not dispatch review. Check permissions, schedule and specialist model.",
										deps.github.now(),
									),
								ctx,
							);
						}
						return {};
					},
					refresh: async (ctx) => {
						const previous = snapshot.value.value;
						let read = reading.get(thing);
						if (read === undefined) {
							read = Promise.all([
								refreshPipeline(deps.github, previous, thing),
								readPublicationReceipts(deps.github, previous, thing),
							]).finally(() => reading.delete(thing));
							reading.set(thing, read);
						}
						const [next, receipts] = await read;
						await snapshot.update((cur) => applyReceipts(mergeRefresh(cur, previous, next), receipts), ctx);
						const known = new Set(previous.items.map((item) => item.id));
						const added = snapshot.value.value.items.filter((item) => !known.has(item.id));
						const answer: RefreshAnswer = {
							total: next.items.length,
							added: added.length,
							queued: added.filter((item) => item.status === "new").length,
							error: next.error,
						};
						return answer;
					},
					review: async ({ item, force }, ctx) => {
						if (ctx.principal?.kind === "server" && force === true)
							throw forbidden("sdlc: the server cannot force");
						const current = snapshot.value.value;
						const found = current.items.find((each) => each.id === item);
						if (found === undefined) {
							throw invalid("args", "sdlc: this pipeline does not list that item: refresh it first");
						}
						if (found.status === "ignored") {
							throw invalid("args", "sdlc: this item is ignored: restore it first");
						}
						if (fixTarget(found) === "waiting")
							throw invalid("args", "sdlc: refresh GitHub to confirm the new head before verification");
						if (pendingSteps(found))
							throw invalid("args", "sdlc: finish or cancel pending actions before starting a new review");
						if (force !== true && found.status === "reviewing" && found.session !== undefined) {
							return { session: found.session, folder: (await deps.work.findClone(found.repo)) ?? "" };
						}
						// Reserve a slot before session creation. A concurrent manual or scheduler start sees it too.
						const now = deps.github.now();
						await snapshot.update(
							(cur) =>
								editItem(cur.lastCycleTurn ? { ...cur, lastCycleTurn: false } : cur, item, (latest) => {
									const denied = policyBlock(cur.settings, latest.repo, "review");
									if (denied) throw invalid("args", denied);
									if (latest.status === "reviewing" || reviewSlots(cur) === 0)
										throw invalid("args", "sdlc: reviewer busy or review capacity reached");
									if (
										ctx.principal?.kind === "server" &&
										(latest.status !== "new" ||
											(!cur.settings.autoReview && latest.reviewRequestedAt === undefined))
									)
										throw invalid("args", "sdlc: review no longer queued");
									if (latest.headSha !== found.headSha)
										throw invalid("args", "sdlc: revision changed before review");
									return asReviewing(latest, now, found.headSha);
								}),
							ctx,
						);
						let bound: ReviewAnswer["session"] | undefined;
						try {
							return await startReviewSession(
								found,
								async (session) => {
									await snapshot.update(
										(cur) =>
											editItem(cur, item, (latest) => {
												if (
													latest.status !== "reviewing" ||
													latest.reviewStartedAt !== now ||
													latest.session ||
													latest.headSha !== found.headSha ||
													policyBlock(cur.settings, latest.repo, "review")
												)
													throw invalid(
														"args",
														"sdlc: review or repository policy changed before dispatch",
													);
												return { ...latest, session };
											}),
										ctx,
									);
									bound = session;
								},
								thing,
								ctx,
								runtime,
								deps,
							);
						} catch (error) {
							await snapshot.update(
								(cur) => ({
									...cur,
									items: cur.items.map((x) =>
										x.id === item &&
										x.status === "reviewing" &&
										x.session === bound &&
										x.reviewStartedAt === now
											? asFailed(x, errorText(error), deps.github.now())
											: x,
									),
								}),
								ctx,
							);
							throw error;
						}
					},
					reviewAll: async ({ type }, ctx) => {
						const which = type ?? "all";
						const now = deps.github.now();
						let queued = 0;
						await snapshot.update((cur) => {
							const items = cur.items.map((item) => {
								if ((which !== "all" && item.type !== which) || policyBlock(cur.settings, item.repo, "review"))
									return item;
								if (
									item.status === "ignored" ||
									item.status === "new" ||
									item.status === "reviewing" ||
									fixTarget(item) === "waiting" ||
									pendingSteps(item)
								)
									return item;
								queued += 1;
								return asQueued(item, now);
							});
							return { ...cur, items };
						}, ctx);
						return { queued };
					},
					queue: async ({ items }, ctx) => {
						const chosen = new Set(items);
						const now = deps.github.now();
						let queued = 0;
						await snapshot.update((cur) => {
							const next = cur.items.map((item) => {
								if (
									!chosen.has(item.id) ||
									(item.status === "new" && item.reviewRequestedAt !== undefined) ||
									item.status === "reviewing" ||
									fixTarget(item) === "waiting" ||
									pendingSteps(item) ||
									policyBlock(cur.settings, item.repo, "review")
								)
									return item;
								queued += 1;
								return asQueued(item, now, true);
							});
							return { ...cur, items: next };
						}, ctx);
						return { queued };
					},
					ignoreMany: async ({ items, ignored }, ctx) => {
						const chosen = new Set(items);
						const now = deps.github.now();
						let count = 0;
						await snapshot.update((cur) => {
							const next = cur.items.map((item) => {
								if (!chosen.has(item.id)) return item;
								if (ignored ? item.status === "ignored" : item.status !== "ignored") return item;
								count += 1;
								return asIgnored(item, ignored, now);
							});
							return { ...cur, items: next };
						}, ctx);
						return { count };
					},
					ignore: async ({ item, ignored }, ctx) => {
						const now = deps.github.now();
						await snapshot.update((cur) => {
							if (!cur.items.some((each) => each.id === item)) {
								throw invalid("args", "sdlc: this pipeline does not list that item: refresh it first");
							}
							return {
								...cur,
								items: cur.items.map((each) => (each.id === item ? asIgnored(each, ignored, now) : each)),
							};
						}, ctx);
						return {};
					},
					queueAction: async ({ item, action, planOnly, retryReason, verifyAfterFix }, ctx) => {
						if ((retryReason || verifyAfterFix) && ctx.principal?.kind !== "person")
							throw forbidden("sdlc: only a person can authorize recovery or verification");
						if (verifyAfterFix && action !== "fix") throw invalid("args", "sdlc: expected fix");
						const now = deps.github.now();
						await snapshot.update((cur) => {
							const found = cur.items.find((each) => each.id === item);
							if (found === undefined) {
								throw invalid("args", "sdlc: this pipeline does not list that item: refresh it first");
							}
							if (found.status === "ignored") {
								throw invalid("args", "sdlc: this item is ignored: restore it first");
							}
							if (planOnly && (action !== "work" || pendingSteps(found)))
								throw invalid("args", "sdlc: planning requires an available issue");
							if (verifyAfterFix && policyBlock(cur.settings, found.repo, "review"))
								throw invalid("args", "sdlc: review forbidden");
							if (retryReason && (!retryBlock(found, action) || retryReason.trim().length < 5))
								throw invalid("args", "sdlc: check the latest blocker and explain what changed");
							const next = queueNextActions(
								found,
								[action],
								now,
								cur.settings,
								retryReason?.trim(),
								verifyAfterFix,
							).item;
							if (
								planOnly ||
								(retryReason &&
									action === "work" &&
									found.actionHistory?.findLast((a) => a.kind === "work")?.planOnly)
							)
								next.actions = next.actions.map((a) => (a.kind === "work" ? { ...a, planOnly: true } : a));
							return { ...cur, items: cur.items.map((each) => (each.id === item ? next : each)) };
						}, ctx);
						return {};
					},
					queueActions: async ({ item, actions }, ctx) => {
						const now = deps.github.now();
						let queued = 0;
						await snapshot.update((cur) => {
							const found = cur.items.find((each) => each.id === item);
							if (found === undefined) {
								throw invalid("args", "sdlc: this pipeline does not list that item: refresh it first");
							}
							if (found.status === "ignored") {
								throw invalid("args", "sdlc: this item is ignored: restore it first");
							}
							const next = queueNextActions(found, actions, now, cur.settings);
							queued = next.queued;
							return { ...cur, items: cur.items.map((each) => (each.id === item ? next.item : each)) };
						}, ctx);
						return { queued };
					},
					cancelAction: async ({ item, action }, ctx) => {
						await snapshot.update((cur) => {
							const found = cur.items.find((each) => each.id === item);
							if (found === undefined) {
								throw invalid("args", "sdlc: this pipeline does not list that item: refresh it first");
							}
							const remove = (each: ActionState): boolean => {
								if (each.status !== "queued" && each.status !== "waiting") return false;
								return action === undefined || each.kind === action;
							};
							const removed = found.actions.filter(remove);
							if (removed.length === 0) {
								throw invalid(
									"args",
									action === undefined
										? "sdlc: this item has no queued or waiting next action to cancel"
										: "sdlc: that next action is not queued or waiting, so it cannot be cancelled",
								);
							}
							const remaining = normalizeActions(found.actions.filter((each) => !remove(each)));
							return {
								...cur,
								items: cur.items.map((each) => (each.id === item ? { ...each, actions: remaining } : each)),
							};
						}, ctx);
						return {};
					},
					startAction: async ({ item }, ctx) => launch(item, false, ctx),
					recordAction: async ({ item, action, attemptId, report }, ctx) => {
						const before = snapshot.value.value.items.find((x) => x.id === item);
						if (!before) throw invalid("args", "sdlc: missing item");
						const lease = requireLease(before, action, attemptId, deps.github.now(), ctx);
						if (lease.reason) {
							if (report.outcome === "done" || report.pushedSha)
								throw invalid("args", "sdlc: diagnosis cannot complete a write");
							report = {
								...report,
								reason: lease.reason === "conflict" ? "conflict" : (report.reason ?? "other"),
							};
						}
						const remote =
							action === "fix" && report.outcome === "done"
								? await readPullRevision(deps.github, before)
								: undefined;
						await snapshot.update(
							(cur) =>
								editItem(cur, item, (latest) => {
									const now = deps.github.now();
									const active = requireLease(latest, action, attemptId, now, ctx);
									const finished = finishStep(latest, active, report, now);
									if (
										!remote ||
										latest.status !== "reviewed" ||
										latest.headSha !== before.headSha ||
										latest.baseSha !== before.baseSha
									)
										return finished;
									return handoffFix(finished, remote, cur.settings, now);
								}),
							ctx,
						);
						return {};
					},
					heartbeatAction: async ({ item, action, attemptId }, ctx) => {
						await snapshot.update(
							(cur) =>
								editItem(cur, item, (latest) => {
									const now = deps.github.now();
									const active = requireLease(latest, action, attemptId, now, ctx);
									return replaceStep(latest, { ...active, heartbeatAt: epochOf(now) });
								}),
							ctx,
						);
						return {};
					},
					expireActions: async (_, ctx) => {
						await snapshot.update((cur) => {
							const now = deps.github.now();
							return {
								...cur,
								items: cur.items.map((item) => {
									let latest = item;
									for (const action of item.actions)
										if (expired(action, now))
											latest = finishStep(
												latest,
												action,
												{
													outcome: "failed",
													summary: "No heartbeat for 60 minutes. Check the session before retrying.",
												},
												now,
											);
									return latest;
								}),
							};
						}, ctx);
						const receipts = await readPublicationReceipts(deps.github, snapshot.value.value, thing);
						// A waiting action needs a successful refresh before it can advance.
						if (receipts.length) await snapshot.update((cur) => applyReceipts(cur, receipts, false), ctx);
						return {};
					},
					startWork: async ({ item }, ctx) => {
						const found = snapshot.value.value.items.find((x) => x.id === item);
						if (found && policyBlock(snapshot.value.value.settings, found.repo, "work"))
							throw invalid("args", "sdlc: repository policy blocks work");
						if (found?.type === "issue" && found.status === "working" && found.session)
							return { session: found.session, folder: found.workFolder ?? "" };
						return launch(item, true, ctx);
					},
					configure: async (change, ctx) => {
						await snapshot.update(
							(cur) => ({ ...cur, settings: checkedSettings({ ...cur.settings, ...change }) }),
							ctx,
						);
						return snapshot.value.value.settings;
					},
					recordReview: async ({ item, report }, ctx) => {
						const initial = snapshot.value.value.items.find((x) => x.id === item);
						if (
							initial?.verificationSha &&
							ctx.principal?.kind === "worker" &&
							(initial.status !== "reviewing" || initial.session !== ctx.principal.session)
						)
							throw invalid("args", "sdlc: not the current reviewer session");
						const remote = initial?.verificationSha ? await readPullRevision(deps.github, initial) : undefined;
						const now = deps.github.now();
						const stored = reportOf(report, now);
						await snapshot.update((cur) => {
							const current = cur.items.find((each) => each.id === item);
							if (
								initial?.verificationSha &&
								(!current ||
									current.session !== initial.session ||
									current.verificationSha !== initial.verificationSha ||
									current.statusAt !== initial.statusAt)
							)
								throw invalid("args", "sdlc: verification superseded");
							if (current?.verificationSha) {
								const pair = reviewedRevision(report.summary);
								if (
									!pair ||
									!remote ||
									pair.head !== remote.headSha ||
									pair.base !== remote.baseSha ||
									pair.head !== current.headSha ||
									pair.base !== current.baseSha
								)
									throw invalid("args", "sdlc: verification requires current head and base evidence");
							}
							if (!current)
								throw invalid("args", "sdlc: this pipeline does not list that item: refresh it first");
							if (
								ctx.principal?.kind === "worker" &&
								(current.status !== "reviewing" || current.session !== ctx.principal.session)
							)
								throw invalid("args", "sdlc: not the current reviewer session");
							return {
								...cur,
								error: "",
								items: cur.items.map((each) => {
									if (each.id !== item) return each;
									const reviewed = asReviewed(each, stored, now);
									return ctx.principal?.kind === "worker" && shouldPost(cur, each, reviewed)
										? queueNextActions(reviewed, ["publish"], now, cur.settings).item
										: reviewed;
								}),
							};
						}, ctx);
						return {};
					},
					fail: async ({ item, error }, ctx) => {
						const now = deps.github.now();
						await snapshot.update((cur) => {
							if (!cur.items.some((each) => each.id === item)) return cur;
							return {
								...cur,
								items: cur.items.map((each) =>
									each.id === item &&
									!pendingSteps(each) &&
									(each.status === "new" || each.status === "reviewing")
										? asFailed(each, error, now)
										: each,
								),
							};
						}, ctx);
						return {};
					},
				};
			},
			making: async ({ thing, input }, ctx) => {
				await Snapshot.start(thing, initialSnapshot(input as PipelineInput), ctx);
			},
		});
		thingServer(host, AgentKind, {
			values: [Profile],
			implement: ({ thing, self }) => {
				const profile = Profile.at(self, thing);
				const runtime = self.registry(ServerRuntime);
				return {
					profile: () => profile.value,
					setModel: async ({ model }, ctx) => {
						await profile.update(({ model: _previous, ...rest }) => (model ? { ...rest, model } : rest), ctx);
						return {};
					},
					startSession: async (args, ctx) => startAgentSession(profile.value.value, args, ctx, runtime),
				};
			},
			making: async ({ thing, input }, ctx) => {
				await Profile.start(thing, input as AgentProfile, ctx);
			},
		});
	});
}

/** Whether the default SDLC agents were seeded in this server process. */
let agentsSeeded = false;

/** Makes the default specialist agents at Pi when they are missing; keeps existing ones untouched. */
async function ensureDefaultAgents(ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	const things = await ctx.get(Things, {});
	const pi = await profileWorkspace(ctx, await things.pi({}, ctx));
	const list = await ctx.get(ThingsList, { workspace: pi, kind: AgentKind.name, from: "" });
	const watched = await list.list.watch(ctx);
	const names = new Set(watched.value.rows.filter((row) => row.kind === AgentKind.name).map((row) => row.name));
	await watched.stop();
	for (const profile of DEFAULT_AGENTS) {
		if (names.has(profile.title)) continue;
		await makeThing(
			things,
			AgentKind,
			{
				workspace: pi,
				name: profile.title,
				input: profile,
				by: { kind: "plugin", plugin: sdlcPlugin.name, name: "SDLC" },
			},
			ctx,
		);
	}
}

/** Check the persisted main and specialist states without waking a worker. Unknown means keep. */
async function sessionQuiet(session: SessionId, ctx: Ctx<PiRoamPrincipal>, checkout?: string) {
	const access = await ctx.get(SessionAccess, { session, callerKey: callerKey({ kind: "server" }) });
	try {
		const answer = await until(access.answer, (v) => v !== undefined, ctx);
		if (!answer) return false;
		const agent = await ctx.get(SessionAgent.contract, { workspace: session, thing: answer.agentThing });
		try {
			if (checkout && (await until(agent.location, (v) => v !== undefined, ctx))?.folder !== checkout) return false;
			const { rows } = await until(agent.conversations, (v) => v !== undefined, ctx);
			const cutoff = Date.now() - GRACE;
			return (
				rows.length > 0 &&
				rows.every((row) => row.run.kind !== "busy" && row.lastActivityAt > 0 && row.lastActivityAt <= cutoff)
			);
		} finally {
			agent.release();
		}
	} finally {
		access.release();
	}
}

/** Separate from dispatch: neither session checks nor large directory removals block the queue. */
function serveCleanup(host: FacetHost<PiRoamPrincipal>) {
	contribute(host, sdlcPlugin.id("scratch-cleanup"), (self) => {
		self.onLive(async (ctx) => {
			for (;;) {
				try {
					await sleep(10 * 60_000, ctx);
					const things = await ctx.get(Things, {});
					const workspace = await things.pi({}, ctx).finally(() => things.release());
					const result = await sweepRuns({
						signal: ctx.abortSignal,
						idle: async (pipeline, id, checkout) => {
							const session = id as SessionId;
							const ref = await ctx.get(PipelineKind.contract, { workspace, thing: pipeline as PipelineId });
							try {
								const snapshot = ref.snapshot?.value;
								if (
									!snapshot ||
									snapshot.items.some(
										(i) =>
											(i.status === "reviewing" && i.session === session) ||
											i.actions.some((a) => a.session === session && a.status === "running"),
									)
								)
									return false;
								return await sessionQuiet(session, ctx, checkout);
							} finally {
								ref.release();
							}
						},
					});
					if (result.errors)
						reportError(
							"sdlc: scratch cleanup deferred",
							new Error(`${result.errors} run(s) could not be verified or cleaned`),
							ctx,
						);
				} catch (error) {
					if (ctx.abortSignal?.aborted) return;
					reportError("sdlc: scratch cleanup failed", error, ctx);
				}
			}
		});
	});
}

/** The background pass: checks GitHub on each pipeline's rhythm and keeps its review queue moving. */
function serveScheduler(host: FacetHost<PiRoamPrincipal>, deps: SdlcDeps): void {
	contribute(host, sdlcPlugin.id("scheduler"), (self) => {
		self.onLive(async (ctx) => {
			for (;;) {
				if (!agentsSeeded) {
					try {
						await ensureDefaultAgents(ctx);
						agentsSeeded = true;
					} catch (error) {
						if (ctx.abortSignal?.aborted !== true) reportError("sdlc: could not seed the agents", error, ctx);
					}
				}
				try {
					await schedulerPass(ctx, deps);
				} catch (error) {
					if (ctx.abortSignal?.aborted !== true) reportError("sdlc: the scheduler pass failed", error, ctx);
				}
				try {
					await sleep(SCHEDULER_TICK_MS, ctx);
				} catch {
					return;
				}
			}
		});
	});
}

/** One pass of the scheduler over every pipeline in Pi (exported for a test). */
export async function schedulerPass(ctx: Ctx<PiRoamPrincipal>, deps: SdlcDeps): Promise<void> {
	const things = await ctx.get(Things, {});
	const pi = await things.pi({}, ctx);
	const list = await ctx.get(ThingsList, { workspace: pi, kind: PipelineKind.name, from: "" });
	const watched = await list.list.watch(ctx);
	const rows = watched.value.rows.filter((row) => row.kind === PipelineKind.name);
	await watched.stop();
	const now = deps.github.now();
	for (const row of rows) {
		try {
			const ref = await ctx.get(PipelineKind.contract, { workspace: pi, thing: row.thing });
			const snapshot = ref.snapshot?.value;
			if (snapshot === undefined) continue;
			const due =
				snapshot.lastAttemptAt === 0 || now - snapshot.lastAttemptAt >= snapshot.settings.intervalMinutes * 60_000;
			if (due && ref.refresh !== undefined) await ref.refresh(ctx);
			let current = ref.snapshot?.value;
			if (current === undefined) continue;
			for (const item of current.items) {
				if (item.status !== "reviewing") continue;
				const startedAt = item.reviewStartedAt ?? 0;
				if (now - startedAt > REVIEW_TIMEOUT_MS && ref.fail !== undefined) {
					await ref.fail(
						{ item: item.id, error: "The review session did not report back within 45 minutes." },
						ctx,
					);
				}
			}
			current = ref.snapshot?.value ?? current;
			const active = activeCycle(current);
			if ((active && now - active.startedAt >= CYCLE_TIMEOUT) || dueCycle(current, now)) {
				try {
					await ref.tickCycles?.({}, ctx);
				} catch (error) {
					if (!ctx.abortSignal?.aborted) reportError("sdlc: cycle scheduler failed", error, ctx);
				}
				current = ref.snapshot?.value ?? current;
			}
			const slots = reviewSlots(current);
			const queued = slots ? reviewQueue(current.items, current.settings).slice(0, slots) : [];
			for (const item of queued) {
				try {
					if (ref.review !== undefined) await ref.review({ item: item.id }, ctx);
				} catch (error) {
					// The claim owner records its own dispatch failure. Never fail a competing manual start.
					if (ctx.abortSignal?.aborted !== true) reportError("sdlc: could not start a review", error, ctx);
				}
			}
			// Do-er actions: time out stuck ones, then start the next queued one per item, oldest queue first, a
			// couple at a time. Later actions of an item wait in its own list until the earlier one finishes.
			const afterActions = ref.snapshot?.value ?? current;
			if (afterActions.items.some((item) => item.actions.some((action) => expired(action, now))))
				await ref.expireActions?.({}, ctx);
			const ready = ref.snapshot?.value ?? afterActions;
			for (const item of nextActionItems(ready.items, ready.settings)) {
				try {
					await ref.startAction?.({ item: item.id }, ctx);
				} catch (error) {
					if (ctx.abortSignal?.aborted !== true) reportError("sdlc: could not start an action", error, ctx);
				}
			}
		} catch (error) {
			if (ctx.abortSignal?.aborted !== true) reportError("sdlc: a pipeline's scheduler pass failed", error, ctx);
		}
	}
}

export default sdlcFacet(SDLC_DEPS);

/** An explicit Fix & verify request pays for one review only when GitHub confirms the reported push. */
export function handoffFix(
	item: WorkItem,
	remote: { headSha: string; baseSha: string },
	settings: PipelineSettings,
	now: number,
) {
	const updated = { ...item, ...remote, stale: remote.headSha !== item.reviewedSha };
	const fix = item.actions.find((a) => a.kind === "fix" && a.status === "done");
	if (
		!fix?.verifyAfterFix ||
		fixTarget(updated) !== "verify" ||
		pendingSteps(updated) ||
		updated.actions.some(stalled) ||
		policyBlock(settings, item.repo, "review")
	)
		return updated;
	return asQueued(updated, now, true);
}

/** Advance only an already authorized chain, and only if the same report and attempt are still live. */
export function applyReceipts(snapshot: PipelineSnapshot, receipts: Receipt[], fresh = true): PipelineSnapshot {
	if (!receipts.length) return snapshot;
	return {
		...snapshot,
		items: snapshot.items.map((item) => {
			const receipt = receipts.find((r) => r.item === item.id);
			if (!receipt) return item;
			const done = reconcileReceipt(item, receipt, snapshot.login);
			if (!done) return item;
			if (
				pendingSteps(item) &&
				(!fresh ||
					snapshot.error ||
					item.stale ||
					item.replyFrom ||
					item.headSha !== done.headSha ||
					item.baseSha !== done.baseSha)
			)
				return item;
			const history = item.actionHistory ?? [];
			if (
				!history.some(
					(a) =>
						a.kind === "publish" && a.attemptId === done.attemptId && a.session === done.session && stalled(a),
				)
			)
				return item;
			return {
				...replaceStep(item, done),
				actionHistory: history.map((a) => (a.kind === "publish" && a.attemptId === done.attemptId ? done : a)),
			};
		}),
	};
}
