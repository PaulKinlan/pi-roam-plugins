import { arr, checkValue, obj, oneOf, participant, type Static, str } from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { agentInputPlugin } from "./plugin.ts";

const key = str({ min: 1, max: 40 });
const Field = obj({
	key,
	label: str({ min: 1, max: 160 }),
	kind: oneOf("text", "number", "single", "multiple"),
	choices: arr(str({ min: 1, max: 100 }), { max: 10 }),
});
export const Form = obj({ question: str({ min: 1, max: 240 }), fields: arr(Field, { min: 1, max: 8 }) });
export type Form = Static<typeof Form>;
const Rows = arr(obj({ key, values: arr(str({ min: 1, max: 1000 }), { min: 1, max: 10 }) }), { min: 1, max: 8 });
export const Answer = obj({ answers: Rows });
export const Result = obj({ status: str(), answers: arr(obj({ key, values: arr(str()) })) });
export type Answer = Static<typeof Answer>;
export const Question = agentInputPlugin.request("question", {
	version: 1,
	input: Form,
	answer: Answer,
	answeredBy: { atLeast: participant },
	raisedBy: "agents",
	workerRaise: true,
	notice: false,
	title: messages.message("title"),
	describe: ({ question }) => question,
	waiting: "Waiting for a person to answer",
});
export function validForm(input: Form) {
	return (
		!checkValue(Form, input) &&
		!!input.question.trim() &&
		new Set(input.fields.map((f) => f.key)).size === input.fields.length &&
		input.fields.every(
			({ key, label, kind, choices }) =>
				/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(key) &&
				label.trim() &&
				choices.every((c) => c.trim() === c && c.length) &&
				new Set(choices).size === choices.length &&
				(kind === "single" || kind === "multiple" ? choices.length >= 2 : !choices.length),
		)
	);
}
// A different client may answer without using our form. Check against the actual prompt again before returning data.
export function validAnswer(input: Form, value: unknown): value is Answer {
	if (checkValue(Answer, value)) return false;
	const { answers } = value as Answer;
	return (
		answers.length === input.fields.length &&
		input.fields.every(({ key, kind, choices }, index) => {
			const a = answers[index];
			if (
				!a ||
				a.key !== key ||
				new Set(a.values).size !== a.values.length ||
				(kind !== "multiple" && a.values.length !== 1)
			)
				return false;
			return a.values.every(
				(v) =>
					v.trim() &&
					(kind === "text" ||
						(kind === "number"
							? /^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(v) && Number.isFinite(Number(v))
							: choices.includes(v))),
			);
		})
	);
}
