// The SDLC pipeline on a session's worker: its kind's tools for the agents. Making a pipeline, refreshing GitHub,
// starting a review or triage (and recording its report), queuing unreviewed items, ignoring or restoring an item,
// changing settings, and starting work on an issue.

import {
	agentTool,
	arr,
	bool,
	type Ctx,
	defineFacet,
	int,
	invalid,
	obj,
	opt,
	type PiRoamPrincipal,
	type Reference,
	SessionId,
	str,
	Workspace,
	WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	getThingWith,
	MAKER_NOTE,
	makeAsAgents,
	type SessionObjects,
	thingTools,
	WORKSPACE_FROM,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { type Budget, thingMention } from "@earendil-works/pi-roam/v1/worker/mentions";
import {
	ActionKind,
	ActionReport,
	AgentId,
	AgentKind,
	PipelineId,
	PipelineKind,
	PipelineSettings,
	policyFields,
	ReviewDraft,
	WorkItem,
} from "./contract.ts";

import { CycleArea, CycleRun, CycleSchedule, completion, cycleConfig, cycleKey } from "./cycles.ts";
export default defineFacet((_host, self) => {
	thingTools(self, PipelineKind, {
		description:
			"SDLC pipelines: the incoming pull requests and issues of a GitHub scope, their review/triage state and reports, and the ways to refresh, review, triage, ignore and start work on them.",
		tools: ({ here }) => [
			make(here),
			inspect(),
			...cycleTools(),
			refresh(),
			review(),
			reviewAll(),
			queue(),
			startWork(),
			ignore(),
			ignoreMany(),
			configure(),
			recordReview(),
			context(),
			queueAction(),
			queueActions(),
			cancelAction(),
			recordAction(),
			heartbeatAction(),
		],
	});
	thingTools(self, AgentKind, {
		description:
			"SDLC specialist agents: named experts with charters and special skills (security, performance, accessibility, UI/UX, correctness, maintainability, product fit, feasibility, effort, lead). @ mention one in a message to pull it in, or start a session with it.",
		tools: () => [agentStartSession(), agentModel()],
	});
	thingMention(self, AgentKind, { expand: agentMention });
});

/** Where a pipeline's id comes from, as the tools' descriptions say it. */
const PIPELINE_FROM = `\`pipeline\` from ${agentTool(Workspace.name, "things")} or a make's answer`;
const ITEM_FROM = "`item`: an item's `id` from the pipeline's snapshot (`owner/repo#123`)";

/** paul__sdlc__pipeline__make: a pipeline in the session, or in `workspace`. */
function make(here: SessionObjects["here"]) {
	return defineTool({
		name: "make",
		description: `Makes an SDLC pipeline in your session, or in a place (${WORKSPACE_FROM}). It starts empty; then call refresh to read GitHub. Answers \`{ pipeline }\`. ${MAKER_NOTE}`,
		parameters: obj({
			workspace: opt(WorkspaceId),
			name: str({ min: 1, max: 200 }),
			scope: opt(str({ max: 400 })),
			autoReview: opt(bool()),
			autoReviewBots: opt(bool()),
			intervalMinutes: opt(int({ min: 1, max: 1_440 })),
			...policyFields,
		}),
		structuredOutputSchema: obj({ pipeline: PipelineId }),
		execute: async ({ workspace, name, ...input }, _api, context) =>
			answered({
				pipeline: await chord(async (ctx) => {
					return makeAsAgents(here, workspace, PipelineKind, { name, input }, ctx);
				}, context),
			}),
	});
}

/** paul__sdlc__pipeline__inspect: reads a pipeline's snapshot, filtered. */
function inspect() {
	return defineTool({
		name: "inspect",
		subject: ({ pipeline, item, status, type, limit }) => ({
			pipeline,
			...(item === undefined ? {} : { item }),
			...(status === undefined ? {} : { status }),
			...(type === undefined ? {} : { type }),
			limit: limit ?? 50,
		}),
		description: `Reads a pipeline's snapshot (${PIPELINE_FROM}): its items, optionally one \`item\` (its id), one \`status\` (backlog, new, reviewing, reviewed, working, ignored, failed) or one \`type\` (pr, issue), at most \`limit\` (50 by default). Answers \`{ total, settings, counts, fetchedAt, lastAttemptAt, login, error, items }\`: each item's id, type, title, state, verdict and session when it has one.`,
		parameters: obj({
			pipeline: PipelineId,
			item: opt(str({ min: 1, max: 512 })),
			status: opt(str({ max: 20 })),
			type: opt(str({ max: 20 })),
			limit: opt(int({ min: 1, max: 100 })),
		}),
		structuredOutputSchema: obj({
			total: int(),
			settings: PipelineSettings,
			counts: arr(obj({ status: str(), count: int() })),
			fetchedAt: int(),
			lastAttemptAt: int(),
			login: str(),
			error: str(),
			items: arr(
				obj({
					id: str(),
					type: str(),
					title: str(),
					status: str(),
					verdict: opt(str()),
					fit: opt(str()),
					effort: opt(str()),
					session: opt(SessionId),
					stale: opt(bool()),
					error: opt(str()),
					actions: arr(
						obj({
							kind: str(),
							status: str(),
							session: opt(SessionId),
							summary: opt(str()),
							url: opt(str()),
						}),
					),
				}),
			),
		}),
		execute: async ({ pipeline, item, status, type, limit }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const held = await getThingWith(PipelineKind, pipeline, "read", ctx);
					const snapshot = held.snapshot.value;
					const countMap = new Map<string, number>();
					for (const each of snapshot.items) countMap.set(each.status, (countMap.get(each.status) ?? 0) + 1);
					const counts = [...countMap].map(([status, count]) => ({ status, count }));
					const filtered = snapshot.items.filter(
						(each) =>
							(item === undefined || each.id === item) &&
							(status === undefined || each.status === status) &&
							(type === undefined || each.type === type),
					);
					return {
						total: snapshot.items.length,
						settings: snapshot.settings,
						counts,
						fetchedAt: snapshot.fetchedAt,
						lastAttemptAt: snapshot.lastAttemptAt,
						login: snapshot.login,
						error: snapshot.error,
						items: filtered.slice(0, limit ?? 50).map((each) => {
							const row: {
								id: string;
								type: string;
								title: string;
								status: string;
								verdict?: string;
								fit?: string;
								effort?: string;
								session?: SessionId;
								stale?: boolean;
								error?: string;
								actions: {
									kind: string;
									status: string;
									session?: SessionId;
									summary?: string;
									url?: string;
								}[];
							} = {
								id: each.id,
								type: each.type,
								title: each.title,
								status: each.status,
								actions: (each.actions ?? []).map((action) => {
									const rowAction: {
										kind: string;
										status: string;
										session?: SessionId;
										summary?: string;
										url?: string;
									} = { kind: action.kind, status: action.status };
									if (action.session !== undefined) rowAction.session = action.session;
									if (action.summary !== undefined) rowAction.summary = action.summary;
									if (action.url !== undefined) rowAction.url = action.url;
									return rowAction;
								}),
							};
							if (each.review?.verdict !== undefined) row.verdict = each.review.verdict;
							if (each.review?.fit !== undefined) row.fit = each.review.fit;
							if (each.review?.effort !== undefined) row.effort = each.review.effort;
							if (each.session !== undefined) row.session = each.session;
							if (each.stale === true) row.stale = true;
							if (each.error !== undefined) row.error = each.error;
							return row;
						}),
					};
				}, context),
			),
	});
}

