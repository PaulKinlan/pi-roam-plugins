import assert from "node:assert/strict";
import { it } from "node:test";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor } from "@testing-library/dom";
import { DEFAULT_SETTINGS, type PipelineSettings } from "../contract.ts";
import { PolicyPanel } from "../policy-panel.tsx";

it("edits limits and rejects incomplete deny rules before saving", async () => {
	const page = await componentPage({ as: "participant" });
	const changes: Partial<PipelineSettings>[] = [];
	page.render(<PolicyPanel settings={DEFAULT_SETTINGS} pending={false} onSave={(change) => changes.push(change)} />);
	await waitFor(() => assert.ok(document.querySelector("[data-sdlc-policy]")), { timeout: 1500 });
	const form = document.querySelector<HTMLFormElement>("[data-sdlc-policy]")!;
	const field = (selector: string) => form.querySelector<HTMLInputElement>(selector)!;
	const click = async (selector: string) => page.user.click(form.querySelector<HTMLElement>(selector)!);
	assert.equal(field("[name=maxReviews]").value, "3");
	assert.equal(field("[name=maxActions]").value, "2");
	await page.user.clear(field("[name=maxActions]"));
	await page.user.type(field("[name=maxActions]"), "0");
	await click("button[type=button]");
	await page.user.type(field("input:not([type])"), "acme/web");
	await click("button[type=submit]");
	assert.ok(form.querySelector("[role=alert]"));
	assert.equal(changes.length, 0);
	await click("input[type=checkbox]");
	await click("button[type=submit]");
	assert.deepEqual(changes, [
		{ maxReviews: 3, maxActions: 0, repoPolicies: [{ repo: "acme/web", deny: ["review"] }] },
	]);
});
