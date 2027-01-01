# Pi Roam plugins

Choose a plugin below. Each ZIP contains **one plugin**, its source, screenshots and setup instructions. You do not need the whole collection. Anyone can download a ZIP without a GitHub account.

| Plugin | What it does | Download |
| --- | --- | --- |
| [Agent input](agent-input/) | Ask a question in chat or the Inbox and resume when someone answers. | [ZIP](https://github.com/PaulKinlan/pi-roam-plugins/releases/latest/download/agent-input.zip) |
| [Code dashboard](code-dashboard/) | Review local projects, Git changes, and GitHub activity. | [ZIP](https://github.com/PaulKinlan/pi-roam-plugins/releases/latest/download/code-dashboard.zip) |
| [GitHub inbox](github-inbox/) | Find issues and pull requests that need your attention. | [ZIP](https://github.com/PaulKinlan/pi-roam-plugins/releases/latest/download/github-inbox.zip) |
| [Goal loops](goal-loops/) | Use `/goal` to work toward a checkable result, or `/autoresearch` to compare experiments. | [ZIP](https://github.com/PaulKinlan/pi-roam-plugins/releases/latest/download/goal-loops.zip) |
| [Inline widgets](inline-widgets/) | Display saved HTML widgets in chat. | [ZIP](https://github.com/PaulKinlan/pi-roam-plugins/releases/latest/download/inline-widgets.zip) |
| [MCP Apps](mcp-apps/) | Interact with approved MCP Apps in chat. | [ZIP](https://github.com/PaulKinlan/pi-roam-plugins/releases/latest/download/mcp-apps.zip) |
| [Print shop](print-shop/) | Track modelling projects, printer status, and the print queue. | [ZIP](https://github.com/PaulKinlan/pi-roam-plugins/releases/latest/download/print-shop.zip) |
| [SDLC](sdlc/) | Triage GitHub issues and coordinate pull request reviews. | [ZIP](https://github.com/PaulKinlan/pi-roam-plugins/releases/latest/download/sdlc.zip) |

## Install one plugin

Use Pi Roam 1.12 with Node.js 26.15.1 or newer on the Pi machine. Plugins can access Pi data. Review the source and each plugin's prerequisites before installing.

1. Download one ZIP and extract it somewhere permanent, such as `~/Code/pi-plugins/`. Keep the folder after installation: Pi loads the files from there.
2. In **Plugins → Add plugin**, enter the absolute path to that plugin folder, the one containing `plugin.json`. For **MCP Apps** run the dependency step below first. Alternatively, use the CLI from the folder's parent:

   ```sh
   pi-roam plugin install "$PWD/goal-loops"
   ```

3. Check `pi-roam plugin list`. For Goal loops, type `/` at the start of a chat message and select **goal**. Try `/goal List the test scripts in this project's package.json. Do not edit files.`

![Goal loops in the Pi Roam chat composer](goal-loops/screenshots/commands.png)

### Example: download only Goal loops from a terminal

```sh
mkdir -p ~/Code/pi-plugins && cd ~/Code/pi-plugins
curl -fLO https://github.com/PaulKinlan/pi-roam-plugins/releases/latest/download/goal-loops.zip
unzip goal-loops.zip
pi-roam plugin install "$PWD/goal-loops"
```

**MCP Apps only:** it launches two Node servers from its own directory. Run this from the parent of `mcp-apps/` before installing it, including after a root dependency reinstall:

```sh
npm ci --prefix mcp-apps --workspaces=false --ignore-scripts --omit=dev --legacy-peer-deps
pi-roam plugin install "$PWD/mcp-apps"
```

Other plugins don't need an npm install to run. Some need external services: GitHub inbox and SDLC use `gh`, Code dashboard needs a separate scanner, and Print shop's hardware integration needs local helpers. See the linked READMEs for chat prompts, code examples and troubleshooting.

## Install from a checkout

```sh
git clone https://github.com/PaulKinlan/pi-roam-plugins.git
cd pi-roam-plugins
pi-roam plugin install "$PWD/agent-input"
```

Repeat only the last command with another folder name to add another plugin. **Don't install the repository root or its Git URL unless you want the full collection.** Don't register the same plugin from two sources. [Interactive cards](interactive-cards/) is shared source, not a plugin. [Interactive chat](INTERACTIVE-CHAT.md) explains when to use forms, widgets or MCP Apps.

## Update or remove one plugin

- **ZIP:** back up local edits, extract the new version separately, review the diff and replace the folder at the same path. Avoid overlaying obsolete files. For MCP Apps reinstall its local dependencies. Run `pi-roam apply`.
- **Checkout:** use `git pull --ff-only`, review changes, update local MCP dependencies if installed, then `pi-roam apply`. Apply can reload changes from other local sources too.
- **Remove:** use Plugins or `pi-roam plugin remove "$PWD/goal-loops"` from the parent folder. Removing a source doesn't delete its stored data.

## Update and test

For development only, run `npm ci` from the repository root. Browser tests require Chrome or Chromium (`CHROMIUM_BIN` can specify the executable). Example:

```sh
npm run check --workspace goal-loops
npm test --workspace goal-loops
npm run test:page --workspace agent-input
```

For MCP tests, install the local servers as above. See [SECURITY.md](SECURITY.md) before committing. For a new plugin, follow [the repository checklist](AGENTS.md).

## Snapshots

[Releases](https://github.com/PaulKinlan/pi-roam-plugins/releases) archive tagged source. Starting with `snapshot-002`, releases also include individual plugin ZIPs and `SHA256SUMS`. Download the checksum file alongside a ZIP and verify it with `sha256sum -c --ignore-missing SHA256SUMS` on Linux. The release tag identifies the snapshot of the collection; each plugin has its own version.

To prepare a release locally, run `bash scripts/package-plugins.sh` from a clean commit with the Pi Roam CLI, Node, Gitleaks, Git, Bash 4+, unzip and sha256sum available. Review the files under `release-zips/<commit>/` before uploading. The script does not publish anything.