/** paul__sdlc__pipeline__refresh: reads GitHub again for a pipeline. */
function refresh() {
	return defineTool({
		name: "refresh",
		subject: ({ pipeline }) => ({ pipeline }),
		description: `Reads GitHub again for a pipeline (${PIPELINE_FROM}): the open pull requests and issues in its scope. The first read records the existing open items as the backlog; later new items are queued when automatic review is on. Answers \`{ total, added, queued, error }\`.`,
		parameters: obj({ pipeline: PipelineId }),
		structuredOutputSchema: obj({ total: int(), added: int(), queued: int(), error: str() }),
		execute: async ({ pipeline }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const { total, added, queued, error } = await (
						await getThingWith(PipelineKind, pipeline, "write", ctx)
					).refresh(ctx);
					return { total, added, queued, error };
				}, context),
			),
	});
}

/** paul__sdlc__pipeline__review: starts a review of a pull request or a triage of an issue. */
function review() {
	return defineTool({
		name: "review",
		description: `Starts a review (for a pull request) or a triage (for an issue) of an item (${ITEM_FROM}) in a reviewer session of its own: the lead agent coordinates security, performance, accessibility, UI/UX, correctness and other specialists, records the report on the pipeline, and answers the person. The item becomes Reviewing. Answers \`{ session, folder }\`. With \`force\` left out, an item already being reviewed answers its existing session.`,
		parameters: obj({ pipeline: PipelineId, item: str({ min: 1, max: 512 }), force: opt(bool()) }),
		structuredOutputSchema: obj({ session: SessionId, folder: str() }),
		execute: async ({ pipeline, item, force }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const answer = await (await getThingWith(PipelineKind, pipeline, "write", ctx)).review(
						{ item, ...(force === undefined ? {} : { force }) },
						ctx,
					);
					return { session: answer.session, folder: answer.folder };
				}, context),
			),
	});
}

