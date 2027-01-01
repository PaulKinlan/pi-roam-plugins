import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { builtInPlugin, TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { PRESENT } from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
it("presents a saved widget by reference through Code Mode and rejects unknown versions", async () => {
	const server = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, ctx);
	try {
		const h = await testHarness(server, { plugins: [ROOT, builtInPlugin("html-widgets")] }, ctx);
		try {
			async function script(code: string) {
				h.respond([
					fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
					fauxAssistantMessage([fauxText("Done.")]),
				]);
				assert.equal((await h.ask("Present the widget.", ctx)).status, "done");
				return h.results().at(-1)!;
			}
			const result = await script(
				`const made=await tools.pi__html_widgets__widget__make({name:'Greeting',html:'<p>Secret content</p>'});return await tools.${PRESENT}(made);`,
			);
			assert.equal(result.isError, false, result.text);
			const data = JSON.parse(result.text.slice(result.text.indexOf("{")));
			assert.equal(typeof data.widget, "string");
			assert.deepEqual(data, { widget: data.widget, version: 1 });
			await h.restart(ctx);
			const root = await (await h.harness(ctx)).durable.root(ctx);
			const snapshot = await root.context(ctx);
			const calls = snapshot.entries.flatMap((entry) => {
				const message = entry.model?.[0] as
					| { details?: { calls?: { name: string; subject?: unknown }[] } }
					| undefined;
				return message?.details?.calls ?? [];
			});
			assert.deepEqual(calls.find((call) => call.name === PRESENT)?.subject, data);
			const invalid = await script(
				`return await tools.${PRESENT}({widget:${JSON.stringify(data.widget)},version:2});`,
			);
			assert.equal(invalid.isError, true, invalid.text);
			assert.match(invalid.text, /unavailable/);
		} finally {
			await h.close(ctx);
		}
	} finally {
		await server.close(ctx);
	}
});
