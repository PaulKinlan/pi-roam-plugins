import { defineFacet, type JsonObject, obj, opt, str } from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	getThingWith,
	MAKER_NOTE,
	makeAsAgents,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { approved, catalog } from "./catalog.ts";
import { AppId, AppKind } from "./contract.ts";
export default defineFacet((_host, self) => {
	thingTools(self, AppKind, {
		description: "Show approved interactive MCP Apps inside this chat.",
		tools: ({ here }) => [
			defineTool({
				name: "show",
				description: `Show an interactive MCP app in this session. app: ${catalog.map((a) => `${a.id}: ${a.description}`).join("; ")} args: JSON object encoded as text. Returns the new thing id and text. ${MAKER_NOTE}`,
				parameters: obj({ app: str(), args: opt(str({ max: 8192 })) }),
				structuredOutputSchema: obj({ id: AppId, text: str() }),
				subject: (_, outcome): JsonObject => {
					const answer = outcome?.structuredOutput;
					return answer && typeof answer === "object" && !Array.isArray(answer) && typeof answer.id === "string"
						? { id: answer.id }
						: {};
				},
				execute: async ({ app, args }, _api, context) =>
					answered(
						await chord(async (ctx) => {
							const id = await makeAsAgents(
								here,
								undefined,
								AppKind,
								{ name: approved(app).title, input: { app, args: args ?? "{}" } },
								ctx,
							);
							const ref = await getThingWith(AppKind, id, "read", ctx);
							return { id, text: ref.summary.value };
						}, context),
					),
			}),
		],
	});
});