/** paul__sdlc__pipeline__review_all: queues every unreviewed item for review. */
function reviewAll() {
	return defineTool({
		name: "review-all",
		description: `Queues for review every item of a pipeline (${PIPELINE_FROM}) that is not already reviewing or ignored, optionally only \`pr\` or only \`issue\`: the backlog, reviewed and failed items become Queued for review, and the scheduler starts them a few at a time. Answers \`{ queued }\`.`,
		parameters: obj({ pipeline: PipelineId, type: opt(str({ max: 20 })) }),
		structuredOutputSchema: obj({ queued: int() }),
		execute: async ({ pipeline, type }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const which = type === "pr" || type === "issue" ? type : "all";
					return (await getThingWith(PipelineKind, pipeline, "write", ctx)).reviewAll({ type: which }, ctx);
				}, context),
			),
	});
}

/** paul__sdlc__pipeline__queue: queues just the selected items for review. */
function queue() {
	return defineTool({
		name: "queue",
		description: `Queues just the selected items for review on a pipeline (${PIPELINE_FROM}): each item that is not already reviewing becomes Queued, clearing any ignored state, error and previous session. Explicit requests run before automatic intake, even when automatic review is off. Zero review capacity pauses both. Answers \`{ queued }\`.`,
		parameters: obj({
			pipeline: PipelineId,
			items: arr(str({ min: 1, max: 512 }), { min: 1, max: 500 }),
		}),
		structuredOutputSchema: obj({ queued: int() }),
		execute: async ({ pipeline, items }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					return (await getThingWith(PipelineKind, pipeline, "write", ctx)).queue({ items }, ctx);
				}, context),
			),
	});
}

/** paul__sdlc__pipeline__start_work: starts a session working on an issue. */
function startWork() {
	return defineTool({
		name: "start-work",
		description: `Starts work on issue \`item\` (${ITEM_FROM}) of a pipeline (${PIPELINE_FROM}): makes a working session in Pi, in the repository's local clone when one is found (else a scratch folder), sends it the issue and its triage report when there is one, and marks the item Working. Answers \`{ session, folder }\`.`,
		parameters: obj({ pipeline: PipelineId, item: str({ min: 1, max: 512 }) }),
		structuredOutputSchema: obj({ session: SessionId, folder: str() }),
		execute: async ({ pipeline, item }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const answer = await (await getThingWith(PipelineKind, pipeline, "write", ctx)).startWork({ item }, ctx);
					return { session: answer.session, folder: answer.folder };
				}, context),
			),
	});
}

