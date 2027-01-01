# Agent input

Adds `agent_input__ask` to main conversations. Ask the agent to collect structured choices before proceeding. A session participant or above may answer in the transcript or Inbox; the first response settles the request. Decline returns a non-resolved status. No separate answer turn is submitted. Use only for non-sensitive data, not authentication, authorisation or secrets.

Example arguments:

```json
{"question":"What should we review?","fields":[{"key":"areas","kind":"multiple","label":"Review areas","choices":["Security","Performance"]},{"key":"count","kind":"number","label":"Reviewers","choices":[]}]}
```

All fields required. `text` and `number` take empty choices. `single` and `multiple` take 2–10 distinct options and require at least one selection. Returns `{"status":"resolved","answers":[{"key":"areas","values":["Performance"]},{"key":"count","values":["2"]}]}`. Check status before using answers. Responses are ordered by field; numeric values remain strings. Draft edits are local, not persisted. The request and waiting tool are durable. Install only on trusted Pi instances. Test using `npm run check`, `npm test`, `npm run test:page`.
