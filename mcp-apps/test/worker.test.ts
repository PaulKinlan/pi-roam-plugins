import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
it("persists only the id in nested call subjects, not UI HTML or metadata", async () => {
	const server = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, ctx);
	try {
		const h = await testHarness(server, { plugins: [ROOT] }, ctx);
		try {
			h.respond([
				fauxAssistantMessage(
					[fauxToolCall("codemode", { code: `return await tools.paul__mcp_apps__app__show({app:'clock'})` })],
					{ stopReason: "toolUse" },
				),
				fauxAssistantMessage([fauxText("Done.")]),
			]);
			assert.equal((await h.ask("Show clock", ctx)).status, "done");
			const result = h.results().at(-1)!;
			assert.equal(result.isError, false, result.text);
			const data = JSON.parse(result.text.slice(result.text.indexOf("{")));
			assert.equal(typeof data.id, "string");
			assert.equal(new Date(data.text).toISOString(), data.text);
			assert.deepEqual(Object.keys(data).sort(), ["id", "text"]);
			await h.restart(ctx);
			const root = await (await h.harness(ctx)).durable.root(ctx);
			const snap = await root.context(ctx);
			const calls = snap.entries.flatMap(
				(entry) =>
					(entry.model?.[0] as { details?: { calls?: { name: string; subject?: unknown }[] } } | undefined)
						?.details?.calls ?? [],
			);
			assert.deepEqual(calls.find((c) => c.name === "paul__mcp_apps__app__show")?.subject, { id: data.id });
		} finally {
			await h.close(ctx);
		}
	} finally {
		await server.close(ctx);
	}
});
