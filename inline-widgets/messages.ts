import { inlineWidgets } from "./plugin.ts";
export const messages = inlineWidgets.messages({
	en: {
		title: "Inline widgets",
		note: "Show saved HTML widgets inside conversations.",
		hidden: "Agents cannot present widgets inline here.",
		present: "Present a widget",
		shown: "Presented a widget",
		open: "Open widget",
		missing: "Widget unavailable",
	},
	de: {
		title: "Eingebettete Widgets",
		note: "Gespeicherte HTML-Widgets in Unterhaltungen anzeigen.",
		hidden: "Agenten können hier keine Widgets einbetten.",
		present: "Widget einbetten",
		shown: "Widget eingebettet",
		open: "Widget öffnen",
		missing: "Widget nicht verfügbar",
	},
});
