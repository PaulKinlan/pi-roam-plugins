// The code dashboard on a session's worker: its kind's tools for the agents, `make` (a board in the session or a place)
// and `refresh` (scan ~/Code and GitHub again). Each tool opens the board it acts on for its call, as the agents, with
// the tick it needs there (`getThingWith`).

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
import { BoardId, BoardKind } from "./contract.ts";

export default defineFacet((_host, self) => {
	thingTools(self, BoardKind, {
		description:
			"Code dashboard boards: every project in ~/Code with its git and GitHub state, an LLM review and next step for each, and the focus list of what to do next. The scan runs on This device and reads GitHub through the `gh` sign-in.",
		tools: ({ here }) => [make(here), refresh()],
	});
});

/** Where a board's id comes from, as the tools' descriptions say it. */
const BOARD_FROM = `\`board\` from ${agentTool(Workspace.name, "things")} or a make's answer`;

/** paul__code_dashboard__board__make: a board in the session, or in `workspace`. */
function make(here: SessionObjects["here"]) {
	return defineTool({
		name: "make",
		subject: (_args, outcome) => {
			const value = outcome?.structuredOutput;
			const board = value && typeof value === "object" && !Array.isArray(value) ? value.board : null;
			return { board: typeof board === "string" ? board : null };
		},
		description: `Makes a code dashboard board in your session, or in a place (${WORKSPACE_FROM}). It starts empty; then call refresh to scan ~/Code and GitHub. Answers \`{ board }\`. ${MAKER_NOTE}`,
		parameters: obj({ workspace: opt(WorkspaceId), name: str({ min: 1, max: 200 }) }),
		structuredOutputSchema: obj({ board: BoardId }),
		execute: async ({ workspace, name }, _api, context) =>
			answered({
				board: await chord((ctx) => makeAsAgents(here, workspace, BoardKind, { name, input: {} }, ctx), context),
			}),
	});
}

/** paul__code_dashboard__board__refresh: scans ~/Code and GitHub again for a board. */
function refresh() {
	return defineTool({
		name: "refresh",
		subject: ({ board }) => ({ board }),
		description: `Scans ~/Code and GitHub again for a board (${BOARD_FROM}) on This device, and rewrites its scan. Takes a while (git state of every repository, GitHub issues, pull requests and checks, open beads). Answers \`{ projects }\`: how many projects the scan found.`,
		parameters: obj({ board: BoardId }),
		structuredOutputSchema: obj({ projects: int() }),
		execute: async ({ board }, _api, context) =>
			answered({
				projects: await chord(
					async (ctx) => (await (await getThingWith(BoardKind, board, "write", ctx)).refresh(ctx)).projects,
					context,
				),
			}),
	});
}
