import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT, defineFacet } from "@earendil-works/pi-roam/v1";
import { kindServer, refused } from "@earendil-works/pi-roam/v1/testing";
import { type Mission, MissionKind, missionProblem, spend, waitingFor } from "../mission.ts";
import { registerMissionServer } from "../mission-server.ts";
import { sdlcPlugin } from "../plugin.ts";

const input = { goal: "Release the client", budget: 1500, priority: "high" as const };
function sample(): Mission {
	return {
		...input,
		revision: 0,
		tasks: [
			{
				id: 1,
				title: "Version API",
				criteria: "New API available",
				repo: "org/api",
				priority: "high",
				accepted: false,
				depends: [],
				spent: 1200,
				evidence: "",
			},
			{
				id: 2,
				title: "Adopt API",
				criteria: "Requests succeed",
				repo: "org/client",
				priority: "normal",
				accepted: false,
				depends: [1],
				spent: 500,
				evidence: "",
			},
		],
		notes: [{ id: 1, repo: "org/client", source: "README@abc123", body: "Run npm test." }],
	};
}
it("rejects missing and circular cross-project dependencies and requires evidence", () => {
	const plan = sample();
	const [first, last] = plan.tasks;
	assert.deepEqual(waitingFor(last, plan.tasks), [first]);
	first.depends = [3];
	assert.match(missionProblem(plan) ?? "", /missing/);
	first.depends = [2];
	assert.match(missionProblem(plan) ?? "", /Circular/);
	first.depends = [];
	last.accepted = true;
	last.evidence = "CI run #40";
	assert.match(missionProblem(plan) ?? "", /before/);
	first.accepted = true;
	assert.match(missionProblem(plan) ?? "", /evidence/);
	first.evidence = "CI run #20";
	assert.equal(missionProblem(plan), undefined);
	assert.equal(spend(plan), 1700);
	assert.deepEqual(waitingFor(last, plan.tasks), []);
});
it("stores a separate mission, rejects stale writes and preserves project knowledge", async () => {
	const k = await kindServer(
		{
			name: sdlcPlugin.name,
			root: fileURLToPath(new URL("../", import.meta.url)),
			server: defineFacet(registerMissionServer),
		},
		MissionKind,
		BACKGROUND_CONTEXT,
	);
	try {
		const ann = await k.person("Ann");
		const id = await k.thingIn(k.pi, "Release", input);
		await k.role(k.pi, id, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, id, async (ref, ctx) => {
			const empty = ref.plan!.value;
			assert.deepEqual(empty.tasks, []);
			const plan = sample();
			plan.tasks[1].accepted = true;
			await refused(ref.save!(plan, ctx), "invalid");
			plan.tasks[1].accepted = false;
			await ref.save!(plan, ctx);
			await refused(ref.save!(empty, ctx), "invalid");
		});
		await k.holding(ann, k.pi, id, async (ref) => {
			assert.deepEqual(ref.plan!.value, { ...sample(), revision: 1 });
		});
	} finally {
		await k.close();
	}
});
it("validates links and rechecks dependencies, revision and acceptance before each handoff", async () => {
	const k = await kindServer(
		{
			name: sdlcPlugin.name,
			root: fileURLToPath(new URL("../", import.meta.url)),
			server: defineFacet(registerMissionServer),
		},
		MissionKind,
		BACKGROUND_CONTEXT,
	);
	try {
		const ann = await k.person("Ann");
		const id = await k.thingIn(k.pi, "Fix", {
			...input,
			finding: { title: "Fix", criteria: "Test", repo: "org/api", item: "org/api#1", context: "Source report" },
		});
		await k.role(k.pi, id, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, id, async (ref, ctx) => {
			const initial = ref.plan!.value;
			assert.equal(initial.tasks[0].evidence, "");
			assert.equal(initial.tasks[0].accepted, false);
			assert.equal(initial.notes[0].body, "Source report");
			const plan = sample();
			for (const item of ["org/api#1", "org/client#0", "org/client#3,4"]) {
				plan.tasks[1].item = item;
				await refused(ref.save!(plan, ctx), "invalid");
			}
			plan.tasks[1].item = "org/client#2";
			await ref.save!(plan, ctx);
			const prepare = (revision: number, task = 2) => ref.prepareReview!({ revision, task }, ctx);
			await refused(prepare(1), "invalid");
			await refused(prepare(1, 1), "invalid");
			plan.tasks[0].accepted = true;
			plan.tasks[0].evidence = "CI run";
			await ref.save!({ ...plan, revision: 1 }, ctx);
			await refused(prepare(1), "invalid");
			assert.deepEqual(await prepare(2), { item: "org/client#2" });
			plan.tasks[1].accepted = true;
			plan.tasks[1].evidence = "Verified manually";
			await ref.save!({ ...plan, revision: 2 }, ctx);
			await refused(prepare(3), "invalid");
		});
	} finally {
		await k.close();
	}
});
