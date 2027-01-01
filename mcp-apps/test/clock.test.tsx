import assert from "node:assert/strict";
import { it } from "node:test";
import { sessionOf } from "@earendil-works/pi-roam/v1";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor } from "@testing-library/dom";
import { AppKind } from "../contract.ts";
import { Result } from "../web.tsx";

it("negotiates with the official vanilla MCP app in a sandbox; revocation removes the frame", async () => {
	const page = await componentPage({ as: "participant" });
	const id = await page.make(AppKind, { name: "Clock", input: { app: "clock", args: "{}" } });
	page.render(
		<Result
			call={{
				subject: { id },
				name: "paul__mcp_apps__app__show",
				args: { kind: "cut", text: "..." },
				session: sessionOf(page.team),
				status: "done",
				toolCall: "x",
				output: "",
				images: [],
				diagnostics: [],
			}}
		/>,
	);
	await waitFor(() => assert.equal(document.querySelector("iframe")?.dataset.phase, "ready"), { timeout: 9000 });
	const frame = document.querySelector("iframe")!;
	assert.equal(frame.sandbox.value, "allow-scripts");
	await page.user.click(await page.screen.findByText("Expand"));
	assert.equal(frame.style.height, "75dvh");
	await page.user.click(await page.screen.findByText("Reload app"));
	await waitFor(() => assert.equal(document.querySelector("iframe")?.dataset.phase, "ready"), { timeout: 9000 });
	await page.setRole("none");
	await page.screen.findByText("App unavailable");
	assert.equal(document.querySelector("iframe"), null);
});

it("shows a second, unmodified MCP server at phone width; does not open offscreen history", async () => {
	const page = await componentPage({ as: "participant" });
	const id = await page.make(AppKind, { name: "Budget", input: { app: "budget", args: "{}" } });
	page.render(
		<div style={{ width: 320, marginTop: "400vh" }}>
			<Result
				call={{
					subject: { id },
					name: "paul__mcp_apps__app__show",
					args: { kind: "cut", text: "..." },
					session: sessionOf(page.team),
					status: "done",
					toolCall: "y",
					output: "",
					images: [],
					diagnostics: [],
				}}
			/>
		</div>,
	);
	await page.screen.findByText("Open app");
	const frame = document.querySelector("iframe")!;
	assert.equal(frame.hasAttribute("src"), false);
	frame.scrollIntoView();
	await waitFor(() => assert.equal(frame.dataset.phase, "ready"), { timeout: 9000 });
	assert.ok(frame.getBoundingClientRect().width <= 320);
	await page.screen.findByText("Budget allocator");
});
