// The SDLC pipeline kind (`paul.sdlc.pipeline`): the incoming issues and pull requests of an organization (or any
// GitHub scope), each with its review/triage state and report. Read sees the snapshot; Write refreshes, starts
// reviews and work, records reports and changes settings. An Editor of a place may make one there. Data only: every
// facet imports it.

import {
	arr,
	bool,
	EpochMs,
	editor,
	type IdOf,
	int,
	method,
	NO_TIME,
	obj,
	oneOf,
	opt,
	participant,
	SessionId,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { completion, cycleConfig, cycleFields, cycleKey, resolution } from "./cycles.ts";
import { messages } from "./messages.ts";
import { sdlcPlugin } from "./plugin.ts";

/** A pipeline's one view (`paul.sdlc.pipeline`). */
export const PipelineView = sdlcPlugin.view("pipeline");

/** The SDLC dashboard app: the Home tile opens it, and it embeds every pipeline's board. */
export const DashboardApp = sdlcPlugin.app("dashboard");

/** Whether an item is a pull request or an issue. */
export const ItemType = oneOf("pr", "issue");
export type ItemType = Static<typeof ItemType>;

/** Where an item is in the pipeline: seen but not queued, queued for review, a reviewer is working on it, reviewed,
 * work has started, ignored, or the last review failed. */
export const ItemStatus = oneOf("backlog", "new", "reviewing", "reviewed", "working", "ignored", "failed");
export type ItemStatus = Static<typeof ItemStatus>;

/** How serious a review finding is. */
export const Severity = oneOf("blocker", "high", "medium", "low", "note");
export type Severity = Static<typeof Severity>;

/** What a review concluded: for a pull request, approve / approve with comments / request changes; for an issue,
 * whether to fix it, consider it, ask for more information or decline it. */
export const Verdict = oneOf(
	"approve",
	"approve-with-comments",
	"request-changes",
	"fix",
	"consider",
	"needs-info",
	"decline",
);
export type Verdict = Static<typeof Verdict>;

/** How well an issue fits the project: strong, ok, weak or no fit. */
export const Fit = oneOf("strong", "ok", "weak", "no");
export type Fit = Static<typeof Fit>;

/** How big a change an issue looks: small, medium, large or unknown. */
export const Effort = oneOf("small", "medium", "large", "unknown");
export type Effort = Static<typeof Effort>;

/** A specialist reviewer's role, or `lead` for the coordinator's own summary. */
export const ReviewerRole = oneOf(
	"security",
	"performance",
	"accessibility",
	"ui-ux",
	"correctness",
	"maintainability",
	"product-fit",
	"feasibility",
	"effort",
	"lead",
	"implementation",
	"landing",
	"publisher",
);
export type ReviewerRole = Static<typeof ReviewerRole>;

/** One finding of a review: who found it, how serious it is, what is wrong, and what to do about it. */
export const ReviewFinding = obj({
	/** The specialist who raised it. */
	reviewer: ReviewerRole,
	/** How serious it is: blocker and high request changes; medium, low and note are comments. */
	severity: Severity,
	/** One line naming the problem. */
	title: str({ min: 1, max: 240 }),
	/** What is wrong, with evidence from the code or the work item. */
	detail: str({ max: 2_400 }),
	/** The file the finding is in, when there is one. */
	file: opt(str({ max: 500 })),
	/** The line in that file, when known. */
	line: opt(int({ min: 0, max: 1_000_000 })),
	/** A concrete fix or next step. */
	suggestion: opt(str({ max: 1_200 })),
});
export type ReviewFinding = Static<typeof ReviewFinding>;

/** One specialist reviewer's short conclusion. */
export const ReviewerNote = obj({
	/** The specialist's role. */
	role: ReviewerRole,
	/** The specialist's own verdict, in a word or two. */
	verdict: opt(str({ max: 120 })),
	/** What the specialist found, in a few sentences. */
	summary: str({ max: 2_000 }),
});
export type ReviewerNote = Static<typeof ReviewerNote>;

/** What a reviewer records to the pipeline (before the pipeline adds when it was recorded). */
export const ReviewDraft = obj({
	/** The overall conclusion. */
	verdict: Verdict,
	/** The lead reviewer's summary, in a few sentences. */
	summary: str({ min: 1, max: 5_000 }),
	/** How well an issue fits the project (issues only). */
	fit: opt(Fit),
	/** How big a change an issue looks (issues only). */
	effort: opt(Effort),
	/** The suggested plan for an issue, or later steps for a pull request. */
	plan: opt(str({ max: 5_000 })),
	/** The findings, most serious first. At most 60. */
	findings: arr(ReviewFinding, { max: 60 }),
	/** Each specialist's conclusion. At most 12. */
	reviewers: arr(ReviewerNote, { max: 12 }),
});
export type ReviewDraft = Static<typeof ReviewDraft>;

/** A stored review: the draft and when it was recorded. */
export const ReviewReport = obj({
	verdict: Verdict,
	summary: str({ min: 1, max: 5_000 }),
	fit: opt(Fit),
	effort: opt(Effort),
	plan: opt(str({ max: 5_000 })),
	findings: arr(ReviewFinding, { max: 60 }),
	reviewers: arr(ReviewerNote, { max: 12 }),
	/** When the review was recorded (ms since the epoch). */
	recordedAt: EpochMs,
});
export type ReviewReport = Static<typeof ReviewReport>;

/** A next action queued for an item: publishing its report to the tracker, starting the fix, fixing PR findings,
 * or landing the pull request. */
export const ActionKind = oneOf("publish", "work", "fix", "land");
export type ActionKind = Static<typeof ActionKind>;

/** Where a queued action is: waiting, an actor session is working on it, or it finished done, blocked or failed. */
export const ActionStatus = oneOf("waiting", "queued", "running", "done", "blocked", "failed");
export type ActionStatus = Static<typeof ActionStatus>;

/** What a queued action is and how it is going. */
const RecoveryReason = oneOf(
	"conflict",
	"scope",
	"superseded",
	"environment",
	"baseline",
	"verifier",
	"receipt",
	"permission",
	"other",
);
export const ActionState = obj({
	verifyAfterFix: opt(bool()),
	reason: opt(RecoveryReason),
	retryReason: opt(str({ max: 400 })),
	pushedSha: opt(str({ max: 40 })),
	baseSha: opt(str({ max: 64 })),
	planOnly: opt(bool()),
	/** Assigned atomically before creating a session. Absent on pre-v5 attempts. */
	attemptId: opt(str({ min: 1, max: 128 })),
	heartbeatAt: opt(EpochMs),
	headSha: opt(str({ max: 64 })),
	/** What the do-er agent should do. */
	kind: ActionKind,
	/** Where it is now. */
	status: ActionStatus,
	/** The session doing it, once one started. */
	session: opt(SessionId),
	/** When it was queued (ms since the epoch). */
	queuedAt: EpochMs,
	/** When its session started (ms since the epoch). */
	startedAt: opt(EpochMs),
	/** When it reported its outcome (ms since the epoch). */
	finishedAt: opt(EpochMs),
	/** What the do-er agent reported it did (or why it was blocked or failed). */
	summary: opt(str({ max: 4_000 })),
	/** A link the action produced, such as the posted comment, the PR or the merge. */
	url: opt(str({ max: 2_000 })),
	/** Why the action failed or was blocked. */
	error: opt(str({ max: 2_000 })),
});
export type ActionState = Static<typeof ActionState>;

/** What a do-er agent records when a queued action ends. */
export const ActionReport = obj({
	reason: opt(RecoveryReason),
	pushedSha: opt(str({ max: 40 })),
	/** Done, blocked on something, or failed. */
	outcome: oneOf("done", "blocked", "failed"),
	/** What it did, or what blocks it. */
	summary: str({ max: 4_000 }),
	/** A link it produced (comment, PR, merge), when there is one. */
	url: opt(str({ max: 2_000 })),
});
export type ActionReport = Static<typeof ActionReport>;

/** One incoming pull request or issue, and where it is in the pipeline. */
export const WorkItem = obj({
	headSha: opt(str({ max: 64 })),
	baseSha: opt(str({ max: 64 })),
	reviewedSha: opt(str({ max: 64 })),
	verificationSha: opt(str({ max: 40 })),
	reviewHeadSha: opt(str({ max: 64 })),
	workFolder: opt(str({ max: 2000 })),
	/** Last 50 terminal attempts, including results from earlier reviews. */
	actionHistory: opt(arr(ActionState, { max: 50 })),
	/** `owner/repo#123`. */
	id: str({ min: 1, max: 512 }),
	/** `owner/repo`. */
	repo: str({ min: 1, max: 512 }),
	number: int({ min: 1 }),
	type: ItemType,
	title: str({ max: 2_000 }),
	url: str({ max: 2_000 }),
	/** The author's GitHub login; empty when GitHub gives none. */
	author: str({ max: 256 }),
	/** Opened by a bot account. */
	bot: bool(),
	/** A draft pull request. */
	draft: opt(bool()),
	/** Labels on GitHub, at most 20. */
	labels: arr(str({ max: 120 }), { max: 20 }),
	/** When it was opened on GitHub (ms since the epoch). */
	createdAt: EpochMs,
	/** When GitHub last changed it (ms since the epoch). */
	updatedAt: EpochMs,
	/** When this pipeline first saw it (ms since the epoch). */
	firstSeenAt: EpochMs,
	/** Where it is in the pipeline. */
	status: ItemStatus,
	/** When the status last changed (ms since the epoch). */
	statusAt: EpochMs,
	/** Explicit review requests run even when automatic intake is off. */
	reviewRequestedAt: opt(EpochMs),
	/** Its review or triage report, once one was recorded. */
	review: opt(ReviewReport),
	/** The session reviewing it or working on it, when one was started. */
	session: opt(SessionId),
	/** When the current review started (ms since the epoch). */
	reviewStartedAt: opt(EpochMs),
	/** Why the last review failed, in words a person reads. */
	error: opt(str({ max: 2_000 })),
	/** GitHub changed it after its review was recorded. */
	stale: opt(bool()),
	/** Issue update last checked for discussion; never retain comment text. */
	discussionCheckedAt: opt(EpochMs),
	replyFrom: opt(str({ min: 1, max: 256 })),
	replyUrl: opt(str({ max: 2000 })),
	/** The next actions queued for this item, in the order they run, and how each is going. */
	actions: arr(ActionState, { max: 8 }),
});
export type WorkItem = Static<typeof WorkItem>;

/** A rule can only deny existing operations, never grant privileges or enable automation. */
export const RepoPolicy = obj({
	repo: str({ min: 3, max: 256 }),
	deny: arr(oneOf("review", "publish", "work", "fix", "land"), { min: 1, max: 5 }),
});
export type RepoPolicy = Static<typeof RepoPolicy>;
export const policyFields = {
	maxReviews: opt(int({ min: 0, max: 6 })),
	maxActions: opt(int({ min: 0, max: 4 })),
	repoPolicies: opt(arr(RepoPolicy, { max: 200 })),
};

/** How the pipeline watches GitHub and queues reviews. */
export const PipelineSettings = obj({
	...policyFields,
	/** The GitHub search qualifier for the repositories watched: e.g. `user:PaulKinlan`, `org:acme`, `repo:acme/app`.
	 * Empty watches every repository of the signed-in account. `@me` is replaced by the signed-in login. */
	scope: str({ max: 400 }),
	/** Queue newly seen non-bot items for review automatically. */
	autoReview: bool(),
	/** Also queue newly seen bot-authored items automatically. */
	autoReviewBots: bool(),
	/** How many minutes between checks of GitHub. */
	intervalMinutes: int({ min: 1, max: 1_440 }),
});
export type PipelineSettings = Static<typeof PipelineSettings>;

/** The pipeline's settings when none were chosen. */
export const DEFAULT_SETTINGS: PipelineSettings = {
	scope: "",
	autoReview: true,
	autoReviewBots: false,
	intervalMinutes: 15,
};

/** What a pipeline holds: the open items in its scope and when GitHub was last read. */
export const PipelineSnapshot = obj({
	autoPostRepos: opt(arr(str({ max: 160 }), { max: 200 })),
	...cycleFields,
	/** Attempts retained when an item leaves the GitHub search, newest 200. */
	retiredActions: opt(arr(obj({ item: str({ min: 1, max: 512 }), attempt: ActionState }), { max: 200 })),
	items: arr(WorkItem),
	/** When GitHub was last read successfully (ms since the epoch); 0 until the first read. */
	fetchedAt: EpochMs,
	/** When GitHub was last attempted (ms since the epoch); 0 until the first attempt. */
	lastAttemptAt: EpochMs,
	/** The signed-in GitHub login, when GitHub named it; empty until then. */
	login: str({ max: 256 }),
	/** Why the last read failed, in words a person reads; empty when it succeeded. */
	error: str({ max: 2_000 }),
	/** The pipeline's settings. */
	settings: PipelineSettings,
});
export type PipelineSnapshot = Static<typeof PipelineSnapshot>;

/** A pipeline before its first read. */
export const EMPTY_SNAPSHOT: PipelineSnapshot = {
	items: [],
	fetchedAt: NO_TIME,
	lastAttemptAt: NO_TIME,
	login: "",
	error: "",
	settings: DEFAULT_SETTINGS,
};

/** What a read made of the snapshot. */
export const RefreshAnswer = obj({
	total: int({ min: 0 }),
	added: int({ min: 0 }),
	queued: int({ min: 0 }),
	error: str({ max: 2_000 }),
});
export type RefreshAnswer = Static<typeof RefreshAnswer>;

/** What starting a review answers: the session doing the review, and where it works (empty when there is no local
 * clone and it works in a scratch folder). */
export const ReviewAnswer = obj({ session: SessionId, folder: str({ max: 2_000 }) });
export type ReviewAnswer = Static<typeof ReviewAnswer>;

/** What queuing items for review answers: how many were queued. */
export const ReviewAllAnswer = obj({ queued: int({ min: 0 }) });
export type ReviewAllAnswer = Static<typeof ReviewAllAnswer>;

/** What starting work on an issue answers: the session it started and the folder it works in. */
export const WorkOnAnswer = obj({ session: SessionId, folder: str({ max: 2_000 }) });
export type WorkOnAnswer = Static<typeof WorkOnAnswer>;

/** The role of an SDLC specialist agent: the review area it is an expert in. */
export const AgentRole = oneOf(
	"security",
	"performance",
	"accessibility",
	"ui-ux",
	"correctness",
	"maintainability",
	"product-fit",
	"feasibility",
	"effort",
	"lead",
	"implementation",
	"landing",
	"publisher",
	"dispatcher",
	"investigator",
	"test-engineer",
	"verifier",
	"conflict-resolver",
	"ci-engineer",
	"product-manager",
	"technical-planner",
	"design-engineer",
	"browser-qa",
	"documentation",
	"duplicate-detective",
	"release-manager",
	"production-observer",
	"incident-investigator",
	"dependency-caretaker",
	"repository-gardener",
	"cost-controller",
);
export type AgentRole = Static<typeof AgentRole>;

/** One special skill of an SDLC agent: its name, what it is for, and the checks it performs. */
export const AgentSkill = obj({
	/** The skill's short name, e.g. "auth-and-secrets-audit". */
	name: str({ min: 1, max: 120 }),
	/** What the skill does and when to use it. */
	description: str({ max: 1_500 }),
	/** The concrete checks or steps the skill performs. At most 30. */
	checklist: arr(str({ max: 600 }), { max: 30 }),
});
export type AgentSkill = Static<typeof AgentSkill>;

/** An SDLC agent's profile: who it is, its charter, its special skills and how it reports. */
export const AgentProfile = obj({
	model: opt(ModelChoice),
	/** Its display name, e.g. "Security reviewer". */
	title: str({ min: 1, max: 120 }),
	/** Its area of expertise. */
	role: AgentRole,
	/** One line on what it brings to a session. */
	tagline: str({ max: 500 }),
	/** Its standing instructions: what it cares about, how it works, what it refuses. */
	charter: str({ max: 6_000 }),
	/** Its special skills, each with a checklist. At most 16. */
	skills: arr(AgentSkill, { max: 16 }),
	/** How its findings and answers should be shaped. */
	output: str({ max: 2_000 }),
});
export type AgentProfile = Static<typeof AgentProfile>;

/** An agent's session view (`paul.sdlc.agent`). */
export const AgentView = sdlcPlugin.view("agent");

/** What starting a session with an SDLC agent answers: the session, and the folder it works in (empty for scratch). */
export const AgentSessionAnswer = obj({ session: SessionId, folder: str({ max: 2_000 }) });
export type AgentSessionAnswer = Static<typeof AgentSessionAnswer>;

/** An SDLC specialist agent: a named expert with a special set of skills that a person can @ mention in a session or
 * start a session with. Its profile is its state. */
export const AgentKind = sdlcPlugin.thing("agent", {
	version: 1,
	make: { atLeast: editor },
	input: AgentProfile,
	state: { profile: AgentProfile },
	methods: {
		setModel: method(obj({ model: opt(ModelChoice) }), obj({})),
		/**
		 * Starts a new session with this agent, under the SDLC project's Agents grouping, and sends it its charter and
		 * skills. `folder` is where it works (left out: a scratch folder); `name` names the session (left out: the
		 * agent's title). Answers the session and the folder it works in.
		 */
		startSession: method(obj({ folder: opt(str({ max: 2_000 })), name: opt(str({ max: 200 })) }), AgentSessionAnswer),
	},
	ticks: {
		read: { label: messages.message("tickAgentRead"), gives: ["profile"], atLeast: viewer },
		configure: { label: messages.message("tickAgentConfigure"), gives: ["read", "setModel"], atLeast: editor },
		write: { label: messages.message("tickAgentWrite"), gives: ["read", "startSession"], atLeast: participant },
	},
});

/** An agent's id: a thing of `AgentKind`. */
export type AgentId = IdOf<typeof AgentKind>;

/** An agent's id as a schema. */
export const AgentId = str<AgentId>();

export const cycleLabels = sdlcPlugin.messages({ en: { manage: "Manage proactive reviews" } }, "cycles");

/** A pipeline: the incoming work of a GitHub scope, its state per item, and the methods that move it along. */
export const PipelineKind = sdlcPlugin.thing("pipeline", {
	version: 1,
	make: { atLeast: editor },
	input: obj({
		scope: opt(str({ max: 400 })),
		autoReview: opt(bool()),
		autoReviewBots: opt(bool()),
		intervalMinutes: opt(int({ min: 1, max: 1_440 })),
		...policyFields,
	}),
	state: { snapshot: PipelineSnapshot },
	methods: {
		setAutoPost: method(obj({ repo: str({ min: 1, max: 160 }), enabled: bool() }), obj({})),
		setCycle: method(obj(cycleConfig), obj({})),
		addReviewSet: method(obj({ repo: cycleKey.repo }), obj({})),
		runCycle: method(obj(cycleKey), obj({})),
		resolveFinding: method(obj(resolution), obj({})),
		recordCycle: method(obj(completion), obj({})),
		tickCycles: method(obj({}), obj({})),
		/**
		 * Reads GitHub again for the open pull requests and issues in the pipeline's scope. New items after the first
		 * read are queued for review when automatic review is on; the first read records the existing open items as the
		 * backlog, not queued. Keeps states and reports of items that are still open.
		 */
		refresh: method(undefined, RefreshAnswer),
		/**
		 * Starts a review (for a pull request) or a triage (for an issue) of `item` (an item's id from the snapshot): makes
		 * a reviewer session for the caller in Pi, working in the repository's local clone when one is found (else a
		 * scratch folder), and sends its agent the task. Sets the item to Reviewing. Answers the session and folder.
		 * Refused for an item the snapshot doesn't list (refresh first). With `force` false or left out, an item whose
		 * review is already under way answers its existing session.
		 */
		review: method(obj({ item: str({ min: 1, max: 512 }), force: opt(bool()) }), ReviewAnswer),
		/**
		 * Queues for review every item of `type` (all by default) that is not queued, not reviewing and not ignored: the
		 * backlog, reviewed and failed items become Queued for review again. Answers how many were queued.
		 */
		reviewAll: method(obj({ type: opt(oneOf("all", "pr", "issue")) }), ReviewAllAnswer),
		/**
		 * Queues just the selected items for review: each listed item that is not already reviewing becomes Queued,
		 * clearing any ignored state, error and previous session; items already reviewing stay as they are. Answers how
		 * many were queued.
		 */
		queue: method(obj({ items: arr(str({ min: 1, max: 512 }), { min: 1, max: 500 }) }), ReviewAllAnswer),
		/**
		 * Ignores or restores several items at once (`ignored`: true ignores them; false restores each to Reviewed when it
		 * has a report, else the backlog). Answers how many listed items changed.
		 */
		ignoreMany: method(
			obj({ items: arr(str({ min: 1, max: 512 }), { min: 1, max: 500 }), ignored: bool() }),
			obj({ count: int({ min: 0 }) }),
		),
		/**
		 * Ignores `item` (ignored true) so automatic review leaves it alone, or restores it (ignored false): a reviewed
		 * item goes back to Reviewed, another to the backlog. Answers `{}`.
		 */
		ignore: method(obj({ item: str({ min: 1, max: 512 }), ignored: bool() }), obj({})),
		/**
		 * Queues a next action for `item`: a do-er agent session publishes the report to the tracker (`publish`), starts
		 * the fix for an issue (`work`), fixes a pull request's review findings (`fix`), or lands it (`land`). Sets the
		 * item's action to Queued; the scheduler starts do-er sessions a couple at a time. Answers `{}`.
		 */
		queueAction: method(
			obj({
				item: str({ min: 1, max: 512 }),
				action: ActionKind,
				planOnly: opt(bool()),
				verifyAfterFix: opt(bool()),
				retryReason: opt(str({ max: 400 })),
			}),
			obj({}),
		),
		/**
		 * Queues several next actions for `item` at once, in their workflow order (publish before fix before land): each
		 * is added or reset to Queued, and later ones wait for the ones before them. Answers how many were queued.
		 */
		queueActions: method(
			obj({ item: str({ min: 1, max: 512 }), actions: arr(ActionKind, { min: 1, max: 4 }) }),
			obj({ queued: int({ min: 0 }) }),
		),
		/**
		 * Cancels a queued or waiting next action of `item` (one not started yet): `action` names which; left out, cancels
		 * every queued or waiting action. Answers `{}`. Refused while the named action is running or when none matches.
		 */
		cancelAction: method(obj({ item: str({ min: 1, max: 512 }), action: opt(ActionKind) }), obj({})),
		/**
		 * Starts a queued next action for `item` now: makes the do-er session for its action and marks it Running. The
		 * scheduler calls this for queued actions; answers the session and folder. Refused unless the action is queued.
		 */
		startAction: method(obj({ item: str({ min: 1, max: 512 }) }), ReviewAnswer),
		/**
		 * Records the outcome of the running next action for `item`: Done, Blocked or Failed, with what the do-er agent
		 * did or why not and a link when it made one. Called by the do-er agent when its work is finished.
		 */
		recordAction: method(
			obj({
				item: str({ min: 1, max: 512 }),
				action: ActionKind,
				attemptId: opt(str({ min: 1, max: 128 })),
				report: ActionReport,
			}),
			obj({}),
		),
		heartbeatAction: method(
			obj({ item: str({ min: 1, max: 512 }), action: ActionKind, attemptId: str({ min: 1, max: 128 }) }),
			obj({}),
		),
		expireActions: method(obj({}), obj({})),
		/**
		 * Starts work on issue `item` (an item's id from the snapshot): makes a working session for the caller in Pi,
		 * working in the repository's local clone when one is found (else a scratch folder), and sends its agent the
		 * issue with the triage report when there is one. Sets the item to Working. Answers the session and folder.
		 */
		startWork: method(obj({ item: str({ min: 1, max: 512 }) }), WorkOnAnswer),
		/** Changes the pipeline's settings; the fields left out stay. Answers the settings as set. */
		configure: method(
			obj({
				scope: opt(str({ max: 400 })),
				autoReview: opt(bool()),
				autoReviewBots: opt(bool()),
				intervalMinutes: opt(int({ min: 1, max: 1_440 })),
				...policyFields,
			}),
			PipelineSettings,
		),
		/**
		 * Records a review or triage report for `item`, which becomes Reviewed. Called by the reviewer agent when its
		 * review is done; the recording time is added here.
		 */
		recordReview: method(obj({ item: str({ min: 1, max: 512 }), report: ReviewDraft }), obj({})),
		/**
		 * Marks `item`'s review failed with `error`, for the scheduler when a reviewer session does not report back in
		 * time or cannot start. Answers `{}`.
		 */
		fail: method(obj({ item: str({ min: 1, max: 512 }), error: str({ max: 2_000 }) }), obj({})),
	},
	ticks: {
		cycles: {
			label: cycleLabels.message("manage"),
			gives: ["read", "setAutoPost", "addReviewSet", "setCycle", "runCycle", "resolveFinding", "tickCycles"],
			atLeast: editor,
		},
		read: { label: messages.message("tickRead"), gives: ["snapshot"], atLeast: viewer },
		write: {
			label: messages.message("tickWrite"),
			gives: [
				"read",
				"refresh",
				"review",
				"reviewAll",
				"queue",
				"ignore",
				"ignoreMany",
				"queueAction",
				"queueActions",
				"cancelAction",
				"startAction",
				"recordAction",
				"heartbeatAction",
				"expireActions",
				"startWork",
				"configure",
				"recordReview",
				"recordCycle",
				"fail",
			],
			atLeast: participant,
		},
	},
});

/** A pipeline's id: a thing of `PipelineKind`. */
export type PipelineId = IdOf<typeof PipelineKind>;

/** A pipeline's id as a schema. */
export const PipelineId = str<PipelineId>();
