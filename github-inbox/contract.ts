// The GitHub inbox kind (`paul.github-inbox.inbox`): a widget listing the GitHub issues and pull requests across the
// account's projects that need the reader's attention. Read sees the last snapshot; Write reads GitHub again. An
// Editor of a place may make one there. Data only: every facet imports it.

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
	opt,
	participant,
	SessionId,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { githubInboxPlugin } from "./plugin.ts";

/** The inbox's one view (`paul.github-inbox.inbox`). */
export const InboxView = githubInboxPlugin.view("inbox");

/** Why an issue or pull request needs the reader: a review asked of them, work assigned to them, changes asked on
 * their pull request, or failing checks on it. */
export const InboxReason = oneOf("review-requested", "assigned", "changes-requested", "failing");

/** Why an issue or pull request needs the reader (see `InboxReason`). */
export type InboxReason = Static<typeof InboxReason>;

/** One issue or pull request in the inbox, as the snapshot keeps it. */
export const InboxItem = obj({
	/** `owner/repo#123`: what names the item across the searches. */
	id: str({ min: 1, max: 512 }),
	/** `owner/repo`. */
	repo: str({ min: 1, max: 512 }),
	number: int({ min: 1 }),
	type: oneOf("issue", "pr"),
	title: str({ max: 2_000 }),
	url: str({ max: 2_000 }),
	/** The author's login; empty when GitHub gives none. */
	author: str({ max: 256 }),
	/** When it was last updated on GitHub (ms since the epoch). */
	updatedAt: EpochMs,
	/** Every search that found it, in the reasons' order. */
	reasons: arr(InboxReason, { min: 1 }),
	/** A draft pull request. */
	draft: opt(bool()),
});

/** One issue or pull request in the inbox (see `InboxItem`). */
export type InboxItem = Static<typeof InboxItem>;

/** What an inbox holds: the last list read from GitHub, when it was read, whose account read it, and what went wrong
 * last time (empty when nothing did). */
export const InboxSnapshot = obj({
	items: arr(InboxItem),
	/** When GitHub was last read (ms since the epoch); 0 until the first read. */
	fetchedAt: EpochMs,
	/** The signed-in GitHub login, when GitHub named it; empty until then. */
	login: str({ max: 256 }),
	/** Why the last read failed, in words a person reads; empty when it succeeded. */
	error: str({ max: 2_000 }),
});

/** What an inbox holds (see `InboxSnapshot`). */
export type InboxSnapshot = Static<typeof InboxSnapshot>;

/** An inbox before its first read: no items, never read, no error. */
export const EMPTY_SNAPSHOT: InboxSnapshot = { items: [], fetchedAt: NO_TIME, login: "", error: "" };

/** What starting work on an item answers: the chat (session) it started, and the folder that chat works in (empty when
 * the repository has no local clone here, so the chat starts in a scratch folder). */
export const WorkOnAnswer = obj({ session: SessionId, folder: str({ max: 2_000 }) });

/** What starting work on an item answers (see `WorkOnAnswer`). */
export type WorkOnAnswer = Static<typeof WorkOnAnswer>;

/** A GitHub inbox: the issues and pull requests that need the reader, and a method reading GitHub again. */
export const InboxKind = githubInboxPlugin.thing("inbox", {
	version: 1,
	make: { atLeast: editor },
	state: { snapshot: InboxSnapshot },
	methods: {
		/**
		 * Reads GitHub again for the issues and pull requests that need the reader: review requests, assigned items,
		 * changes requested on the reader's pull requests and failing checks on them. Keeps the last list when GitHub
		 * can't be read, with the error in the snapshot. Answers the snapshot it stored.
		 */
		refresh: method(undefined, InboxSnapshot),
		/**
		 * Starts work on issue or pull request `item` (an item's `id` from the snapshot): makes a session for the caller
		 * in Pi, working in the repository's local clone when one is found under the home folder's Code, Work or
		 * worktrees folder (else in a scratch folder), and sends its agent a first message asking it to analyse the item
		 * in the context of the repository and work out next steps. Answers the session and the folder it works in.
		 * Refused for an item the snapshot doesn't list (refresh first) and for anyone but a person or a session's agent.
		 */
		workOn: method(obj({ item: str({ min: 1, max: 512 }) }), WorkOnAnswer),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["snapshot"], atLeast: viewer },
		write: { label: messages.message("tickWrite"), gives: ["read", "refresh", "workOn"], atLeast: participant },
	},
});

/** An inbox's id: a thing of `InboxKind`. */
export type InboxId = IdOf<typeof InboxKind>;

/** An inbox's id as a schema (see `InboxId`). */
export const InboxId = str<InboxId>();
