// The SDLC pipeline's view in a page of a real browser: the items, type filters, review report expansion, actions
// (Queue all, Review/Triage, Start work, Ignore) and settings. Needs Chrome or Chromium.
import assert from "node:assert/strict";
import { it } from "node:test";
import { epochOf } from "@earendil-works/pi-roam/v1";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor } from "@testing-library/dom";
import { useState } from "react";
import { DEFAULT_SETTINGS, PipelineKind, type PipelineSnapshot } from "../contract.ts";
import { PipelineResult, PipelineSummary, targetOf } from "../result-card.tsx";
import { PipelineBoard } from "../sdlc-view.tsx";

const NOW = Date.UTC(2026, 11, 30, 12, 0, 0);

/** Two incoming items: a reviewed pull request with a finding, and a queued issue; an ignored issue is hidden. */
const SNAPSHOT: PipelineSnapshot = {
	items: [
		{
			id: "PaulKinlan/ring-world#7577",
			repo: "PaulKinlan/ring-world",
			number: 7577,
			type: "pr",
			title: "Pin the SwiftShader Vulkan driver",
			url: "https://github.com/PaulKinlan/ring-world/pull/7577",
			author: "Mearman",
			bot: false,
			labels: [],
			createdAt: epochOf(NOW - 2 * 3_600_000),
			updatedAt: epochOf(NOW - 30 * 60_000),
			firstSeenAt: epochOf(NOW - 3_600_000),
			status: "reviewed",
			statusAt: epochOf(NOW - 10 * 60_000),
			actions: [],
			review: {
				verdict: "request-changes",
				summary: "One high finding: the driver path is not validated.",
				effort: "small",
				findings: [
					{
						reviewer: "security",
						severity: "high",
						title: "Unvalidated driver path",
						detail: "The path comes from an environment variable and is used as is.",
						file: "scripts/render.ts",
						line: 42,
						suggestion: "Resolve and check the path against an allowlist.",
					},
				],
				reviewers: [{ role: "security", verdict: "changes", summary: "One high finding." }],
				recordedAt: epochOf(NOW - 5 * 60_000),
			},
		},
		{
			id: "PaulKinlan/aifocus#173",
			repo: "PaulKinlan/aifocus",
			number: 173,
			type: "issue",
			title: "aifocus-cron got three consecutive 502s",
			url: "https://github.com/PaulKinlan/aifocus/issues/173",
			author: "PaulKinlan",
			bot: false,
			labels: [],
			createdAt: epochOf(NOW - 3 * 3_600_000),
			updatedAt: epochOf(NOW - 20 * 60_000),
			firstSeenAt: epochOf(NOW - 60 * 60_000),
			status: "new",
			statusAt: epochOf(NOW - 20 * 60_000),
			actions: [],
		},
		{
			id: "PaulKinlan/aifocus#174",
			repo: "PaulKinlan/aifocus",
			number: 174,
			type: "issue",
			title: "An ignored issue",
			url: "https://github.com/PaulKinlan/aifocus/issues/174",
			author: "PaulKinlan",
			bot: false,
			labels: [],
			createdAt: epochOf(NOW - 3 * 3_600_000),
			updatedAt: epochOf(NOW - 40 * 60_000),
			firstSeenAt: epochOf(NOW - 60 * 60_000),
			status: "ignored",
			statusAt: epochOf(NOW - 40 * 60_000),
			actions: [],
		},
	],
	fetchedAt: epochOf(NOW - 5 * 60_000),
	lastAttemptAt: epochOf(NOW - 5 * 60_000),
	login: "PaulKinlan",
	error: "",
	settings: DEFAULT_SETTINGS,
};

