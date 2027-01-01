import { editor, type IdOf, method, obj, str, viewer } from "@earendil-works/pi-roam/v1";
import { apps } from "./plugin.ts";
export const messages = apps.messages({
	en: {
		open: "Open app",
		review: "Message from app",
		send: "Send to main conversation",
		cancel: "Dismiss",
		title: "MCP App",
		read: "View",
		interact: "Interact",
		shown: "Opened MCP App",
		retry: "Reload app",
		unavailable: "App unavailable",
		loading: "Loading app…",
		expand: "Expand",
		collapse: "Collapse",
	},
	de: {
		open: "App öffnen",
		review: "Nachricht der App",
		send: "An Hauptunterhaltung senden",
		cancel: "Verwerfen",
		title: "MCP-App",
		read: "Ansehen",
		interact: "Interagieren",
		shown: "MCP-App geöffnet",
		retry: "App neu laden",
		unavailable: "App nicht verfügbar",
		loading: "App wird geladen…",
		expand: "Erweitern",
		collapse: "Verkleinern",
	},
});
export const Input = obj({ app: str({ min: 1, max: 80 }), args: str({ max: 8192 }) });
export const AppKind = apps.thing("app", {
	version: 1,
	make: { atLeast: editor, for: "agents" },
	input: Input,
	state: { summary: str() },
	methods: {
		source: method(obj({}), str()),
		frame: method(obj({}), obj({ url: str(), args: str(), result: str(), title: str() })),
		call: method(obj({ name: str({ max: 128 }), args: str({ max: 8192 }) }), str()),
	},
	ticks: {
		read: { label: messages.message("read"), gives: ["summary"], atLeast: viewer },
		interact: {
			label: messages.message("interact"),
			gives: ["source", "frame", "call"],
			atLeast: viewer,
			for: "people",
		},
	},
});
export type AppId = IdOf<typeof AppKind>;
export const AppId = str<AppId>({ min: 1, max: 128 });
export const AppView = apps.view("app");
