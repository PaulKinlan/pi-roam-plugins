import assert from "node:assert/strict";
import { it } from "node:test";
import type { RequestId } from "@earendil-works/pi-roam/v1";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import type { Answer, Form } from "../contract.ts";
import { InputForm } from "../input-form.tsx";

const input: Form = {
	question: "Plan review",
	fields: [
		{ key: "style", label: "Style", kind: "single", choices: ["Brief", "Long"] },
		{ key: "topics", label: "Topics", kind: "multiple", choices: ["Security", "Design"] },
		{ key: "count", label: "Count", kind: "number", choices: [] },
		{ key: "name", label: "Name", kind: "text", choices: [] },
	],
};
it("requires an answer to each question and submits ordered choices and strings", async () => {
	const { render, screen, user } = await componentPage({ as: "owner" });
	const responses: Answer[] = [];
	let declined = false;
	render(
		<InputForm
			request={"test" as RequestId}
			input={input}
			pending={false}
			canAnswer
			failed={false}
			refreshing={false}
			answer={async (a) => {
				responses.push(a);
			}}
			decline={async () => {
				declined = true;
			}}
		/>,
	);
	await user.click(await screen.findByRole("radio", { name: "Brief" }));
	await user.type(screen.getByLabelText("Count"), "3");
	await user.type(screen.getByLabelText("Name"), "Blue");
	const send = screen.getByRole("button", { name: "Send answers" });
	await user.click(send);
	await screen.findByRole("alert");
	assert.equal(responses.length, 0);
	await user.click(screen.getByLabelText("Design"));
	await user.click(screen.getByLabelText("Security"));
	await user.click(send);
	assert.deepEqual(responses, [
		{
			answers: [
				{ key: "style", values: ["Brief"] },
				{ key: "topics", values: ["Security", "Design"] },
				{ key: "count", values: ["3"] },
				{ key: "name", values: ["Blue"] },
			],
		},
	]);
	await user.click(screen.getByRole("button", { name: "Decline" }));
	assert.equal(declined, true);
	assert.equal(responses.length, 1);
});
