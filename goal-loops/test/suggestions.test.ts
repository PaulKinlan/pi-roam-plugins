import assert from "node:assert/strict";
import { it } from "node:test";
import { parse } from "../loop.ts";
import { suggestions } from "../suggestions.ts";

it("offers both slash commands, filters by prefix and inserts a parseable command", () => {
	const items = (query: string) => suggestions(query, { goal: "Goal", autoresearch: "Research" });
	assert.deepEqual(
		items("").map((x) => x.insert),
		["/goal ", "/autoresearch "],
	);
	for (const [prefix, kind] of [
		["go", "goal"],
		["auto", "autoresearch"],
	]) {
		const matches = items(prefix);
		assert.equal(matches.length, 1);
		const config = parse(`${matches[0].insert}--rounds 3 Check the parser`);
		assert.equal(config?.kind, kind);
		assert.equal(config?.rounds, 3);
		assert.equal(config?.task, "Check the parser");
	}
});
