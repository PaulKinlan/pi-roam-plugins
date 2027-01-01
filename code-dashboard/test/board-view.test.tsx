// A project's card in a page of a real browser on a real Pi (`componentPage`): its name, status, badges, my review and
// the next step; Details opens the actions with Start (starts a chat that does it) and Dismiss (hides it from the list)
// buttons — no checkboxes — and a dismissed action sits under Dismissed with Restore. Without Write the buttons are
// not drawn. Needs Chrome or Chromium (`CHROMIUM_BIN` names one it doesn't find by itself).

import assert from "node:assert/strict";
import { it } from "node:test";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor } from "@testing-library/dom";
import {
	GithubSection,
	matchingRows,
	ProjectCard,
	type Row,
	type ScanInboxItem,
	type ScanProject,
	SessionLink,
	StartBar,
	type StartPeek,
	TrackedWork,
	toRow,
} from "../board-view.tsx";
import { actionKey, BoardKind, EMPTY_BOARD, type WorkLink } from "../contract.ts";
import { BoardResult, BoardSummary, targetOf } from "../result-card.tsx";

/** One project as the scan writes it: needs action, three signals, one action tickable. */
const PROJECT: ScanProject = {
	name: "ring-world",
	title: "Arcward",
	desc: "Arcward: the direction toward the arch.",
	lang: "TypeScript",
	archived: false,
	private: false,
	homepage: null,
	repoUrl: "https://github.com/PaulKinlan/ring-world",
	br: "main",
	hasGit: true,
	daysSince: 5,
	last: "2026-12-25",
	subj: "feat: echo webhook challenge handshakes",
	dirty: 2,
	unpushed: 0,
	behind: 20,
	botPulls: 1,
	humanPulls: [
		{
			number: 7577,
			title: "Pin the SwiftShader Vulkan driver",
			url: "https://github.com/PaulKinlan/ring-world/pull/7577",
			draft: false,
		},
	],
	beads: [{ id: "isocan-1", title: "Make the roadmap canvas live", p: 1, s: "open" }],
	beadsTotal: 1,
	myIssues: [
		{
			number: 7549,
			title: "security: mark telemetry text as untrusted",
			url: "https://github.com/PaulKinlan/ring-world/issues/7549",
		},
	],
	myIssuesTotal: 1,
	latestRun: { name: "CI", conclusion: "failure", url: "https://github.com/PaulKinlan/ring-world/actions" },
	recentCommits: [{ d: "2026-12-25", s: "feat: echo webhook challenge handshakes" }],
	dirtyFiles: [
		{ s: "M", p: "packages/render/placement.ts" },
		{ s: "??", p: "notes.md" },
	],
	dirtyFileTotal: 2,
	unpushedCommits: [{ h: "abc1234", d: "2026-12-25", s: "feat: echo webhook challenge handshakes" }],
	behindCommits: [{ h: "def5678", d: "2026-12-28", s: "fix: tidy the ring picker" }],
	actions: [
		{ id: "a1", kind: "dirty", label: "2 uncommitted changes in ring-world (main)", detail: "", url: null },
		{ id: "a2", kind: "pr", label: "PR #7577: Pin the SwiftShader driver", detail: "", url: null },
	],
	status: "fix",
	review: "Arcward — the largest live workstream.",
	next: "Land the security trio first.",
};

/** The card's element. */
function card(): HTMLElement {
	const found = document.querySelector('[data-code-project="ring-world"]');
	assert.ok(found !== null, "the card");
	return found as HTMLElement;
}

