import { type FacetHost, invalid, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { type Brief, Mission, MissionKind, missionProblem, ready, startPlan } from "./mission.ts";
import { sdlcPlugin } from "./plugin.ts";

const Plan = sdlcPlugin.thingValue(MissionKind, "plan", {
	version: 2,
	// Existing tasks have no optional item link.
	migrate: (old) => old as Mission,
	schema: Mission,
	empty: { goal: "Mission", budget: 0, priority: "normal", revision: 0, tasks: [], notes: [] },
});
function validate(plan: Mission) {
	const issue = missionProblem(plan);
	if (issue) throw invalid("args", issue);
	return plan;
}
export function registerMissionServer(host: FacetHost<PiRoamPrincipal>) {
	thingServer(host, MissionKind, {
		values: [Plan],
		making: async ({ thing, input }, ctx) => {
			await Plan.start(thing, validate(startPlan(input as Brief)), ctx);
		},
		implement: ({ self, thing }) => {
			const plan = Plan.at(self, thing);
			return {
				plan: () => plan.value,
				// Validate the latest mission without granting any pipeline capabilities.
				prepareReview: async ({ revision, task }) => {
					const current = plan.value.value;
					const row = current.tasks.find((t) => t.id === task);
					if (current.revision !== revision || !row?.item || !ready(row, current.tasks))
						throw invalid("args", "Task changed or is not ready for review.");
					return { item: row.item };
				},
				save: async (next, ctx) => {
					await plan.update((current) => {
						if (current.revision !== next.revision)
							throw invalid("args", "The mission changed. Reopen the editor.");
						return validate({ ...next, revision: current.revision + 1 });
					}, ctx);
					return {};
				},
			};
		},
	});
}
