import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import type { AgentRole } from "./contract.ts";

export const groups = {
	planning: [
		"lead",
		"dispatcher",
		"product-manager",
		"technical-planner",
		"product-fit",
		"feasibility",
		"effort",
		"duplicate-detective",
	],
	review: ["security", "performance", "accessibility", "ui-ux", "correctness", "maintainability"],
	delivery: [
		"investigator",
		"implementation",
		"design-engineer",
		"test-engineer",
		"verifier",
		"browser-qa",
		"conflict-resolver",
		"ci-engineer",
	],
	release: ["publisher", "documentation", "landing", "release-manager"],
	operations: [
		"production-observer",
		"incident-investigator",
		"dependency-caretaker",
		"repository-gardener",
		"cost-controller",
	],
} as const satisfies Record<string, readonly AgentRole[]>;
export type Group = keyof typeof groups;
export type Preset = "economy" | "balanced" | "quality";
const specialist = new Set<AgentRole>([
	"technical-planner",
	"security",
	"correctness",
	"maintainability",
	"investigator",
	"implementation",
	"test-engineer",
	"verifier",
	"conflict-resolver",
	"incident-investigator",
	"landing",
]);
export function tier(preset: Preset, role: AgentRole) {
	return preset === "balanced" ? (specialist.has(role) ? "quality" : "economy") : preset;
}
export function choiceKey(choice?: ModelChoice) {
	return choice ? JSON.stringify([choice.provider, choice.model, choice.thinking]) : "";
}
export function offeredChoice(rows: readonly ProviderRows[], choice: ModelChoice) {
	return rows.some(
		(row) =>
			row.provider === choice.provider &&
			row.models.some((m) => m.model === choice.model && m.thinkingLevels.includes(choice.thinking)),
	);
}
export type Binding = {
	id: string;
	before: ModelChoice | undefined;
	save: (model: ModelChoice | undefined) => Promise<void>;
};
export type Change = { role: AgentRole; id: string; before: ModelChoice | undefined; after: ModelChoice | undefined };

/** Resolve the current binding again before each write. Never continue past a refusal or changed scope. */
export async function applyPreview(
	changes: readonly Change[],
	resolve: (change: Change) => Binding | undefined,
	stale: string,
) {
	let saved = 0;
	const checked = (change: Change) => {
		const binding = resolve(change);
		if (!binding || binding.id !== change.id || choiceKey(binding.before) !== choiceKey(change.before))
			throw new Error(stale);
		return binding;
	};
	try {
		for (const change of changes) checked(change);
		for (const change of changes) {
			if (choiceKey(change.before) === choiceKey(change.after)) continue;
			await checked(change).save(change.after);
			saved++;
		}
		return { saved };
	} catch (error) {
		return { saved, error: error instanceof Error ? error.message : stale };
	}
}
