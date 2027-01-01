import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";

const root = fileURLToPath(new URL("../", import.meta.url));
it("reads active jobs in stage order and the stored printer report through Code Mode", async () => {
	const server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, context);
	try {
		const h = await testHarness(server, { plugins: [root] }, context);
		try {
			const code = `const make=async(name,minutes,status)=>{const {job}=await tools.paul__print_shop__job__make({name,minutes}); if(status) await tools.paul__print_shop__job__update({job,status});};
 await make('Bracket',13);await make('Gear',42,'printing');await make('Tray',17,'done');
 const queue=await tools.paul__print_shop__job__queue({});
 const [row]=await tools.pi__things__workspace__things({kind:'paul__print_shop__printer'});
 const report=await tools.paul__print_shop__printer__status({printer:row.thing});
 return {queue,report};`;
			h.respond([
				fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
				fauxAssistantMessage([fauxText("Checked.")]),
			]);
			assert.equal((await h.ask("Check print queue.", context)).status, "done");
			const text = h.results()[0]!.text;
			assert.match(text, /knownMinutes/);
			const { queue, report } = JSON.parse(text.slice(text.indexOf("{")));
			assert.equal(queue.workspace, h.workspace);
			assert.deepEqual(
				queue.jobs.map((item: { name: string }) => item.name),
				["Gear", "Bracket"],
			);
			assert.equal(queue.knownMinutes, 55);
			assert.equal(report.doc.fetchedAt, 0);
			assert.equal(report.doc.name, "Bambu Lab H2C");
			assert.equal(report.config, undefined);
		} finally {
			await h.close(context);
		}
	} finally {
		await server.close(context);
	}
});