it("lists incoming work, filters by type, expands a review and runs the actions", async () => {
	const page = await componentPage({ as: "participant" });
	const reviewed: string[] = [];
	const worked: string[] = [];
	const ignored: string[] = [];
	let queued = 0;
	page.render(
		<PipelineBoard
			actionError={undefined}
			now={NOW}
			onIgnore={(item, value) => ignored.push(`${item}:${value}`)}
			onQueueAll={() => {
				queued += 1;
			}}
			onRefresh={() => undefined}
			onReview={(item) => reviewed.push(item)}
			onSave={() => undefined}
			onStartWork={(item) => worked.push(item)}
			onToggleSettings={() => undefined}
			pending={false}
			snapshot={SNAPSHOT}
		/>,
	);
	await page.screen.findByText("Pin the SwiftShader Vulkan driver");
	await page.user.click(document.querySelector<HTMLElement>('[data-sdlc-view="workList"]')!);
	assert.equal(document.querySelectorAll("[data-sdlc-item]").length, 2, "the ignored item is hidden");
	assert.equal(document.querySelector("[data-sdlc-count='all']")?.textContent, "2");
	assert.equal(document.querySelector("[data-sdlc-count='pr']")?.textContent, "1");
	assert.equal(document.querySelector("[data-sdlc-count='issue']")?.textContent, "1");

	await page.user.click(document.querySelector("[data-sdlc-filter='pr']") as HTMLElement);
	await waitFor(() => assert.equal(document.querySelectorAll("[data-sdlc-item]").length, 1));
	await page.user.click(document.querySelector("[data-sdlc-filter='all']") as HTMLElement);
	await waitFor(() => assert.equal(document.querySelectorAll("[data-sdlc-item]").length, 2));

	// Expand the review: its summary, reviewer and finding show.
	await page.user.click(document.querySelector("[data-sdlc-details='PaulKinlan/ring-world#7577']") as HTMLElement);
	await page.screen.findByText("One high finding: the driver path is not validated.");
	await page.screen.findByText("Unvalidated driver path");
	await page.screen.findByText("scripts/render.ts:42");

	// Review, Start work, Ignore and Queue all call their handlers with the item.
	await page.user.click(document.querySelector("[data-sdlc-review='PaulKinlan/aifocus#173']") as HTMLElement);
	await page.user.click(document.querySelector<HTMLElement>("[data-sdlc-details='PaulKinlan/aifocus#173']")!);
	await page.user.click(document.querySelector("[data-sdlc-work='PaulKinlan/aifocus#173']") as HTMLElement);
	await page.user.click(document.querySelector("[data-sdlc-ignore='PaulKinlan/ring-world#7577']") as HTMLElement);
	await page.user.click(document.querySelector("[data-sdlc-review-all]") as HTMLElement);
	assert.deepEqual(reviewed, ["PaulKinlan/aifocus#173"]);
	assert.deepEqual(worked, ["PaulKinlan/aifocus#173"]);
	assert.deepEqual(ignored, ["PaulKinlan/ring-world#7577:true"]);
	assert.equal(queued, 1);

	// Show ignored reveals the third item, and Restore offers to bring it back.
	await page.user.click(document.querySelector("[data-sdlc-show-ignored] input") as HTMLElement);
	await waitFor(() => assert.equal(document.querySelectorAll("[data-sdlc-item]").length, 3));
	await page.screen.findByText("An ignored issue");
	assert.ok(page.screen.queryByRole("button", { name: "Restore" }) !== null);
});

it("offers no write actions without Write, and shows the snapshot's error", async () => {
	const page = await componentPage({ as: "participant" });
	page.render(
		<PipelineBoard
			actionError="GitHub is not signed in."
			now={NOW}
			onIgnore={undefined}
			onQueueAll={undefined}
			onRefresh={undefined}
			onReview={undefined}
			onSave={undefined}
			onStartWork={undefined}
			onToggleSettings={undefined}
			pending={false}
			snapshot={{ ...SNAPSHOT, items: [] }}
		/>,
	);
	await page.screen.findByText("Nothing open in this scope right now.");
	await waitFor(() => assert.match(document.querySelector("[data-error-line]")?.textContent ?? "", /not signed in/));
	assert.equal(page.screen.queryByRole("button", { name: /Refresh/ }), null);
	assert.equal(page.screen.queryByRole("button", { name: /Start work/ }), null);
});

