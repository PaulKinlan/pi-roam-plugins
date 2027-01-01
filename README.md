# Pi Roam plugins

Eight plugins for Pi Roam. Each folder has its own setup notes and tests.

| Plugin | What it does |
| --- | --- |
| [Agent input](agent-input/) | Ask a question in chat or the Inbox and resume when someone answers. |
| [Code dashboard](code-dashboard/) | Review local projects, Git changes, and GitHub activity. |
| [GitHub inbox](github-inbox/) | Find issues and pull requests that need your attention. |
| [Goal loops](goal-loops/) | Use `/goal` to work toward a checkable result, or `/autoresearch` to compare experiments. |
| [Inline widgets](inline-widgets/) | Display saved HTML widgets in chat. |
| [MCP Apps](mcp-apps/) | Interact with approved MCP Apps in chat. |
| [Print shop](print-shop/) | Track modelling projects, printer status, and the print queue. |
| [SDLC](sdlc/) | Triage GitHub issues and coordinate pull request reviews. |

## Install from a checkout

Use Node.js 26.15.1 or newer and Pi Roam 1.12. Review the plugin code before installing: server plugins run with access to your Pi's data.

```sh
gh repo clone PaulKinlan/pi-roam-plugins
cd pi-roam-plugins
npm ci
pi-roam plugin install "$PWD/goal-loops"
```

Replace `goal-loops` with the plugin folder you want. To install all eight instead, use `pi-roam plugin install "$PWD"`. Avoid installing the same plugin from both locations. The [interactive cards](interactive-cards/) workspace is shared source, not a ninth plugin.

## Update and test

For a local checkout, run `git pull --ff-only`, `npm ci`, then `pi-roam apply`. Apply reloads changed plugins, including changes from other local sources.

```sh
npx pi-roam plugin check .
npm test --workspace goal-loops
npm run check --workspace goal-loops
```

## Snapshots

Use [releases](https://github.com/PaulKinlan/pi-roam-plugins/releases) for downloadable source snapshots. Each tag pins the collection, not an individual plugin version. Snapshots include code and lockfiles, not live session data, credentials, or installed dependencies.
