import assert from "node:assert/strict";
import { it } from "node:test";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { fireEvent, waitFor } from "@testing-library/dom";
import { ModelRoster, PresetEditor } from "../agent-models.tsx";
import type { AgentRole } from "../contract.ts";
import { type Binding, groups } from "../model-presets.ts";

const rows = ["Fast", "Expert"].map((name) => ({
	provider: name,
	name,
	models: [
		{ model: "same", thinkingLevels: ["low"] },
		{ model: "deepseek-v4.1-flash", thinkingLevels: ["low", "high"] },
	],
})) as unknown as ProviderRows[];
function setup() {
	const writes: string[] = [];
	const roles: AgentRole[] = Object.values(groups).flat();
	const assignments = new Map(
		roles.map((role) => [
			role,
			{
				id: role,
				editable: role !== "lead",
				model:
					role === "lead" || role === "security"
						? ({ provider: "Expert", model: "same", thinking: "low" } as ModelChoice)
						: role === "accessibility"
							? ({ provider: "Fast", model: "missing-model-name-".repeat(5), thinking: "low" } as ModelChoice)
							: undefined,
			},
		]),
	);
	const registry = new Map<AgentRole, Binding>(
		roles.map((role) => [
			role,
			{
				id: role,
				before: assignments.get(role)?.model,
				save: async (choice) => {
					writes.push(`${role}:${choice?.provider ?? "inherit"}`);
				},
			},
		]),
	);
	return { roles, assignments, writes, registry };
}
const el = (q: string) => document.querySelector<HTMLElement>(q)!;
const choose = (q: string, value: string, index = 0) =>
	fireEvent.change(document.querySelectorAll(q)[index], { target: { value } });
it("requires explicit offered choices, a preview and confirmation before editing matching profiles", async () => {
	const page = await componentPage({ as: "participant" });
	const { registry, writes } = setup();
	page.render(<PresetEditor rows={rows} roles={["dispatcher", "security"]} registry={registry} onClose={() => {}} />);
	await page.loaded();
	choose("[data-mode]", "balanced");
	await waitFor(() => assert.equal(document.querySelectorAll("[data-provider]").length, 2));
	for (const [i, name] of ["Expert", "Fast"].entries()) {
		choose("[data-provider]", name, i);
		choose("[data-model]", "same", i);
	}
	await page.user.click(el("[data-commit]"));
	assert.ok(el("li").textContent?.includes("Expert · same · low"));
	assert.ok(document.querySelectorAll("li")[1].textContent?.includes("Fast · same · low"));
	const apply = el("[data-commit]") as HTMLButtonElement;
	assert.ok(apply.disabled || apply.getAttribute("aria-disabled") === "true");
	await page.user.click(el("input[type=checkbox]"));
	assert.deepEqual(writes, []);
	await page.user.click(apply);
	await waitFor(() => assert.deepEqual(writes, ["dispatcher:Expert", "security:Fast"]));
});
for (const width of [390, 1200])
	it(`compares assignments, filters, edits and cancels without side effects at ${width}px`, async () => {
		const page = await componentPage({ as: "participant", viewport: { width, height: 844, phone: width < 500 } });
		const { registry, assignments, writes, roles } = setup();
		page.render(<ModelRoster rows={rows} registry={registry} assignments={assignments} />);
		await page.loaded();
		assert.equal(document.querySelectorAll("tr[data-sdlc-model]").length, roles.length);
		assert.equal(document.querySelectorAll("[data-provider]").length, 0);
		assert.equal(document.querySelector("[data-edit=lead]"), null);
		const fits = () => {
			const panel = el("[data-model-roster]");
			assert.ok(panel.scrollWidth <= panel.clientWidth + 1, `${panel.scrollWidth} exceeds ${panel.clientWidth}`);
		};
		fits();
		choose("[aria-label=Assignment]", "invalidChoice");
		assert.equal(document.querySelectorAll("tr[data-sdlc-model]").length, 1);
		choose("[aria-label=Assignment]", "all");
		await page.user.type(el("input[type=search]"), "expert");
		assert.equal(document.querySelectorAll("[data-sdlc-model]").length, 2);
		await page.user.click(el("[data-edit=security]"));
		fits();
		await page.user.click(page.screen.getByText("Use Flash · Fast · low"));
		assert.deepEqual(writes, []);
		await page.user.click(page.screen.getByText("Cancel"));
		assert.deepEqual(writes, []);
		await page.user.click(el("[data-edit=security]"));
		await page.user.click(page.screen.getByText("Use Flash · Fast · low"));
		await page.user.click(el("[data-commit]"));
		await waitFor(() => assert.deepEqual(writes, ["security:Fast"]));
		assert.equal(page.errors.length, 0);
	});
it("bulk reset targets only selected overrides, including unavailable models", async () => {
	const page = await componentPage({ as: "participant" });
	const { registry, assignments, writes } = setup();
	page.render(<ModelRoster rows={rows} registry={registry} assignments={assignments} />);
	await page.loaded();
	for (const role of ["security", "accessibility"]) await page.user.click(el(`[data-sdlc-model=${role}] input`));
	await page.user.click(el("[data-edit-selection]"));
	choose("[data-mode]", "inherit");
	await page.user.click(el("[data-commit]"));
	assert.equal(document.querySelectorAll("li").length, 2);
	assert.deepEqual(writes, []);
	await page.user.click(el("input[type=checkbox]"));
	await page.user.click(el("[data-commit]"));
	await waitFor(() => assert.deepEqual(writes, ["security:inherit", "accessibility:inherit"]));
});
