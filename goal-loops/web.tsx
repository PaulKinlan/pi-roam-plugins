import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { composerPart, type TextSourceProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect } from "react";
import { loopsPlugin } from "./plugin.ts";
import { suggestions } from "./suggestions.ts";

const messages = loopsPlugin.messages({
	en: {
		title: "Goal loops",
		goal: "Work until the goal is verified",
		autoresearch: "Try changes and keep measured improvements",
	},
	de: {
		title: "Zielschleifen",
		goal: "Arbeiten, bis das Ziel überprüft ist",
		autoresearch: "Änderungen testen und messbare Verbesserungen behalten",
	},
});
function LoopSource({ query, report }: TextSourceProps) {
	const { t } = useMessages(messages);
	const goal = t("goal"),
		autoresearch = t("autoresearch");
	useEffect(() => {
		report({ query, items: suggestions(query, { goal, autoresearch }), done: true });
	}, [query, report, goal, autoresearch]);
	return null;
}
export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	composerPart(self, {
		slot: "suggestions",
		part: loopsPlugin.id("commands"),
		trigger: { character: "/", position: "start" },
		completes: { kind: "text", title: messages.message("title"), source: LoopSource },
	});
});
