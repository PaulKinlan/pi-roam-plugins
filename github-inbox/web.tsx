// The GitHub inbox on the page: the kind's title and icon, its one view and its texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { InboxIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { InboxKind, InboxView } from "./contract.ts";
import { INBOX_READ, InboxScreen } from "./inbox-view.tsx";
import { messages } from "./messages.ts";
import { registerResults } from "./result-card.tsx";

export default defineFacet((_host, self) => {
	registerResults(self);
	thingPage(self, InboxKind, {
		title: messages.message("kindTitle"),
		icon: InboxIcon,
		// Content: people make an inbox and read it. A kind whose things shape a place instead is configuration and
		// says `configuration: true` here.
		views: [
			{ id: InboxView, title: messages.message("view"), area: "main", component: InboxScreen, read: INBOX_READ },
		],
	});
	self.contribute(Translations, messages.translations);
});
