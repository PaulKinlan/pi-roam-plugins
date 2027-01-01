// What the pipeline says to the sessions it starts: session names, the multi-reviewer pull request review task, the
// issue triage task and the first message of a working session.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { epochOf } from "@earendil-works/pi-roam/v1";
import type { WorkItem } from "../contract.ts";
import {
	actionPromptFor,
	actionSessionName,
	reviewPromptFor,
	reviewSessionName,
	triagePromptFor,
	workPromptFor,
	workSessionName,
} from "../work.ts";

const ISSUE: WorkItem = {
	id: "PaulKinlan/aifocus#173",
	repo: "PaulKinlan/aifocus",
	number: 173,
	type: "issue",
	title: "aifocus-cron got three consecutive 502s",
	url: "https://github.com/PaulKinlan/aifocus/issues/173",
	author: "PaulKinlan",
	bot: false,
	labels: [],
	createdAt: epochOf(0),
	updatedAt: epochOf(0),
	firstSeenAt: epochOf(0),
	status: "backlog",
	statusAt: epochOf(0),
	actions: [],
};

const PULL: WorkItem = {
	id: "PaulKinlan/ring-world#7577",
	repo: "PaulKinlan/ring-world",
	number: 7577,
	type: "pr",
	title: "Pin the SwiftShader Vulkan driver in the software-rendering recipe",
	url: "https://github.com/PaulKinlan/ring-world/pull/7577",
	author: "Mearman",
	bot: false,
	draft: true,
	labels: [],
	createdAt: epochOf(0),
	updatedAt: epochOf(0),
	firstSeenAt: epochOf(0),
	status: "backlog",
	statusAt: epochOf(0),
	actions: [],
};

describe("session names", () => {
	it("names reviewer sessions after what they do, the repository, number and title", () => {
		assert.equal(
			reviewSessionName(PULL),
			"Review ring-world #7577 — Pin the SwiftShader Vulkan driver in the software-rendering recipe",
		);
		assert.equal(reviewSessionName(ISSUE), "Triage aifocus #173 — aifocus-cron got three consecutive 502s");
		assert.equal(workSessionName(ISSUE), "aifocus #173 — aifocus-cron got three consecutive 502s");
	});

	it("cuts a long title, keeping the lead, repository and number", () => {
		const long = reviewSessionName({ ...ISSUE, title: "x".repeat(300) });
		assert.ok(long.length <= 96, `96 characters at most: ${long.length}`);
		assert.ok(long.startsWith("Triage aifocus #173 — xxx"));
		assert.ok(long.endsWith("…"));
	});
});