it("draws a card with badges, review and next step; Start and Dismiss do what they say, dismissed ones Restore", async () => {
	const page = await componentPage({ as: "participant" });
	const started: string[] = [];
	const dismissed: [string, boolean][] = [];
	page.render(
		<ProjectCard
			p={toRow(PROJECT) as Row}
			dismissed={new Set<string>()}
			onStart={(id) => {
				started.push(id);
			}}
			onDismiss={(id, on) => {
				dismissed.push([id, on]);
			}}
		/>,
	);
	await waitFor(() => card());
	assert.equal(card().getAttribute("data-code-status"), "fix");
	await page.screen.findByText("Arcward — the largest live workstream.");
	await page.screen.findByText("Land the security trio first.");
	await page.screen.findByText("2 dirty");
	await page.screen.findByText("20 behind");
	await page.screen.findByText("CI red");
	await page.screen.findByText("1 open PR");
	await page.screen.findByText("1 bead");
	await page.screen.findByText("1 dep PR");
	assert.equal(card().querySelectorAll("input[type='checkbox']").length, 0, "no checkboxes");

	// Details opens: each action has a Start and a Dismiss button.
	await page.user.click(card().querySelector("summary") as HTMLElement);
	await page.screen.findByText("2 uncommitted changes in ring-world (main)");
	await page.screen.findByText("Pin the SwiftShader Vulkan driver");
	await page.screen.findByText(/Make the roadmap canvas live/);
	// The context behind the dirty action: what's not committed.
	await page.screen.findByText("Not committed (2)");
	await page.screen.findByText("M packages/render/placement.ts");
	await page.screen.findByText("?? notes.md");
	await page.user.click(card().querySelector('[data-code-start="a1"]') as HTMLElement);
	assert.deepEqual(started, ["a1"], "Start asks for the chat");
	await page.user.click(card().querySelector('[data-code-dismiss="a2"]') as HTMLElement);
	assert.deepEqual(dismissed, [["a2", true]], "Dismiss hides the action");

	// A dismissed action leaves the list and sits under Dismissed, with Restore.
	page.render(
		<ProjectCard
			p={toRow(PROJECT) as Row}
			dismissed={new Set(["a1"])}
			onStart={() => {}}
			onDismiss={(id, on) => {
				dismissed.push([id, on]);
			}}
		/>,
	);
	await waitFor(() => assert.ok(card().textContent?.includes("Dismissed (1)"), "the Dismissed group"));
	const restore = await waitFor(() => {
		const found = card().querySelector('[data-code-restore="a1"]');
		assert.ok(found !== null, "a Restore button");
		return found as HTMLElement;
	});
	await page.user.click(restore);
	assert.deepEqual(dismissed.at(-1), ["a1", false], "Restore brings it back");

	// With no Write, no Start or Dismiss buttons are drawn.
	page.render(
		<ProjectCard p={toRow(PROJECT) as Row} dismissed={new Set<string>()} onStart={undefined} onDismiss={undefined} />,
	);
	await waitFor(() => {
		assert.equal(card().querySelectorAll("[data-code-start], [data-code-dismiss]").length, 0, "no buttons");
	});
});

/** GitHub items needing the reader: a review asked, an issue assigned, and a pull request failing with changes asked. */
const ITEMS: ScanInboxItem[] = [
	{
		id: "PaulKinlan/web-uplift#1",
		repo: "PaulKinlan/web-uplift",
		number: 1,
		type: "pr",
		title: "Fix the mwg-drift check",
		url: "https://github.com/PaulKinlan/web-uplift/pull/1",
		author: "Mearman",
		updatedAt: "2026-12-29T10:00:00Z",
		draft: false,
		reasons: ["review-requested"],
		project: "web-uplift",
	},
	{
		id: "PaulKinlan/ring-world#2",
		repo: "PaulKinlan/ring-world",
		number: 2,
		type: "issue",
		title: "Cost: D1 upserts per error hit",
		url: "https://github.com/PaulKinlan/ring-world/issues/2",
		author: "PaulKinlan",
		updatedAt: "2026-12-28T10:00:00Z",
		draft: false,
		reasons: ["assigned"],
		project: "ring-world",
	},
	{
		id: "PaulKinlan/aifocus#3",
		repo: "PaulKinlan/aifocus",
		number: 3,
		type: "pr",
		title: "Allow the GA requests the CSP blocks",
		url: "https://github.com/PaulKinlan/aifocus/pull/3",
		author: "PaulKinlan",
		updatedAt: "2026-12-27T10:00:00Z",
		draft: true,
		reasons: ["failing", "changes-requested"],
		project: "aifocus",
	},
];