it("multi-selects items and queues or ignores just the selected ones", async () => {
	const page = await componentPage({ as: "participant" });
	const queued: string[][] = [];
	const ignored: { items: string[]; ignored: boolean }[] = [];
	page.render(
		<PipelineBoard
			actionError={undefined}
			now={NOW}
			onIgnore={() => undefined}
			onIgnoreSelected={(items, value) => ignored.push({ items, ignored: value })}
			onQueueAll={() => undefined}
			onQueueSelected={(items) => queued.push(items)}
			onRefresh={() => undefined}
			onReview={() => undefined}
			onSave={() => undefined}
			onStartWork={() => undefined}
			onToggleSettings={() => undefined}
			pending={false}
			snapshot={SNAPSHOT}
		/>,
	);
	await page.screen.findByText("Pin the SwiftShader Vulkan driver");
	await page.user.click(document.querySelector<HTMLElement>('[data-sdlc-view="workList"]')!);

	// Select one issue: the bar counts it and Queue selected sends just that item.
	await page.user.click(document.querySelector("[data-sdlc-select='PaulKinlan/aifocus#173']") as HTMLElement);
	await page.screen.findByText("1 selected");
	await page.user.click(document.querySelector("[data-sdlc-queue-selected]") as HTMLElement);
	assert.deepEqual(queued, [["PaulKinlan/aifocus#173"]]);
	await waitFor(() => assert.equal(document.querySelector("[data-sdlc-selection]"), null), {
		timeout: 2000,
	});

	// Select all shown: both visible items are selected and Ignore selected sends both.
	await page.user.click(document.querySelector("[data-sdlc-select-all] input") as HTMLElement);
	await page.screen.findByText("2 selected");
	await page.user.click(document.querySelector("[data-sdlc-ignore-selected]") as HTMLElement);
	assert.deepEqual(ignored, [{ items: ["PaulKinlan/ring-world#7577", "PaulKinlan/aifocus#173"], ignored: true }]);
});

it("filters by a status pill, shows the queue order and charts how an item runs", async () => {
	const page = await componentPage({ as: "participant" });
	page.render(
		<PipelineBoard
			actionError={undefined}
			now={NOW}
			onIgnore={() => undefined}
			onQueueAll={() => undefined}
			onRefresh={() => undefined}
			onReview={() => undefined}
			onSave={() => undefined}
			onStartWork={() => undefined}
			onToggleSettings={() => undefined}
			pending={false}
			snapshot={SNAPSHOT}
		/>,
	);
	await page.screen.findByText("Pin the SwiftShader Vulkan driver");
	await page.user.click(document.querySelector<HTMLElement>('[data-sdlc-view="workList"]')!);

	// The status pills filter the list: only the reviewed pull request remains.
	await page.user.click(document.querySelector("[data-sdlc-stat='reviewed']") as HTMLElement);
	await waitFor(() => assert.equal(document.querySelectorAll("[data-sdlc-item]").length, 1));
	assert.equal(document.querySelector("[data-sdlc-item='PaulKinlan/ring-world#7577']") !== null, true);
	await page.user.click(document.querySelector("[data-sdlc-stat='reviewed']") as HTMLElement);
	await waitFor(() => assert.equal(document.querySelectorAll("[data-sdlc-item]").length, 2));

	// The map shows the next item in the queue, and the row carries its position.
	await page.user.click(document.querySelector<HTMLElement>('[data-sdlc-view="activity"]')!);
	await page.screen.findByText("Next in queue");
	assert.ok(document.querySelector("[data-sdlc-queue-item='PaulKinlan/aifocus#173']") !== null);
	await page.user.click(document.querySelector<HTMLElement>('[data-sdlc-view="workList"]')!);
	assert.equal(document.querySelector("[data-sdlc-queue-position='1']") !== null, true);

	// Every item can be expanded to its workflow chart, even before it has a review.
	await page.user.click(document.querySelector("[data-sdlc-details='PaulKinlan/aifocus#173']") as HTMLElement);
	await waitFor(() => assert.ok(document.querySelector("[data-sdlc-workflow='issue']") !== null));
	await page.screen.findByText("Lead triager");
	await page.screen.findByText("Product fit");
});

