import assert from "node:assert/strict";
import { it } from "node:test";
import { invoke, resourceUri } from "../client.ts";

it("allows only listed read-only app tools", async () => {
	await assert.rejects(invoke(process.cwd(), "other", "{}"));
	await assert.rejects(invoke(process.cwd(), "clock", "{}", "other"));
	await assert.rejects(invoke(process.cwd(), "clock", "null"));
	assert.throws(() => resourceUri({ ui: { resourceUri: "https://invalid.example/" } }));
	assert.equal(resourceUri({ "ui/resourceUri": "ui://time" }), "ui://time");
	const reply = await invoke(process.cwd(), "clock", "{}", "get-time");
	assert.equal(reply.html, "");
	assert.equal(JSON.parse(reply.result).structuredContent.time, reply.summary);
});
