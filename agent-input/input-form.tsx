import { Button } from "@earendil-works/elanor-react";
import { type RequestFormProps, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useId, useState } from "react";
import { type Answer, type Form, validAnswer } from "./contract.ts";
import styles from "./input.module.css";
import { messages } from "./messages.ts";

type Props = Pick<
	RequestFormProps<Form, Answer>,
	"request" | "input" | "pending" | "failed" | "canAnswer" | "refreshing" | "answer" | "decline"
>;
export function InputForm(props: Props) {
	if (!props.canAnswer && !props.refreshing) return null;
	return <Draft key={props.request} {...props} />;
}
function Draft({ input, canAnswer, pending, refreshing, failed, answer, decline }: Props) {
	const prefix = useId();
	const { t } = useMessages(messages);
	const [invalid, setInvalid] = useState(false);
	const disabled = pending || refreshing || !canAnswer;
	return (
		<form
			className={styles.form}
			hidden={refreshing}
			onSubmit={(event) => {
				event.preventDefault();
				if (disabled) return;
				const data = new FormData(event.currentTarget);
				const response = {
					answers: input.fields.map(({ key }) => ({ key, values: data.getAll(`${prefix}-${key}`).map(String) })),
				};
				if (!validAnswer(input, response)) {
					setInvalid(true);
					return;
				}
				setInvalid(false);
				void answer(response);
			}}
		>
			<small>{t("notice")}</small>
			{input.fields.map(({ key, label, kind, choices }) => {
				const name = `${prefix}-${key}`;
				if (kind === "text" || kind === "number")
					return (
						<div key={key} className={styles.field}>
							<label htmlFor={name}>{label}</label>
							<input
								required
								disabled={disabled}
								className={styles.entry}
								type={kind}
								step={kind === "number" ? "any" : undefined}
								maxLength={kind === "text" ? 1000 : undefined}
								name={name}
								id={name}
							/>
						</div>
					);
				return (
					<fieldset key={key} disabled={disabled}>
						<legend>{label}</legend>
						{choices.map((choice, index) => {
							const id = `${name}-${index}`;
							return (
								<div className={styles.choice} key={choice}>
									<input
										id={id}
										type={kind === "multiple" ? "checkbox" : "radio"}
										value={choice}
										name={name}
										required={kind === "single"}
									/>
									<label htmlFor={id}>{choice}</label>
								</div>
							);
						})}
					</fieldset>
				);
			})}
			{(invalid || failed) && <div role="alert">{t(failed ? "failed" : "invalid")}</div>}
			<div className={styles.actions}>
				<Button type="button" hierarchy="tertiary" disabled={disabled} onClick={() => void decline()}>
					{t("decline")}
				</Button>
				<Button type="submit" disabled={disabled}>
					{t("send")}
				</Button>
			</div>
		</form>
	);
}
