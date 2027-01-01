import { agentTool, int, obj } from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { WidgetId } from "@earendil-works/pi-roam/v1/html-widgets";
import { inlineWidgets } from "./plugin.ts";
export const SWITCHES = ["present"] as const;
export const TITLE = "Inline widgets";
export const ToolsKind = inlineWidgets.thing("tools", toolSwitches(SWITCHES, TITLE));
export const PRESENT = agentTool(ToolsKind.name, "present");
// WidgetView's version segment accepts up to nine digits.
export const Presentation = obj({ widget: WidgetId, version: int({ min: 1, max: 999999999 }) });