it("offers the next actions on a reviewed item and queues the chosen one", async () => {
	const page = await componentPage({ as: "participant" });
	const queued: { item: string; action: string }[] = [];
	const snapshot: PipelineSnapshot = {
		...SNAPSHOT,
		items: SNAPSHOT.items.map((item) =>
			item.type === "issue"
				? {
						...item,
						status: "reviewed" as const,
						review: {
							verdict: "fix" as const,
							summary: "Worth fixing.",
							fit: "strong" as const,
							effort: "small" as const,
							findings: [],
							reviewers: [],
							recordedAt: epochOf(NOW - 5 * 60_000),
						},
					}
				: item,
		),
	};
	page.render(
		<PipelineBoard
			actionError={undefined}
			now={NOW}
			onIgnore={() => undefined}
			onQueueAction={(item, action) => queued.push({ item, action })}
			onQueueAll={() => undefined}
			onRefresh={() => undefined}
			onReview={() => undefined}
			onSave={() => undefined}
			onStartWork={() => undefined}
			onToggleSettings={() => undefined}
			pending={false}
			snapshot={snapshot}
		/>,
	);
	await page.screen.findByText("Pin the SwiftShader Vulkan driver");
	await page.user.click(document.querySelector<HTMLElement>('[data-sdlc-view="workList"]')!);
	await page.user.click(document.querySelector("[data-sdlc-details='PaulKinlan/ring-world#7577']") as HTMLElement);
	await page.user.click(page.screen.getByText("More actions"));
	await page.screen.findByText("Next action");
	assert.ok(document.querySelector("[data-sdlc-queue-action=publish]")?.getAttribute("title")?.includes("GitHub"));
	assert.equal(document.querySelector("[data-sdlc-queue-action='land']"), null, "high findings prevent landing");
	await page.user.click(document.querySelector("[data-sdlc-queue-action='publish']") as HTMLElement);
	assert.deepEqual(queued, [{ item: "PaulKinlan/ring-world#7577", action: "publish" }]);

	// An issue offers publishing and starting the fix, not land.
	await page.user.click(document.querySelector("[data-sdlc-details='PaulKinlan/ring-world#7577']") as HTMLElement);
	await page.user.click(document.querySelector("[data-sdlc-details='PaulKinlan/aifocus#173']") as HTMLElement);
	await page.user.click(page.screen.getByText("More actions"));
	await page.screen.findByText("Next action");
	assert.ok(document.querySelector("[data-sdlc-queue-action='work']") !== null);
	assert.equal(document.querySelector("[data-sdlc-queue-action='land']"), null);
});

it("finds stalled work, retries the failed step and limits bulk actions to visible items", async () => {
	const page = await componentPage({ as: "participant" });
	const retry: string[] = [];
	const chosen: string[] = [];
	const pr = SNAPSHOT.items[0];
	const snapshot: PipelineSnapshot = {
		...SNAPSHOT,
		items: [
			{
				...pr,
				actions: [
					{ kind: "fix", status: "failed", queuedAt: epochOf(NOW), summary: "Build failed" },
					{ kind: "land", status: "waiting", queuedAt: epochOf(NOW) },
				],
			},
			SNAPSHOT.items[1],
		],
	};
	page.render(
		<PipelineBoard
			snapshot={snapshot}
			now={NOW}
			pending={false}
			actionError={undefined}
			onRefresh={undefined}
			onQueueAll={undefined}
			onReview={() => undefined}
			onSave={undefined}
			onToggleSettings={undefined}
			onStartWork={undefined}
			onIgnore={undefined}
			onQueueSelected={(ids) => chosen.push(...ids)}
			onQueueAction={(_, kind) => retry.push(kind)}
		/>,
	);
	await page.screen.findByText("Build failed");
	const click = async (selector: string) => page.user.click(document.querySelector(selector) as HTMLElement);
	await click('[data-sdlc-view="workList"]');
	await click("[data-sdlc-select-all] input");
	await click('[data-sdlc-stat="attention"]');
	assert.equal(document.querySelectorAll("[data-sdlc-item]").length, 1);
	assert.equal(document.querySelector("[data-sdlc-map-action]"), null);
	await click('[data-sdlc-quick-action="fix"]');
	assert.deepEqual(retry, ["fix"]);
	await click("[data-sdlc-queue-selected]");
	assert.deepEqual(chosen, [pr.id]);
	await click('[data-sdlc-stat="attention"]');
	await page.user.type(document.querySelector("[data-sdlc-search]") as HTMLInputElement, "#173");
	assert.equal(document.querySelectorAll("[data-sdlc-item]").length, 1);
	assert.equal(document.querySelector("[data-sdlc-item]")?.getAttribute("data-sdlc-item"), SNAPSHOT.items[1].id);
});

