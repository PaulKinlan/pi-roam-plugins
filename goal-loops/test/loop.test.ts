import assert from "node:assert/strict";
import { it } from "node:test";
import {
	type EntryRecord,
	fauxAssistantMessage,
	fauxText,
	fauxToolCall,
	type Message,
} from "@earendil-works/pi-roam/v1/worker";
import { next, parse, type Round } from "../loop.ts";
import { replay } from "../worker.ts";

function config(s: string) {
	const c = parse(s);
	assert.ok(c);
	return c;
}
const answer = (answer: string): Round => ({ answer, runs: [] });
const trial = (score: string, ok = true, command = "./bench"): Round => ({
	answer: "result",
	runs: [{ ok, command, output: `tests passed\nMETRIC ${score}\n` }],
});
it("does not activate on prose, empty, stop, or invalid commands", () => {
	for (const text of [
		"try /goal abc",
		"/goal",
		"/goal stop",
		"/goals hi",
		"/autoresearch --rounds 0 test",
		"/goal --rounds 101 abc",
		"/goal --target 4 x",
		"/autoresearch --delta -1 x",
	])
		assert.equal(parse(text), undefined);
});
it("requires separate verification, fresh check and evidence", () => {
	const c = config('/goal --check "npm test" fix tests');
	const ready = answer("GOAL READY");
	const verified = answer("all pass\nGOAL VERIFIED");
	assert.match(next(c, [ready]) ?? "", /Verification pass/);
	assert.match(next(c, [verified]) ?? "", /Work round/);
	const run = { command: "npm test", output: "", ok: true };
	for (const runs of [[], [{ ...run, command: "other" }], [run, { ...run, ok: false }]])
		assert.match(next(c, [ready, { ...verified, runs }]) ?? "", /Work round/);
	assert.equal(next(c, [ready, { ...verified, runs: [run] }]), undefined);
	assert.equal(next(c, [answer("BLOCKED: need approval")]), undefined);
	assert.match(next(config("/goal --rounds 1 fix"), [answer("not yet")]) ?? "", /budget exhausted/);
});
it("keeps only guarded improvements from the same benchmark and stops on plateaus", () => {
	const c = config("/autoresearch --patience 2 --delta 2 speed");
	const base = trial("min ms=100");
	const best = trial("min ms=95");
	for (const bad of [
		trial("min ms=94"),
		trial("min ms=95"),
		trial("min ms=99"),
		trial("max ms=999"),
		trial("min sec=5"),
		trial("min ms=1", false),
		trial("min ms=1", true, "other"),
		answer("METRIC min ms=1"),
		trial("min ms=NaN"),
		trial("min ms=1e500"),
		trial("min ms=1\nMETRIC min ms=2"),
	]) {
		const history = [base, best, bad];
		assert.match(next(c, history) ?? "", /#1 95 KEEP; #2 .* DISCARD.*Best: 95/);
		assert.match(next(c, [...history, bad]) ?? "", /Plateau/);
	}
});
it("stops on a target including baseline, and respects experiment caps", () => {
	const c = config("/autoresearch --target 100 --rounds 1 improve");
	const base = trial("max score=50"),
		win = trial("max score=1e2");
	assert.match(next(c, [base, base]) ?? "", /Experiment budget exhausted/);
	for (const history of [[win], [base, win]]) assert.match(next(c, history) ?? "", /Target reached/);
});
it("replays committed bash calls rather than numbers in answers and stops after final report", async () => {
	const c = config("/autoresearch --rounds 1 faster");
	const entries: EntryRecord[] = [];
	const push = (message: Message, kind = `pi.${message.role}`) =>
		entries.push({
			kind,
			model: [message],
			id: (entries.length + 1) as EntryRecord["id"],
			conversationId: 1 as EntryRecord["conversationId"],
		});
	const say = (s: string) => fauxAssistantMessage([fauxText(s)]);
	const measure = (value: number) => {
		const call = fauxToolCall("bash", { command: "./benchmark" });
		push(fauxAssistantMessage([call], { stopReason: "toolUse" }));
		push(
			{
				role: "toolResult",
				toolName: "bash",
				toolCallId: call.id,
				content: [fauxText(`METRIC min time=${value}`)],
				isError: false,
				timestamp: 1,
			},
			"pi.tool-result",
		);
	};
	const respond = async () => {
		const a = say("time=0");
		const content = await replay(c, entries, a);
		assert.ok(content);
		push(a);
		push({ role: "user", content, timestamp: 1 });
		return content;
	};
	measure(12);
	assert.match(await respond(), /Experiment 1\/1/);
	measure(9);
	assert.match(await respond(), /#1 9 KEEP/);
	assert.equal(await replay(c, entries, say("summary")), undefined);
});
