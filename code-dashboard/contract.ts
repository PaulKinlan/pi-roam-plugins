// The code dashboard's board kind (`paul.code-dashboard.board`): one scan of `~/Code` and GitHub — every project's git
// and GitHub state, my review and next step for it, and the focus list of what to do next — plus the actions and
// recommendations the reader has dismissed. Read sees the last scan; Write scans again, starts work on an action,
// and dismisses or restores actions and recommendations. An Editor of a place may make a board there. Data only:
// every facet imports it.

import {
	arr,
	bool,
	EpochMs,
	editor,
	type IdOf,
	int,
	method,
	NO_TIME,
	obj,
	oneOf,
	participant,
	SessionId,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { codeDashboardPlugin } from "./plugin.ts";

/** The board's one view (`paul.code-dashboard.board`). */
export const BoardView = codeDashboardPlugin.view("board");

/** How much of the scan's JSON one piece holds (`chunks` splits it so no single string is long). */
export const CHUNK_SIZE = 6_000;

/** One link per unit of work. The session workspace supplies live activity to authorized viewers. */
export const WorkLink = obj({
	key: str({ max: 4096 }),
	session: SessionId,
	name: str({ max: 500 }),
	startedAt: EpochMs,
});
export type WorkLink = Static<typeof WorkLink>;

/** Match inbox items and project actions even after a title or git count changes. */
export function actionKey(
	project: string,
	branch: string | null,
	action: { id: string; kind: string; url: string | null; label: string },
): string {
	const gh = action.url?.match(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/(?:pull|issues)\/(\d+)(?:[/?#]|$)/i);
	if (gh) return `item:${gh[1]}#${gh[2]}`.toLowerCase();
	if (["dirty", "unpushed", "behind"].includes(action.kind))
		return JSON.stringify([project, branch ?? "", action.kind]);
	if (action.kind === "bead") return JSON.stringify([project, "bead", action.label.split(":")[0]]);
	return JSON.stringify([project, "action", action.id]);
}

/** What a board holds: the last scan of `~/Code` and GitHub and what the reader has dismissed. */
export const BoardDoc = obj({
	work: arr(WorkLink),
	/** When the scan last ran (ms since the epoch); 0 until the first scan. */
	scannedAt: EpochMs,
	/** The scan's JSON (what `scan.sh` writes as `widget-data.json`), split into pieces of at most `CHUNK_SIZE`. */
	chunks: arr(str({ max: CHUNK_SIZE })),
	/** Why the last scan failed, in words a person reads; empty when it succeeded. */
	error: str({ max: 2_000 }),
	/** The focus recommendations the reader marked "not for me", by their title. */
	dismissed: arr(str({ max: 400 })),
	/** The ids of the dismissed actions, as the scan's `actions[].id` names them: left out of the lists until restored. */
	dismissedActions: arr(str({ max: 64 })),
});

/** What a board holds (see `BoardDoc`). */
export type BoardDoc = Static<typeof BoardDoc>;

/** A board before its first scan: nothing scanned, nothing dismissed, no error. */
export const EMPTY_BOARD: BoardDoc = {
	work: [],
	scannedAt: NO_TIME,
	chunks: [],
	error: "",
	dismissed: [],
	dismissedActions: [],
};

/** What a scan answers: how many projects it found. */
export const RefreshAnswer = obj({ projects: int({ min: 0 }) });

/** What a scan answers (see `RefreshAnswer`). */
export type RefreshAnswer = Static<typeof RefreshAnswer>;

/** One action dismissed or restored: its id from the scan, and whether it is dismissed. */
export const DismissActionArgs = obj({ id: str({ min: 1, max: 64 }), on: bool() });

/** One action dismissed or restored (see `DismissActionArgs`). */
export type DismissActionArgs = Static<typeof DismissActionArgs>;

/** What dismissing an action answers: how many actions are dismissed now. */
export const DismissActionAnswer = obj({ dismissed: int({ min: 0 }) });

/** What dismissing an action answers (see `DismissActionAnswer`). */
export type DismissActionAnswer = Static<typeof DismissActionAnswer>;

/** The action to start work on: its id from the scan. */
export const StartArgs = obj({ id: str({ min: 1, max: 64 }) });

/** The action to start work on (see `StartArgs`). */
export type StartArgs = Static<typeof StartArgs>;

/** What starting work on an action answers: the chat (session) it started, and the folder that chat works in (empty
 * when the project has no folder in `~/Code`, so the chat starts in a scratch folder). */
export const StartAnswer = obj({ session: SessionId, folder: str({ max: 2_000 }) });

/** What starting work on an action answers (see `StartAnswer`). */
export type StartAnswer = Static<typeof StartAnswer>;

/** What to preview before starting a chat: an action (`action`, its id), a GitHub item (`item`, its id) or a focus
 * recommendation (`focus`, its title). */
export const PreviewArgs = obj({ target: oneOf("action", "item", "focus"), id: str({ min: 1, max: 512 }) });

/** What to preview before starting a chat (see `PreviewArgs`). */
export type PreviewArgs = Static<typeof PreviewArgs>;

/** What a preview of starting a chat answers, before anything is started: the chat's name, the folder it would work
 * in (`""` for a scratch folder) and its first message. */
export const PreviewAnswer = obj({
	name: str({ max: 500 }),
	folder: str({ max: 2_000 }),
	prompt: str({ max: 8_000 }),
});

/** What a preview of starting a chat answers (see `PreviewAnswer`). */
export type PreviewAnswer = Static<typeof PreviewAnswer>;

/** The GitHub item to start work on: its id from the scan (`owner/repo#123`). */
export const WorkOnArgs = obj({ item: str({ min: 1, max: 512 }) });

/** The GitHub item to start work on (see `WorkOnArgs`). */
export type WorkOnArgs = Static<typeof WorkOnArgs>;

/** What starting work on a GitHub item answers: the chat (session) it started, and the folder that chat works in
 * (empty when the repository has no folder in `~/Code`, so the chat starts in a scratch folder). */
export const WorkOnAnswer = obj({ session: SessionId, folder: str({ max: 2_000 }) });

/** What starting work on a GitHub item answers (see `WorkOnAnswer`). */
export type WorkOnAnswer = Static<typeof WorkOnAnswer>;

/** What starting a session from a focus recommendation answers: the new session. */
export const StartFocusAnswer = obj({ session: SessionId });
export type StartFocusAnswer = Static<typeof StartFocusAnswer>;

/** A code dashboard board: the last scan of the projects in `~/Code` and a method scanning again. */
export const BoardKind = codeDashboardPlugin.thing("board", {
	version: 1,
	make: { atLeast: editor },
	state: { doc: BoardDoc },
	methods: {
		/**
		 * Scans `~/Code` and GitHub again on This device (runs `~/.local/share/code-dashboard/scan.sh`): git state,
		 * GitHub issues, pull requests and checks, open beads, and the review and next step for every project. Keeps
		 * the last scan when the scan fails, with the reason in the doc. Answers how many projects the scan found.
		 */
		refresh: method(undefined, RefreshAnswer),
		/** Remove this board link without stopping or deleting the chat. */
		unlink: method(obj({ session: SessionId }), obj({ removed: bool() })),
		/**
		 * Shows what a Start would do before anything is started: the chat's name, the folder it would work in and the
		 * first message, for an action (`target: "action"`, its id), a GitHub item (`"item"`, its id) or a focus
		 * recommendation (`"focus"`, its title). Refused for one the scan does not list (scan again first).
		 */
		preview: method(PreviewArgs, PreviewAnswer),
		/**
		 * Starts work on action `id` (an action's id from the scan): makes a session (a chat) for the caller in Pi,
		 * working in the project's folder in `~/Code` when it has one (else a scratch folder), named after the project
		 * and the action, and sends its agent a first message with the action and asking it to work out what to do,
		 * check the plan before anything destructive, and get it done. Answers the session and the folder it works in.
		 * Refused for an action the scan does not list (scan again first).
		 */
		start: method(StartArgs, StartAnswer),
		/**
		 * Dismisses action `id` (an action's id from the scan) so the lists leave it out until it is restored
		 * (`on: false`). Answers how many actions are dismissed now.
		 */
		dismissAction: method(DismissActionArgs, DismissActionAnswer),
		/**
		 * Starts work on GitHub item `item` (an item's id from the scan's "needs you on GitHub" list, `owner/repo#123`):
		 * makes a session (a chat) for the caller in Pi, working in the repository's folder in `~/Code` when it has one
		 * (else a scratch folder), named after the repository, the number and the title, and sends its agent a first
		 * message with the item and its link asking it to analyse it in the repository and work out next steps.
		 * Answers the session and the folder it works in. Refused for an item the scan does not list.
		 */
		workOn: method(WorkOnArgs, WorkOnAnswer),
		/**
		 * Starts a new session for the focus recommendation `title` (its `title` from the scan): makes a session in Pi
		 * working in the first named repository's folder under ~/Code when one exists, and sends it the recommendation's
		 * title, why and repositories, asking the agent to investigate and get it working. Answers the new session.
		 */
		startFocus: method(obj({ title: str({ min: 1, max: 400 }) }), StartFocusAnswer),
		/**
		 * Marks focus recommendation `title` as not wanted (`dismissed: true`) so it leaves the focus list, or restores it
		 * (`dismissed: false`). Answers how many recommendations are dismissed now.
		 */
		dismissFocus: method(
			obj({ title: str({ min: 1, max: 400 }), dismissed: bool() }),
			obj({ dismissed: int({ min: 0 }) }),
		),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["doc"], atLeast: viewer },
		write: {
			label: messages.message("tickWrite"),
			gives: [
				"read",
				"refresh",
				"unlink",
				"preview",
				"start",
				"dismissAction",
				"workOn",
				"startFocus",
				"dismissFocus",
			],
			atLeast: participant,
		},
	},
	input: obj({}),
});

/** A board's id: a thing of `BoardKind`. */
export type BoardId = IdOf<typeof BoardKind>;

/** A board's id as a schema (see `BoardId`). */
export const BoardId = str<BoardId>();

/** Every board below a place: the dashboard app draws the first one it finds. */
export const AllBoards = codeDashboardPlugin.selection("boards", {
	kinds: [BoardKind],
	depth: "everything",
	sort: [{ by: "madeAt", dir: "asc" }],
});

/** The dashboard app: what the Home tile and the app switcher open. */
export const CodeDashboardApp = codeDashboardPlugin.app("dashboard");