/** paul__sdlc__pipeline__ignore: ignores an item so automatic review leaves it alone, or restores it. */
function ignore() {
	return defineTool({
		name: "ignore",
		description: `Ignores \`item\` (${ITEM_FROM}) of a pipeline (${PIPELINE_FROM}) so automatic review leaves it alone (\`ignored: true\`), or restores it (\`ignored: false\`): a reviewed item goes back to Reviewed, another to the backlog. Answers \`{}\`.`,
		parameters: obj({ pipeline: PipelineId, item: str({ min: 1, max: 512 }), ignored: bool() }),
		structuredOutputSchema: obj({}),
		execute: async ({ pipeline, item, ignored }, _api, context) => {
			await chord(async (ctx) => {
				await (await getThingWith(PipelineKind, pipeline, "write", ctx)).ignore({ item, ignored }, ctx);
			}, context);
			return answered({});
		},
	});
}

/** paul__sdlc__pipeline__ignore_many: ignores or restores several items at once. */
function ignoreMany() {
	return defineTool({
		name: "ignore-many",
		description: `Ignores several items of a pipeline (${PIPELINE_FROM}) at once (\`ignored: true\`), or restores them (\`ignored: false\`): each item is named by its id (${ITEM_FROM}). Answers \`{ count }\`: how many listed items changed.`,
		parameters: obj({
			pipeline: PipelineId,
			items: arr(str({ min: 1, max: 512 }), { min: 1, max: 500 }),
			ignored: bool(),
		}),
		structuredOutputSchema: obj({ count: int() }),
		execute: async ({ pipeline, items, ignored }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					return (await getThingWith(PipelineKind, pipeline, "write", ctx)).ignoreMany({ items, ignored }, ctx);
				}, context),
			),
	});
}

/** paul__sdlc__pipeline__configure: changes a pipeline's settings. */
function configure() {
	return defineTool({
		name: "configure",
		description: `Changes a pipeline's settings (${PIPELINE_FROM}); the fields left out stay. \`scope\` is the GitHub search qualifier watched (empty: every repository of the signed-in account; \`@me\` is replaced by the login). maxReviews (0–6, default 3) and maxActions (0–4, default 2) limit concurrent starts; zero pauses starts. repoPolicies replaces the whole list of owner/repo deny rules; inspect settings first. Answers the settings as set.`,
		parameters: obj({
			pipeline: PipelineId,
			scope: opt(str({ max: 400 })),
			autoReview: opt(bool()),
			autoReviewBots: opt(bool()),
			intervalMinutes: opt(int({ min: 1, max: 1_440 })),
			...policyFields,
		}),
		structuredOutputSchema: PipelineSettings,
		execute: async ({ pipeline, ...change }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					return (await getThingWith(PipelineKind, pipeline, "write", ctx)).configure(change, ctx);
				}, context),
			),
	});
}

/** paul__sdlc__pipeline__record_review: saves a review or triage report for an item. */
function recordReview() {
	return defineTool({
		name: "record-review",
		description: `Records a completed review (pull request) or triage (issue) report for \`item\` (${ITEM_FROM}) on a pipeline (${PIPELINE_FROM}); the item becomes Reviewed. Call this once, at the end of a review. The report's \`verdict\` is one of: approve, approve-with-comments, request-changes (for a pull request); fix, consider, needs-info, decline (for an issue). \`fit\` is strong, ok, weak or no. \`effort\` is small, medium, large or unknown. A finding's \`reviewer\` is one of: security, performance, accessibility, ui-ux, correctness, maintainability, product-fit, feasibility, effort, lead; its \`severity\` is blocker, high, medium, low or note. Keep findings to at most 60 and reviewers to at most 12. Answers \`{}\`.`,
		parameters: obj({ pipeline: PipelineId, item: str({ min: 1, max: 512 }), report: ReviewDraft }),
		structuredOutputSchema: obj({}),
		execute: async ({ pipeline, item, report }, _api, context) => {
			await chord(async (ctx) => {
				await (await getThingWith(PipelineKind, pipeline, "write", ctx)).recordReview({ item, report }, ctx);
			}, context);
			return answered({});
		},
	});
}

