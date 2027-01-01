import assert from "node:assert/strict";
import { it } from "node:test";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor } from "@testing-library/dom";
import { JobKind, PrinterKind } from "../contract.ts";
import { cardTarget, PrinterResult, QueueResult } from "../live-cards.tsx";

it("uses actual subjects for nested calls, including global, not untrusted request arguments", () => {
	const args = { kind: "object", value: { printer: "requested" } } as const;
	assert.equal(cardTarget({ args }, "printer"), "requested");
	assert.equal(cardTarget({ args, subject: null }, "printer"), undefined);
	assert.equal(cardTarget({ args, subject: { printer: "actual" } }, "printer"), "actual");
	assert.equal(cardTarget({ args: { kind: "cut", text: "..." }, subject: { workspace: "" } }, "workspace"), "");
});

it("live queue adds new jobs and removes names when the viewer loses access", async () => {
	const page = await componentPage({ as: "editor" });
	page.render(<QueueResult workspace={page.team} />);
	await page.screen.findByText("Nothing queued.");
	await page.make(JobKind, { name: "Bracket", input: { minutes: 42 } });
	const link = await page.screen.findByRole("link", { name: /Bracket/ });
	assert.ok(link.getAttribute("href"));
	await page.screen.findByText("Queued");
	await page.screen.findByText("Known print time: 42 min");
	await page.make(JobKind, { name: "Gear", input: { minutes: 8 } });
	await page.screen.findByText("Known print time: 50 min");
	await page.setRole("none");
	await waitFor(() => assert.ok(page.screen.queryByText("Gear") === null));
	assert.equal(page.screen.queryByText("Bracket"), null);
});
it("printer card offers refresh to an editor", async () => {
	const page = await componentPage({ as: "editor" });
	const printer = await page.make(PrinterKind, { name: "Desk printer", input: { driver: "manual" } });
	page.render(<PrinterResult session={page.team} printer={printer} />);
	await page.screen.findByRole("button", { name: "Refresh" });
});
it("printer card offers navigation but no refresh to a viewer", async () => {
	const page = await componentPage({ as: "editor" });
	const printer = await page.make(PrinterKind, { name: "Desk printer", input: { driver: "manual" } });
	await page.setRole("viewer");
	page.render(<PrinterResult session={page.team} printer={printer} />);
	const link = await page.screen.findByRole("link", { name: "Desk printer" });
	assert.ok(link.getAttribute("href"));
	assert.ok(page.screen.queryByRole("button", { name: "Refresh" }) === null);
	await page.setRole("none");
	await waitFor(() => assert.ok(page.screen.queryByText("Desk printer") === null));
});
