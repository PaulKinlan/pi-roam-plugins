// The GitHub inbox kind on the server: its snapshot (a value per inbox that the base stores, versions and retires with
// the inbox), the `refresh` that reads GitHub again through the account's `gh` sign-in, and `workOn`, which starts a
// chat (session) for an item and asks its agent to analyse it in the repository. The things layer admits callers;
// nothing here checks whether they may see the inbox.

import {
	type Ctx,
	defineFacet,
	type FacetHost,
	forbidden,
	invalid,
	type PiRoamPrincipal,
	sessionOf,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { makeWorkspace, OneThing, ServerRuntime, Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { defaultCloneRoots, findClone } from "./clone.ts";
import { EMPTY_SNAPSHOT, InboxKind, InboxSnapshot } from "./contract.ts";
import { GITHUB_DEPS, type GitHubDeps, refreshInbox } from "./github.ts";
import { githubInboxPlugin } from "./plugin.ts";
import { promptFor, sessionNameFor } from "./work.ts";

/** An inbox's snapshot: empty until the first refresh. */
const Snapshot = githubInboxPlugin.thingValue(InboxKind, "snapshot", {
	version: 1,
	schema: InboxSnapshot,
	empty: EMPTY_SNAPSHOT,
});

/** What starting work needs besides GitHub: where a repository's local clone is looked for (a test gives its own). */
export type WorkDeps = {
	readonly findClone: (repo: string) => Promise<string | undefined>;
};

/** The real work dependencies: the usual clone folders under the home folder. */
export const WORK_DEPS: WorkDeps = { findClone: (repo) => findClone(repo, defaultCloneRoots()) };

/** The inbox kind's server facet, reading GitHub through `deps` and local clones through `work` (tests give their own). */
export function inboxFacet(deps: GitHubDeps, work: WorkDeps = WORK_DEPS) {
	return defineFacet((host: FacetHost<PiRoamPrincipal>) => {
		// One read at a time per inbox: two views opening together wait on the same refresh.
		const reading = new Map<string, Promise<InboxSnapshot>>();
		thingServer(host, InboxKind, {
			values: [Snapshot],
			implement: ({ thing, self }) => {
				const snapshot = Snapshot.at(self, thing);
				const runtime = self.registry(ServerRuntime);
				return {
					snapshot: () => snapshot.value,
					refresh: async (ctx) => {
						let read = reading.get(thing);
						if (read === undefined) {
							read = refreshInbox(deps, snapshot.value.value).finally(() => reading.delete(thing));
							reading.set(thing, read);
						}
						const next = await read;
						await snapshot.update(() => next, ctx);
						return next;
					},
					workOn: async ({ item }, ctx) => {
						const principal = ctx.principal;
						if (principal?.kind !== "person" && principal?.kind !== "worker") {
							throw forbidden("github-inbox: only a person or a session's agent starts work on an item");
						}
						const found = snapshot.value.value.items.find((each) => each.id === item);
						if (found === undefined) {
							throw invalid("args", "github-inbox: this inbox does not list that item: refresh it first");
						}
						const folder = await work.findClone(found.repo);
						const things = await ctx.get(Things, {});
						const pi = await things.pi({}, ctx);
						const by =
							principal.kind === "person"
								? ({ kind: "person", person: principal.person } as const)
								: ({ kind: "agent", session: principal.session } as const);
						const input =
							folder === undefined
								? { location: null }
								: {
										location: {
											kind: "folder" as const,
											location: { machine: await thisDevice(ctx), folder },
										},
									};
						const { workspace } = await makeWorkspace(
							things,
							SessionWorkspace,
							{ workspace: pi, name: sessionNameFor(found), input, by },
							ctx,
						);
						const session = sessionOf(workspace);
						const author =
							principal.kind === "person"
								? { kind: "person" as const, person: principal.person, name: principal.name }
								: { kind: "agent" as const, session: principal.session, name: "Pi" };
						await runtime.value.host.root(async (root) => {
							const control = await root.get(SessionControl, { session });
							await control.send(
								{ text: promptFor(found, folder), author, requestId: uuidv7(), whenBusy: "followUp" },
								root,
							);
						}, ctx);
						return { session, folder: folder ?? "" };
					},
				};
			},
		});
	});
}

/** This device's machine id: the one thing of This device's kind. */
async function thisDevice(ctx: Ctx<PiRoamPrincipal>): Promise<MachineId> {
	const device = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value;
	if (device === "") throw invalid("args", "github-inbox: This device is missing");
	return device as unknown as MachineId;
}

export default inboxFacet(GITHUB_DEPS);
