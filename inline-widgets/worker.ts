import { defineFacet, withTicks } from "@earendil-works/pi-roam/v1";
import { WidgetKind } from "@earendil-works/pi-roam/v1/html-widgets";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, switchedTools, switchesTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { PRESENT, Presentation, SWITCHES, TITLE, ToolsKind } from "./contract.ts";

export const present = defineTool({
	name: PRESENT,
	description:
		"Show a saved HTML widget inline in this conversation. Pass {widget,version} from pi__html_widgets__widget__make (omit workspace there), or the widget id and a version from its read/write/edit. It must be reachable through this session. Returns the same reference. Do not also open a tab unless requested.",
	parameters: Presentation,
	structuredOutputSchema: Presentation,
	replay: "safe",
	subject: ({ widget, version }) => ({ widget, version }),
	execute: async ({ widget, version }, _api, context) => {
		await chord(async (ctx) => {
			if (ctx.principal?.kind !== "worker") throw new Error("A session worker is required.");
			// Deliberately no fallback to an unrelated workspace. The viewer opens through this session too.
			const ref = await ctx.get(WidgetKind.contract, { workspace: ctx.principal.session, thing: widget });
			const read = withTicks(ref, "read");
			if (!read || version > read.newest.value.version)
				throw new Error("Widget version unavailable in this session.");
		}, context);
		return answered({ widget, version });
	},
});
export default defineFacet((_host, self) => {
	switchedTools(self, ToolsKind, [present]);
	switchesTools(self, ToolsKind, {
		description: "Present HTML widgets inline in chat instead of opening a tab.",
		names: SWITCHES,
		seed: TITLE,
	});
});
