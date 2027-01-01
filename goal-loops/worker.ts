import { type Context, defineFacet } from "@earendil-works/pi-roam/v1";
import { INPUT_ENTRY, inputAuthor, saidParts } from "@earendil-works/pi-roam/v1/harness";
import {
	type AssistantMessage,
	type Cursor,
	defineExtension,
	type EntryRecord,
	GenerationTask,
	type HookApi,
	hook,
	LiveDoc,
	type Message,
} from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { type Config, initial, next, parse, type Round, type Run } from "./loop.ts";
import { loopsPlugin } from "./plugin.ts";

// Use the stored author and said blocks, not a sender tag, chat digest or mention expansion.
export function command(entry: EntryRecord) {
	const msg = entry.model?.[0];
	if (
		entry.kind !== INPUT_ENTRY ||
		inputAuthor(entry)?.kind !== "person" ||
		msg?.role !== "user" ||
		typeof msg.content === "string"
	)
		return;
	const said = saidParts(msg.content, entry)[0];
	return said?.type === "text" ? parse(said.text) : undefined;
}
async function active(api: HookApi, context: Context) {
	const first = (await api.snapshot(LiveDoc, api.conversationId, context))?.run?.first;
	if (first === undefined) return;
	const entry = await api.entry(first, context);
	const config = entry && command(entry);
	return config ? { first, config } : undefined;
}
function words(msg: AssistantMessage) {
	return msg.content.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n");
}
// The committed pi.user continuations delimit rounds. Don't trust scores in prose.
export async function replay(
	config: Config,
	entries: AsyncIterable<EntryRecord> | Iterable<EntryRecord>,
	answer: AssistantMessage,
) {
	const history: Round[] = [];
	let runs: Run[] = [];
	const bash = new Map<string, string>();
	let previous: AssistantMessage | undefined;
	let count = 0;
	for await (const entry of entries) {
		if (++count > 4096) return;
		if (entry.kind === "pi.reset" || inputAuthor(entry)) return;
		const msg = entry.model?.[0];
		if (entry.kind === "pi.user") {
			if (
				msg?.role !== "user" ||
				typeof msg.content !== "string" ||
				!msg.content.startsWith(`[${config.kind} loop]\n`) ||
				!previous
			)
				return;
			history.push({ runs, answer: words(previous) });
			if (history.length > 2 * config.rounds + 1) return;
			previous = undefined;
			runs = [];
			bash.clear();
		} else if (msg?.role === "assistant") {
			previous = msg;
			for (const p of msg.content)
				if (p.type === "toolCall" && p.name === "bash" && typeof p.arguments.command === "string")
					bash.set(p.id, p.arguments.command);
		} else if (msg?.role === "toolResult" && msg.toolName === "bash") {
			const cmd = bash.get(msg.toolCallId);
			if (cmd)
				runs.push({
					command: cmd,
					ok: !msg.isError,
					output: msg.content
						.flatMap((p) => (p.type === "text" ? [p.text] : []))
						.join("\n")
						.split("\n")
						.filter((line) => line.startsWith("METRIC "))
						.slice(0, 2)
						.join("\n"),
				});
		}
	}
	return next(config, [...history, { runs, answer: words(answer) }]);
}
// Stream pages: the transcript can contain large images and multi-megabyte tool results.
async function* records(api: HookApi, first: EntryRecord["id"], context: Context) {
	let cursor: Cursor | undefined;
	do {
		const page = await api.entries({ minEntryId: first, order: "ascending" }, 64, cursor, context);
		for (const entry of page.items) if (entry.id !== first) yield entry;
		cursor = page.next;
	} while (cursor);
}
export const extension = defineExtension({
	name: loopsPlugin.id("loop"),
	hooks: [
		hook(GenerationTask, {
			beforeRequest: async ({ messages }, api, context) => {
				const index = messages.findLastIndex((m) => m.role === "user");
				const user = messages[index];
				if (
					user?.role !== "user" ||
					typeof user.content === "string" ||
					!user.content.some((p) => p.type === "text" && /^\/(goal|autoresearch)\s/.test(p.text))
				)
					return;
				const state = await active(api, context);
				if (!state) return;
				const copy: Message[] = [...messages];
				copy[index] = {
					...user,
					content: [...user.content, { type: "text", text: `\n[Loop instructions]\n${initial(state.config)}` }],
				};
				return { messages: copy };
			},
			onYield: async (answer, api, context) => {
				const state = await active(api, context);
				if (!state) return;
				const prompt = await replay(state.config, records(api, state.first, context), answer);
				return prompt ? { kind: "continue", continue: prompt } : undefined;
			},
		}),
	],
});
export default defineFacet((_host, self) => {
	self.contribute(HarnessPlugins, [extension]);
});
