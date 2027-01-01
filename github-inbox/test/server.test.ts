// The GitHub inbox kind on the server: Write refreshes the snapshot from GitHub; a Viewer reads it and can't refresh;
// when GitHub fails the last list stays, with the error in the snapshot.
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { type KindServer, kindServer, refused, within } from "@earendil-works/pi-roam/v1/testing";
import { InboxKind } from "../contract.ts";
import type { GitHubDeps } from "../github.ts";
import { githubInboxPlugin } from "../plugin.ts";
import { inboxFacet } from "../server.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const NOW = Date.UTC(2026, 11, 30, 12, 0, 0);

/** Whether the fake GitHub answers the searches or fails them. */
let offline = false;

const rawSearchItem = {
	html_url: "https://github.com/PaulKinlan/ring-world/pull/7577",
	number: 7577,
	title: "Pin the SwiftShader Vulkan driver",
	updated_at: "2026-12-28T20:01:58Z",
	repository_url: "https://api.github.com/repos/PaulKinlan/ring-world",
	user: { login: "Mearman" },
	pull_request: { url: "https://api.github.com/repos/PaulKinlan/ring-world/pulls/7577" },
};

/** GitHub's answers without a network: four searches, one account. */
const deps: GitHubDeps = {
	run: async () => ({ code: 0, stdout: Buffer.from("gho_test\n"), stderr: Buffer.alloc(0) }),
	fetch: async (input) => {
		const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
		if (url.pathname === "/user") return Response.json({ login: "PaulKinlan" });
		if (offline) return Response.json({ message: "down" }, { status: 500 });
		const q = url.searchParams.get("q") ?? "";
		return Response.json({ items: q.includes("review-requested") ? [rawSearchItem] : [] });
	},
	env: { GITHUB_API_URL: "https://api.test", HOME: "/home/test" },
	now: () => NOW,
};

let k: KindServer<typeof InboxKind>;
beforeEach(async () => {
	offline = false;
	k = await kindServer({ name: githubInboxPlugin.name, root: ROOT, server: inboxFacet(deps) }, InboxKind, context);
});
afterEach(() => k.close());

describe("the snapshot", () => {
	it("starts empty and is read by whoever may Read", async () => {
		const ann = await k.person("Ann");
		const inbox = await k.thingIn(k.pi);
		await k.role(k.pi, inbox, { kind: "person", person: ann.person }, "viewer");
		await k.holding(ann, k.pi, inbox, async (ref, ctx) => {
			await until(
				ref.snapshot!,
				(snapshot) => snapshot.fetchedAt === 0 && snapshot.items.length === 0 && snapshot.error === "",
				within("the empty snapshot", ctx),
			);
		});
	});

	it("refreshes for a Participant (Write), through the `gh` sign-in and the searches", async () => {
		const ann = await k.person("Ann");
		const inbox = await k.thingIn(k.pi);
		await k.role(k.pi, inbox, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, inbox, async (ref, ctx) => {
			const answered = await ref.refresh!(ctx);
			assert.equal(answered.fetchedAt, NOW, "answers the snapshot it stored");
			assert.equal(answered.login, "PaulKinlan");
			assert.equal(answered.error, "");
			assert.equal(answered.items.length, 1);
			assert.equal(answered.items[0].type, "pr");
			assert.deepEqual(answered.items[0].reasons, ["review-requested"]);
			await until(
				ref.snapshot!,
				(snapshot) => snapshot.fetchedAt === NOW && snapshot.items.length === 1,
				within("the refreshed snapshot", ctx),
			);
			assert.deepEqual(ref.snapshot!.value, answered);
		});
	});

	it("lets a Viewer read the snapshot and not refresh it", async () => {
		const ann = await k.person("Ann");
		const inbox = await k.thingIn(k.pi);
		await k.role(k.pi, inbox, { kind: "person", person: ann.person }, "viewer");
		await k.holding(ann, k.pi, inbox, async (ref, ctx) => {
			assert.equal(ref.refresh, undefined);
			await until(ref.snapshot!, (snapshot) => snapshot.fetchedAt === 0, within("the snapshot", ctx));
		});
	});

	it("keeps the last list and says why when GitHub fails", async () => {
		const ann = await k.person("Ann");
		const inbox = await k.thingIn(k.pi);
		await k.role(k.pi, inbox, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, inbox, async (ref, ctx) => {
			await ref.refresh!(ctx);
			await until(ref.snapshot!, (snapshot) => snapshot.items.length === 1, within("the first list", ctx));
			offline = true;
			await ref.refresh!(ctx);
			await until(ref.snapshot!, (snapshot) => snapshot.error !== "", within("the error", ctx));
			const snapshot = ref.snapshot!.value;
			assert.match(snapshot.error, /GitHub answered 500/);
			assert.equal(snapshot.items.length, 1, "the last list stays");
			assert.equal(snapshot.fetchedAt, NOW, "the last read's time stays");
		});
	});
});

describe("starting work", () => {
	it("refuses an item the snapshot does not list: refresh first", async () => {
		const ann = await k.person("Ann");
		const inbox = await k.thingIn(k.pi);
		await k.role(k.pi, inbox, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, inbox, async (ref, ctx) => {
			await refused(ref.workOn!({ item: "PaulKinlan/aifocus#9999" }, ctx), "invalid");
		});
	});

	it("gives workOn with Write only: a Viewer has no workOn", async () => {
		const ann = await k.person("Ann");
		const inbox = await k.thingIn(k.pi);
		await k.role(k.pi, inbox, { kind: "person", person: ann.person }, "viewer");
		await k.holding(ann, k.pi, inbox, async (ref) => {
			assert.equal(ref.workOn, undefined);
		});
	});
});
