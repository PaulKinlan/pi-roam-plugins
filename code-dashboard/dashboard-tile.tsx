// The code dashboard's tile on Home: a dashboard on the brand's pixel grid, opening the dashboard app.

import { homePath, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { HomeTileProps, PixelGlyph } from "@earendil-works/pi-roam/v1/web/home";
import { useLayoutEffect } from "react";
import { CodeDashboardApp } from "./contract.ts";
import { messages } from "./messages.ts";

/** A dashboard on the brand's pixel grid: a bar across the top, a column at the left, two panels on the right. */
const DASHBOARD: PixelGlyph = {
	columns: 5,
	cells: [
		[0, 0, "blue"],
		[0, 1, "blue"],
		[0, 2, "blue"],
		[0, 3, "blue"],
		[0, 4, "blue"],
		[1, 0, "coral"],
		[1, 1, "coral"],
		[1, 3, "yellow"],
		[1, 4, "yellow"],
		[2, 0, "coral"],
		[2, 1, "coral"],
		[2, 3, "yellow"],
		[2, 4, "yellow"],
		[3, 0, "coral"],
		[3, 1, "coral"],
		[3, 3, "cyan"],
		[3, 4, "cyan"],
		[4, 0, "coral"],
		[4, 1, "coral"],
		[4, 3, "cyan"],
		[4, 4, "cyan"],
	],
};

/** Tells Home the tile before the page paints, and draws nothing itself. */
export function CodeDashboardTile({ onTile }: HomeTileProps) {
	const { t } = useMessages(messages);
	const title = t("appTitle");
	useLayoutEffect(() => {
		onTile({ title, glyph: DASHBOARD, path: homePath([], CodeDashboardApp) });
	}, [onTile, title]);
	return null;
}
