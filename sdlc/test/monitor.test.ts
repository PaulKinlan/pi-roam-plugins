import assert from "node:assert/strict";
import { it } from "node:test";
import { monitorEvidence } from "../monitor.ts";

const repo = "Org/Widget";
const now = () => Date.parse("2026-12-30T00:00:00Z");
const actions = "repos/Org/Widget/actions/runs?per_page=50&created=%3E%3D2026-12-16T00:00:00Z";
const deployments = "repos/Org/Widget/deployments";
function fake(responses: Record<string, unknown> = {}, data?: unknown) {
	const calls: string[][] = [],
		reads: string[] = [];
	const deps = {
		now,
		env: data === undefined ? {} : { SDLC_METRICS_DIR: "/fake" },
		readExport: async (path: string) => {
			reads.push(path);
			return JSON.stringify(data);
		},
		run: async (file: string, args: readonly string[]) => {
			calls.push([file, ...args]);
			const body = responses[args.at(-1) ?? ""];
			return {
				code: body === undefined ? 1 : 0,
				stdout: Buffer.from(JSON.stringify(body ?? "SECRET")),
				stderr: Buffer.from("SECRET"),
			};
		},
	};
	return { calls, reads, deps };
}
const run = {
	id: 7,
	created_at: "2026-12-29T01:00:00Z",
	status: "completed",
	conclusion: "failure",
	run_started_at: "2026-12-29T01:01:00Z",
	updated_at: "2026-12-29T01:03:30Z",
	name: "SECRET",
};
it("uses fixed GETs, never returned URLs; summarizes failures and elapsed time without API text", async () => {
	const { calls, deps } = fake({
		[actions]: {
			total_count: 2,
			workflow_runs: [run, { ...run, created_at: "2026-12-22T00:00:00Z", conclusion: "success", updated_at: null }],
		},
		[`${deployments}?per_page=5`]: [
			{ id: 3, production_environment: true, created_at: run.created_at, statuses_url: "https://SECRET" },
			{ id: "../SECRET" },
			{ id: 5 },
		],
		[`${deployments}/3/statuses?per_page=1`]: [{ state: "error", description: "SECRET" }],
		[`${deployments}/5/statuses?per_page=1`]: [{ state: "SECRET" }],
	});
	const result = await monitorEvidence(repo, "production", deps);
	assert.deepEqual(
		calls,
		[
			actions,
			`${deployments}?per_page=5`,
			`${deployments}/3/statuses?per_page=1`,
			`${deployments}/5/statuses?per_page=1`,
		].map((path) => ["gh", "api", "--hostname", "github.com", "--method", "GET", path]),
	);
	assert.match(result, /Last 7d: runs 1, completed 1, failed 1; ~2.5 min/);
	assert.match(result, /Prior 7d: runs 1, completed 1, failed 0; elapsed unknown/);
	assert.match(result, /Recent failed run IDs: 7/);
	assert.match(result, /#3 production 2026-12-29T01:00:00Z: error/);
	assert.match(result, /#5 .*: unknown/);
	assert.match(result, /Production error count: unknown/);
	assert.doesNotMatch(result, /SECRET/);
});
it("labels partial coverage and unknown billing; skips deployments on cost reviews", async () => {
	const { calls, deps } = fake({ [actions]: { total_count: 123, workflow_runs: [run, null] } });
	const result = await monitorEvidence(repo, "cost", deps);
	assert.equal(calls.length, 1);
	assert.match(result, /1\/123 observed. Partial sample; do not infer trend/);
	assert.match(result, /not runner minutes or billed cost/);
	assert.match(result, /Billed spend .*: unknown/);
});
it("rejects unsafe repository paths without reads and redacts authentication failures", async () => {
	const { calls, reads, deps } = fake({}, {});
	for (const path of ["Org/..", "a/b?x", "a/b/c", "https://SECRET", "--host/r", "a/%2f"])
		assert.match(await monitorEvidence(path, "production", deps), /invalid repository/);
	assert.equal(await monitorEvidence(repo, "performance", deps), "");
	assert.deepEqual([calls, reads], [[], []]);
	const result = await monitorEvidence(repo, "production", deps);
	assert.match(result, /gh authentication/);
	assert.doesNotMatch(result, /SECRET|0 runs/);
});
it("isolates weekly metrics by area and labels stale exports", async () => {
	const { deps, reads } = fake(
		{},
		{ endUTC: "2026-12-20", errors: 0, previousErrors: 4, usdCents: 333, previousUsdCents: 300 },
	);
	const prod = await monitorEvidence(repo, "production", deps);
	assert.match(prod, /exclusive, stale\): 0; previous 7d 4, change -4/);
	assert.doesNotMatch(prod, /333/);
	const cost = await monitorEvidence(repo, "cost", deps);
	assert.match(cost, /333; previous 7d 300, change 33/);
	assert.deepEqual(reads, ["/fake/org@widget.json", "/fake/org@widget.json"]);
});
it("rejects malformed, oversized, future and non-aggregate exports", async () => {
	for (const change of [
		{ errors: -1 },
		{ errors: 0.1 },
		{ errors: "SECRET" },
		{ errors: 1e20 },
		{ token: "SECRET" },
		{ endUTC: "2026-02-30" },
		{ endUTC: "2027-01-01" },
		{ note: "a".repeat(4100) },
	]) {
		const { deps } = fake({}, { endUTC: "2026-12-29", errors: 1, ...change });
		const result = await monitorEvidence(repo, "production", deps);
		assert.match(result, /Production error count: unknown \(invalid export\)/);
		assert.doesNotMatch(result, /SECRET/);
	}
});
