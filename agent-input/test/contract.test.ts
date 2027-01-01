import assert from "node:assert/strict";
import { it } from "node:test";
import { type Form, validAnswer, validForm } from "../contract.ts";

const field = { key: "role", kind: "single", choices: ["Reader", "Writer"], label: "Role" } as const;
const form: Form = { question: "Choose role", fields: [{ ...field, choices: [...field.choices] }] };
it("rejects empty questions, duplicate field names and ambiguous options", () => {
	assert.ok(validForm(form));
	assert.ok(!validForm({ ...form, question: " " }));
	assert.ok(!validForm({ ...form, fields: [...form.fields, ...form.fields] }));
	assert.ok(!validForm({ ...form, fields: [{ ...field, choices: ["x", "x"] }] }));
});
it("validates replies against the prompt rather than trusting the browser", () => {
	for (const values of [["Admin"], ["Reader", "Writer"], [], ["Reader", "Reader"]])
		assert.ok(!validAnswer(form, { answers: [{ key: "role", values }] }));
	assert.ok(!validAnswer(form, { answers: [{ key: "different", values: ["Reader"] }] }));
	assert.ok(validAnswer(form, { answers: [{ key: "role", values: ["Writer"] }] }));
});