it("opens settings above the live map, saves and closes", async () => {
	const page = await componentPage({ as: "participant" });
	let saved = false;
	function Board() {
		const [open, setOpen] = useState(false);
		return (
			<PipelineBoard
				actionError={undefined}
				now={NOW}
				onIgnore={undefined}
				onQueueAll={undefined}
				onRefresh={undefined}
				onReview={undefined}
				onSave={() => {
					saved = true;
				}}
				onStartWork={undefined}
				onToggleSettings={() => setOpen((v) => !v)}
				settingsOpen={open}
				pending={false}
				snapshot={SNAPSHOT}
			/>
		);
	}
	page.render(<Board />);
	await page.screen.findByText("Settings");
	const toggle = document.querySelector<HTMLElement>("[data-sdlc-settings-open]")!;
	await page.user.click(toggle);
	await waitFor(() => assert.equal(toggle.getAttribute("aria-expanded"), "true"), { timeout: 1500 });
	const form = document.querySelector<HTMLElement>("[data-sdlc-settings]")!;
	assert.ok(form.getBoundingClientRect().height > 0);
	assert.equal(document.querySelector("[data-sdlc-map]"), null);
	assert.ok(document.querySelector("[data-sdlc-policy]"));
	assert.ok(document.body.textContent?.includes("Agent models"));
	await page.user.click(document.querySelector<HTMLElement>("[data-sdlc-save]")!);
	assert.ok(saved);
	await page.user.click(toggle);
	assert.equal(document.querySelector("[data-sdlc-settings]"), null);
});

it("loads the web facet and all board sections without duplicate registrations or page errors", async () => {
	const page = await componentPage({ as: "owner", viewport: { width: 390, height: 844, phone: true } });
	page.render(
		<PipelineBoard
			actionError={undefined}
			now={NOW}
			onIgnore={undefined}
			onQueueAll={undefined}
			onRefresh={undefined}
			onReview={undefined}
			onSave={undefined}
			onStartWork={undefined}
			onToggleSettings={undefined}
			pending={false}
			snapshot={SNAPSHOT}
		/>,
	);
	await page.loaded();
	assert.equal(document.querySelectorAll("[data-sdlc-item]").length, 1);
	assert.equal(document.querySelector("[data-sdlc-map]"), null);
	for (const key of ["inFlight", "recurring", "activity", "agentsView", "missions", "insights", "workList", "inbox"]) {
		await page.user.click(document.querySelector<HTMLElement>(`[data-sdlc-view="${key}"]`)!);
		await page.loaded();
		assert.ok(document.querySelector(`[data-sdlc-view="${key}"][aria-pressed=true]`));
		assert.equal(page.errors.length, 0);
		const board = document.querySelector<HTMLElement>("[data-sdlc]")!;
		assert.ok(
			board.scrollWidth <= board.clientWidth + 1,
			`${key}: ${board.scrollWidth} exceeds ${board.clientWidth}`,
		);
	}
});

