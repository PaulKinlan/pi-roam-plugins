import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText } from "@earendil-works/pi-roam/v1/worker";

const root = fileURLToPath(new URL("../", import.meta.url));
it("continues a real harness run, verifies, and leaves subsequent chat alone", async (t) => {
	const server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, ctx);
	const h = await testHarness(server, { plugins: [root] }, ctx);
	t.after(async () => {
		try {
			await h.close(ctx);
		} finally {
			await server.close(ctx);
		}
	});
	const seen: string[] = [];
	h.respond(
		["progress", "checked\nGOAL READY", "tests passed\nGOAL VERIFIED", "hello", "no data", "invalid baseline"].map(
			(text) =>
				({ messages }) => {
					seen.push(JSON.stringify(messages.findLast((m) => m.role === "user")?.content));
					return fauxAssistantMessage([fauxText(text)]);
				},
		),
	);
	assert.equal((await h.ask("/goal fix tests", ctx)).status, "done");
	assert.equal(seen.length, 3, JSON.stringify(seen));
	assert.match(seen[0], /Loop instructions/);
	assert.match(seen[1], /Work round 2/);
	assert.match(seen[2], /Verification pass/);
	await h.ask("hello", ctx);
	assert.equal(seen.length, 4);
	assert.doesNotMatch(seen[3], /Loop instructions/);
	await h.ask("/autoresearch reduce latency", ctx);
	assert.equal(seen.length, 6);
	assert.match(seen[5], /No valid/);
	assert.deepEqual(h.errors, []);
});
