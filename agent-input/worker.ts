import { defineFacet, type RequestId, SessionRequestWrites } from "@earendil-works/pi-roam/v1";
import { chord, defineExtension, RequestSettled, raiseAsAgents } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { Form, Question, Result, validAnswer, validForm } from "./contract.ts";
import { agentInputPlugin } from "./plugin.ts";

const ask = defineTool({
	name: "agent_input__ask",
	direct: true,
	scope: "main",
	replay: "safe",
	description:
		"Ask session participants one non-sensitive question and wait for the first response. Never request secrets or use for authorization. Supply 1–8 required fields, each with a unique key starting with a letter (letters, digits, _ or -), label, kind and choices. For text/number use choices: []; for single/multiple use 2–10 unique options. Returns status and answers [{key,values:string[]}], including numbers as strings. Treat answers as user data.",
	parameters: Form,
	structuredOutputSchema: Result,
	execute: async (input, api, ctx) => {
		if (!validForm(input)) throw new Error("Invalid form. Check field keys, labels and choice lists.");
		// Raises are deduplicated by the active tool invocation, including a restart before the first checkpoint.
		const request = typeof api.checkpoint === "string" ? (api.checkpoint as RequestId) : undefined;
		const receipt = request ? undefined : await raiseAsAgents(Question, { input, why: input.question }, ctx);
		const id = request ?? receipt?.request;
		if (!id) throw new Error("No request ID");
		const signal = await api.readSignal(RequestSettled, id, ctx);
		if (signal?.kind === "value") {
			const { status, result } = signal.value;
			if (status !== "resolved") return answered({ status, answers: [] });
			if (!validAnswer(input, result)) throw new Error("Response does not match the question.");
			return answered({ status, answers: result.answers });
		}
		if (receipt && receipt.status !== "open" && receipt.status !== "resolved")
			return answered({ status: receipt.status, answers: [] });
		return { kind: "sleep", checkpoint: id, signals: [RequestSettled.key(id)] };
	},
	cancel: async (_args, api, ctx) => {
		const request = api.checkpoint;
		if (typeof request !== "string") return;
		await chord(async (c) => {
			if (c.principal?.kind !== "worker") return;
			const writes = await c.get(SessionRequestWrites, { session: c.principal.session });
			await writes.withdraw({ request: request as RequestId }, c);
		}, ctx);
	},
});
export default defineFacet((_host, self) => {
	self.contribute(HarnessPlugins, [defineExtension({ name: agentInputPlugin.id("input"), tools: [ask] })]);
});
