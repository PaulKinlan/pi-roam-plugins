# MCP Apps

Show an approved interactive application in a Pi Roam conversation. Ask “Show the MCP budget allocator” or “Show the interactive server clock”. Budget and benchmark data are simulated, not personal finances. Get Server Time asks the server again. Reload app returns to the saved initial result, not a new tool invocation.

## Install this plugin only

[Download mcp-apps.zip](https://github.com/PaulKinlan/pi-roam-plugins/releases/latest/download/mcp-apps.zip) and extract it to a permanent location on the Pi Roam machine. From the directory containing `mcp-apps/`, run:

```sh
npm ci --prefix mcp-apps --workspaces=false --ignore-scripts --omit=dev --legacy-peer-deps
pi-roam plugin install "$PWD/mcp-apps"
```

Requires Pi Roam 1.12 and Node.js 26.15.1 or newer. The first command installs the approved servers locally using the included lockfile. It does not run package scripts. The browser bridge is prebuilt. You can also use the same commands from the repository root. Review the source before installing. [Updates and removal](https://github.com/PaulKinlan/pi-roam-plugins#update-or-remove-one-plugin).

Upgrading an existing installation? See [the 0.1.1 upgrade steps](CHANGELOG.md) if Pi reports **needs install** after Apply.

## Try the clock

> Show the interactive MCP server clock here in chat. Don't send any follow-up messages.

![Server time app with Get Server Time inside the frame and Reload app and Expand controls above it](screenshots/clock.png)

Select **Get Server Time** to fetch a fresh value. **Expand** gives the frame more room. Use **Reload app** to reset its local controls. A message prepared by the app is only a preview until you choose to send it.

For the other demo, ask **“Show the simulated budget allocator inline.”** In Code Mode, the agent runs:

```js
return await tools.paul__mcp_apps__app__show({ app: 'budget' });
```

If the clock doesn't load, check that `node_modules/@modelcontextprotocol/server-basic-vanillajs/dist/index.js` exists **inside this plugin folder** and `viewer/bridge.js` is present. A workspace-only dependency install may put the server in the wrong directory. Reinstall local dependencies as described above. For an unavailable saved app, verify that the reader still has access.

## How to use

Call `paul__mcp_apps__app__show({app:'budget'})` or `paul__mcp_apps__app__show({app:'clock'})` in Code Mode. Returns `{id,text}`. The same saved result opens in a larger view via Open app. An uninstalled plugin cannot render its card; reinstall it to read the saved things. Moving a thing out of the session may leave its inline link unavailable. The app itself can be opened in its new place.

The host uses `@modelcontextprotocol/ext-apps` 2.2.0, plus Pi's MCP client. The two example servers are the published, unmodified `server-basic-vanillajs` and `server-budget-allocator` 2.2.0 packages. Each call uses an isolated short-lived stdio connection, not a server from `mcp.json`. The existing Pi MCP plugin doesn't expose its resource reader, UI negotiation, or complete metadata through its public contracts. Ordinary MCP calls are unchanged.

The server advertises `io.modelcontextprotocol/ui`, reads the modern or legacy resource URI, requires `text/html;profile=mcp-app` and stores the bounded resource and tool result as a Pi thing. A Code Mode subject carries only its ID. People who can view the thing can see the original app input and output, including app-only metadata. Agents get only the summary through this plugin. Don't put secrets in app input, results or metadata.

## Host policy

- Only approved, self-contained apps for public, read-only data. No model-selected executable, endpoint, command line, inherited credentials or shell. The installed MCP server program is trusted server-side code, not sandboxed by the iframe. Inspect it before adding it.
- Each frame load needs a fresh signed URL and a current viewer grant. CSP and iframe sandbox allow scripts without same-origin access. No remote subresources, external network calls, forms, popups, nested frames or top navigation are granted. The SDK transport binds to this frame's window. The view closes the bridge when unmounted. Tools called by the app are checked against its own allowlist on the server.
- App messages in a transcript are single text blocks, up to 4,000 characters, prefixed with the app title. A separate host control previews the text. Only an explicit Send by a reader with Send permission submits a follow-up in the main conversation. Do not use this for approval of privileged actions. The app cannot read the conversation or invoke arbitrary Pi tools.
- Unsupported: external link opening, sampling, downloads, model context updates, private/authenticated apps, arbitrary resource proxies and long-lived stateful server sessions. Example controls for unsupported capabilities may remain visible. Local controls reset on remount. Use HTML widgets for shared mutable state.

## Adding an app

1. Review and pin a trusted Node stdio server with a `--stdio` mode in `package.json`. Use only repeatable read-only tools: creation can be interrupted and every follow-up starts a new connection.
2. Add an entry in `catalog.ts` with a stable unique ID, title, server module path relative to this plugin's `node_modules`, entry tool, permitted follow-up tool names and agent description. Never reuse an ID for a different server. The tool accepts optional `args` as a JSON object encoded as a string (8,192 characters maximum).
3. Test both the server and its actual app in Chromium. If it requires unsupported capabilities, leave it disabled. Update the lockfile, build and Apply.

## Build and tests

From a repository checkout, run `npm ci` at the root, then the local MCP dependency command under **Install this plugin only**. From `mcp-apps/` run:

```sh
npm run build
npm run check
npm test
npm run test:page
```

`build.mjs` bundles the browser-only SDK exports from `viewer/bridge.d.ts` into `viewer/bridge.js`. This removes unused dynamic imports from the SDK client which Pi Roam otherwise rejects. Regenerate after dependency changes. The combined transcript test in `../interactive-workflow.test.mts` also exercises the real facet loader; component tests alone cannot detect these packaging errors.
