import assert from "node:assert/strict";
import { it } from "node:test";
import { sessionOf } from "@earendil-works/pi-roam/v1";
import { WidgetKind } from "@earendil-works/pi-roam/v1/html-widgets";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import type { ToolCall } from "@earendil-works/pi-roam/v1/web/transcript";
import { waitFor } from "@testing-library/dom";
import { PRESENT } from "../contract.ts";
import { reference, widgetCard } from "../web.tsx";

it("never guesses a missing subject from a settled script", () => {
	const args = { kind: "object", value: { widget: "widget", version: 2 } } as const;
	assert.deepEqual(reference({ args }), args.value);
	assert.equal(reference({ args, subject: null }), undefined);
	assert.equal(reference({ args, subject: { widget: "x", version: 0 } }), undefined);
});
it("a nested result runs a saved widget in the standard sandbox and loses it on revocation", async () => {
	const page = await componentPage({ as: "participant" });
	const widget = await page.make(WidgetKind, {
		name: "Greeting",
		input: { html: `<button>Hi</button><script>parent.postMessage('widget-script-ran','*')</script>` },
	});
	const call: ToolCall = {
		session: sessionOf(page.team),
		name: PRESENT,
		toolCall: "nested",
		args: { kind: "cut", text: "..." },
		subject: { widget, version: 1 },
		status: "done",
		output: "",
		diagnostics: [],
		images: [],
	};
	assert.equal(widgetCard.hasResult?.(call), true);
	assert.equal(widgetCard.hasResult?.({ ...call, status: "error" }), false);
	const Result = widgetCard.result!;
	let ran = false;
	const onMessage = (e: MessageEvent) => {
		if (e.data === "widget-script-ran" && e.source === document.querySelector("iframe")?.contentWindow) ran = true;
	};
	window.addEventListener("message", onMessage);
	try {
		page.render(<Result call={call} inline />);
		await page.screen.findByRole("link", { name: "Open widget" });
		await waitFor(() => assert.ok(ran, "Sandbox script ran"), { timeout: 5000 });
		const frame = document.querySelector("iframe")!;
		assert.ok(frame.sandbox.contains("allow-scripts"));
		assert.ok(!frame.sandbox.contains("allow-same-origin"));
		assert.ok(frame.getBoundingClientRect().height > 100);
		await page.setRole("none");
		await page.screen.findByText("Widget unavailable");
		assert.equal(document.querySelector("iframe"), null);
	} finally {
		window.removeEventListener("message", onMessage);
	}
});
