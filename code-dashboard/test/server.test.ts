// The code dashboard board on the server: a scan stores the scan's JSON in the board's document in pieces; ticking an
// action records it (and unticking removes it); a Viewer reads the board and can't scan or tick; when the scan fails
// the last scan stays, with the reason in the doc.
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { type KindServer, kindServer, refused, within } from "@earendil-works/pi-roam/v1/testing";
import { type BoardDoc, BoardKind, EMPTY_BOARD } from "../contract.ts";
import { codeDashboardPlugin } from "../plugin.ts";
import type { BoardDeps } from "../scan.ts";
import {
	actionsOf,
	boardFacet,
	chunkScan,
	countProjects,
	inboxOf,
	promptForAction,
	promptForItem,
	sessionNameForAction,
	sessionNameForItem,
} from "../server.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

/** A scan's JSON, as `scan.sh` writes it: two projects, one focus item. */
const SCAN = JSON.stringify({
	generatedAt: "2026-12-30T08:18:38.000Z",
	count: 2,
	focus: [{ p: 1, title: "Unbreak CI", why: "Two pipelines are red.", repos: ["ring-world", "web-uplift"] }],
	counts: { fix: 1, warm: 1 },
	inbox: [
		{
			id: "PaulKinlan/ring-world#7577",
			repo: "PaulKinlan/ring-world",
			number: 7577,
			type: "pr",
			title: "Pin the SwiftShader Vulkan driver",
			url: "https://github.com/PaulKinlan/ring-world/pull/7577",
			author: "Mearman",
			updatedAt: "2026-12-28T20:01:58Z",
			draft: false,
			reasons: ["review-requested", "assigned"],
			project: "ring-world",
		},
	],
	projects: [
		{
			name: "ring-world",
			title: "Arcward",
			status: "fix",
			repoUrl: "https://github.com/PaulKinlan/ring-world",
			actions: [{ id: "a1", kind: "dirty", label: "1 uncommitted change" }],
		},
		{ name: "web-uplift", title: "web-uplift", status: "warm", actions: [] },
	],
});

/** Whether the fake scan answers or fails. */
let offline = false;
let snapshot = SCAN;

const deps: BoardDeps = {
	scan: async () => {
		if (offline) throw new Error("scan.sh exited 1");
		return snapshot;
	},
};

let k: KindServer<typeof BoardKind>;
beforeEach(async () => {
	offline = false;
	snapshot = SCAN;
	k = await kindServer({ name: codeDashboardPlugin.name, root: ROOT, server: boardFacet(deps) }, BoardKind, context);
});
afterEach(() => k.close());

describe("chunking a scan", () => {
	it("splits the JSON into pieces that join back to it", () => {
		const chunks = chunkScan(SCAN);
		assert.ok(chunks.length >= 1);
		for (const chunk of chunks) assert.ok(chunk.length <= 6_000);
		assert.equal(chunks.join(""), SCAN);
	});

	it("reads how many projects a scan holds", () => {
		assert.equal(countProjects(SCAN), 2);
		assert.equal(countProjects(JSON.stringify({ projects: [{}, {}, {}] })), 3);
		assert.equal(countProjects("{}"), 0);
	});
});

