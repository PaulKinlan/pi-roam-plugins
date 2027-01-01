# @paul/interactive-cards

A Pi Roam 1.12 source library for web facets, not a runtime plugin. It registers native tool results. It does not install a host, create a registry or persist a second copy of application data.

## See a card in chat

Install [Code dashboard](../code-dashboard/) and ask **“Create a dashboard named Repositories and refresh it once.”** Reopen that result in the transcript after a later scan A previously saved result can still show the last known projects when a subsequent scan fails. The warning explains why the list may be stale.

![Dashboard result displaying a failed-scan warning and the last saved project action](screenshots/summary.png)

## Example: resolve a board

This example uses the dashboard's `BoardKind`, `BoardId` and `BoardResult`. `defineResult` returns a registration function; call `registerResults(self)` in the web facet. See [the complete implementation](../code-dashboard/result-card.tsx).

```ts
import { agentTool } from '@earendil-works/pi-roam/v1';
import { cardSource, type TargetCall } from './card-contract.ts';
import { defineResult } from './card-web.tsx';

function targetOf(call: TargetCall) {
  const source = cardSource(call, agentTool(BoardKind.name, 'make'));
  if (typeof source?.board !== 'string' || !source.board) return;
  return { thing: source.board as BoardId };
}
export const registerResults = defineResult(BoardKind, ['refresh', 'make'], targetOf, BoardResult);
```

Test direct calls, nested calls, a missing subject and a reader whose access was revoked. A stored ID locates a thing; it never grants permission. Avoid storing tokens, full tool output or private snapshots in a subject.

## Using it

`./contract` exports `cardSource`, `TargetCall`, `CardTarget` and `ResultProps`. `./web` exports `defineResult`, `useCardLocation` and `ResultFrame`. Both exports ship as source. See `../code-dashboard/result-card.tsx`, `../sdlc/result-card.tsx` and `../github-inbox/result-card.tsx` for working integrations.

1. In the worker, define `subject` on each tool. Keep only the identifier and necessary selectors from the final arguments. For creation, read the new identifier from `outcome?.structuredOutput`. Keep the subject within Durable's 1,024-character limit.
2. In the web facet, use `cardSource(call, optionalCreationToolName)` to read a recorded nested subject, direct call arguments, or the JSON output of a direct creation tool using `answered`. Pass the complete installed creation tool name. A missing nested subject never falls back to the original request. Validate the source before constructing a target, returning `undefined` when unusable.
3. Call `defineResult(Kind, ["refresh"], targetOf, MyResult)` once at module scope, then call the function it returns with the web facet's `self`. Results register for successful calls with a target. The transcript decides placement.
4. In `MyResult`, pass `useCardLocation(Kind, session, target.thing)`'s workspace and optional thing to `useThing`. Pass that location and the resulting hold into `ResultFrame` with translated labels and a local class name. Only render data from a ready hold. The result follows the current reader's permissions and the latest state, not a historical snapshot. Mounting a result should not perform writes.

## Updating the checked-in copies

The local plugins must load independently, without installing a package or importing outside their plugin root. Edit `card-contract.ts` and `card-web.tsx` here, never in the consumers. From this folder run:

```sh
npm run vendor
npm run check
npm test
```

`vendor.mjs` copies only those two files into `code-dashboard/`, `sdlc/` and `github-inbox/`. `node vendor.mjs --check` detects any drift without writing. Run `npm run check`, `npm test` and `npm run test:page` inside each consumer too. These commands use the existing parent dependencies. No install or Pi Apply is part of this workflow.
