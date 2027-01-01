# Agent input

Ask the people in a Pi Roam session a structured question and wait for one answer. The first participant to respond settles the request for everyone. This is useful when the next step depends on a choice, not when you need a vote or proof of identity.

## Install this plugin only

[Download agent-input.zip](https://github.com/PaulKinlan/pi-roam-plugins/releases/latest/download/agent-input.zip) and extract it to a permanent location on the Pi Roam machine. From the directory containing `agent-input/`, run:

```sh
pi-roam plugin install "$PWD/agent-input"
```

Requires Pi Roam 1.12 and Node.js 26.15.1 or newer. No `npm install` or other plugin from this repository is needed. You can also use the same commands from the repository root. Review the source before installing. [Updates and removal](https://github.com/PaulKinlan/pi-roam-plugins#update-or-remove-one-plugin).

## Try it

In a **main conversation**, ask:

> Before you write the review, use Agent input to ask me for the style (Brief or Long), topics (Security, Design, or both), reviewer count and team name. Wait for the form, then draft the review plan.

![Review form with Brief, Security and Design selected, a count of 3 and the team name Blue](screenshots/review.png)

In the transcript or Inbox, complete all fields and select **Send answers**. A Participant or above can answer. The waiting tool resumes directly; you don't need to send another chat message. **Decline** ends the wait without providing answers.

## Tool example

The main agent calls `agent_input__ask` directly with these arguments:

```json
{
  "question": "What should we review?",
  "fields": [
    {"key":"areas", "kind":"multiple", "label":"Review areas", "choices":["Security","Performance"]},
    {"key":"count", "kind":"number", "label":"Reviewers", "choices":[]}
  ]
}
```

One possible reply:

```json
{"status":"resolved","answers":[{"key":"areas","values":["Performance"]},{"key":"count","values":["2"]}]}
```

## Handle replies safely

- Check `status === "resolved"` before using `answers`. Values come back in field order as strings, including numbers. Validate the range before using a number as a budget or count.
- Use 1–8 required fields. Each key must start with a letter and contain only letters, digits, `_` or `-`. Keys must be unique. `text` and `number` need `choices: []`; `single` and `multiple` need 2–10 distinct, nonblank choices.
- Keep questions non-sensitive. Other participants may see the answers. Never collect secrets or use the response to authorize a privileged operation.
- If the form disappears, check whether someone else answered. The request survives a restart, but an unsent draft is local to the open form. If a subagent needs input, have the main agent ask.

## Development

From this folder after [setup](https://github.com/PaulKinlan/pi-roam-plugins#update-and-test), run `npm run check`, `npm test` and `npm run test:page`. The browser test covers required fields, ordering, and declining.
