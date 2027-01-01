// Starting work on an action, end to end on a whole Pi in this process (`testServer`): as a person, `refresh` runs the
// scan script (a stand-in here, writing the scan's JSON) and `start` starts a chat (session) for the action in Pi,
// working in the project's folder under the home folder's Code folder, named after the project and the action, and
// sends its agent the first message with the action.
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { person, type TestServer, testServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { BoardKind } from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const ACTION = "a1";
const PROJECT = "social-image-service";

/** The scan's JSON the stand-in script writes: one project, one action. */
const SCAN = JSON.stringify({
	generatedAt: "2026-12-30T08:18:38.000Z",
	count: 1,
	focus: [],
	counts: { fix: 1 },
	inbox: [
		{
			id: "PaulKinlan/social-image-service#3",
			repo: "PaulKinlan/social-image-service",
			number: 3,
			type: "issue",
			title: "Social images ignore the post's site name",
			url: "https://github.com/PaulKinlan/social-image-service/issues/3",
			author: "PaulKinlan",
			updatedAt: "2026-12-29T10:00:00Z",
			draft: false,
			reasons: ["assigned"],
			project: PROJECT,
		},
	],
	projects: [
		{
			name: PROJECT,
			title: "Social Image Service",
			status: "fix",
			br: "master",
			repoUrl: "https://github.com/PaulKinlan/social-image-service",
			actions: [
				{
					id: "issue-3",
					kind: "issue",
					label: "Issue #3",
					url: "https://github.com/PaulKinlan/social-image-service/issues/3",
				},
				{
					id: ACTION,
					kind: "unpushed",
					label: "Push 38 unpushed commits from social-image-service (master)",
					detail: "",
					url: null,
				},
			],
		},
	],
});

const SAVED = { HOME: process.env.HOME, TMPDIR: process.env.TMPDIR };

let tmp: string;
let home: string;
let t: TestServer;
/** The server's own home folder for This device (where the project's folder is made). */
let deviceHome: string;

before(async () => {
	tmp = await mkdtemp(join(tmpdir(), "code-dashboard-e2e-"));
	home = join(tmp, "home");
	// A stand-in scan script where the plugin looks for it, writing the JSON where it reads it.
	const script = join(home, ".local/share/code-dashboard/scan.sh");
	await mkdir(join(home, ".local/share/code-dashboard"), { recursive: true });
	await writeFile(
		script,
		`#!/bin/sh\nmkdir -p "$TMPDIR/code-dash"\ncat > "$TMPDIR/code-dash/widget-data.json" <<'JSON'\n${SCAN}\nJSON\n`,
	);
	await chmod(script, 0o755);
	process.env.HOME = home;
	process.env.TMPDIR = tmp;
	t = await testServer({ plugins: [ROOT] }, context);
	// The project's folder under the test server's own ~/Code on This device.
	deviceHome = t.home;
	await mkdir(join(deviceHome, "Code", PROJECT), { recursive: true });
});

after(async () => {
	await t.close(context);
	process.env.HOME = SAVED.HOME;
	if (SAVED.TMPDIR === undefined) delete process.env.TMPDIR;
	else process.env.TMPDIR = SAVED.TMPDIR;
	await rm(tmp, { recursive: true, force: true });
});

it("starts a chat for the action in the project's folder, and sends its agent the first message", async () => {
	const store = await thingsStore(t.host, context);
	const { pi } = store;
	// An Editor of Pi: Use on This device (the machine rule) is what lets a session work in a folder there.
	const ann = await person(t, { name: "Ann", in: [pi] }, context);
	const board = await store.make(
		{
			kind: BoardKind.name,
			name: "Code dashboard",
			workspace: pi,
			input: {},
			by: { kind: "person", person: ann.person },
		},
		context,
	);
	const client = await t.client(ann as PiRoamPrincipal, context);
	const { preview, answer } = await client.root(async (ctx) => {
		const ref = await ctx.get(BoardKind.contract, { workspace: pi, thing: board });
		await ref.refresh!(ctx);
		const seen = await ref.preview!({ target: "action", id: ACTION }, ctx);
		const [answer, again] = await Promise.all([ref.start!({ id: ACTION }, ctx), ref.start!({ id: ACTION }, ctx)]);
		assert.equal(again.session, answer.session, "two starts share one session");
		await ref.refresh!(ctx);
		assert.equal((await ref.start!({ id: ACTION }, ctx)).session, answer.session, "rescan keeps the session");
		assert.equal((await ref.unlink!({ session: answer.session }, ctx)).removed, true);
		assert.equal((await ref.unlink!({ session: answer.session }, ctx)).removed, false);
		return { preview: seen, answer };
	}, context);
	assert.equal(preview.folder, join(deviceHome, "Code", PROJECT), "the preview names the project's folder");
	assert.equal(preview.name, `${PROJECT} — Push 38 unpushed commits from social-image-service (master)`);
	assert.match(preview.prompt, /The project is here: `.*Code\/social-image-service` \(branch `master`\)/);
	assert.equal(answer.folder, join(deviceHome, "Code", PROJECT), "the project's folder under ~/Code");
	assert.notEqual(answer.session, "", "a session was made");
	const row = await store.workspace(answer.session, context);
	assert.equal(row?.kind, "pi.sessions.session");
	assert.equal(row?.name, `${PROJECT} — Push 38 unpushed commits from social-image-service (master)`);
	assert.equal(row?.parent, pi, "the chat lives in Pi");
	await client.close(context);
});

it("refuses to start an action the scan does not list", async () => {
	const store = await thingsStore(t.host, context);
	const { pi } = store;
	const ann = await person(t, { name: "Beth", in: [pi] }, context);
	const board = await store.make(
		{
			kind: BoardKind.name,
			name: "Code dashboard 2",
			workspace: pi,
			input: {},
			by: { kind: "person", person: ann.person },
		},
		context,
	);
	const client = await t.client(ann as PiRoamPrincipal, context);
	await client.root(async (ctx) => {
		const ref = await ctx.get(BoardKind.contract, { workspace: pi, thing: board });
		await ref.refresh!(ctx);
		await assert.rejects(
			() => ref.start!({ id: "not-an-action" }, ctx),
			(err: unknown) => /does not list that action/.test(String(err)),
		);
	}, context);
	await client.close(context);
});

it("starts a chat for a GitHub item the scan lists, in its project's folder, and sends its agent the first message", async () => {
	const store = await thingsStore(t.host, context);
	const { pi } = store;
	const ann = await person(t, { name: "Cleo", in: [pi] }, context);
	const board = await store.make(
		{
			kind: BoardKind.name,
			name: "Code dashboard 3",
			workspace: pi,
			input: {},
			by: { kind: "person", person: ann.person },
		},
		context,
	);
	const client = await t.client(ann as PiRoamPrincipal, context);
	const answer = await client.root(async (ctx) => {
		const ref = await ctx.get(BoardKind.contract, { workspace: pi, thing: board });
		await ref.refresh!(ctx);
		const answer = await ref.workOn!({ item: "PaulKinlan/social-image-service#3" }, ctx);
		assert.equal(
			(await ref.start!({ id: "issue-3" }, ctx)).session,
			answer.session,
			"the same issue from the project card",
		);
		return answer;
	}, context);
	assert.equal(answer.folder, join(deviceHome, "Code", PROJECT), "the project's folder under ~/Code");
	assert.notEqual(answer.session, "", "a session was made");
	const row = await store.workspace(answer.session, context);
	assert.equal(row?.kind, "pi.sessions.session");
	assert.equal(row?.name, "social-image-service #3 — Social images ignore the post's site name");
	await client.close(context);
});
