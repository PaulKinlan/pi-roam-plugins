# SDLC

An organization's software development pipeline in Pi: it watches a GitHub scope (the signed-in account's repositories
by default, or an org, user or list of repos), keeps every open pull request and issue on a board, and runs
multi-reviewer agent reviews for new work as it comes in. Issues get a triage that says whether they are a good fit
and how to approach them; a good fit can be started in one press.

## Install this plugin only

[Download sdlc.zip](https://github.com/PaulKinlan/pi-roam-plugins/releases/latest/download/sdlc.zip) and extract it to a permanent location on the Pi Roam machine. From the directory containing `sdlc/`, run:

```sh
pi-roam plugin install "$PWD/sdlc"
```

Requires Pi Roam 1.12 and Node.js 26.15.1 or newer. No `npm install` or other plugin from this repository is needed. You can also use the same commands from the repository root. Review the source before installing. [Updates and removal](https://github.com/PaulKinlan/pi-roam-plugins#update-or-remove-one-plugin).

## First run: one repository, manual reviews

On the Pi machine, check `gh auth status` and configure a model for your sessions. Start with a repository you can read and a workspace whose readers may see its issue and PR content. Replace `owner/app` in these examples.

> Create a pipeline named Pilot for repo:owner/app. Turn off automatic reviews, refresh once and show the backlog. Don't publish, fix or merge anything.

```js
const { pipeline } = await tools.paul__sdlc__pipeline__make({
  name: 'Pilot', scope: 'repo:owner/app', autoReview: false, autoReviewBots: false
});
return await tools.paul__sdlc__pipeline__refresh({ pipeline });
```

This Code Mode example creates a new pipeline. Reuse its ID after setup. Open **All work**, choose one PR, request a review and follow it in **Queue**. Expand the completed report to read the evidence.

![An expanded pull request review showing the verdict, reviewer findings and actions](screenshots/review.png)

Keep automatic posting off during the pilot. Compare findings against the current commit before publishing. Publishing, changing a branch and merging are separate actions. If no report appears, check the scope, refresh error, review capacity and model availability. An existing backlog item is not new intake.

## Start with Inbox

**Inbox** lists decisions, with new recurring findings in **Agent inbox**. Acknowledge or dismiss an alert, or use **Create mission** in any finding to draft a task. Creating a mission does not approve a fix. A ready mission task linked to `owner/repo#number` can explicitly queue review on the matching pipeline; acceptance requires separate evidence. **All work** also shows the backlog. On a focused item use J/K to move, Enter to open, X to select and Esc to collapse. Filter a report by severity, file, reviewer or text. Expand a title to see the evidence and suggested fix.

Filter **Inbox** by next action. **Start fix** implements an issue; **Fix PR** works on its branch. **Plan work** is a separate investigation. Ready linked tasks in Missions can start eligible fixes directly. Open **Agent reviews** for each verdict and summary; **Expand all** opens the filtered findings together.

**Post review** queues feedback on GitHub without approving or merging. **More actions → Post review & fix** queues both in order; a blocked publication holds the fix. An editor can opt a repository into **Settings → Post new reviews to GitHub**. This only queues eligible incoming agent reports, not previously stored reports. Disabling stops future automatic submissions, not already queued work.

For issues, each refresh checks up to four changed discussions. A verified publisher comment with the exact report marker, matching account and no other changes does not invalidate the review. **Read & reply** opens a new external comment on GitHub. Unknown authors, edits, unavailable data or incomplete history are not assumed to be our own post.

## Recurring reviews

Open **Recurring reviews** on a Global pipeline. An editor can enter `owner/repo`, choose an area and an interval (1–720 hours), or use **Set up all seven reviews**. The set adds daily production monitoring and weekly cost reduction, security, performance, UI, UX and accessibility reviews. Existing schedules, including paused ones, are preserved. Each run starts one specialist session using the profile's model or the project default. Confirm data-sharing permissions and model costs before enabling. The first run is due after one interval. **Run now** queues the next available slot and resets the interval at dispatch. Pause prevents future starts, not an already dispatched session.

The scheduler shares review capacity with incoming work and runs at most one recurring session per pipeline. Repository review restrictions apply; zero review capacity pauses dispatch. Pausing automatic *PR* reviews alone does not disable these schedules. The latest 50 runs per pipeline supply both history and the inbox. Duplicate alerts are suppressed within that history. A report is accepted only from the assigned session within 45 minutes. These are periodic checks, not continuous paging. The read-only instructions are not an OS sandbox. Static analysis uses a local clone and may not reflect the deployed commit. Without a clone the reviewer is restricted to the supplied evidence.

Cost and production checks collect read-only GitHub Actions data (up to 50 runs over 14 days), and production checks include the last five deployments. Workflow elapsed time is not billed usage and deployment success is not service health. To add actual spend or error counts, set `SDLC_METRICS_DIR` on the Pi server to an absolute trusted export directory. Example: `org@widget.json` for `Org/Widget` (lowercase filename):

```json
{"endUTC":"2026-12-29","errors":12,"previousErrors":18,"usdCents":4200,"previousUsdCents":3900}
```

`endUTC` is the exclusive end of the latest seven-day window. Previous values cover the seven days before that. Metrics are optional nonnegative integers; unknown fields and files over 4 KiB are rejected. Only include aggregates suitable for the pipeline's viewers and model providers. No production credentials are needed. Missing or stale data is flagged, not assumed to be zero.

## What it does

- **SDLC pipeline** (kind `paul.sdlc.pipeline`): a board of the open pull requests and issues in a GitHub scope. Each
  item shows its state (`Not queued`, `Queued`, `Reviewing…`, `Reviewed`, `Working`, `Ignored`, `Review failed`), the
  verdict once reviewed, and whether GitHub changed it after its review.
- **Regular, automatic checks**: while a pipeline is live, its server-side pass reads GitHub again every N minutes
  (15 by default), records the first read as the backlog, and queues every new non-bot item for review. The first
  three queued items are reviewed at once; the rest wait their turn. Bot-authored items are listed but not queued
  unless "Also review new bot-authored items" is turned on. A review that has not reported back in 45 minutes is
  marked failed and can be retried.
- **Comprehensive pull-request reviews**: each review is a reviewer session (in the repository's local clone when one
  is found under `~/Code`, `~/Work` or `~/worktrees`, else in a scratch folder). Its lead agent reads the PR and its
  diff, then selects specialist subagents by risk:
  - **Security** — injection, authn/authz, data and secret exposure, unsafe parsing, SSRF, XSS/CSP, supply chain,
    prompt injection.
  - **Performance** — complexity, N+1, blocking work, bundle size, renders, waterfalls, leaks, Core Web Vitals.
  - **Accessibility** — WCAG 2.2 AA: semantics, ARIA, keyboard, focus, names, contrast, motion, forms, targets.
  - **UI / UX** — loading/empty/error states, responsive layout, feedback, copy, consistency, destructive actions.
  - **Correctness & tests** — logic, edge cases, state, regressions, API contracts, test coverage.
  - **Architecture & maintainability** — scope, modularity, duplication, dead code, rollout/migration, docs.
  The lead synthesizes the findings into a verdict (`approve`, `approve-with-comments`, `request-changes`), a summary,
  and concrete findings with severity, file and line, and suggestion. Reviews are stored on the board. Posting requires an explicit action or a per-repository opt-in.
- **Issue triage**: the same pattern with product-fit, feasibility, security, effort and UX/accessibility specialists.
  The report gives a verdict (`fix`, `consider`, `needs-info`, `decline`), fit (`strong`/`ok`/`weak`/`no`), effort
  (`small`/`medium`/`large`/`unknown`), summary, a suggested plan and findings.
- **Plan work**: on an issue, one press queues a working session in the repository's local clone (or a scratch
  folder) with the issue, its triage summary, suggested plan and key findings, asking the agent to check its plan
  before changing anything.
- **Live workflow map**: under Activity, a "How work flows" panel shows the `In review now` items with their
  lead and live specialist subagents (name, Working/Idle/Failed, last activity) and the `Next in queue` items in the
  exact order the scheduler will take them. The scheduler defaults to three reviews at once (explicit requests first, then newest automatic activity), then
  fills a freed slot from the queue. Clicking a status pill in the summary strip filters the list to that status, so
  `Reviewing (3)` shows exactly those three; clicking it again clears the filter. Every item expands to a **How this
  runs** chart: lead → specialists in parallel → lead synthesises and records → report, with the specialists for PRs
  and issues listed. Queueing rows show their `Queue #N` position.
- **Board controls**: Refresh, Queue everything, Review/Triage (or Re-review), Plan work, Ignore/Restore,
  Show ignored, and settings (scope, automatic review, bots, check interval). Multi-select with the checkboxes on each
  row or **Select all shown**, then **Queue selected** to queue just those items for review, **Ignore selected** /
  **Restore selected** to hide or bring back the batch, or **Clear** to drop the selection.
- **On Home**: a tile named **SDLC** sits after Coding and opens the SDLC dashboard app, which embeds every
  pipeline board. The app is also listed in Switch app.

## Where sessions live

Sessions the pipeline starts are grouped under one umbrella project at Global:

- `SDLC › <repository>` — every review, triage and working session for an item in that repository (e.g.
  `SDLC › aifocus › Review aifocus #161 — …`, `SDLC › audio-feed › audio-feed #82 — …`). The repository grouping's
  folder is the local clone when one is found under `~/Code`, `~/Work` or `~/worktrees`.
- `SDLC › Agents › <agent>` — sessions started with a specialist agent, one grouping per agent.

Make the `SDLC` project once at Global (folder `~/Code`); the pipeline finds it and makes the groupings below it as
needed.

## Specialist agents and @ mentions

Ten specialist agents live at Global (`kind paul.sdlc.agent`), each a named expert with its own charter, special
skills and checklists, and reporting style:

| Agent | Role | Special skills |
| --- | --- | --- |
| Security reviewer | `security` | threat-modeling, authz-and-secrets, injection-and-input, supply-chain, ai-prompt-injection |
| Performance reviewer | `performance` | algorithmic-and-io, render-and-bundle, caching-and-network, memory-and-resources |
| Accessibility reviewer | `accessibility` | semantics-and-aria, keyboard-and-focus, names-forms-and-errors, visual-and-motion |
| UI/UX reviewer | `ui-ux` | interaction-states, responsive-and-layout, copy-and-feedback, consistency-and-safety |
| Correctness & tests reviewer | `correctness` | edge-case-matrix, state-and-contracts, test-effectiveness, regression-analysis |
| Architecture & maintainability reviewer | `maintainability` | architecture-fit, duplication-and-abstraction, rollout-and-migration, docs-and-conventions |
| Product fit reviewer | `product-fit` | problem-framing, user-value, duplication-check, priority-and-scope |
| Feasibility reviewer | `feasibility` | code-path-trace, design-options, compatibility-and-deps, risk-and-unknowns |
| Effort estimator | `effort` | scope-breakdown, test-docs-rollout, confidence-and-unknowns |
| SDLC lead reviewer | `lead` | review-orchestration, triage-orchestration, synthesis-and-verdict, work-planning |

Each agent is a thing with its own view (`SDLC agent`) showing its charter, skills and checklists, and a **Start a
session with this agent** button that creates a session under `SDLC › Agents › <agent>`.

- **@ mention an agent** in any session's composer (it appears in the `@` list as an SDLC agent). The mention brings
  its full charter, skills and checklists into the message, and tells the current agent it may apply them directly or
  bring the agent in as a subagent with `pi__subagents__tools__spawn`; it can also start a dedicated session with
  `paul__sdlc__agent__start_session`.
- **Start a new session with an agent**: the button on the agent's page, or the tool
  `paul__sdlc__agent__start_session({ agent, folder?, name? })`. The session's first message is the agent's charter
  and skills, and it waits for the task.
- **Review sessions** use the same specialist profiles: the lead reviewer receives each relevant agent's charter and
  skills in its brief and fans them out as subagents.

At startup, SDLC looks for profiles in **Root → Pi Agents**, including profiles inherited from Root. It creates missing profiles there, or at Root if the project does not exist. Keep that project name unique. Direct agent tools follow workspace visibility; sessions outside the project no longer inherit moved profiles.

## Agent models

In **Agents**, search by name, role, provider or model. Filter by group or assignment to find inherited, assigned or unavailable models. Choose **Edit** to change one agent’s provider, model and thinking level, then **Save assignment**. **Use Flash** fills in DeepSeek V4.1 Flash at low thinking; **Use inherited model** clears the override. Changes affect future sessions across all pipelines.

Select rows or choose **Edit all matching** to edit several agents. Economy and Quality each use one model you choose; Balanced splits the roles between two choices. Preview the provider, model and thinking changes for each agent before confirming.

The lead runs reviews and triage. The lead’s prompt supplies per-role model arguments for specialist spawns; unconfigured subagents inherit the lead. Standalone agent sessions, publication, implementation and landing use the corresponding profile at session creation, otherwise the session default. A mention supplies context only. The `paul__sdlc__agent__set_model` tool takes `agent` and an optional `model` (`provider`, `model`, `thinking`); omitting `model` resets it.

## Reviewing the queue

Review, Re-review, Plan work and Start fix enqueue without opening an agent. **Queue** lists active and waiting work. Open a session explicitly to follow it. Turning off automatic intake leaves individual and selected review requests enabled; set review capacity to zero to pause dispatch. **Queue everything** uses the automatic queue, not priority. **Review changed PRs** only includes visible PRs with two known, different commit IDs. Issue activity may just be a comment. A missing commit is not proof that code changed. Landing still requires matching head and base.


Search by title, repository, number or author. **Needs attention** shows failed reviews and blocked or failed actions. Bulk actions apply only to visible selections. Select a title to see findings and actions; use the external link to open GitHub.

## Do-er agents and next actions

After a report exists, the item expands to a **Next action** panel where you queue what happens next:

- **Publish report** (`publish`) — the **Tracker publisher** posts the full verdict, summary, plan and findings on the
  GitHub issue/PR as a comment with a hidden marker, plus the pipeline and item ids for other agents.
- **Start fix** (`work`, issues) — the **Implementation engineer** implements the fix on a branch, runs tests, pushes,
  opens a PR linking the issue, and records what it did.
- **Fix findings** (`fix`, PRs) — the **Implementation engineer** checks out the PR branch, fixes the valid review
  findings, tests, pushes and summarises what changed.
- **Land it** (`land`, PRs) — the **Landing engineer** verifies the PR is safe (mergeable, required checks and reviews,
  no blockers), merges using the repository's method, never bypassing checks or using admin, or reports exactly what
  blocks it.

Each step can be queued on its own; **Queue all next steps** queues the remaining steps in workflow order (publish →
fix/work). Landing is separate and requires matching reviewed head and base commits. Steps for one item run one after another: the next is paired as `Waiting` behind the active one.
A blocked or failed step holds later steps until a successful retry. Pending actions are protected from bulk re-review. Pausing automatic review does not pause explicitly queued actions.
Each option shows its own state (Queued / Waiting / Running / Done / Blocked / Failed), result and session, and can be
cancelled while queued or waiting; a finished or failed step can be queued again. Queued actions run in their own
do-er sessions under `SDLC › <repository>`, a couple at a time, in queue order. Each
records its outcome (`done`, `blocked` or `failed`, with a summary and link) back on the item via
`paul__sdlc__pipeline__record_action`; the item shows the action state, result and a button to open the do-er session.
The workflow map gains a **Do-er agents** column, and each item's **How this runs** chart ends in the do-er stage.
Reviews with non-blocking comments show as **Comments only** with a comment count and a preview of the top finding; the
**Publish report** action sends them to the PR as a GitHub review with inline comments (event COMMENT, never auto-approve).

Every agent — in SDLC or another system — can read the same context with
`paul__sdlc__pipeline__context({ pipeline, item })`: the item's state, full report, findings, queued action and result,
and session. `inspect` also lists each item's action kind and status. The publisher's GitHub comment carries the same
context (summary, plan, findings, pipeline/item ids) so a GitHub-reading agent can pick it up too.

## Using it

Make a pipeline in Pi's Global things (or any place you can edit) with a name such as "SDLC". By default it watches
every repository of the `gh`-signed-in account. Change its scope in Settings or with `configure`:

- `user:PaulKinlan` — one user's repositories
- `org:GoogleChrome` — an organization's repositories
- `repo:owner/app repo:owner/site` — specific repositories
- empty — the signed-in account's repositories; `@me` in a scope is replaced by the login

The first Refresh records what is already open as the backlog (so installing it does not review months of old work).
From then on new items are reviewed automatically if automatic intake is enabled. "Queue everything" is the deliberate way to review the
backlog, while selecting items and pressing "Queue selected" queues only those; turn off automatic intake in Settings to pause automatic reviews without stopping explicit requests.

## For agents

`pi__things__workspace__things({ kind: "paul__sdlc__pipeline" })` lists pipelines. The worker tools are:

- `paul__sdlc__pipeline__make({ workspace?, name, scope?, autoReview?, autoReviewBots?, intervalMinutes? })`
- `paul__sdlc__pipeline__refresh({ pipeline })`
- `paul__sdlc__pipeline__review({ pipeline, item, force? })`
- `paul__sdlc__pipeline__review_all({ pipeline, type? })`
- `paul__sdlc__pipeline__start_work({ pipeline, item })`
- `paul__sdlc__pipeline__ignore({ pipeline, item, ignored })`
- `paul__sdlc__pipeline__configure({ pipeline, scope?, autoReview?, autoReviewBots?, intervalMinutes? })`
- `paul__sdlc__pipeline__record_review({ pipeline, item, report })` — called by the reviewer agent when its review
  is done.

The kind's methods (`refresh`, `review`, `reviewAll`, `ignore`, `startWork`, `configure`, `recordReview`, `fail`) are
on `paul.sdlc.pipeline`; Read sees `snapshot`, Write can call them.

## Develop

Run `npm ci` at the repository root, then from this plugin folder:

```sh
npm run check
npm test
npm run test:page
```

`npm run test:page` runs the view in a page of a real browser: it needs Chrome or Chromium (`CHROMIUM_BIN` names one it
doesn't find by itself). If this folder is installed as a plugin from a workspace that already has
`@earendil-works/pi-roam` in a parent `node_modules`, keep this folder without its own `node_modules`: the plugin
loader rejects a plugin's own copy of the base package.

## Automatic scratch cleanup

New PR reviews, issue triage and action sessions get private, disposable `~/.cache/paul-sdlc-runs/<session suffix>/s` directories. Their prompts tell agents to set `TMPDIR`, `TMP` and `TEMP` there and use separate throwaway exports for dependency installs. This is guidance, not a shell sandbox: absolute `/tmp` writes and files elsewhere are not collected. Keep deliverables outside scratch.

A separate server loop checks every ten minutes. It requires an hour of inactivity, a matching private ownership record, inactive pipeline and conversation states (including specialists), and no visible Linux process or mount using the paths. An inaccessible session, `.keep` file, or nested Git repository prevents collection. A clean, detached implementation checkout can be removed only if the session still points at it and its original SDLC metadata, commit, reflog, index and file checks pass. Modified, ignored, branched or locked checkouts stay for manual review. No global Git prune or `/tmp` sweep runs.

## Recovery and post-fix verification

Expand a blocked item to see its prerequisite. A retry against an unchanged blocker needs a person to explain what changed. Check the session and GitHub first, especially after a timeout: a missing acknowledgement does not mean the external operation failed. A retry note cannot override policy, stale revisions or landing checks. The worker receives the last stop and note as evidence, not instructions. An unclassified error can be retried once before repeated failures require a note.

For a reviewed PR, **More actions → Fix & verify** opts that fix into one independent review. The worker reports its full pushed commit ID; GitHub must separately confirm the new head and base before the handoff. A lagging response can be confirmed on the next successful refresh. If another commit appears, inspect the new revision instead. A normal **Fix** leaves the follow-up manual. Verification receives the previous findings and fix summary, retains the usual risk and diff checks, and does not automatically publish, edit or merge. The prior report stays available until a replacement is recorded.

### Missing publication acknowledgements

After a publish timeout and on subsequent refreshes, SDLC checks GitHub for a single matching receipt for the current report. A failed attempt with reason `receipt` is also checked on refresh. It checks up to four recent candidates per pass for 24 hours. It requires a session and attempt ID, matching signed-in author, exact hidden marker, canonical URL, target and time window. A PR review must be `COMMENTED` on the recorded head; a PR fallback comment needs its own matching `Reviewed head: <sha>` line. Ambiguous matches, incomplete listings, replaced reports and legacy attempts without identity require manual inspection. Recovery updates the same attempt with the GitHub link and original stop details. It never posts to GitHub. Waiting steps require a successful refresh and unchanged prerequisites before they can proceed.

### Conflict and CI diagnosis

Before starting a PR fix or landing, check the live revision. A changed or unavailable revision stops dispatch. Confirmed conflicts route to the conflict resolver rather than the ordinary worker. A landing with a failed GitHub check or combined commit status routes to the CI engineer. Diagnostic sessions are instructed to inspect only; the pipeline rejects a successful write result from them. They cannot authorize a merge, rerun or branch sync. An ordinary worker that later discovers a conflict or failed check may consult one diagnostic specialist; this does not replace verification or broaden the original scope. Missing check data is never a pass: the landing worker must still independently confirm the full set of checks and approvals.
