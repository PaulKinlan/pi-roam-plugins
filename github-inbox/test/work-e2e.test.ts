// Starting work on an item, end to end on a whole Pi in this process (`testServer`): as a person, `refresh` reads a
// stand-in GitHub (an HTTP server and a `gh` that prints a token), then `workOn` starts a chat (session) for the item
// in Pi, working in the repository's clone found under the home folder's Code folder, and sends its agent the first
// message asking it to analyse the item in the repository.
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { person, type TestServer, testServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { InboxKind } from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const ITEM = "PaulKinlan/aifocus#173";

const SAVED = { HOME: process.env.HOME, PATH: process.env.PATH, GITHUB_API_URL: process.env.GITHUB_API_URL };

let home: string;
let server: Server;
let t: TestServer;

/** The stand-in GitHub: the account, and the one issue in the assigned search. */
function github(url: URL): unknown {
	if (url.pathname === "/user") return { login: "PaulKinlan" };
	const query = url.searchParams.get("q") ?? "";
	return {
		items: query.includes("assignee")
			? [
					{
						html_url: "https://github.com/PaulKinlan/aifocus/issues/173",
						number: 173,
						title: "aifocus-cron got three consecutive 502s",
						updated_at: "2026-12-30T09:28:29Z",
						repository_url: "https://api.github.com/repos/PaulKinlan/aifocus",
						user: { login: "PaulKinlan" },
					},
				]
			: [],
	};
}

before(async () => {
	const tmp = await mkdtemp(join(tmpdir(), "github-inbox-e2e-"));
	home = join(tmp, "home");
	// A local clone of the repository under ~/Code.
	const clone = join(home, "Code", "aifocus");
	await mkdir(join(clone, ".git"), { recursive: true });
	await writeFile(join(clone, ".git", "config"), '[remote "origin"]\n\turl = git@github.com:PaulKinlan/aifocus.git\n');
	// A `gh` that prints a token.
	const bin = join(tmp, "bin");
	await mkdir(bin, { recursive: true });
	const gh = join(bin, "gh");
	await writeFile(gh, "#!/bin/sh\necho gho_test\n");
	await chmod(gh, 0o755);
	// A stand-in GitHub API.
	server = createServer((request, response) => {
		const url = new URL(request.url ?? "/", "http://127.0.0.1");
		response.writeHead(200, { "content-type": "application/json" });
		response.end(JSON.stringify(github(url)));
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const address = server.address();
	assert.ok(address !== null && typeof address === "object");
	process.env.HOME = home;
	process.env.PATH = `${bin}:${SAVED.PATH ?? ""}`;
	process.env.GITHUB_API_URL = `http://127.0.0.1:${address.port}`;
	t = await testServer({ plugins: [ROOT] }, context);
});

after(async () => {
	await t.close(context);
	server.close();
	process.env.HOME = SAVED.HOME;
	process.env.PATH = SAVED.PATH;
	if (SAVED.GITHUB_API_URL === undefined) delete process.env.GITHUB_API_URL;
	else process.env.GITHUB_API_URL = SAVED.GITHUB_API_URL;
	await rm(home, { recursive: true, force: true });
});

it("starts a chat for the item in the repository's clone, and sends its agent the first message", async () => {
	const store = await thingsStore(t.host, context);
	const { pi } = store;
	// An Editor of Pi: Use on This device (the machine rule) is what lets a session work in a folder there.
	const ann = await person(t, { name: "Ann", in: [pi] }, context);
	const inbox = await store.make(
		{
			kind: InboxKind.name,
			name: "GitHub inbox",
			workspace: pi,
			input: {},
			by: { kind: "person", person: ann.person },
		},
		context,
	);
	const client = await t.client(ann as PiRoamPrincipal, context);
	const answer = await client.root(async (ctx) => {
		const ref = await ctx.get(InboxKind.contract, { workspace: pi, thing: inbox });
		await ref.refresh!(ctx);
		return ref.workOn!({ item: ITEM }, ctx);
	}, context);
	assert.equal(answer.folder, join(home, "Code", "aifocus"), "the clone under ~/Code");
	assert.notEqual(answer.session, "", "a session was made");
	const row = await store.workspace(answer.session, context);
	assert.equal(row?.kind, "pi.sessions.session");
	assert.equal(row?.name, "aifocus #173 — aifocus-cron got three consecutive 502s");
	assert.equal(row?.parent, pi, "the chat lives in Pi");
	await client.close(context);
});
