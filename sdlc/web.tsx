import { modelMessages } from "./agent-models.tsx";
import { words } from "./mission.ts";
import { registerMissionWeb } from "./mission-web.tsx";
import { policyMessages } from "./policy-panel.tsx";

// The SDLC pipeline on the page: the kind's title and icon, its one view and its texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { appView, SmartToyIcon, StepsIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { homePart } from "@earendil-works/pi-roam/v1/web/home";
import { thingMention } from "@earendil-works/pi-roam/v1/web/mentions";
import { AGENT_READ, AgentScreen } from "./agent-view.tsx";
import { SdlcDashboardApp } from "./app-view.tsx";
import { AgentKind, AgentView, cycleLabels, DashboardApp, PipelineKind, PipelineView } from "./contract.ts";
import { SdlcHomeTile } from "./home-tile.tsx";
import { messages } from "./messages.ts";
import { sdlcPlugin } from "./plugin.ts";
import { registerResults } from "./result-card.tsx";
import { PIPELINE_READ, PipelineScreen } from "./sdlc-view.tsx";

export default defineFacet((_host, self) => {
	registerResults(self);
	thingPage(self, PipelineKind, {
		title: messages.message("kindTitle"),
		icon: StepsIcon,
		views: [
			{
				id: PipelineView,
				title: messages.message("view"),
				area: "main",
				component: PipelineScreen,
				read: PIPELINE_READ,
			},
		],
	});
	thingPage(self, AgentKind, {
		title: messages.message("agentKindTitle"),
		icon: SmartToyIcon,
		views: [
			{
				id: AgentView,
				title: messages.message("agentView"),
				area: "main",
				component: AgentScreen,
				read: AGENT_READ,
			},
		],
	});
	// Agents appear in the composer's @ list beside the things here, and a mention brings the agent's skills in.
	thingMention(self, AgentKind, { title: messages.message("agentKindTitle"), icon: SmartToyIcon });
	homePart(self, { slot: "tile", part: sdlcPlugin.id("home-tile"), component: SdlcHomeTile });
	appView(self, {
		id: DashboardApp,
		title: messages.message("homeTitle"),
		icon: StepsIcon,
		component: SdlcDashboardApp,
	});
	registerMissionWeb(self);
	self.contribute(Translations, [
		...messages.translations,
		...cycleLabels.translations,
		...policyMessages.translations,
		...modelMessages.translations,
		...words.translations,
	]);
});
