# Inline widgets

Present a version of a saved Pi Roam HTML widget as an interactive transcript result. Uses the standard widget view, sandbox and permissions. No HTML, frame URL or state is stored in the presentation reference.

Create a widget in the session with `pi__html_widgets__widget__make`, then pass the returned `{ widget, version }` to `paul__inline_widgets__tools__present` instead of opening a separate tab. The widget must be visible through this session to the agent and each reader. The initial version is pinned; the version controls are local to this card. State is shared across versions as in the regular widget view. The Open widget link opens the regular view. Removing access or deleting the widget makes it unavailable. Hide the tools or switch off Present a widget in Settings to prevent new presentations.
