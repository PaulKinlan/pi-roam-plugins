// The print shop on the page: the ideas', projects' and print jobs' faces (each with its one view), the printer's face
// in Settings (configuration: no view of its own, its Settings part shows its name and live status) and the shop
// workspace kind's board; the plugin's texts.

import { agentTool, defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	AutoAwesomeIcon,
	appView,
	LayersIcon,
	ShapesIcon,
	TerminalIcon,
	thingPage,
	workspacePage,
} from "@earendil-works/pi-roam/v1/web";
import { homePart } from "@earendil-works/pi-roam/v1/web/home";
import { toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import {
	BoardView,
	IdeaKind,
	IdeaView,
	JobKind,
	JobView,
	PrinterKind,
	PrinterView,
	PrintShopApp,
	ProjectKind,
	ProjectView,
	Shop,
	WorkshopKind,
} from "./contract.ts";
import { PrintShopAppView } from "./dashboard.tsx";
import { IDEA_READ, IdeaScreen } from "./idea-view.tsx";
import { JOB_READ, JobScreen } from "./job-view.tsx";
import { printerCard, queueCard } from "./live-cards.tsx";
import { IdeaMake, JobMake, PrinterMake, ProjectMake } from "./make-forms.tsx";
import { messages } from "./messages.ts";
import { printShopPlugin } from "./plugin.ts";
import { PrintShopTile } from "./print-shop-tile.tsx";
import { PRINTER_READ, PrinterScreen } from "./printer-view.tsx";
import { projectStatusCard } from "./project-card.tsx";
import { PROJECT_READ, ProjectScreen } from "./project-view.tsx";
import { ShopBoard } from "./shop-board.tsx";
import { shopRoute } from "./shop-route.ts";

export default defineFacet((_host, self) => {
	for (const verb of ["status", "refresh"]) toolCard(self, agentTool(PrinterKind.name, verb), printerCard);
	toolCard(self, agentTool(JobKind.name, "queue"), queueCard);
	toolCard(self, agentTool(ProjectKind.name, "status"), projectStatusCard);
	thingPage(self, IdeaKind, {
		title: messages.message("kindIdea"),
		icon: AutoAwesomeIcon,
		make: { component: IdeaMake },
		views: [
			{
				id: IdeaView,
				title: messages.message("viewIdea"),
				area: "main",
				component: IdeaScreen,
				read: IDEA_READ,
			},
		],
	});
	thingPage(self, ProjectKind, {
		title: messages.message("kindProject"),
		icon: ShapesIcon,
		make: { component: ProjectMake },
		views: [
			{
				id: ProjectView,
				title: messages.message("viewProject"),
				area: "main",
				component: ProjectScreen,
				read: PROJECT_READ,
			},
		],
	});
	thingPage(self, JobKind, {
		title: messages.message("kindJob"),
		icon: LayersIcon,
		make: { component: JobMake },
		views: [
			{
				id: JobView,
				title: messages.message("viewJob"),
				area: "main",
				component: JobScreen,
				read: JOB_READ,
			},
		],
	});
	thingPage(self, PrinterKind, {
		title: messages.message("kindPrinter"),
		icon: TerminalIcon,
		make: { component: PrinterMake },
		views: [
			{
				id: PrinterView,
				title: messages.message("viewPrinter"),
				area: "main",
				component: PrinterScreen,
				read: PRINTER_READ,
			},
		],
	});
	thingPage(self, WorkshopKind, {
		title: messages.message("kindWorkshop"),
		icon: LayersIcon,
		views: [],
		configuration: true,
	});
	workspacePage(self, Shop, {
		title: messages.message("kindShop"),
		icon: ShapesIcon,
		views: [{ id: BoardView, title: messages.message("viewBoard"), component: ShopBoard }],
	});
	// The dashboard app (the Home tile and the app switcher open it) and its tile on Home.
	appView(self, {
		id: PrintShopApp,
		title: messages.message("appTitle"),
		icon: ShapesIcon,
		component: PrintShopAppView,
		route: shopRoute,
	});
	homePart(self, { slot: "tile", part: printShopPlugin.id("tile"), component: PrintShopTile });
	self.contribute(Translations, messages.translations);
});