describe("the pull request review task", () => {
	it("names the PR, the folder, the specialists and the record_review call", () => {
		const text = reviewPromptFor(PULL, "pipe-1", "/home/paul/Code/ring-world");
		assert.match(text, /PaulKinlan\/ring-world#7577 — Pin the SwiftShader/);
		assert.match(text, /https:\/\/github\.com\/PaulKinlan\/ring-world\/pull\/7577/);
		assert.match(text, /The repository is cloned here: `\/home\/paul\/Code\/ring-world`/);
		assert.match(text, /gh pr view 7577 --repo PaulKinlan\/ring-world/);
		assert.match(text, /gh pr diff 7577 --repo PaulKinlan\/ring-world/);
		for (const role of ["security", "performance", "accessibility", "ui-ux", "correctness", "maintainability"]) {
			assert.match(text, new RegExp(`\`${role}\``));
		}
		assert.match(text, /pi__subagents__tools__spawn/);
		assert.match(
			text,
			/tools\.paul__sdlc__pipeline__record_review\(\{ pipeline: "pipe-1", item: "PaulKinlan\/ring-world#7577"/,
		);
		assert.match(text, /request-changes/);
		assert.match(text, /Do not post the review to GitHub/);
	});

	it("tells the agent to clone when there is no local clone", () => {
		const text = reviewPromptFor(PULL, "pipe-1", undefined);
		assert.match(text, /gh repo clone PaulKinlan\/ring-world ~\/Code\/ring-world/);
		assert.ok(!text.includes("The repository is cloned here"));
	});
});

describe("the issue triage task", () => {
	it("names the issue, the specialists, the verdicts and the record_review call", () => {
		const text = triagePromptFor(ISSUE, "pipe-1", "/home/paul/Code/aifocus");
		assert.match(text, /PaulKinlan\/aifocus#173 — aifocus-cron got three consecutive 502s/);
		assert.match(text, /gh issue view 173 --repo PaulKinlan\/aifocus --comments/);
		for (const role of ["product-fit", "feasibility", "security", "effort", "ui-ux"]) {
			assert.match(text, new RegExp(`\`${role}\``));
		}
		assert.match(text, /`fix`.*`consider`.*`needs-info`.*`decline`/s);
		assert.match(
			text,
			/tools\.paul__sdlc__pipeline__record_review\(\{ pipeline: "pipe-1", item: "PaulKinlan\/aifocus#173"/,
		);
	});
});

describe("the first message of a working session", () => {
	it("includes the triage report's verdict, summary, plan and key findings", () => {
		const text = workPromptFor(ISSUE, "/home/paul/Code/aifocus", {
			verdict: "fix",
			summary: "Worth fixing; it is one small change.",
			fit: "strong",
			effort: "small",
			plan: "Raise the timeout and add a test.",
			findings: [
				{
					reviewer: "feasibility",
					severity: "low",
					title: "One place to change",
					detail: "The timeout is set in one file.",
					file: "src/cron.ts",
					line: 12,
				},
			],
			reviewers: [],
			recordedAt: epochOf(0),
		});
		assert.match(text, /Let's work on PaulKinlan\/aifocus#173 — aifocus-cron got three consecutive 502s/);
		assert.match(text, /verdict fix, fit strong, effort small/);
		assert.match(text, /Worth fixing; it is one small change\./);
		assert.match(text, /Raise the timeout and add a test\./);
		assert.match(text, /- \[low\] One place to change \(src\/cron\.ts:12\)/);
		assert.match(text, /The repository is cloned here: `\/home\/paul\/Code\/aifocus`/);
		assert.match(text, /check the plan with me before changing anything/);
	});

	it("still works when there is no triage and no clone", () => {
		const text = workPromptFor(ISSUE, undefined, undefined);
		assert.match(text, /It's an open issue in PaulKinlan\/aifocus, opened by PaulKinlan\./);
		assert.match(text, /There's no local clone of PaulKinlan\/aifocus here yet/);
		assert.ok(!text.includes("The SDLC pipeline triaged it"));
	});
});

describe("do-er action prompts", () => {
	const reviewed = {
		...ISSUE,
		review: {
			verdict: "fix" as const,
			summary: "Worth fixing; it is one small change.",
			fit: "strong" as const,
			effort: "small" as const,
			plan: "Raise the timeout and add a test.",
			findings: [
				{
					reviewer: "feasibility" as const,
					severity: "low" as const,
					title: "One place to change",
					detail: "The timeout is set in one file.",
					file: "src/cron.ts",
					line: 12,
				},
			],
			reviewers: [],
			recordedAt: epochOf(0),
		},
	};

	it("names do-er sessions by action, repository, number and title", () => {
		assert.equal(
			actionSessionName(ISSUE, "publish"),
			"Publish report aifocus #173 — aifocus-cron got three consecutive 502s",
		);
		assert.equal(
			actionSessionName(PULL, "land"),
			"Land ring-world #7577 — Pin the SwiftShader Vulkan driver in the software-rendering recipe",
		);
	});

	it("gives the publisher the report, the marker, the comment command and record_action", () => {
		const text = actionPromptFor(reviewed, "pipe-1", "/home/paul/Code/aifocus", "publish");
		assert.match(text, /You are the Tracker publisher/);
		assert.match(text, /Summary: Worth fixing; it is one small change\./);
		assert.match(text, /\[low\] One place to change — feasibility \(src\/cron\.ts:12\)/);
		assert.match(text, /gh issue comment 173 --repo PaulKinlan\/aifocus --body-file/);
		assert.match(text, /<!-- sdlc-report:pipe-1:PaulKinlan\/aifocus#173:/);
		assert.match(
			text,
			/tools\.paul__sdlc__pipeline__record_action\(\{ pipeline: "pipe-1", item: "PaulKinlan\/aifocus#173"/,
		);
	});

	it("gives the implementation engineer branch, test and PR instructions for a fix", () => {
		const text = actionPromptFor(reviewed, "pipe-1", "/home/paul/Code/aifocus", "work");
		assert.match(text, /You are the Implementation engineer/);
		assert.match(text, /Work on a new branch/);
		assert.match(text, /open a pull request that references the issue/);
		assert.match(text, /Never push to the default branch, force-push/);
	});

	it("gives the landing engineer preflight checks and a strict no-bypass rule", () => {
		const text = actionPromptFor(
			{ ...PULL, review: { ...reviewed.review, verdict: "approve", plan: undefined } },
			"pipe-1",
			"/home/paul/Code/ring-world",
			"land",
		);
		assert.match(text, /You are the Landing engineer/);
		assert.match(text, /gh pr view 7577 --repo PaulKinlan\/ring-world --json state,isDraft,mergeable/);
		assert.match(text, /Never use --admin, never force/);
		assert.match(text, /If anything is not satisfied, do not merge/);
	});
});

it("routes a specialist override only to its own role for reviews and triage", () => {
	const model = { provider: "radius", model: "deepseek-v4.1-flash", thinking: "low" } as NonNullable<
		import("../contract.ts").AgentProfile["model"]
	>;
	for (const text of [
		reviewPromptFor(PULL, "p", undefined, { security: model }),
		triagePromptFor(ISSUE, "p", undefined, { security: model }),
	]) {
		assert.equal(text.split(JSON.stringify(model)).length, 2);
		assert.match(text, /`security`[^\n]*\n {2}Spawn with model: \{"provider":"radius"/);
		assert.ok(text.includes("Spawn with model: null"));
	}
});

describe("routing and revision evidence", () => {
	it("classifies after reading the diff and retains every available role choice", () => {
		const roles = ["security", "performance", "accessibility", "ui-ux", "correctness", "maintainability"];
		const models = Object.fromEntries(
			roles.map((role) => [role, { provider: "test", model: `choice-${role}`, thinking: "low" }]),
		);
		const prompt = reviewPromptFor(PULL, "p", undefined, models);
		assert.ok(prompt.indexOf("gh pr diff") < prompt.indexOf("Critical at any size"));
		assert.match(prompt, /Critical at any size: .*require security \+ correctness \+ maintainability/);
		assert.match(prompt, /3 files and 60 changed lines.*spawn no subagents/);
		for (const role of roles) assert.ok(prompt.includes(`choice-${role}`));
		assert.match(prompt, /summary: "Reviewed head: <headRefOid>; base: <baseRefOid>/);
		assert.match(prompt, /Re-read headRefOid and baseRefOid/);
		assert.match(triagePromptFor(ISSUE, "p", undefined), /obvious duplicates.*spawn no subagents/);
	});
	it("pins the merge command to eligible evidence and omits it for old or rejecting reports", () => {
		const head = "a".repeat(40),
			base = "b".repeat(40);
		const review = {
			summary: `Reviewed head: ${head}; base: ${base}\nTests passed`,
			verdict: "approve" as const,
			findings: [],
			reviewers: [],
			recordedAt: epochOf(0),
		};
		const text = actionPromptFor({ ...PULL, review }, "p", undefined, "land");
		assert.ok(text.includes(`--match-head-commit ${head}`));
		assert.ok(text.includes(`reviewed base SHA: ${base}`));
		assert.match(text, /fresh verification evidence/);
		assert.match(text, /For conflicts.*fresh review/);
		for (const report of [
			undefined,
			{ ...review, summary: "old report" },
			{ ...review, verdict: "request-changes" as const },
		]) {
			const blocked = actionPromptFor({ ...PULL, review: report }, "p", undefined, "land");
			assert.match(blocked, /Record blocked/);
			assert.doesNotMatch(blocked, /gh pr merge/);
		}
	});
	it("requires isolated changes and a fresh verifier before push, recording the specific attempt", () => {
		for (const action of ["work", "fix"] as const) {
			const item = action === "work" ? ISSUE : PULL;
			const text = actionPromptFor(item, "p", "/tmp/isolated", action, "run-42");
			assert.match(text, /`\/tmp\/isolated`.*isolated checkout/);
			assert.match(text, /fresh verifier.*context: 'fresh'.*exact SHA/);
			assert.match(text, /For failing CI.*failing step/);
			assert.match(text, /record_action\(\{.*attemptId: "run-42", report: \{/);
			assert.doesNotMatch(actionPromptFor(item, "p", undefined, action), /attemptId|~\/Code/);
		}
	});
});
it("carries prior evidence to a fresh reviewer and the recovery prerequisite to a retry", () => {
	const sha = "b".repeat(40);
	const action = {
		kind: "fix" as const,
		status: "blocked" as const,
		summary: "Candidate needs regression test",
		queuedAt: epochOf(1),
	};
	const item = {
		...PULL,
		verificationSha: sha,
		actions: [{ ...action, status: "running" as const, retryReason: "Fixture repaired" }],
		actionHistory: [action],
	};
	assert.match(reviewPromptFor(item, "test", undefined), /Independent post-fix verification/);
	const prompt = actionPromptFor(item, "test", undefined, "fix");
	assert.match(prompt, /Fixture repaired/);
	assert.match(prompt, /Candidate needs regression test/);
	assert.match(prompt, /pushedSha/);
});
it("routes a single read-only diagnostic with its own model, separate from verification and publication", () => {
	const models = {
		"ci-engineer": { provider: "test", model: "ci-special", thinking: "low" },
		"conflict-resolver": { provider: "test", model: "merge-special", thinking: "high" },
	} as unknown as import("../work.ts").AgentModels;
	for (const kind of ["land", "fix", "work", "publish"] as const) {
		const prompt = actionPromptFor(kind === "work" ? ISSUE : PULL, "pipe", undefined, kind, "a", models);
		if (kind === "publish") {
			assert.doesNotMatch(prompt, /ci-special|merge-special/);
			assert.match(prompt, /On uncertain delivery/);
			continue;
		}
		assert.match(prompt, /ci-special/);
		assert.equal(prompt.includes("merge-special"), kind !== "work");
		assert.match(prompt, /at most ONE fresh diagnostic/);
		assert.match(prompt, /read-only analysis/);
		assert.match(prompt, /never replaces independent verification/);
	}
});
it("exclusive diagnostic tasks omit ordinary write instructions", async () => {
	const { diagnosisPrompt } = await import("../work.ts");
	for (const role of ["conflict-resolver", "ci-engineer"] as const) {
		const text = diagnosisPrompt(PULL, "pipe", "land", "attempt", role);
		assert.match(text, /READ ONLY/);
		assert.doesNotMatch(text, /gh pr merge|gh pr comment|git push|pi__subagents__tools__spawn/);
		assert.match(text, /"outcome":"blocked"/);
		assert.match(text, /"attemptId":"attempt"/);
	}
});
