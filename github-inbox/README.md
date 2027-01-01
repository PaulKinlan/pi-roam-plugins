# GitHub inbox

A widget that lists the GitHub issues and pull requests across your projects that need you: review requests, assigned
items, changes requested on your pull requests, and failing checks on them. No configuration: it reads GitHub as the
account `gh` is signed in with on This device.

## Install this plugin only

[Download github-inbox.zip](https://github.com/PaulKinlan/pi-roam-plugins/releases/latest/download/github-inbox.zip) and extract it to a permanent location on the Pi Roam machine. From the directory containing `github-inbox/`, run:

```sh
pi-roam plugin install "$PWD/github-inbox"
```

Requires Pi Roam 1.12 and Node.js 26.15.1 or newer. No `npm install` or other plugin from this repository is needed. You can also use the same commands from the repository root. Review the source before installing. [Updates and removal](https://github.com/PaulKinlan/pi-roam-plugins#update-or-remove-one-plugin).

## Try it

On the machine running Pi, run `gh auth status` and confirm the right GitHub account is active. If necessary, run `gh auth login` there. Don't paste a token into chat.

> Create a GitHub inbox called My reviews. Refresh it and show me pull requests waiting for my review. Don't start any sessions.

![GitHub inbox with review and assignment filters and two example items](screenshots/inbox.png)

In Code Mode the agent can create and refresh the inbox with:

```js
const { inbox } = await tools.paul__github_inbox__inbox__make({ name: 'My reviews' });
return await tools.paul__github_inbox__inbox__refresh({ inbox });
```

## Triage without surprises

Use the **Review requested** filter to narrow the list. Select an item link to read it on GitHub. **Start work** creates a chat; it isn't a preview. Check the selected clone before asking the agent to change files.

Reuse the same inbox for later refreshes. An empty filter is not an authentication check: look for a refresh error and compare with the same query on GitHub. Everyone with read access to this inbox can see its saved items, which may include private repository titles. Use a private workspace if necessary.

## What it adds

- **GitHub inbox** (kind `paul.github-inbox.inbox`): one snapshot of the searches below, with a view that lists the
  items newest first, filterable by reason. Each item opens on GitHub. **Refresh** reads GitHub again; opening the view
  when its snapshot is more than five minutes old reads it again too, and an open view refreshes itself every five
  minutes while the page shows it.
- The searches, run through GitHub's search API as the signed-in account (`@me`):
  - `is:pr is:open review-requested:@me` — review requested (Review requested)
  - `is:open assignee:@me` — assigned issues and pull requests (Assigned)
  - `is:pr is:open author:@me review:changes-requested` — changes requested on your pull requests (Changes requested)
  - `is:pr is:open author:@me status:failure` — failing checks on your pull requests (Checks failing)
- **Start work** on any item: starts a chat (a Pi Roam session) for it, in Pi, and opens it. The chat works in the
  repository's local clone when one is found (`~/Code`, `~/Work` or `~/worktrees`, matched by the clone's git origin
  URL); when no clone is found it starts in a scratch folder and its first message says to clone the repository first.
  The first message, from the person who pressed it, gives the item and its link and asks the agent to analyse it in
  the context of the repository — read the issue or pull request and its comments with `gh`, read the code it touches,
  work out what is going on — and then to lay out next steps and check the plan before changing anything. The chat is
  named after the repository, the number and the title (e.g. `aifocus #173 — aifocus-cron got three consecutive 502s`).
- The snapshot is a value per inbox kept by the base (one per thing, retired with it). When GitHub can't be read the last
  list stays, with the reason shown under the list. The token never leaves the server: it comes from `gh auth token`
  and is never stored in the snapshot.

## For agents

`pi__things__workspace__things({ kind: "paul__github_inbox__inbox" })` lists inboxes; the kind's `refresh` and
`workOn({ item })` methods are Write (a Participant and above), reading its snapshot is Read (Viewer and above).
`workOn` answers `{ session, folder }`: the session (a chat) it started and the folder it works in (`""` when the
repository has no local clone here). The agents' tools `paul__github_inbox__inbox__make` and
`paul__github_inbox__inbox__refresh` make an inbox and read GitHub again.

## Develop

Run `npm ci` at the repository root, then from this plugin folder:

```sh
npm run check
npm test
npm run test:page
```

`npm run test:page` runs the view in a page of a real browser: it needs Chrome or Chromium (`CHROMIUM_BIN` names one it
doesn't find by itself).
