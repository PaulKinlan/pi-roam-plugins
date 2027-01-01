import { defineFacet } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { SWITCHES, ToolsKind } from "./contract.ts";
import { inlineWidgets } from "./plugin.ts";

const value = inlineWidgets.thingValue(ToolsKind, "switches", switchesValue(SWITCHES));
export default defineFacet((host) => {
	serveToolSwitches(host, ToolsKind, SWITCHES, value);
});