/** The ids of the GitHub items the list shows now, in order. */
function shownItems(): (string | null)[] {
	return [...document.querySelectorAll("[data-code-inbox-item]")].map((each) =>
		each.getAttribute("data-code-inbox-item"),
	);
}

it("lists the GitHub items needing you ranked by reason, filters by reason, and Start calls back", async () => {
	const page = await componentPage({ as: "participant" });
	const started: string[] = [];
	page.render(
		<GithubSection
			items={ITEMS}
			onStart={(id) => {
				started.push(id);
			}}
		/>,
	);
	await waitFor(() =>
		assert.deepEqual(shownItems(), ["PaulKinlan/aifocus#3", "PaulKinlan/web-uplift#1", "PaulKinlan/ring-world#2"]),
	);
	await page.screen.findByText("Needs you on GitHub");
	await page.screen.findByText("PaulKinlan/aifocus#3");
	await page.user.click(document.querySelector('[data-code-reason="assigned"]') as HTMLElement);
	await waitFor(() => assert.deepEqual(shownItems(), ["PaulKinlan/ring-world#2"]));
	await page.user.click(document.querySelector('[data-code-start-item="PaulKinlan/ring-world#2"]') as HTMLElement);
	assert.deepEqual(started, ["PaulKinlan/ring-world#2"], "Start asks for the chat");

	// With no Write, no Start buttons are drawn.
	page.render(<GithubSection items={ITEMS} onStart={undefined} />);
	await waitFor(() => assert.equal(document.querySelectorAll("[data-code-start-item]").length, 0));
});

it("StartBar previews what Start will do, then offers the started chat in a new window or here", async () => {
	const page = await componentPage({ as: "participant" });
	const calls: string[] = [];
	const PEEK: StartPeek = {
		target: "action",
		id: "a1",
		name: "ring-world — Push 3 unpushed commits",
		folder: "/home/p/Code/ring-world",
		prompt: "Let's work on this action from my Code dashboard, for ring-world.",
	};
	page.render(
		<StartBar
			peek={PEEK}
			started={undefined}
			busy={false}
			onConfirm={() => {
				calls.push("confirm");
			}}
			onCancel={() => {
				calls.push("cancel");
			}}
			onClose={() => {
				calls.push("close");
			}}
			onOpenHere={(session) => {
				calls.push(`here:${session}`);
			}}
			hrefOf={(session) => `/?app=coding&session=${session}`}
		/>,
	);
	await page.screen.findByText("What Start will do");
	assert.ok(document.querySelector("dialog:modal"));
	assert.ok(document.activeElement?.matches("[data-code-cancel]"));
	await page.screen.findByText("Let's work on this action from my Code dashboard, for ring-world.");
	await page.screen.findByText("/home/p/Code/ring-world");
	assert.equal(document.querySelector("[data-code-bar]")?.getAttribute("data-code-bar"), "peek");
	await page.user.click(document.querySelector("[data-code-confirm]") as HTMLElement);
	await page.user.click(document.querySelector("[data-code-cancel]") as HTMLElement);
	assert.deepEqual(calls, ["confirm", "cancel"], "Start chat confirms; Cancel cancels");

	page.render(
		<StartBar
			peek={undefined}
			started={{ name: "ring-world — Push 3 unpushed commits", session: "s1" }}
			busy={false}
			onConfirm={() => {}}
			onCancel={() => {}}
			onClose={() => {
				calls.push("close");
			}}
			onOpenHere={(session) => {
				calls.push(`here:${session}`);
			}}
			hrefOf={(session) => `/?app=coding&session=${session}`}
		/>,
	);
	const fresh = (await waitFor(() => {
		const found = document.querySelector("[data-code-open-new]");
		assert.ok(found !== null, "the new-window link");
		return found as HTMLAnchorElement;
	})) as HTMLAnchorElement;
	assert.equal(fresh.getAttribute("href"), "/?app=coding&session=s1");
	assert.equal(fresh.getAttribute("target"), "_blank", "opens in a new window, the dashboard stays");
	await page.user.click(document.querySelector("[data-code-open-here]") as HTMLElement);
	assert.ok(calls.includes("here:s1"), "Open here opens it in this window");
});

