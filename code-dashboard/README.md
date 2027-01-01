# Code dashboard

One dashboard for `~/Code` and GitHub: what needs you on GitHub, what to do next, and every project in `~/Code` with
its git and GitHub state and an LLM review with the next step. It includes the GitHub inbox searches, so you can use it without installing the separate inbox plugin. It has a tile on Home and opens as an app of its own.

## Install this plugin only

[Download code-dashboard.zip](https://github.com/PaulKinlan/pi-roam-plugins/releases/latest/download/code-dashboard.zip) and extract it to a permanent location on the Pi Roam machine. From the directory containing `code-dashboard/`, run:

```sh
pi-roam plugin install "$PWD/code-dashboard"
```

Requires Pi Roam 1.12 and Node.js 26.15.1 or newer. No `npm install` or other plugin from this repository is needed. You can also use the same commands from the repository root. Review the source before installing. [Updates and removal](https://github.com/PaulKinlan/pi-roam-plugins#update-or-remove-one-plugin).

## Try one project

**Prerequisite:** this board depends on an external scanner. The repository does **not** include `~/.local/share/code-dashboard/scan.sh` or its `reviews.mjs`. Check that the script exists and is trusted, `gh auth status` shows the intended account, and `~/Code` contains the repositories you want to scan. For GitHub-only triage without this scanner, install [GitHub inbox](https://github.com/PaulKinlan/pi-roam-plugins/tree/main/github-inbox/) instead.

> Create a Code dashboard board called Repositories. Scan it once and show me which projects have failing CI. Don't start any work.

![Expanded project showing local changes, CI status, a pull request, and Start and Dismiss actions](screenshots/project.png)

The equivalent agent Code Mode calls are:

```js
const { board } = await tools.paul__code_dashboard__board__make({ name: 'Repositories' });
return await tools.paul__code_dashboard__board__refresh({ board });
```

Reuse the board ID on subsequent refreshes. To investigate a failure, select **CI red**, expand a project and check the folder and first message in the Start preview. Cancel if the path isn't the clone you expect. Dismissing a recommendation doesn't change the repository.

**Troubleshooting:** the scanner has five minutes to produce `code-dash/widget-data.json` under the server's temporary directory. If a scan fails, check the script and GitHub authentication before trusting the previous snapshot. Board readers can see repository names and local file paths; choose a suitable workspace.

## What it adds

- **Code dashboard board** (kind `paul.code-dashboard.board`): one snapshot of a scan of `~/Code` and GitHub, with a
  view (and an app, opened from the Home tile) that draws:
  - **Tracked sessions**: confirmed starts are shared by this board. The overview shows the session name,
    start time and live activity; **Open chat** replaces Start on matching rows. Activity is read with the viewer’s
    session permissions. A reply or idle state does not mean the action is complete. **Unlink** restores Start
    without deleting or stopping the session. Removing or dismissing an action does not unlink its chat.
    Git actions match by project, branch and kind; GitHub issues and PRs match by repository and number across
    the inbox and cards. Sessions started before tracking was enabled are not automatically linked.
  - **Needs you on GitHub**: the GitHub items waiting on the reader, from four searches (`review-requested:@me`,
    `assignee:@me`, `author:@me review:changes-requested`, `author:@me status:failure`), merged by `owner/repo#number`,
    ranked by why they need you (checks failing, changes asked, review, assigned) and filterable by reason. Each row
    opens on GitHub and has **Start**: a chat in Pi named after the repository, number and title, working in the
    repository's folder in `~/Code` when the scan matched it to a project there, whose first message is the item and
    its link and asks the agent to analyse it in the repository and lay out next steps before changing anything.
    **Start is never a leap**: it first shows a confirmation dialog (`StartBar`) with what would happen — the chat's name,
    the folder it would work in and its first message — and only **Start chat** starts it; the dashboard stays put and
    a bar then offers **Open in new window ↗** (a new tab, so the dashboard keeps its place) or **Open here**.
  - **What to do next**: the scan's prioritised list (unbreak CI, commit the hot working trees, push stranded branches,
    land your own PRs, triage Dependabot, pick from the Bead backlog, answer assigned issues, decide keep/park/archive),
    each with the projects it names as chips that search for them, a **Start session** button (starts a chat in Pi on
    the first named repository that has a folder in `~/Code`, with the recommendation as its first message) and
    **Not for me** (hides the recommendation until Show).
  - **Filters** with counts over every project: needs action, live, warm, dormant, archived, no git, CI red,
    uncommitted, unpushed, behind, human PRs and open Beads. Search narrows every filter and includes scanned
    file paths, commit hashes and subjects. Search, filtering or changing sort puts projects first. **Back to overview**
    clears the query and restores the inbox, focus list and attention order.
  - **One card per project**: my one-paragraph review, the next step, signals (`3 dirty`, `20 behind`, `CI red`,
    `11 open PRs`, `32 beads`, `16 dep PRs`, language, private, archived), each card showing its
    status (needs action / live / warm / dormant / archived / no git) and days since its last commit. **Details** opens
    the project's actions, each with **Start** (starts a chat in Pi named after the project and the action, working in
    the project's folder in `~/Code`, whose first message is the action and asks the agent to check its plan before
    anything destructive and get it done — after the same preview dialog, and opening the chat in a new window rather than
    replacing the dashboard) and **Dismiss** (hides the action from the list; dismissed actions sit under
    **Dismissed (n)** with **Restore**) — there are no "done" checkboxes: an action is started or dismissed. Under the
    dirty, unpushed and behind actions the details say what is in them: the uncommitted files with git's status
    letters, the unpushed commits (hash, date, subject), and the commits on the remote a pull would bring. Then its
    open pull requests, Beads, issues assigned to the reader, recent commits, branch, last commit and links (GitHub,
    homepage, `~/Code/<name>`).
  - **Scan again** (Write) runs the scan on This device again; a board that was never scanned scans when its view opens.
- The scan itself is `~/.local/share/code-dashboard/scan.sh` (on This device): it inventories every folder in `~/Code`
  (branch, last commit, dirty files, ahead/behind, unpushed commits), reads each repository's GitHub metadata, open
  pull requests, issues and the latest workflow run through the `gh` sign-in, reads open Beads (`bd list`) where a
  repository has `.beads`, searches GitHub for issues assigned to the account, and writes `/tmp/code-dash/widget-data.json`
  (the same data the `Code — Projects Dashboard` HTML widget embeds). The plugin only runs the script and stores its JSON
  in the board's document (`chunks`, pieces of at most 6000 characters); the reviews and focus list come from
  `~/.local/share/code-dashboard/reviews.mjs`.
- The scanner locks its shared working directory and publishes the JSON by rename. A failed inbox search or
  inconsistent project count leaves the previous board snapshot in place. Individual repository requests remain
  best-effort.
- The snapshot is a value per board kept by the base (one per thing, retired with it): `scannedAt`, `chunks`,
  `dismissed` (focus recommendations marked "not for me", by title), `dismissedActions` (action ids dismissed) and
  `error` (why the last scan failed; the last scan stays). Version 3: versions 1 and 2 kept ticked-off action ids in
  `done`; those are let go.

## For agents

`pi__things__workspace__things({ kind: "paul__code_dashboard__board" })` lists boards; the kind's `refresh` and
`preview({ target, id })` (answers `{ name, folder, prompt }` without starting anything; `target` is `action`, `item`
or `focus`), `start({ id })` (answers `{ session, folder }`: the chat it started and the folder it works in, `""`
without one),
`dismissAction({ id, on })`, `startFocus({ title })` and `dismissFocus({ title, dismissed })` methods are Write (a
Participant and above), reading its document is Read (Viewer and above). The
agents' tools `paul__code_dashboard__board__make` and `paul__code_dashboard__board__refresh` make a board and scan
`~/Code` and GitHub again (the scan takes a while: every repository's git state, GitHub and Beads).

## Develop

Run `npm ci` at the repository root, then from this plugin folder:

```sh
npm run check
npm test
npm run test:page
```

`npm run test:page` runs the view in a page of a real browser: it needs Chrome or Chromium (`CHROMIUM_BIN` names one it
doesn't find by itself).
