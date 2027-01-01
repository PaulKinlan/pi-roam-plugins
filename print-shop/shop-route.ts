// The print shop app's piece of the address: nothing of its own is the dashboard (or whatever the address focuses),
// the rest of the piece passes to the hosted view of the focus (a project's own piece follows).

import type { RouteShape } from "@earendil-works/pi-roam/v1/web";

/** What the app shows: its own area — the dashboard at the app's start, the focus's own view once one is focused. */
export type ShopMode = "main";

/** The app's piece: none of its own, every segment after `-` is the focus's (handed to the hosted view). */
export const shopRoute: RouteShape<ShopMode> = {
	parse: (segments) => ({ value: "main", inner: segments }),
	format: () => [],
};