it("narrows every project filter by file or commit and excludes dismissed actions from open counts", () => {
	const row = toRow({ ...PROJECT, unpushed: 1 }, new Set(["a1"]));
	assert.equal(row.openCount, 1);
	for (const filter of ["all", "ci", "dirty", "unpushed", "behind", "prs", "beads", "fix"]) {
		assert.equal(matchingRows([row], filter, "PLACEMENT.ts abc1234").length, 1, filter);
		assert.equal(matchingRows([row], filter, "missing").length, 0, filter);
	}
	assert.equal(matchingRows([toRow(PROJECT)], "unpushed", "").length, 0);
});

it("replaces Start for the same branch even after a count change and confirms unlink", async () => {
	const page = await componentPage({ as: "participant" });
	const key = actionKey(PROJECT.name, PROJECT.br, { id: "older", label: "1 change", kind: "dirty", url: null });
	const link = {
		key,
		session: "01a2c604-651d-72f9-bfb9-f0a107aebef7",
		name: "Review changes",
		startedAt: Date.now(),
	} as WorkLink;
	let removed = false;
	page.render(
		<TrackedWork.Provider value={new Map([[key, link]])}>
			<SessionLink
				link={link}
				full
				unlink={() => {
					removed = true;
				}}
			/>
			<ProjectCard
				p={toRow(PROJECT)}
				dismissed={new Set()}
				onStart={() => {
					throw Error("should not start");
				}}
				onDismiss={undefined}
			/>
		</TrackedWork.Provider>,
	);
	await waitFor(() => card());
	await page.user.click(card().querySelector("summary") as HTMLElement);
	await page.screen.findByText("Open chat ↗");
	assert.equal(card().querySelector('[data-code-start="a1"]'), null);
	assert.ok(card().querySelector('[data-code-start="a2"]'));
	assert.equal(card().querySelector("[data-code-linked] a")?.getAttribute("target"), "_blank");
	await page.user.click(await page.screen.findByText("Unlink…"));
	assert.equal(removed, false);
	await page.user.click(await page.screen.findByText("Unlink"));
	assert.equal(removed, true);
});

it("shows saved actions in the transcript without dismissed recommendations", async () => {
	const page = await componentPage({ as: "participant" });
	page.render(
		<BoardSummary
			doc={{
				...EMPTY_BOARD,
				chunks: [JSON.stringify({ projects: [PROJECT] })],
				dismissedActions: ["a1"],
				error: "last scan failed",
			}}
		/>,
	);
	await page.screen.findByText(/Last scan failed/);
	await page.screen.findByText(/1 open actions/);
	await page.user.click(await page.screen.findByText("Projects needing attention"));
	assert.ok(document.querySelector("details[open]")?.textContent?.includes("PR #7577"));
	assert.ok(!document.body.textContent?.includes("2 uncommitted changes"));
});

it("links a nested make subject without triggering a scan, then hides the board on revocation", async () => {
	const page = await componentPage({ as: "participant" });
	const board = await page.make(BoardKind, { name: "Device repos", input: {} });
	const target = targetOf({ args: { kind: "cut", text: "..." }, subject: { board } });
	assert.ok(target);
	assert.equal(targetOf({ args: { kind: "object", value: { board } }, subject: null }), undefined);
	page.render(<BoardResult session={page.team} target={target} />);
	assert.ok((await page.screen.findByRole("link", { name: "Device repos" })).getAttribute("href"));
	await page.screen.findByText("Not scanned yet");
	await page.setRole("none");
	await page.screen.findByText("Dashboard unavailable");
	assert.equal(page.screen.queryByText("Device repos"), null);
});

it("resolves a direct make from answered JSON only for board creation", () => {
	const call = {
		name: "paul__code_dashboard__board__make",
		args: { kind: "object", value: { name: "Repos" } },
		output: '{"board":"new-board"}',
	} as const;
	assert.equal(targetOf(call)?.thing, "new-board");
	assert.equal(targetOf({ ...call, output: '{"board":null}' }), undefined);
	assert.equal(targetOf({ ...call, name: "paul__code_dashboard__board__refresh" }), undefined);
	assert.equal(targetOf({ ...call, subject: null }), undefined);
});
