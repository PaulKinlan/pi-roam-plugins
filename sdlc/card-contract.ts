// @paul/interactive-cards: edit in interactive-cards/ and run npm run vendor there.
import type { JsonObject, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ToolCall } from "@earendil-works/pi-roam/v1/web/transcript";

export type TargetCall = Pick<ToolCall, "args" | "subject"> & Partial<Pick<ToolCall, "name" | "output">>;
export type CardTarget = { readonly thing: ThingId };
export type ResultProps<T extends CardTarget> = { readonly target: T; readonly session: WorkspaceId };

/** A settled script's subject is authoritative, including null (legacy or discarded). Direct
 * creation tools returning answered({id}) can explicitly opt in to parsing their JSON output. */
export function cardSource(call: TargetCall, creationTool?: string): JsonObject | undefined {
	if (call.subject !== undefined) return call.subject ?? undefined;
	if (creationTool !== undefined && call.name === creationTool) {
		if (!call.output) return undefined;
		try {
			const value: unknown = JSON.parse(call.output);
			return value !== null && typeof value === "object" && !Array.isArray(value)
				? (value as JsonObject)
				: undefined;
		} catch {
			return undefined;
		}
	}
	return call.args.kind === "object" ? call.args.value : undefined;
}