/** Set or clear the agent’s model override. */
function agentModel() {
	return defineTool({
		name: "set-model",
		description:
			"Set this SDLC agent’s provider, model and thinking for future sessions (Editor). Use an offered model. Omit model to clear the override and inherit defaults. The seeded agents apply across pipelines.",
		parameters: obj({ agent: AgentId, model: opt(ModelChoice) }),
		structuredOutputSchema: obj({}),
		execute: async ({ agent, model }, _api, context) =>
			answered(
				await chord(
					async (ctx) =>
						(await getThingWith(AgentKind, agent, "configure", ctx)).setModel(model ? { model } : {}, ctx),
					context,
				),
			),
	});
}

function agentStartSession() {
	return defineTool({
		name: "start-session",
		description: `Starts a new session with an SDLC specialist agent (\`agent\` from ${agentTool(Workspace.name, "things")}({ kind: "paul__sdlc__agent" }) or the agent's mention), under SDLC › Agents › the agent's name, and sends it its charter and skills. \`folder\` is where it works (left out: the agent's project folder); \`name\` names the session (left out: the agent's title). Answers \`{ session, folder }\`.`,
		parameters: obj({
			agent: AgentId,
			folder: opt(str({ max: 2_000 })),
			name: opt(str({ max: 200 })),
		}),
		structuredOutputSchema: obj({ session: SessionId, folder: str() }),
		execute: async ({ agent, folder, name }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const answer = await (await getThingWith(AgentKind, agent, "write", ctx)).startSession(
						{ ...(folder === undefined ? {} : { folder }), ...(name === undefined ? {} : { name }) },
						ctx,
					);
					return { session: answer.session, folder: answer.folder };
				}, context),
			),
	});
}

/** A mentioned SDLC agent as the model reads it: who it is, its charter, its skills and how to pull it in. */
async function agentMention(agent: Reference<typeof AgentKind.contract>, budget: Budget, _ctx: Ctx<PiRoamPrincipal>) {
	const read = withTicks(agent, "read");
	if (read === undefined) return { kind: "unavailable" } as const;
	const profile = read.profile.value;
	const skills = profile.skills
		.map((skill) => {
			const checks = skill.checklist.map((item) => `    - ${item}`).join("\n");
			return `  - ${skill.name}: ${skill.description}${checks === "" ? "" : `\n${checks}`}`;
		})
		.join("\n");
	const text = [
		`You have pulled in the SDLC specialist agent "${profile.title}" (role: ${profile.role}).`,
		`Tagline: ${profile.tagline}`,
		`Charter: ${profile.charter}`,
		"Special skills:",
		skills === "" ? "  (none configured)" : skills,
		`How it reports: ${profile.output}`,
		"How to use it: apply these skills yourself, or bring the agent in as a subagent with pi__subagents__tools__spawn (name it, give it this charter and your question, and read its answer). To start a dedicated session with this agent, call tools.paul__sdlc__agent__start_session with this mention's thing id as `agent` (and optionally `folder` or `name`).",
		"Do not claim the agent worked unless you actually used it and have its result. It should not edit files unless the person asked.",
	].join("\n");
	const bytes = new TextEncoder().encode(text).length;
	if (bytes > budget.bytes) {
		// Keep the head; the mention wrapper says what was cut.
		return {
			kind: "expanded",
			content: [{ type: "text" as const, text: text.slice(0, Math.max(0, budget.bytes - 80)) }],
			cut: "the agent's profile is long",
		} as const;
	}
	return { kind: "expanded", content: [{ type: "text" as const, text }] } as const;
}

