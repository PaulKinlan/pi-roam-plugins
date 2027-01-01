import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type SessionId } from "@earendil-works/pi-roam/v1";
import { kindServer } from "@earendil-works/pi-roam/v1/testing";
import { EMPTY_SNAPSHOT, PipelineKind, type WorkItem } from "../contract.ts";
import {
	activeCycle,
	bindCycle,
	CYCLE_TIMEOUT,
	claimCycle,
	completeCycle,
	cyclePrompt,
	dueCycle,
	failCycle,
	requestCycle,
	resolveFinding,
	reviewSlots,
	setCycle,
} from "../cycles.ts";
import { sdlcPlugin } from "../plugin.ts";
import { migrateSnapshot, type SdlcDeps, schedulerPass, sdlcFacet } from "../server.ts";

const key = { repo: "Example/App", area: "security" } as const;
const config = { ...key, enabled: true, intervalHours: 1 };
const session = "01a2c879-9bda-72f9-bfba-273e8a602cdf" as SessionId;
const report = {
	summary: "Checked config",
	missing: "No runtime data",
	findings: [
		{ title: "Log verbosity", evidence: "config:1 debug enabled", suggestion: "Use info", severity: "low" as const },
	],
};
const hour = 3600000;
const base = setCycle(EMPTY_SNAPSHOT, config, 0);
it("opt-in, policy, one durable reservation and shared capacity", () => {
	assert.equal(dueCycle(EMPTY_SNAPSHOT, hour), undefined);
	assert.throws(() => requestCycle(EMPTY_SNAPSHOT, key, 1));
	assert.throws(() => setCycle(base, { ...config, repo: "foo/.." }, 0));
	assert.equal(dueCycle(base, hour - 1), undefined);
	const queued = requestCycle(base, { ...key, repo: "example/app" }, 1);
	assert.equal(requestCycle(queued, key, 2).cycleSchedules?.[0].requestedAt, 1);
	const paused = setCycle(queued, { ...config, enabled: false }, 2);
	assert.equal(dueCycle(paused, hour * 3), undefined);
	assert.equal(paused.cycleSchedules?.[0].requestedAt, undefined);
	assert.equal(
		dueCycle(
			{ ...queued, settings: { ...queued.settings, repoPolicies: [{ repo: "example/app", deny: ["review"] }] } },
			2,
		),
		undefined,
	);
	assert.equal(dueCycle({ ...queued, settings: { ...queued.settings, maxReviews: 0 } }, 2), undefined);
	const reserved = claimCycle(queued, "a", 3);
	assert.equal(activeCycle(reserved)?.manual, true);
	assert.equal(reviewSlots(reserved), 2);
	assert.equal(claimCycle(reserved, "b", hour * 2), reserved);
	assert.equal(reserved.cycleSchedules?.[0].nextAt, hour + 3);
	assert.equal(dueCycle(failCycle(reserved, "a", "offline", 5), hour), undefined);
});
it("does not starve queued reviews on a single slot, bounds history and skips missed intervals", () => {
	let s = base;
	for (let i = 1; i <= 60; i++) {
		const now = i * hour * 10;
		s = failCycle(claimCycle(s, String(i), now), String(i), "offline", now + 1);
		assert.equal(dueCycle(s, now + 2), undefined);
	}
	assert.equal(s.cycleRuns?.length, 50);
	assert.equal(s.cycleRuns?.[0].id, "60");
	const contested = {
		...s,
		settings: { ...s.settings, maxReviews: 1 },
		items: [{ status: "new", actions: [], repo: key.repo } as unknown as WorkItem],
	};
	assert.equal(dueCycle(contested, hour * 700), undefined);
	assert.ok(dueCycle({ ...contested, lastCycleTurn: false }, hour * 700));
	assert.equal(migrateSnapshot(contested, 6), contested);
});
it("fences reports by run, session and timeout, resolves real findings once", () => {
	const claim = claimCycle(base, "a", hour);
	const running = bindCycle(claim, "a", session, hour);
	assert.throws(() => bindCycle(running, "a", session, hour));
	assert.throws(() => completeCycle(claim, "a", session, report, hour));
	assert.throws(() => completeCycle(running, "b", session, report, hour));
	assert.throws(() => completeCycle(running, "a", "other" as SessionId, report, hour));
	assert.throws(() => completeCycle(running, "a", session, report, hour + CYCLE_TIMEOUT));
	assert.throws(() => completeCycle(running, "a", session, { ...report, missing: " " }, hour));
	const done = completeCycle(running, "a", session, report, hour + 1);
	assert.throws(() => completeCycle(done, "a", session, report, hour + 2));
	assert.throws(() => resolveFinding(done, "a", 1, "dismissed"));
	const resolved = resolveFinding(done, "a", 0, "acknowledged");
	assert.equal(resolved.cycleRuns?.[0].report?.findings[0].disposition, "acknowledged");
	assert.throws(() => resolveFinding(resolved, "a", 0, "dismissed"));
	const next = bindCycle(claimCycle(resolved, "next", hour * 2), "next", session, hour * 2);
	assert.deepEqual(completeCycle(next, "next", session, report, hour * 2).cycleRuns?.[0].report?.findings, []);
	const prompt = cyclePrompt("pipeline", activeCycle(running)!, undefined, "No billing data");
	for (const text of [
		"Defensive code/config review only",
		"No local clone",
		"No billing data",
		"record_cycle",
		'"runId":"a"',
		"Read-only",
	])
		assert.ok(prompt.includes(text));
});
it("server requires human editor opt-in and preserves manual requests through refresh, then consumes only once even if dispatch fails", async () => {
	let now = hour;
	const deps: SdlcDeps = {
		github: {
			env: {},
			now: () => now,
			run: async () => ({ code: 1, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) }),
			fetch: async () => Response.json({}),
		},
		work: {
			findClone: async () => {
				throw Error("secret dispatch failure");
			},
		},
	};
	const k = await kindServer(
		{
			name: sdlcPlugin.name,
			root: fileURLToPath(new URL("../", import.meta.url)),
			server: sdlcFacet(deps, { schedule: false }),
		},
		PipelineKind,
		context,
	);
	try {
		const pipeline = await k.thingIn(k.pi, "test", { autoReview: false });
		const editor = await k.person("Editor");
		const reader = await k.person("Reader");
		await k.role(k.pi, pipeline, { kind: "person", person: reader.person }, "viewer");
		await k.holding(reader, k.pi, pipeline, async (ref) => {
			assert.equal(ref.setCycle, undefined);
			assert.equal(ref.resolveFinding, undefined);
		});
		await k.role(k.pi, pipeline, { kind: "agent", session }, "editor");
		await k.holding({ kind: "worker", session }, k.pi, pipeline, async (ref, ctx) => {
			await ref.setCycle!({ ...config, enabled: false }, ctx);
			await assert.rejects(ref.setCycle!(config, ctx));
			await assert.rejects(ref.tickCycles!({}, ctx));
		});
		await k.holding(editor, k.pi, pipeline, async (ref, ctx) => {
			await ref.setCycle!(config, ctx);
			await ref.addReviewSet!({ repo: config.repo }, ctx);
			const rows = ref.snapshot!.value.cycleSchedules!;
			assert.equal(rows.length, 7);
			assert.equal(rows.find((x) => x.area === config.area)?.intervalHours, config.intervalHours);
			assert.equal(rows.find((x) => x.area === "production")?.intervalHours, 24);
			await ref.runCycle!(key, ctx);
			await ref.refresh!(ctx);
			assert.equal(ref.snapshot!.value.cycleSchedules?.[0].requestedAt, now);
			await assert.rejects(ref.recordCycle!({ runId: "a", report }, ctx));
		});
		await k.holding({ kind: "server" }, k.pi, pipeline, async (ref, ctx) => {
			await schedulerPass(ctx, deps);
			now++;
			await schedulerPass(ctx, deps);
			const runs = ref.snapshot!.value.cycleRuns;
			assert.equal(runs?.length, 1);
			assert.equal(runs?.[0].manual, true);
			assert.equal(runs?.[0].status, "failed");
			assert.doesNotMatch(runs?.[0].error ?? "", /secret/);
		});
	} finally {
		await k.close();
	}
});
