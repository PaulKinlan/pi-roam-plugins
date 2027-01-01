// The GitHub inbox on a session's worker: its kind's tools for the agents, `make` (an inbox in the session or a
// place) and `refresh` (read GitHub again). Each tool opens the inbox it acts on for its call, as the agents, with the
// tick it needs there (`getThingWith`).

import { agentTool, defineFacet, int, obj, opt, str, Workspace, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	getThingWith,
	MAKER_NOTE,
	makeAsAgents,
	type SessionObjects,
	thingTools,
	WORKSPACE_FROM,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { InboxId, InboxKind } from "./contract.ts";

export default defineFacet((_host, self) => {
	thingTools(self, InboxKind, {
		description:
			"GitHub inboxes: the GitHub issues and pull requests across the account's projects that need attention, read through the `gh` sign-in on This device.",
		tools: ({ here }) => [make(here), refresh()],
	});
});

/** Where an inbox's id comes from, as the tools' descriptions say it. */
const INBOX_FROM = `\`inbox\` from ${agentTool(Workspace.name, "things")} or a make's answer`;

/** paul__github_inbox__inbox__make: an inbox in the session, or in `workspace`. */
function make(here: SessionObjects["here"]) {
	return defineTool({
		name: "make",
		subject: (_args, outcome) => {
			const value = outcome?.structuredOutput;
			const inbox = value && typeof value === "object" && !Array.isArray(value) ? value.inbox : null;
			return { inbox: typeof inbox === "string" ? inbox : null };
		},
		description: `Makes a GitHub inbox in your session, or in a place (${WORKSPACE_FROM}). It starts empty; then call refresh to read GitHub. Answers \`{ inbox }\`. ${MAKER_NOTE}`,
		parameters: obj({ workspace: opt(WorkspaceId), name: str({ min: 1, max: 200 }) }),
		structuredOutputSchema: obj({ inbox: InboxId }),
		execute: async ({ workspace, name }, _api, context) =>
			answered({
				inbox: await chord((ctx) => makeAsAgents(here, workspace, InboxKind, { name, input: {} }, ctx), context),
			}),
	});
}

/** paul__github_inbox__inbox__refresh: reads GitHub again for an inbox. */
function refresh() {
	return defineTool({
		name: "refresh",
		subject: ({ inbox }) => ({ inbox }),
		description: `Reads GitHub again for an inbox (${INBOX_FROM}), through the gh sign-in on This device. Answers \`{ items }\`: how many issues and pull requests need the reader now.`,
		parameters: obj({ inbox: InboxId }),
		structuredOutputSchema: obj({ items: int() }),
		execute: async ({ inbox }, _api, context) =>
			answered({
				items: await chord(
					async (ctx) => (await (await getThingWith(InboxKind, inbox, "write", ctx)).refresh(ctx)).items.length,
					context,
				),
			}),
	});
}
