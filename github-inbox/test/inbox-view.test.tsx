// The inbox's view in a page of a real browser on a real Pi (`componentPage`): the list newest first, filters by
// reason, links opening GitHub, the snapshot's error; opening a never-read inbox refreshes it, and a refused refresh
// says why. Needs Chrome or Chromium (`CHROMIUM_BIN` names one it doesn't find by itself).
import assert from "node:assert/strict";
import { it } from "node:test";
import { epochOf } from "@earendil-works/pi-roam/v1";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor } from "@testing-library/dom";
import { InboxKind, type InboxSnapshot, InboxView } from "../contract.ts";
import { InboxBoard } from "../inbox-view.tsx";
import { InboxResult, InboxSummary, targetOf } from "../result-card.tsx";

const NOW = Date.UTC(2026, 11, 30, 12, 0, 0);

/** Two items read a few minutes ago: a review asked of the reader, and an issue assigned to them. */
const SNAPSHOT: InboxSnapshot = {
	items: [
		{
			id: "PaulKinlan/ring-world#7577",
			repo: "PaulKinlan/ring-world",
			number: 7577,
			type: "pr",
			title: "Pin the SwiftShader Vulkan driver",
			url: "https://github.com/PaulKinlan/ring-world/pull/7577",
			author: "Mearman",
			updatedAt: epochOf(NOW - 30 * 60_000),
			reasons: ["review-requested", "assigned"],
		},
		{
			id: "PaulKinlan/aifocus#173",
			repo: "PaulKinlan/aifocus",
			number: 173,
			type: "issue",
			title: "aifocus-cron got three consecutive 502s",
			url: "https://github.com/PaulKinlan/aifocus/issues/173",
			author: "PaulKinlan",
			updatedAt: epochOf(NOW - 3 * 3_600_000),
			reasons: ["assigned"],
		},
	],
	fetchedAt: epochOf(NOW - 5 * 60_000),
	login: "PaulKinlan",
	error: "",
};

/** The ids of the items the list shows now, in order. */
function shownIds(): (string | null)[] {
	return [...document.querySelectorAll("[data-inbox-item]")].map((element) => element.getAttribute("data-inbox-item"));
}

it("lists the items newest first with their reasons, filters by reason, and offers Refresh", async () => {
	const page = await componentPage({ as: "participant" });
	let refreshed = 0;
	page.render(
		<InboxBoard
			snapshot={SNAPSHOT}
			pending={false}
			error={undefined}
			now={NOW}
			onRefresh={() => {
				refreshed += 1;
			}}
			onWork={undefined}
		/>,
	);
	await page.screen.findByText("Pin the SwiftShader Vulkan driver");
	assert.deepEqual(shownIds(), ["PaulKinlan/ring-world#7577", "PaulKinlan/aifocus#173"], "newest first");
	assert.equal(document.querySelector("[data-inbox-count='all']")?.textContent, "2");
	assert.equal(document.querySelector("[data-inbox-count='review-requested']")?.textContent, "1");
	assert.equal(document.querySelector("[data-inbox-count='failing']")?.textContent, "0");
	const link = document.querySelector("[data-inbox-item='PaulKinlan/ring-world#7577']");
	assert.equal(link?.getAttribute("href"), "https://github.com/PaulKinlan/ring-world/pull/7577");
	assert.equal(link?.getAttribute("target"), "_blank");

	await page.user.click(await page.screen.findByRole("button", { name: /Review requested/ }));
	await waitFor(() => assert.deepEqual(shownIds(), ["PaulKinlan/ring-world#7577"], "only the review request"));
	await page.user.click(await page.screen.findByRole("button", { name: /Checks failing/ }));
	await waitFor(() => assert.ok(shownIds().length === 0, "nothing fails"));
	await page.screen.findByText("Nothing here needs you right now.");
	await page.user.click(await page.screen.findByRole("button", { name: /All/ }));
	await waitFor(() => assert.deepEqual(shownIds(), ["PaulKinlan/ring-world#7577", "PaulKinlan/aifocus#173"]));

	await page.user.click(await page.screen.findByRole("button", { name: /Refresh/ }));
	assert.equal(refreshed, 1);
});

