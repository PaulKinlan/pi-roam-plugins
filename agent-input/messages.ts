import { agentInputPlugin } from "./plugin.ts";
export const messages = agentInputPlugin.messages({
	en: {
		title: "Agent question",
		send: "Send answers",
		decline: "Decline",
		failed: "Could not send. Please try again.",
		invalid: "Complete each field with a valid answer.",
		notice: "Answers go to the agent and may be visible in this conversation. Do not enter secrets.",
	},
	de: {
		title: "Frage des Agenten",
		send: "Antworten senden",
		decline: "Ablehnen",
		failed: "Senden fehlgeschlagen. Bitte erneut versuchen.",
		invalid: "Bitte alle Felder gültig ausfüllen.",
		notice:
			"Antworten gehen an den Agenten und können im Gespräch sichtbar sein. Keine vertraulichen Daten eingeben.",
	},
});