/** paul__sdlc__pipeline__context: the full context of one item for any agent. */
function context() {
	return defineTool({
		name: "context",
		description: `Reads an item's full SDLC context (${PIPELINE_FROM}; ${ITEM_FROM}): its state, its review or triage report (verdict, summary, fit, effort, plan, findings, reviewer notes), its queued next action and result, and its session. Any agent can use this to know whether to make more changes, land it, or start work. Answers \`{ pipeline, item }\`.`,
		parameters: obj({ pipeline: PipelineId, item: str({ min: 1, max: 512 }) }),
		structuredOutputSchema: obj({ pipeline: PipelineId, item: WorkItem }),
		execute: async ({ pipeline, item }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const held = await getThingWith(PipelineKind, pipeline, "read", ctx);
					const found = held.snapshot.value.items.find((each) => each.id === item);
					if (found === undefined) {
						throw invalid("args", "sdlc: this pipeline does not list that item: refresh it first");
					}
					return { pipeline, item: found };
				}, context),
			),
	});
}

/** paul__sdlc__pipeline__queue_action: queues the next action for an item. */
function queueAction() {
	return defineTool({
		name: "queue-action",
		description: `Queues the next action for an item (${PIPELINE_FROM}; ${ITEM_FROM}): \`publish\` posts its report on the GitHub issue/PR, \`work\` starts a do-er fixing the issue, \`fix\` has a do-er address a PR's review findings, and \`land\` has a landing engineer verify and land the PR. The scheduler starts do-er sessions a couple at a time. Answers \`{}\`.`,
		parameters: obj({ pipeline: PipelineId, item: str({ min: 1, max: 512 }), action: ActionKind }),
		structuredOutputSchema: obj({}),
		execute: async ({ pipeline, item, action }, _api, context) => {
			await chord(async (ctx) => {
				await (await getThingWith(PipelineKind, pipeline, "write", ctx)).queueAction({ item, action }, ctx);
			}, context);
			return answered({});
		},
	});
}

/** paul__sdlc__pipeline__queue_actions: queues several next actions for an item in workflow order. */
function queueActions() {
	return defineTool({
		name: "queue-actions",
		description: `Queues several next actions for an item (${PIPELINE_FROM}; ${ITEM_FROM}) at once, in workflow order (publish before fix before land); later steps wait for the ones before them. Answers \`{ queued }\`.`,
		parameters: obj({
			pipeline: PipelineId,
			item: str({ min: 1, max: 512 }),
			actions: arr(ActionKind, { min: 1, max: 4 }),
		}),
		structuredOutputSchema: obj({ queued: int() }),
		execute: async ({ pipeline, item, actions }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					return (await getThingWith(PipelineKind, pipeline, "write", ctx)).queueActions({ item, actions }, ctx);
				}, context),
			),
	});
}

/** paul__sdlc__pipeline__cancel_action: cancels a queued next action. */
function cancelAction() {
	return defineTool({
		name: "cancel-action",
		description: `Cancels a queued or waiting next action of an item (${PIPELINE_FROM}; ${ITEM_FROM}) that has not started yet. \`action\` names which; left out, cancels every queued or waiting action. Answers \`{}\`; refused while the named action is running or when none matches.`,
		parameters: obj({ pipeline: PipelineId, item: str({ min: 1, max: 512 }), action: opt(ActionKind) }),
		structuredOutputSchema: obj({}),
		execute: async ({ pipeline, item, action }, _api, context) => {
			await chord(async (ctx) => {
				await (await getThingWith(PipelineKind, pipeline, "write", ctx)).cancelAction(
					{ item, ...(action === undefined ? {} : { action }) },
					ctx,
				);
			}, context);
			return answered({});
		},
	});
}