for (const width of [390, 1240])
	it(`scans 40 findings, filters and opens a single report at ${width}px`, async () => {
		const page = await componentPage({ as: "owner", viewport: { width, height: 820, phone: width < 500 } });
		const pr = SNAPSHOT.items[0];
		const report = pr.review!;
		const snapshot: PipelineSnapshot = {
			...SNAPSHOT,
			items: [
				{
					...pr,
					stale: true,
					actions: [
						{
							kind: "publish",
							status: "done",
							queuedAt: epochOf(NOW),
							summary: "Lengthy publishing notes ".repeat(50),
						},
					],
					review: {
						...report,
						summary: "Long summary. ".repeat(60),
						plan: "Long suggested plan ".repeat(50),
						findings: Array.from({ length: 40 }, (_, i) => ({
							...report.findings[0],
							title: `Finding ${i}: the user sees an unrelated error instead of a helpful message`,
							detail: "Evidence ".repeat(80),
							file: `src/${"nested/".repeat(10)}index.ts`,
							severity: i < 3 ? "high" : i < 21 ? "medium" : "low",
						})),
					},
				},
			],
		};
		page.render(
			<PipelineBoard
				snapshot={snapshot}
				actionError={undefined}
				pending={false}
				now={NOW}
				onRefresh={undefined}
				onQueueAll={undefined}
				onReview={() => undefined}
				onStartWork={undefined}
				onIgnore={undefined}
				onToggleSettings={undefined}
				onSave={undefined}
			/>,
		);
		await page.loaded();
		const click = async (q: string) => page.user.click(document.querySelector<HTMLElement>(q)!);
		await click("[data-sdlc-details]");
		assert.equal(document.querySelectorAll("details[data-sdlc-severity]").length, 40);
		assert.equal(document.querySelectorAll("details[data-sdlc-severity][open]").length, 0);
		assert.equal(page.screen.getAllByText("Review the current revision first.").length, 1);
		await click("[data-sdlc-notes] summary");
		assert.ok(document.querySelector("[data-sdlc-notes][open] dd")?.textContent?.includes("One high finding"));
		await click("[data-sdlc-level=high]");
		await click("[data-sdlc-read-all]");
		assert.equal(document.querySelectorAll("details[data-sdlc-severity][open]").length, 3);
		await click("[data-sdlc-read-all]");
		assert.equal(document.querySelectorAll("details[data-sdlc-severity]").length, 3);
		await click("[data-sdlc-severity] summary");
		assert.equal(document.querySelectorAll("details[data-sdlc-severity][open]").length, 1);
		const board = document.querySelector<HTMLElement>("[data-sdlc]")!;
		assert.ok(board.scrollWidth <= board.clientWidth + 1, `${board.scrollWidth} > ${board.clientWidth}`);
	});

