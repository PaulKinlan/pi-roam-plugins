// Adapted from Pi Roam’s rc-approvals testServer recipe.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type FolderPath,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import {
	AgentConversation,
	AgentKind,
	SessionWorkspace,
} from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	DESKTOP,
	ids,
	owner as machineOwner,
	openPage,
	type PagePerson,
	PHONE,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	within,
} from "@earendil-works/pi-roam/v1/testing";

const root = fileURLToPath(new URL("./", import.meta.url));
const plugins = [
	"print-shop",
	"inline-widgets",
	"mcp-apps",
	"agent-input",
	"code-dashboard",
	"sdlc",
].map((dir) => join(root, dir));
let page: Awaited<ReturnType<typeof openPage>>;
let t: TestServer;
let folder: FolderPath;
let owner: PagePerson;
let home: WorkspaceId;
beforeEach(async () => {
	folder = ids.folder(await mkdtemp(join(tmpdir(), "agent-input-e2e-")));
	page = await openPage(
		{
			plugins: [...plugins, TEST_MODEL_PROVIDER],
			as: machineOwner,
			viewport: DESKTOP,
		},
		context,
	);
	t = page.server;
	owner = page.as;
	home = await asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		const by = { kind: "person", person: owner.person } as const;
		const pi = await things.pi({}, ctx);
		const { workspace } = await makeWorkspace(
			things,
			Project,
			{ workspace: pi, name: "Home", input: { folder }, by },
			ctx,
		);
		return workspace;
	});
});

afterEach(async () => {
	await page?.close(context);
	await rm(folder, { recursive: true, force: true });
});

const code = `await tools.paul__print_shop__job__make({name:'Test bracket',minutes:42});
 await tools.paul__print_shop__job__queue({});
 const made=await tools.pi__html_widgets__widget__make({name:'Demo widget',html:'<p>Hello world</p>'});
 await tools.paul__inline_widgets__tools__present(made);
 return await tools.paul__mcp_apps__app__show({app:'clock'});`;
it("renders nested Code Mode results in the actual session transcript across reloads", async () => {
	const session = await sessionCalling();
	await submit(session);
	await page.open(`/at/w/${session}?app=pi.coding.app`);
	const b = page.browser;
	for (const viewport of [DESKTOP, PHONE]) {
		if (viewport === PHONE) {
			await b.size(PHONE);
			await b.reload();
		}
		const until = Date.now() + 12000;
		let state;
		do {
			state = await b.evaluate<{
				text: string;
				ready: boolean;
				count: number;
				overflow: boolean;
			}>(
				`({text:document.body.innerText,ready:!!document.querySelector('iframe[data-phase=ready]'),count:document.querySelectorAll('iframe').length, overflow:document.documentElement.scrollWidth>innerWidth})`,
			);
			if (state.ready && state.count >= 2) break;
			await new Promise((r) => setTimeout(r, 100));
		} while (Date.now() < until);
		assert.ok(state.ready, JSON.stringify(state));
		assert.match(state.text, /Test bracket/);
		assert.match(state.text, /Open widget/);
		assert.equal(state.overflow, false);
		assert.ok(state.count >= 2);
		assert.doesNotMatch(state.text, /plugin failed/);
		await b.evaluate(
			`document.querySelector('iframe[data-phase=ready]').scrollIntoView({block:'center'})`,
		);
		if (process.env.CARD_SHOTS)
			await b.screenshot(
				join(process.env.CARD_SHOTS, `chat-${viewport.width}.png`),
			);
		{
			const tab = async () => {
				for (const type of ["keyDown", "keyUp"])
					await b.call("Input.dispatchKeyEvent", {
						type,
						key: "Tab",
						code: "Tab",
						windowsVirtualKeyCode: 9,
					});
			};
			await b.evaluate(
				`window.requests=[];window.addEventListener('message',e=>{if(e.source===document.querySelector('iframe[data-phase=ready]')?.contentWindow)window.requests.push(e.data.method)});Array.from(document.querySelectorAll('button')).find(button=>button.textContent==='Expand').focus()`,
			);
			await tab();
			await b.enter();
			await b.wait(`window.requests.includes('tools/call')`);
			await tab();
			await tab();
			await b.enter();
			await b.wait(`document.body.innerText.includes('Message from app')`);
			assert.match(await b.text("body"), /\[MCP App: Server time\]/);
			const decision =
				viewport === DESKTOP ? "Dismiss" : "Send to main conversation";
			await b.evaluate(
				`Array.from(document.querySelectorAll('button')).find(button=>button.textContent==='${decision}').click()`,
			);
			await b.wait(`!document.body.innerText.includes('Message from app')`);
			if (viewport === DESKTOP)
				assert.doesNotMatch(await b.text("body"), /This is message text/);
			else {
				await b.wait(`document.body.innerText.includes('Follow-up received.')`);
				assert.match(await b.text("body"), /This is message text/);
			}
		}
	}
});
async function sessionCalling(): Promise<SessionId> {
	const provider = await testModelProvider(
		t,
		{
			workspace: home,
			by: owner,
			script: [
				callAnswer("codemode", { code }),
				"Done.",
				"Follow-up received.",
			],
		},
		context,
	);
	const model = {
		provider,
		model: ids.model("faux-1"),
		thinking: "off",
	} as const;
	return asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		const by = { kind: "person", person: owner.person } as const;
		const made = await makeWorkspace(
			things,
			SessionWorkspace,
			{ workspace: home, name: "Errands", input: { model }, by },
			ctx,
		);
		return sessionOf(made.workspace);
	});
}

/** Sends the owner's input to `session`. */
async function submit(session: SessionId): Promise<void> {
	await as(owner, async (ctx) => {
		const feed = await mainOf(session, ctx);
		await withTicks(feed, "send")!.submit(
			{ parts: ["Go."], whenBusy: "steer", requestId: uuidv7() },
			ctx,
		);
	});
}

/** `session`'s main conversation, as the caller of `ctx` holds it. */
async function mainOf(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(ThingsList, {
		workspace: session,
		kind: AgentKind.name,
		from: "",
	});
	const [row] = (
		await until(
			things.list,
			(list) => list.rows.length > 0,
			within("the agent's row", ctx),
		)
	).rows;
	const agent = await ctx.get(AgentKind.contract, {
		workspace: session,
		thing: idOf(AgentKind, row!)!,
	});
	const main = (await until(
		agent.main,
		(key) => key !== null,
		within("the main conversation", ctx),
	))!;
	return ctx.get(AgentConversation, { session, conversation: main });
}

function asServer<T>(
	fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
): Promise<T> {
	return t.host.root(fn, context);
}

async function as<T>(
	who: PagePerson,
	fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
): Promise<T> {
	return (await t.client(who, context)).root(fn, context);
}
