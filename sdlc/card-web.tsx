// @paul/interactive-cards: edit in interactive-cards/ and run npm run vendor there.
import { agentTool, type ThingId, ThingPlace, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { locatedThing, useHeld, useLinks, useLocate } from "@earendil-works/pi-roam/v1/web";
import { type ToolCard, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import type { ComponentType, ReactNode } from "react";
import type { CardTarget, ResultProps, TargetCall } from "./card-contract.ts";

/** One renderer for the successful calls of several verbs on a kind. */
export function defineResult<T extends CardTarget>(
	kind: { name: string },
	verbs: readonly string[],
	targetOf: (call: TargetCall) => T | undefined,
	Result: ComponentType<ResultProps<T>>,
) {
	const card: ToolCard = {
		hasResult: (call) => call.status === "done" && targetOf(call) !== undefined,
		result: ({ call }) => {
			const target = call.status === "done" ? targetOf(call) : undefined;
			return target ? <Result session={call.session} target={target} /> : null;
		},
	};
	return (self: Parameters<typeof toolCard>[0]) => {
		for (const verb of verbs) toolCard(self, agentTool(kind.name, verb), card);
	};
}

const PLACE = ["workspace"] as const;
/** Locate as the reader at home, then through the session for guests. Pass the returned
 * workspace and optional thing into useThing; never use a location alone as a read grant. */
export function useCardLocation<I extends ThingId>(kind: { name: string }, session: WorkspaceId, thing: I) {
	const place = useHeld(ThingPlace, { thing }, PLACE);
	const home = (place.kind === "ready" && place.held.data.workspace) || undefined;
	const location = useLocate(home ? { kind: "thing", workspace: home, thing } : undefined);
	const row = locatedThing(location);
	const atHome = home && row?.letIn && !row.hidden;
	const pending = place.kind === "loading" || (home && location.kind === "loading");
	const fallback = useLocate(!pending && !atHome ? { kind: "thing", workspace: session, thing } : undefined);
	const seen = atHome ? row : locatedThing(fallback);
	const workspace = atHome ? home : session;
	const loading = Boolean(pending || (!atHome && fallback.kind === "loading"));
	const allowed = !loading && seen?.letIn && !seen.hidden && seen.kind === kind.name;
	return { workspace, loading, thing: allowed ? thing : undefined, title: allowed ? seen.name : undefined };
}

/** Supply children only from a ready hold. A revocation drops both title and contents. */
export function ResultFrame({
	location,
	hold,
	className,
	current,
	unavailable,
	children,
}: {
	location: ReturnType<typeof useCardLocation>;
	hold: { kind: string };
	className: string;
	current: string;
	unavailable: string;
	children: ReactNode;
}) {
	const links = useLinks();
	const { workspace, thing, title, loading } = location;
	if (loading || (thing && hold.kind === "loading")) return null;
	if (!thing || hold.kind !== "ready") return <span>{unavailable}</span>;
	return (
		<div className={className}>
			<a href={links.href({ kind: "thing", workspace, thing })}>{title}</a>
			<div>{current}</div>
			{children}
		</div>
	);
}
