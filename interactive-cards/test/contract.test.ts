import assert from "node:assert/strict";
import { it } from "node:test";
import { cardSource } from "../card-contract.ts";

const call = { name: "make", args: { kind: "object", value: { id: "request" } }, output: '{"id":"made"}' } as const;
it("only parses JSON output on the selected direct creation verb", () => {
	assert.equal(cardSource(call, "make")?.id, "made");
	assert.equal(cardSource(call, "other")?.id, "request");
	for (const output of [undefined, "", "{", "[]", "null", '"text"', "1"])
		assert.equal(cardSource({ ...call, output }, "make"), undefined);
});
it("never falls back to request arguments or output after a nested call", () => {
	assert.equal(cardSource({ ...call, subject: { id: "actual" } }, "make")?.id, "actual");
	assert.equal(cardSource({ ...call, subject: null }, "make"), undefined);
	assert.equal(cardSource({ args: { kind: "cut", text: "..." } }), undefined);
});
