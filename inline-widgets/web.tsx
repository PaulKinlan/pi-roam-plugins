import { defineFacet, Translations, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type WidgetId, WidgetKind, WidgetView } from "@earendil-works/pi-roam/v1/html-widgets";
import { CheckRow, CodeIcon, HostedView, useLinks, useMessages, useThing } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { type CardCall, type ToolCard, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { useState } from "react";
import { PRESENT, SWITCHES, ToolsKind } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./widget.module.css";

export function reference({ args, subject }: Pick<CardCall, "args" | "subject">) {
	// A settled script with no subject must not run a widget from guessed or truncated arguments.
	const data = subject === undefined && args.kind === "object" ? args.value : subject;
	const widget = data?.widget,
		version = data?.version;
	if (
		typeof widget !== "string" ||
		!widget ||
		typeof version !== "number" ||
		!Number.isInteger(version) ||
		version < 1 ||
		version > 999999999
	)
		return undefined;
	return { widget: widget as WidgetId, version };
}
const READ = ["newest"] as const;
export function InlineWidget({
	workspace,
	widget,
	version,
}: {
	workspace: WorkspaceId;
	widget: WidgetId;
	version: number;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const hold = useThing(WidgetKind, workspace, widget, READ);
	const [piece, setPiece] = useState<readonly string[]>([String(version)]);
	if (hold.kind === "loading") return null;
	if (hold.kind !== "ready" || hold.held.data.newest.version < version) return <span>{t("missing")}</span>;
	const target = { kind: "thing" as const, workspace, thing: widget };
	return (
		<div className={styles.host}>
			<a className={styles.open} href={links.href(target)}>
				{t("open")}
			</a>
			<HostedView target={target} view={WidgetView} piece={piece} onPiece={setPiece} />
		</div>
	);
}
export const widgetCard: ToolCard = {
	describe: () => ({ kind: "tool", verb: messages.message("shown") }),
	hasResult: (call) => call.status === "done" && reference(call) !== undefined,
	result: ({ call }) => {
		const ref = reference(call);
		return ref ? (
			<InlineWidget key={`${call.session}:${ref.widget}:${ref.version}`} workspace={call.session} {...ref} />
		) : null;
	},
};
export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	switchesPage(self, ToolsKind, {
		makeRow: CheckRow,
		title: messages.message("title"),
		icon: CodeIcon,
		switches: SWITCHES,
		note: messages.message("note"),
		hiddenLine: messages.message("hidden"),
		labels: { present: { label: messages.message("present") } },
	});
	toolCard(self, PRESENT, widgetCard);
});
