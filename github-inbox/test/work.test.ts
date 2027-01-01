// What starting work on an item says: the chat's name, and the first message asking its agent to analyse the item in
// the context of the repository and work out next steps.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { epochOf } from "@earendil-works/pi-roam/v1";
import type { InboxItem } from "../contract.ts";
import { promptFor, sessionNameFor } from "../work.ts";

const ISSUE: InboxItem = {
	id: "PaulKinlan/aifocus#173",
	repo: "PaulKinlan/aifocus",
	number: 173,
	type: "issue",
	title: "aifocus-cron got three consecutive 502s",
	url: "https://github.com/PaulKinlan/aifocus/issues/173",
	author: "PaulKinlan",
	updatedAt: epochOf(0),
	reasons: ["assigned"],
};

const PULL: InboxItem = {
	id: "PaulKinlan/ring-world#7577",
	repo: "PaulKinlan/ring-world",
	number: 7577,
	type: "pr",
	title: "Pin the SwiftShader Vulkan driver in the software-rendering recipe",
	url: "https://github.com/PaulKinlan/ring-world/pull/7577",
	author: "Mearman",
	updatedAt: epochOf(0),
	reasons: ["review-requested", "assigned"],
	draft: true,
};

describe("the chat's name", () => {
	it("names it after the repository, the number and the title", () => {
		assert.equal(sessionNameFor(ISSUE), "aifocus #173 — aifocus-cron got three consecutive 502s");
	});

	it("cuts a long title, keeping the repository and the number", () => {
		const long = sessionNameFor({ ...ISSUE, title: "x".repeat(300) });
		assert.ok(long.length <= 90, `90 characters at most: ${long.length}`);
		assert.ok(long.startsWith("aifocus #173 — xxx"));
		assert.ok(long.endsWith("…"));
	});

	it("trims runs of whitespace in the title", () => {
		assert.equal(sessionNameFor({ ...ISSUE, title: "  two\n\nlines  " }), "aifocus #173 — two lines");
	});
});

describe("the first message", () => {
	it("gives the item, where the repository is cloned, and asks to analyse it in the repository then check next steps", () => {
		const text = promptFor(ISSUE, "/home/paul/Code/aifocus");
		assert.match(text, /PaulKinlan\/aifocus#173 — aifocus-cron got three consecutive 502s/);
		assert.match(text, /https:\/\/github\.com\/PaulKinlan\/aifocus\/issues\/173/);
		assert.match(text, /open issue in PaulKinlan\/aifocus: assigned to you; opened by PaulKinlan\./);
		assert.match(text, /The repository is cloned here: `\/home\/paul\/Code\/aifocus`\./);
		assert.match(text, /gh issue view 173 --repo PaulKinlan\/aifocus --comments/);
		assert.match(text, /Analyse it in the context of the repository/);
		assert.match(text, /check the plan with me before changing anything/);
	});

	it("names a pull request, its reasons and that it is a draft", () => {
		const text = promptFor(PULL, "/home/paul/Code/ring-world");
		assert.match(
			text,
			/open pull request in PaulKinlan\/ring-world: review requested from you, assigned to you; opened by Mearman; a draft\./,
		);
		assert.match(text, /gh pr view 7577 --repo PaulKinlan\/ring-world --comments/);
		assert.match(text, /read the pull request and its comments/);
	});

	it("tells the agent to clone the repository first when there is no local clone", () => {
		const text = promptFor(ISSUE, undefined);
		assert.match(text, /There's no local clone of PaulKinlan\/aifocus here yet\./);
		assert.match(text, /gh repo clone PaulKinlan\/aifocus ~\/Code\/aifocus/);
		assert.ok(!text.includes("The repository is cloned here"), "no folder named");
	});
});