/** paul__sdlc__pipeline__record_action: records the outcome of a do-er action. */
function recordAction() {
	return defineTool({
		name: "record-action",
		description: `Records the outcome of the running next action \`action\` for an item (${PIPELINE_FROM}; ${ITEM_FROM}). \`report.outcome\` is \`done\`, \`blocked\` or \`failed\`; \`report.summary\` says what the do-er did or exactly what blocks it; \`report.url\` is the comment, PR or merge link when there is one. For a pushed fix include report.pushedSha (full 40-character commit ID verified on GitHub). For a stop include report.reason and describe the prerequisite. Supply the attemptId from the task (required on all new attempts). Call this once when the action finishes. Answers \`{}\`.`,
		parameters: obj({
			pipeline: PipelineId,
			item: str({ min: 1, max: 512 }),
			action: ActionKind,
			attemptId: opt(str({ min: 1, max: 128 })),
			report: ActionReport,
		}),
		structuredOutputSchema: obj({}),
		execute: async ({ pipeline, item, action, attemptId, report }, _api, context) => {
			await chord(async (ctx) => {
				await (await getThingWith(PipelineKind, pipeline, "write", ctx)).recordAction(
					{ item, action, ...(attemptId ? { attemptId } : {}), report },
					ctx,
				);
			}, context);
			return answered({});
		},
	});
}

function heartbeatAction() {
	return defineTool({
		name: "heartbeat-action",
		description:
			"Renew the 60-minute inactivity lease of your running action. Use the attemptId from the task. Stop if refused.",
		parameters: obj({
			pipeline: PipelineId,
			item: str({ min: 1, max: 512 }),
			action: ActionKind,
			attemptId: str({ min: 1, max: 128 }),
		}),
		structuredOutputSchema: obj({}),
		execute: async ({ pipeline, ...args }, _api, context) =>
			answered(
				await chord(
					async (ctx) => (await getThingWith(PipelineKind, pipeline, "write", ctx)).heartbeatAction(args, ctx),
					context,
				),
			),
	});
}

function cycleTools() {
	return [
		defineTool({
			name: "inspect-cycles",
			description: `Reads proactive schedules and recent reports (${PIPELINE_FROM}), newest first. Filter by repo, area or runId; limit defaults to 3.`,
			parameters: obj({
				pipeline: PipelineId,
				repo: opt(str({ max: 160 })),
				area: opt(CycleArea),
				runId: opt(str({ max: 128 })),
				limit: opt(int({ min: 1, max: 10 })),
			}),
			structuredOutputSchema: obj({ schedules: arr(CycleSchedule), runs: arr(CycleRun) }),
			execute: async ({ pipeline, repo, area, runId, limit }, _api, context) =>
				answered(
					await chord(async (ctx) => {
						const snapshot = (await getThingWith(PipelineKind, pipeline, "read", ctx)).snapshot.value;
						const match = (x: CycleSchedule | CycleRun) =>
							(!repo || x.repo.toLowerCase() === repo.toLowerCase()) && (!area || x.area === area);
						return {
							schedules: (snapshot.cycleSchedules ?? []).filter(match),
							runs: (snapshot.cycleRuns ?? [])
								.filter((r) => match(r) && (!runId || r.id === runId))
								.slice(0, limit ?? 3),
						};
					}, context),
				),
		}),
		defineTool({
			name: "schedule-cycle",
			description: `At an editor's explicit request, stage a disabled proactive schedule or pause an existing one (${PIPELINE_FROM}). A person must enable in the dashboard.`,
			parameters: obj({ pipeline: PipelineId, ...cycleKey, intervalHours: cycleConfig.intervalHours }),
			structuredOutputSchema: obj({}),
			execute: async ({ pipeline, ...config }, _api, context) =>
				answered(
					await chord(
						async (ctx) =>
							(await getThingWith(PipelineKind, pipeline, "cycles", ctx)).setCycle(
								{ ...config, enabled: false },
								ctx,
							),
						context,
					),
				),
		}),
		defineTool({
			name: "record-cycle",
			description: `Submit a proactive specialist report, only from its active assigned session (${PIPELINE_FROM}). Include missing evidence and no secrets.`,
			parameters: obj({ pipeline: PipelineId, ...completion }),
			structuredOutputSchema: obj({}),
			execute: async ({ pipeline, ...args }, _api, context) =>
				answered(
					await chord(
						async (ctx) => (await getThingWith(PipelineKind, pipeline, "write", ctx)).recordCycle(args, ctx),
						context,
					),
				),
		}),
	];
}