describe("the board's document", () => {
	it("starts empty and is read by whoever may Read", async () => {
		const ann = await k.person("Ann");
		const board = await k.thingIn(k.pi);
		await k.role(k.pi, board, { kind: "person", person: ann.person }, "viewer");
		await k.holding(ann, k.pi, board, async (ref, ctx) => {
			await until(
				ref.doc!,
				(doc) =>
					doc.scannedAt === 0 &&
					doc.chunks.length === 0 &&
					doc.dismissed.length === 0 &&
					doc.dismissedActions.length === 0 &&
					doc.error === "",
				within("the empty board", ctx),
			);
		});
	});

	it("scans for a Participant (Write): the JSON lands in the doc's pieces and joins back", async () => {
		const ann = await k.person("Ann");
		const board = await k.thingIn(k.pi);
		await k.role(k.pi, board, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, board, async (ref, ctx) => {
			const answered = await ref.refresh!(ctx);
			assert.equal(answered.projects, 2, "answers how many projects the scan found");
			await until(ref.doc!, (doc) => doc.scannedAt !== 0 && doc.chunks.length > 0, within("the scanned board", ctx));
			const doc: BoardDoc = ref.doc!.value;
			assert.equal(doc.chunks.join(""), SCAN);
			assert.equal(doc.error, "");
			assert.deepEqual(doc.dismissedActions, []);
		});
	});

	it("dismisses an action and restores it, keeping the scan", async () => {
		const ann = await k.person("Ann");
		const board = await k.thingIn(k.pi);
		await k.role(k.pi, board, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, board, async (ref, ctx) => {
			await ref.refresh!(ctx);
			await until(ref.doc!, (doc) => doc.chunks.length > 0, within("the scan", ctx));
			assert.deepEqual(await ref.dismissAction!({ id: "a1", on: true }, ctx), { dismissed: 1 });
			await until(ref.doc!, (doc) => doc.dismissedActions.includes("a1"), within("the dismissal", ctx));
			assert.deepEqual(
				await ref.dismissAction!({ id: "a1", on: true }, ctx),
				{ dismissed: 1 },
				"dismissing twice keeps one",
			);
			assert.deepEqual(await ref.dismissAction!({ id: "a1", on: false }, ctx), { dismissed: 0 });
			await until(ref.doc!, (doc) => doc.dismissedActions.length === 0, within("the restore", ctx));
			assert.equal(ref.doc!.value.chunks.join(""), SCAN, "the scan stays");
		});
	});

	it("previews what a Start would do without starting anything: name, folder, first message", async () => {
		const ann = await k.person("Ann");
		const board = await k.thingIn(k.pi);
		await k.role(k.pi, board, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, board, async (ref, ctx) => {
			await ref.refresh!(ctx);
			await until(ref.doc!, (doc) => doc.chunks.length > 0, within("the scan", ctx));
			const action = await ref.preview!({ target: "action", id: "a1" }, ctx);
			assert.ok(action.name.startsWith("ring-world — "), action.name);
			assert.match(action.prompt, /uncommitted changes: 1 uncommitted change/);
			assert.match(action.prompt, /no folder for ring-world/, "the kind server's home has no ~/Code/ring-world");
			const item = await ref.preview!({ target: "item", id: "PaulKinlan/ring-world#7577" }, ctx);
			assert.equal(item.name, "ring-world #7577 — Pin the SwiftShader Vulkan driver");
			assert.match(item.prompt, /review requested from you, assigned to you/);
			const focus = await ref.preview!({ target: "focus", id: "Unbreak CI" }, ctx);
			assert.equal(focus.name, "Unbreak CI");
			assert.match(focus.prompt, /Two pipelines are red\./);
			await refused(ref.preview!({ target: "action", id: "nope" }, ctx), "invalid");
			await refused(ref.preview!({ target: "item", id: "nope#1" }, ctx), "invalid");
			await refused(ref.preview!({ target: "focus", id: "Nope" }, ctx), "invalid");
		});
	});

	it("refuses to start an action the scan does not list: scan again first", async () => {
		const ann = await k.person("Ann");
		const board = await k.thingIn(k.pi);
		await k.role(k.pi, board, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, board, async (ref, ctx) => {
			await ref.refresh!(ctx);
			await until(ref.doc!, (doc) => doc.chunks.length > 0, within("the scan", ctx));
			await refused(ref.start!({ id: "nope" }, ctx), "invalid");
		});
	});

	it("refuses to start work on a GitHub item the scan does not list", async () => {
		const ann = await k.person("Ann");
		const board = await k.thingIn(k.pi);
		await k.role(k.pi, board, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, board, async (ref, ctx) => {
			await ref.refresh!(ctx);
			await until(ref.doc!, (doc) => doc.chunks.length > 0, within("the scan", ctx));
			await refused(ref.workOn!({ item: "PaulKinlan/nope#1" }, ctx), "invalid");
		});
	});

	it("lets a Viewer read the board and neither scan, dismiss nor start work", async () => {
		const ann = await k.person("Ann");
		const board = await k.thingIn(k.pi);
		await k.role(k.pi, board, { kind: "person", person: ann.person }, "viewer");
		await k.holding(ann, k.pi, board, async (ref, ctx) => {
			assert.equal(ref.refresh, undefined);
			assert.equal(ref.dismissAction, undefined);
			assert.equal(ref.start, undefined);
			assert.equal(ref.workOn, undefined);
			assert.equal(ref.startFocus, undefined);
			await until(ref.doc!, (doc) => doc.scannedAt === 0, within("the board", ctx));
		});
	});

	it("keeps the last scan and says why when the scan fails", async () => {
		const ann = await k.person("Ann");
		const board = await k.thingIn(k.pi);
		await k.role(k.pi, board, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, board, async (ref, ctx) => {
			await ref.refresh!(ctx);
			await until(ref.doc!, (doc) => doc.chunks.length > 0, within("the first scan", ctx));
			snapshot = JSON.stringify({ ...JSON.parse(SCAN), count: 99 });
			assert.deepEqual(await ref.refresh!(ctx), { projects: 0 });
			await until(ref.doc!, (doc) => doc.error.includes("Incomplete"), within("bad snapshot", ctx));
			assert.equal(ref.doc!.value.chunks.join(""), SCAN);
			offline = true;
			assert.deepEqual(await ref.refresh!(ctx), { projects: 0 });
			await until(ref.doc!, (doc) => doc.error.includes("exited"), within("the error", ctx));
			const doc: BoardDoc = ref.doc!.value;
			assert.match(doc.error, /scan\.sh exited 1/);
			assert.equal(doc.chunks.join(""), SCAN, "the last scan stays");
			assert.notEqual(doc.scannedAt, 0, "the last scan's time stays");
		});
	});
});