it("shows the snapshot's error under an empty list and offers no Refresh without Write", async () => {
	const page = await componentPage({ as: "participant" });
	page.render(
		<InboxBoard
			snapshot={{ ...SNAPSHOT, items: [] }}
			pending={false}
			error="GitHub is not signed in on This device: run `gh auth login` in a terminal, then refresh."
			now={NOW}
			onRefresh={undefined}
			onWork={undefined}
		/>,
	);
	await page.screen.findByText("Nothing on GitHub needs you right now.");
	await waitFor(() =>
		assert.match(document.querySelector("[data-error-line]")?.textContent ?? "", /gh auth login/, "its words"),
	);
	assert.ok(page.screen.queryByRole("button", { name: /Refresh/ }) === null, "no Refresh without Write");
	assert.ok(page.screen.queryByRole("button", { name: /Start work/ }) === null, "no Start work without Write");
});

it("offers Start work on each item when the reader may write, and starts the chat it names", async () => {
	const page = await componentPage({ as: "participant" });
	const started: string[] = [];
	page.render(
		<InboxBoard
			snapshot={SNAPSHOT}
			pending={false}
			error={undefined}
			now={NOW}
			onRefresh={undefined}
			onWork={(item) => {
				started.push(item);
			}}
		/>,
	);
	const buttons = await page.screen.findAllByRole("button", { name: "Start work" });
	assert.equal(buttons.length, 2, "one per item");
	await page.user.click(document.querySelector("[data-inbox-work='PaulKinlan/ring-world#7577']") as HTMLElement);
	assert.deepEqual(started, ["PaulKinlan/ring-world#7577"]);
});

it("marks the item whose chat is starting, and offers no Start work without Write", async () => {
	const page = await componentPage({ as: "participant" });
	page.render(
		<InboxBoard
			snapshot={SNAPSHOT}
			pending={false}
			error={undefined}
			now={NOW}
			onRefresh={undefined}
			onWork={() => undefined}
			starting="PaulKinlan/aifocus#173"
		/>,
	);
	await page.screen.findByRole("button", { name: "Starting…" });
	assert.equal(page.screen.getAllByRole("button", { name: "Start work" }).length, 1, "the other item stays startable");
});

it("opens a never-read inbox by refreshing it, and a refused refresh says why", async () => {
	const page = await componentPage({ as: "participant" });
	const inbox = await page.make(InboxKind, { name: "GitHub" });
	page.calls.refuse(InboxKind, "refresh", new Error("GitHub is offline."));
	page.show(inbox, InboxView);
	await page.screen.findByText("Nothing on GitHub needs you right now.");
	await waitFor(() =>
		assert.match(document.querySelector("[data-error-line]")?.textContent ?? "", /GitHub is offline\./, "its words"),
	);
});

it("resolves direct make, refresh and nested subjects but not a discarded subject", () => {
	const args = { kind: "object", value: { inbox: "requested" } } as const;
	assert.equal(targetOf({ args })?.thing, "requested");
	assert.equal(targetOf({ args, subject: null }), undefined);
	assert.equal(targetOf({ args: { kind: "cut", text: "..." }, subject: { inbox: "actual" } })?.thing, "actual");
	assert.equal(targetOf({ args, name: "paul__github_inbox__inbox__make", output: '{"inbox":"made"}' })?.thing, "made");
});

it("shows only the latest three items, multiple reasons and an expandable item from a stale snapshot", async () => {
	const page = await componentPage({ as: "participant" });
	const extra = SNAPSHOT.items.map((item, i) => ({ ...item, id: `owner/repo#${i}`, title: `Extra ${i}` }));
	page.render(<InboxSummary snapshot={{ ...SNAPSHOT, error: "unavailable", items: [...SNAPSHOT.items, ...extra] }} />);
	await page.screen.findByText(/Refresh failed/);
	await page.screen.findByText("Latest 3 of 4");
	assert.equal(page.screen.queryByText("Extra 1"), null);
	await page.user.click(await page.screen.findByText("Pin the SwiftShader Vulkan driver"));
	const row = document.querySelector("details[open]")?.textContent ?? "";
	assert.match(row, /Review requested · Assigned/);
	assert.match(row, /PaulKinlan\/ring-world#7577/);
});

it("opens a read-only inbox result without refreshing and hides it after access is revoked", async () => {
	const page = await componentPage({ as: "participant" });
	const inbox = await page.make(InboxKind, { name: "Incoming GitHub work" });
	page.render(<InboxResult session={page.team} target={{ thing: inbox }} />);
	assert.ok((await page.screen.findByRole("link", { name: "Incoming GitHub work" })).getAttribute("href"));
	await page.screen.findByText("Not checked yet");
	assert.equal(
		page.calls.log.some((call) => call.method === "refresh"),
		false,
	);
	await page.setRole("none");
	await page.screen.findByText("Inbox unavailable");
	assert.equal(page.screen.queryByText("Incoming GitHub work"), null);
});
