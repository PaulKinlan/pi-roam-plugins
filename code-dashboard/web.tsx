// The code dashboard on the page: the board kind's title and icon, its one view, the dashboard app and its tile on
// Home, and the plugin's texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { appView, CodeIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { homePart } from "@earendil-works/pi-roam/v1/web/home";
import { BOARD_READ, BoardScreen, CodeDashboardAppView } from "./board-view.tsx";
import { BoardKind, BoardView, CodeDashboardApp } from "./contract.ts";
import { CodeDashboardTile } from "./dashboard-tile.tsx";
import { messages } from "./messages.ts";
import { codeDashboardPlugin } from "./plugin.ts";
import { registerResults } from "./result-card.tsx";

export default defineFacet((_host, self) => {
	registerResults(self);
	thingPage(self, BoardKind, {
		title: messages.message("kindTitle"),
		icon: CodeIcon,
		views: [
			{ id: BoardView, title: messages.message("view"), area: "main", component: BoardScreen, read: BOARD_READ },
		],
	});
	// The dashboard app (the Home tile and the app switcher open it) and its tile on Home.
	appView(self, {
		id: CodeDashboardApp,
		title: messages.message("appTitle"),
		icon: CodeIcon,
		component: CodeDashboardAppView,
	});
	homePart(self, { slot: "tile", part: codeDashboardPlugin.id("tile"), component: CodeDashboardTile });
	self.contribute(Translations, messages.translations);
});
