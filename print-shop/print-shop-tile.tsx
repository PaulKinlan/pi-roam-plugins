// The print shop's tile on Home: a printer on the brand's pixel grid, opening the print shop app's dashboard.

import { homePath, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { HomeTileProps, PixelGlyph } from "@earendil-works/pi-roam/v1/web/home";
import { useLayoutEffect } from "react";
import { PrintShopApp } from "./contract.ts";
import { messages } from "./messages.ts";

/** A printer on the brand's pixel grid: a bar across the top, two rails, a sheet of paper in the middle, a base. */
const PRINTER: PixelGlyph = {
	columns: 5,
	cells: [
		[0, 0, "blue"],
		[0, 1, "blue"],
		[0, 2, "blue"],
		[0, 3, "blue"],
		[0, 4, "blue"],
		[1, 0, "coral"],
		[1, 4, "coral"],
		[2, 0, "coral"],
		[2, 1, "yellow"],
		[2, 2, "yellow"],
		[2, 3, "yellow"],
		[2, 4, "coral"],
		[3, 0, "coral"],
		[3, 4, "coral"],
		[4, 1, "blue"],
		[4, 2, "blue"],
		[4, 3, "blue"],
	],
};

/** Tells Home the tile before the page paints, and draws nothing itself. */
export function PrintShopTile({ onTile }: HomeTileProps) {
	const { t } = useMessages(messages);
	const title = t("appTitle");
	useLayoutEffect(() => {
		onTile({ title, glyph: PRINTER, path: homePath([], PrintShopApp) });
	}, [onTile, title]);
	return null;
}