describe("starting work on an action", () => {
	it("finds the project's action in the scan and writes the chat's name and first message from it", () => {
		const doc: BoardDoc = { ...EMPTY_BOARD, chunks: chunkScan(SCAN) };
		const actions = actionsOf(doc);
		assert.equal(actions.length, 1, "one action in the scan");
		const action = actions[0];
		assert.equal(action?.project, "ring-world");
		assert.equal(action?.id, "a1");
		const name = sessionNameForAction(action!);
		assert.ok(name.startsWith("ring-world — "), name);
		assert.ok(name.length <= 90, name);
		const prompt = promptForAction(action!, "/home/paul/Code/ring-world");
		assert.match(prompt, /ring-world/);
		assert.match(prompt, /uncommitted changes: 1 uncommitted change/);
		assert.match(prompt, /`\/home\/paul\/Code\/ring-world`/);
		assert.match(prompt, /Check with me before anything destructive/);
		assert.match(promptForAction(action!, undefined), /no folder for ring-world/);
	});
});

describe("starting work on a GitHub item", () => {
	it("finds the item in the scan's needs-you list and writes the chat's name and first message from it", () => {
		const doc: BoardDoc = { ...EMPTY_BOARD, chunks: chunkScan(SCAN) };
		const items = inboxOf(doc);
		assert.equal(items.length, 1, "one GitHub item in the scan");
		const item = items[0];
		assert.equal(item?.id, "PaulKinlan/ring-world#7577");
		assert.equal(item?.project, "ring-world", "the project whose repository it is");
		assert.deepEqual(item?.reasons, ["review-requested", "assigned"]);
		assert.equal(sessionNameForItem(item!), "ring-world #7577 — Pin the SwiftShader Vulkan driver");
		const prompt = promptForItem(item!, "/home/paul/Code/ring-world");
		assert.match(prompt, /ring-world#7577/);
		assert.match(prompt, /review requested from you, assigned to you; opened by Mearman/);
		assert.match(prompt, /`\/home\/paul\/Code\/ring-world`/);
		assert.match(prompt, /gh pr view 7577 --repo PaulKinlan\/ring-world --comments/);
		assert.match(promptForItem(item!, undefined), /no folder for PaulKinlan\/ring-world/);
	});
});
