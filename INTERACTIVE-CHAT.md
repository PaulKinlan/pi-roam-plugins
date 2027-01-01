# Interactive chat in Pi Roam 1.12

## Choose a surface

| Ask Pi | What runs | What survives reload |
| --- | --- | --- |
| Show my print queue | Print Shop native result | Current visible jobs, not historical jobs |
| Show the printer's saved status without refreshing | Print Shop native result | Latest stored report, including age and errors |
| Inspect this modelling project | Print Shop project card | Project reference; latest scan and build |
| Inspect this SDLC pipeline | SDLC native result | Current pipeline visible to the reader |
| Create a Code Dashboard board | Code Dashboard native result | Reference to the created board |
| Make a shared checklist widget and present it inline | Pi HTML widget + Inline Widgets | Pinned source version and shared widget state, not unsaved DOM input |
| Show the interactive MCP budget allocator | MCP Apps | Initial result and app resource, not subsequent slider movements |
| Ask me to choose a material and quantity before continuing | Agent Input | Outstanding request or submitted answer; drafts are local |

The first six plugins in use are Print Shop, Code Dashboard, SDLC, Inline Widgets, MCP Apps and Agent Input. GitHub Inbox also has native results but is not installed. Refreshing a dashboard or pipeline can contact GitHub. Mounting a card does not request a refresh. The Print Shop queue is a job list, not the printer's firmware queue.

## Lifecycle and boundaries

1. Server facets own data and permissions. Worker facets expose tools to an agent, not to the browser. A completed call can attach a small `subject` identifying its result. For creation, use the returned ID. Avoid HTML, credentials and full object copies in that subject.
2. The web facet registers a tool card. Roam 1.12 calls `hasResult` as a boolean and places results after the call or settled Code Mode script. A direct call can use arguments or recorded output. A nested call uses the recorded subject, not a potentially truncated argument preview. This is not an arbitrary Markdown embed or streaming HTML renderer.
3. Each viewer resolves the target and holds it with their own permissions. A transcript reference is not a read grant. Permission changes can remove a view. This does not redact ordinary tool text already recorded in a conversation. Keep sensitive material out of both.
4. For installed application data use a native React result. `interactive-cards/README.md` describes the shared source and vendor checks. This is not a runtime plugin. Print Shop keeps its domain-specific cards. The other native consumers use checked-in copies because Pi restricts cross-root imports.
5. For agent-authored UI, create a normal HTML widget and pass the returned `{widget,version}` to `paul__inline_widgets__tools__present`. The official HostedView retains the widget sandbox and access controls. For MCP, `paul__mcp_apps__app__show({app:'clock'})` creates a session thing; the UI exchanges protocol messages through a frame-specific SDK bridge. Only the approved catalog is available. See `mcp-apps/README.md` for the security model and installation.
6. For a blocking question use `agent_input__ask` in the main conversation. A Pi request parks the original task, appears in the Inbox and resumes with the first accepted reply or a decline. All fields are required; numbers return as strings. Use for non-sensitive preferences only, never as authorization. Unlike a form, an MCP message is a proposed new turn: it requires host-side review and Send permission.

## Install and verify

Use Pi's Plugins controls to install each intended plugin from its absolute directory under `/home/paulkinlan/Code/pi-plugins/`. Leave the installed Pi distribution alone. Keep the built-in transcript, widget, session and request dependencies available. Prepare MCP dependencies and the static browser bridge before installing it. Apply after local changes and check both rollout failures and subsequent page errors. Disable an individual plugin to stop rendering its surface; this is not a data deletion operation.

From `pi-plugins/` with Pi Roam 1.12 and Chromium available:

```sh
set -e
for p in print-shop code-dashboard sdlc github-inbox inline-widgets agent-input mcp-apps interactive-cards; do
  (cd "$p" && npm run check && npm test)
  if [ "$p" != interactive-cards ]; then (cd "$p" && npm run test:page); fi
done
node --import @earendil-works/pi-roam/v1/testing/register --test --test-timeout=45000 interactive-workflow.test.mts
```

Acceptance run: 259 package tests plus one combined Chromium workflow. The latter creates an isolated Pi, uses a scripted model and real Code Mode calls, checks the queue, widget and official clock in a signed-in chat, triggers a follow-up tool via keyboard, dismisses a message, reloads at phone width, then confirms a message and verifies the next model reply. Set `CARD_SHOTS` to an existing directory to capture both viewport sizes. No real printer or GitHub account is needed.