it("enables a review set and resolves an agent alert explicitly", async () => {
	const page = await componentPage({ as: "owner" });
	const events: string[] = [];
	const snapshot: PipelineSnapshot = {
		...SNAPSHOT,
		cycleRuns: [
			{
				repo: "org/repo",
				area: "cost",
				id: "cost-run",
				status: "done",
				startedAt: epochOf(NOW),
				manual: false,
				report: {
					summary: "Cost",
					missing: "Billing data",
					findings: [
						{
							severity: "medium",
							title: "Duplicated builds",
							evidence: "Repeated workflows",
							suggestion: "Cancel superseded jobs",
						},
					],
				},
			},
		],
	};
	page.render(
		<PipelineBoard
			snapshot={snapshot}
			cycleControls={{
				bundle: (repo) => events.push(repo),
				save: () => {},
				run: () => {},
				resolve: (a) => events.push(`${a.runId}:${a.index}:${a.disposition}`),
			}}
			actionError={undefined}
			pending={false}
			now={NOW}
			onRefresh={undefined}
			onQueueAll={undefined}
			onReview={undefined}
			onStartWork={undefined}
			onIgnore={undefined}
			onToggleSettings={undefined}
			onSave={undefined}
		/>,
	);
	await page.loaded();
	const click = async (q: string) => page.user.click(document.querySelector<HTMLElement>(q)!);
	await click("[data-sdlc-alerts] summary");
	await page.user.click(page.screen.getByText("Acknowledge"));
	await click("[data-sdlc-view=recurring]");
	await page.user.type(document.querySelector<HTMLInputElement>("[data-sdlc-cycles] input[name=repo]")!, "org/repo");
	await page.user.click(page.screen.getByText("Set up all seven reviews"));
	await click("[data-sdlc-bundle]");
	assert.deepEqual(events, ["cost-run:0:acknowledged", "org/repo"]);
});
it("queues only known changed commits and shows the running queue without opening a session", async () => {
	const page = await componentPage({ as: "participant" });
	const queued: string[][] = [];
	const pr = SNAPSHOT.items[0];
	const issue = SNAPSHOT.items[1];
	const changed = [1, 2].map((number) => ({
		...pr,
		number,
		id: `org/app#${number}`,
		stale: true,
		reviewedSha: "a".repeat(40),
		headSha: "b".repeat(40),
	}));
	const snapshot: PipelineSnapshot = {
		...SNAPSHOT,
		items: [
			...changed,
			{ ...pr, stale: true },
			{ ...issue, status: "reviewed", review: pr.review, stale: true },
			{ ...issue, id: "org/app#4", reviewRequestedAt: epochOf(NOW) },
		],
	};
	page.render(
		<PipelineBoard
			snapshot={snapshot}
			actionError={undefined}
			pending={false}
			now={NOW}
			onRefresh={undefined}
			onQueueAll={undefined}
			onReview={(id) => queued.push([id])}
			onQueueSelected={(ids) => queued.push(ids)}
			onStartWork={undefined}
			onIgnore={undefined}
			onToggleSettings={undefined}
			onSave={undefined}
		/>,
	);
	await page.loaded();
	assert.equal(page.screen.getAllByText("PR commit changed: aaaaaaa → bbbbbbb").length, 2);
	assert.ok(page.screen.getByText(/Issue activity since triage/));
	assert.ok(page.screen.getByText(/Current PR commit unavailable/));
	await page.user.click(document.querySelector<HTMLElement>("[data-sdlc-changed]")!);
	assert.deepEqual(queued, [["org/app#1", "org/app#2"]]);
	await page.user.click(document.querySelector<HTMLElement>("[data-sdlc-view=inFlight]")!);
	assert.equal(document.querySelectorAll("[data-sdlc-item]").length, 1);
	assert.ok(document.querySelector('[data-sdlc-queue-position="1"]'));
	assert.equal(document.querySelector("[data-sdlc-review]"), null);
});
it("starts implementation directly, offers separate publication and routes replies to the discussion", async () => {
	const page = await componentPage({ as: "participant" });
	const calls: string[] = [];
	const issue = {
		...SNAPSHOT.items[1],
		status: "reviewed" as const,
		review: { ...SNAPSHOT.items[0].review!, verdict: "fix" as const },
	};
	const snapshot: PipelineSnapshot = {
		...SNAPSHOT,
		items: [
			issue,
			{
				...issue,
				number: 174,
				id: "org/app#174",
				stale: true,
				replyFrom: "Alex",
				replyUrl: "https://github.com/org/app/issues/174#issuecomment-189",
			},
		],
	};
	page.render(
		<PipelineBoard
			snapshot={snapshot}
			now={NOW}
			pending={false}
			actionError={undefined}
			onIgnore={undefined}
			onQueueAction={(id, kind) => calls.push(`${id}:${kind}`)}
			onQueueAll={undefined}
			onRefresh={undefined}
			onReview={undefined}
			onSave={undefined}
			onStartWork={() => calls.push("plan")}
			onToggleSettings={undefined}
		/>,
	);
	await page.loaded();
	assert.equal(page.screen.getByText("Read & reply").getAttribute("href"), snapshot.items[1].replyUrl);
	assert.ok(page.screen.getByText("Reply from @Alex"));
	await page.user.click(document.querySelector<HTMLElement>("[data-sdlc-quick-action=work]")!);
	assert.deepEqual(calls, [`${issue.id}:work`]);
	await page.user.click(document.querySelector<HTMLElement>("[data-sdlc-post]")!);
	assert.deepEqual(calls, [`${issue.id}:work`, `${issue.id}:publish`]);
	assert.equal(document.querySelector("[data-sdlc-details-panel]"), null);
});

it("requires a visible recovery note for an unchanged conflict and offers opt-in verification on a clean task", async () => {
	const page = await componentPage({ as: "participant", viewport: { width: 390, height: 844, phone: true } });
	const pr = SNAPSHOT.items[0];
	const calls: unknown[] = [];
	const snapshot: PipelineSnapshot = {
		...SNAPSHOT,
		items: [
			{
				...pr,
				actions: [
					{
						kind: "fix",
						status: "blocked",
						queuedAt: epochOf(NOW),
						reason: "conflict",
						summary: "merge conflict",
					},
				],
			},
			{ ...pr, id: "PaulKinlan/ring-world#7777", number: 7777, title: "Other PR" },
		],
	};
	page.render(
		<PipelineBoard
			snapshot={snapshot}
			pending={false}
			actionError={undefined}
			now={NOW}
			onRefresh={undefined}
			onQueueAll={undefined}
			onReview={() => undefined}
			onSave={undefined}
			onStartWork={undefined}
			onIgnore={undefined}
			onToggleSettings={undefined}
			onQueueAction={(id, kind, options) => calls.push([id, kind, options])}
		/>,
	);
	await page.loaded();
	const click = async (q: string) => page.user.click(document.querySelector<HTMLElement>(q)!);
	await click(`[data-sdlc-details="${pr.id}"]`);
	assert.equal(document.querySelector("[data-sdlc-queue-action=fix]"), null);
	const input = document.querySelector<HTMLInputElement>("[data-retry-reason=fix]")!;
	assert.ok(input.labels?.length);
	await page.user.type(input, "Branch synchronized");
	await page.user.click(input.parentElement!.querySelector("button")!);
	await click('[data-sdlc-details="PaulKinlan/ring-world#7777"]');
	await page.user.click(document.querySelector("[data-fix-verify]")!.closest("details")!.querySelector("summary")!);
	await click("[data-fix-verify]");
	assert.deepEqual(calls, [
		[pr.id, "fix", { retryReason: "Branch synchronized" }],
		["PaulKinlan/ring-world#7777", "fix", { verifyAfterFix: true }],
	]);
	assert.equal(page.errors.length, 0);
});

