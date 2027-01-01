import assert from "node:assert/strict";
import { it } from "node:test";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import { DEFAULT_AGENTS, profileHome } from "../agents.ts";
import { applyPreview, type Change, groups, offeredChoice, tier } from "../model-presets.ts";

const after = { provider: "one", model: "flash", thinking: "low" } as ModelChoice;
const edits: Change[] = [
	{ id: "1", role: "dispatcher", before: undefined, after },
	{ id: "2", role: "lead", before: undefined, after },
	{ id: "3", role: "security", before: undefined, after },
];
it("groups each seeded role exactly once and routes both balanced tiers", () => {
	const roles = Object.values(groups).flat();
	assert.deepEqual(roles.sort(), DEFAULT_AGENTS.map((a) => a.role).sort());
	for (const role of roles) {
		assert.equal(tier("economy", role), "economy");
		assert.equal(tier("quality", role), "quality");
	}
	assert.equal(tier("balanced", "security"), "quality");
	assert.equal(tier("balanced", "dispatcher"), "economy");
});
it("checks provider, model and supported thinking together", () => {
	const rows = [
		{ provider: "one", models: [{ model: "flash", thinkingLevels: ["low"] }] },
	] as unknown as ProviderRows[];
	assert.ok(offeredChoice(rows, after));
	assert.ok(!offeredChoice(rows, { ...after, thinking: "high" }));
	assert.ok(!offeredChoice(rows, { ...after, provider: "two" as ModelChoice["provider"] }));
	assert.ok(!offeredChoice([], after));
});
it("preflights all bindings and aborts on stale or unavailable profiles before any save", async () => {
	const writes: string[] = [];
	const result = await applyPreview(
		edits,
		(c) => ({
			...c,
			before: c.id === "3" ? after : undefined,
			save: async () => {
				writes.push(c.id);
			},
		}),
		"stale",
	);
	assert.deepEqual(result, { saved: 0, error: "stale" });
	assert.deepEqual(writes, []);
});
it("reports partial writes, stops at the first refusal and never retries another model", async () => {
	const writes: string[] = [];
	const result = await applyPreview(
		edits,
		(c) => ({
			...c,
			save: async () => {
				writes.push(c.id);
				if (c.id === "2") throw new Error("denied");
			},
		}),
		"stale",
	);
	assert.deepEqual(result, { saved: 1, error: "denied" });
	assert.deepEqual(writes, ["1", "2"]);
});
it("skips unchanged rows and revalidates availability between writes", async () => {
	let available = true;
	const result = await applyPreview(
		[{ ...edits[0], before: after }, ...edits.slice(1)],
		(c) =>
			available
				? {
						...c,
						save: async () => {
							available = false;
						},
					}
				: undefined,
		"stale",
	);
	assert.deepEqual(result, { saved: 1, error: "stale" });
});

it("resolves the existing Pi Agents project, preserving legacy layouts and rejecting ambiguity", () => {
	const project = { kind: "pi.coding.project", name: "Pi Agents", workspace: "folder" };
	const other = [
		{ ...project, name: "Agents" },
		{ ...project, kind: "pi.sessions.session" },
	];
	assert.equal(profileHome("root", other), "root");
	assert.equal(profileHome("root", [...other, project]), "folder");
	assert.equal(profileHome("root", [project, { ...project, workspace: "other" }]), undefined);
});
