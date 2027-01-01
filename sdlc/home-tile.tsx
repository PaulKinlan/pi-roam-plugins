// The SDLC dashboard's tile on Home: a tile after Coding that opens the SDLC dashboard app (which embeds every
// pipeline's board). It tells Home its tile before the page paints and draws nothing itself.

import { homePath, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { HomeTileProps, PixelGlyph } from "@earendil-works/pi-roam/v1/web/home";
import { useLayoutEffect } from "react";
import { DashboardApp } from "./contract.ts";
import { messages } from "./messages.ts";

/** A branching pipeline on the brand's pixel grid: inputs in blue, review steps in yellow, outputs in cyan/coral. */
const PIPELINE: PixelGlyph = {
	columns: 5,
	cells: [
		[0, 0, "blue"],
		[0, 1, "blue"],
		[1, 1, "yellow"],
		[2, 1, "yellow"],
		[2, 2, "coral"],
		[2, 3, "coral"],
		[3, 1, "yellow"],
		[4, 1, "cyan"],
		[4, 2, "cyan"],
	],
};

/** Tells Home the SDLC tile: the dashboard app, which embeds every pipeline's board. */
export function SdlcHomeTile({ onTile }: HomeTileProps) {
	const { t } = useMessages(messages);
	const title = t("homeTitle");
	const path = homePath([], DashboardApp);
	useLayoutEffect(() => {
		onTile({ title, glyph: PIPELINE, path });
	}, [onTile, path, title]);
	return null;
}
