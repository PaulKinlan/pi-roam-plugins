# Inline widgets

Show a saved Pi Roam HTML widget inside a conversation. Readers can use it without opening another tab. The card references a widget and version; it does not copy its HTML or state into the transcript.

## Install this plugin only

[Download inline-widgets.zip](https://github.com/PaulKinlan/pi-roam-plugins/releases/latest/download/inline-widgets.zip) and extract it to a permanent location on the Pi Roam machine. From the directory containing `inline-widgets/`, run:

```sh
pi-roam plugin install "$PWD/inline-widgets"
```

Requires Pi Roam 1.12 and Node.js 26.15.1 or newer. No `npm install` or other plugin from this repository is needed. You can also use the same commands from the repository root. Review the source before installing. [Updates and removal](https://github.com/PaulKinlan/pi-roam-plugins#update-or-remove-one-plugin).

## Try it

Keep Pi's HTML widgets, transcript and harness plugins enabled. Then ask in chat:

> Create a release checklist widget in this session with a collapsible note about running tests before publishing. Show it inline, without opening a tab.

![Inline widget with the Open widget link, version selector and an expanded release checklist](screenshots/checklist.png)

Select **Open widget** for the normal widget view. The version control changes only the version displayed on this card for you.

## Code Mode example

This is agent code, not a shell command. Omit `workspace` so the widget is created in this session.

```js
const { widget, version } = await tools.pi__html_widgets__widget__make({
  name: 'Release checklist',
  html: '<details open><summary>Release checklist</summary><p>Confirm the build and run tests before publishing.</p></details>'
});
return await tools.paul__inline_widgets__tools__present({ widget, version });
```

To present an existing widget, pass the ID and version returned by its read, write or edit tool. You don't need to make a second widget.

## Sharing and troubleshooting

- The initial version is pinned. **State is shared across versions** if the widget uses Pi's state API. Selecting an older version does not roll back that state. Ordinary unsaved DOM edits do not persist.
- Both the agent and each reader need access through the session. If the card says **Widget unavailable**, check the widget still exists, the version was saved, and the reader can access it. Presenting a widget doesn't grant access.
- The standard Pi widget sandbox still applies. Use [MCP Apps](https://github.com/PaulKinlan/pi-roam-plugins/tree/main/mcp-apps/) instead for an approved server-backed app, or [Agent input](https://github.com/PaulKinlan/pi-roam-plugins/tree/main/agent-input/) when the agent must wait for a response.
- If the presentation tool is missing, check the **Present a widget** switch and tool visibility in Settings. Switching it off prevents new presentations.

## Development

From this folder after [setup](https://github.com/PaulKinlan/pi-roam-plugins#update-and-test), run `npm run check`, `npm test` and `npm run test:page`. The browser test runs widget code in the sandbox, revokes access and checks that the frame disappears.
