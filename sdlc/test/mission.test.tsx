import assert from "node:assert/strict";
import { it } from "node:test";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor } from "@testing-library/dom";
import { DEFAULT_SETTINGS, type PipelineSnapshot } from "../contract.ts";
import { type Mission, startPlan } from "../mission.ts";
import { FindingForm, LinkedReviews } from "../mission-web.tsx";

it("prefills an editable task without acceptance evidence and only queues a ready match on click", async () => {
	const page = await componentPage({ as: "participant" });
	const plans: Mission[] = [];
	const calls: string[] = [];
	const repo = "org/api";
	const item = `${repo}#42`;
	const plan = startPlan({
		goal: "Fix",
		priority: "normal",
		budget: 0,
		finding: { repo, item, title: "Fix", criteria: "Test", context: "" },
	});
	plan.tasks.push(
		{ ...plan.tasks[0], id: 2, title: "Waiting", depends: [1] },
		{ ...plan.tasks[0], id: 3, item: `${repo}#44` },
		{ ...plan.tasks[0], id: 4, item: `${repo}#45` },
	);
	const snapshot = {
		settings: DEFAULT_SETTINGS,
		items: [
			{ repo, id: item, status: "reviewed", actions: [] },
			{ repo, id: `${repo}#44`, status: "reviewing", actions: [] },
		],
	} as unknown as PipelineSnapshot;
	page.render(
		<>
			<FindingForm
				repo={repo}
				item={item}
				title="Missing check"
				evidence="Line 12"
				pending={false}
				create={(_, input) => plans.push(startPlan(input))}
			/>
			<LinkedReviews
				plan={plan}
				snapshot={snapshot}
				pending={false}
				enqueue={(id, key) => calls.push(`${id}:${key}`)}
			/>
		</>,
	);
	await waitFor(() => assert.equal(document.querySelectorAll("button").length, 2));
	assert.equal(document.querySelector<HTMLInputElement>("[name=item]")!.value, item);
	const task = document.querySelector<HTMLInputElement>("[name=title]")!;
	await page.user.type(task, " here");
	await page.user.click(document.querySelector<HTMLButtonElement>("button[type=submit]")!);
	assert.equal(plans[0].notes[0].body, "Line 12");
	assert.equal(plans[0].tasks[0].title, "Missing check here");
	assert.equal(plans[0].tasks[0].evidence, "");
	assert.deepEqual(calls, []);
	await page.user.click(document.querySelector<HTMLButtonElement>("button[type=button]")!);
	assert.deepEqual(calls, [`1:${item}`]);
});

it("offers only eligible, explicit implementation and PR fixes in the task list", async () => {
	const page = await componentPage({ as: "participant" });
	const repo = "org/api";
	const issue = { repo, type: "issue", status: "reviewed", actions: [], review: { verdict: "fix", findings: [] } };
	const pr = {
		...issue,
		type: "pr",
		headSha: "aaa",
		reviewedSha: "aaa",
		review: { verdict: "request-changes", findings: [] },
	};
	const items = [
		issue,
		pr,
		{ ...issue, stale: true },
		{ ...pr, headSha: "bbb" },
		{ ...issue, actions: [{ kind: "work", status: "done" }] },
		{ ...pr, actions: [{ kind: "publish", status: "queued" }] },
		{ ...issue, repo: "org/private" },
		{ ...issue, review: { verdict: "decline", findings: [] } },
		issue,
		pr,
	].map((row, i) => ({ ...row, id: `${row.repo}#${i + 1}` }));
	const plan = startPlan({ goal: "Ship", priority: "normal", budget: 0 });
	plan.tasks = items.map(({ id, repo }, i) => ({
		repo,
		id: i + 1,
		item: id,
		title: `Task ${i + 1}`,
		criteria: "Test",
		depends: i === 8 ? [1] : [],
		priority: "normal",
		spent: 0,
		accepted: i === 9,
		evidence: i === 9 ? "Pass" : "",
	}));
	const snapshot = {
		items,
		settings: { ...DEFAULT_SETTINGS, repoPolicies: [{ repo: "org/private", deny: ["work"] }] },
	} as unknown as PipelineSnapshot;
	const calls: string[] = [];
	page.render(
		<LinkedReviews plan={plan} snapshot={snapshot} enqueue={(id, key, kind) => calls.push(`${id}:${key}:${kind}`)} />,
	);
	const buttons = () =>
		document.querySelectorAll<HTMLButtonElement>(
			'button[aria-label^="Implement issue"], button[aria-label^="Fix PR findings"]',
		);
	await waitFor(() => assert.equal(buttons().length, 2));
	assert.match(document.body.textContent!, /Waiting for org\/api · Task 1/);
	assert.match(document.body.textContent!, /Repository policy blocks work/);
	assert.deepEqual(calls, []);
	for (const button of buttons()) await page.user.click(button);
	assert.deepEqual(calls, ["1:org/api#1:work", "2:org/api#2:fix"]);
});