it("separates post-fix verification from missing revision evidence and does not offer another fix", async () => {
	const page = await componentPage({ as: "participant" });
	const pr = SNAPSHOT.items[0],
		headSha = "b".repeat(40),
		baseSha = "c".repeat(40),
		reviewedSha = "a".repeat(40);
	const queued: string[] = [];
	const snapshot: PipelineSnapshot = {
		...SNAPSHOT,
		items: [
			{
				...pr,
				headSha,
				baseSha,
				reviewedSha,
				actions: [{ kind: "fix", status: "done", queuedAt: epochOf(NOW), headSha: reviewedSha }],
			},
			{ ...pr, id: "PaulKinlan/ring-world#7800", number: 7800, headSha, baseSha },
		],
	};
	page.render(
		<PipelineBoard
			snapshot={snapshot}
			pending={false}
			actionError={undefined}
			now={NOW}
			onRefresh={undefined}
			onQueueAll={undefined}
			onReview={(id) => queued.push(id)}
			onSave={undefined}
			onStartWork={undefined}
			onIgnore={undefined}
			onToggleSettings={undefined}
			onQueueAction={() => undefined}
		/>,
	);
	await page.loaded();
	assert.ok(page.screen.getByText("Review current commit"));
	assert.equal(document.querySelectorAll("[data-sdlc-quick-action=fix]").length, 0);
	await page.user.click(page.screen.getByText("Verify fix"));
	assert.deepEqual(queued, [pr.id]);
});

it("uses executed inspect filters, shows the review and flags stale snapshots", async () => {
	const page = await componentPage({ as: "participant" });
	const args = { kind: "object", value: { pipeline: "wrong", type: "issue" } } as const;
	assert.equal(targetOf({ args, subject: null }), undefined);
	const target = targetOf({ args, subject: { pipeline: "actual", type: "pr", status: "reviewed", limit: 100 } });
	assert.ok(target);
	assert.equal(target.thing, "actual");
	assert.equal(target.limit, 5);
	page.render(<PipelineSummary snapshot={{ ...SNAPSHOT, error: "failed" }} target={target} />);
	await page.screen.findByText(/Last refresh failed/);
	await page.screen.findByText("Showing 1 of 1 matching items");
	await page.user.click(await page.screen.findByText("Pin the SwiftShader Vulkan driver"));
	assert.ok(document.querySelector("details[open]")?.textContent?.includes("One high finding"));
	assert.equal(page.screen.queryByText("An ignored issue"), null);
});

it("links the current pipeline as the viewer and removes its title when access ends", async () => {
	const page = await componentPage({ as: "participant" });
	const pipeline = await page.make(PipelineKind, { name: "Product inbox", input: {} });
	const target = targetOf({ args: { kind: "cut", text: "..." }, subject: { pipeline } });
	assert.ok(target);
	page.render(<PipelineResult session={page.team} target={target} />);
	assert.ok((await page.screen.findByRole("link", { name: "Product inbox" })).getAttribute("href"));
	await page.setRole("none");
	await page.screen.findByText("Pipeline unavailable");
	assert.equal(page.screen.queryByText("Product inbox"), null);
});
