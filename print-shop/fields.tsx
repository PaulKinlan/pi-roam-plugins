// The form pieces the print shop's views share: a labelled field that saves when it loses focus, a row of status
// chips and a 0-5 score row.

import { Chip, Input, Text, TextArea } from "@earendil-works/elanor-react";
import { useId, useState } from "react";
import styles from "./shop.module.css";

/** What a chip's tint says: neutral, positive, warning or negative. */
export type ChipTone = "neutral" | "positive" | "warning" | "negative";

/** What a labelled field takes: its value, what it is for, and how to save what the person typed. */
export type FieldProps = {
	readonly label: string;
	readonly value: string;
	readonly hint?: string;
	/** What `data-shop-field` names it, for tests: `idea-pitch`. */
	readonly marker: string;
	readonly multiline?: boolean;
	readonly numeric?: boolean;
	/** Whether the reader may change it; without, the value shows as text. */
	readonly editable: boolean;
	/** Saves `next`; answers whether the server took it (a refusal keeps what was typed to correct). */
	readonly save: (next: string) => Promise<boolean>;
};

/** A labelled field: the text or area for a writer (saved when it loses focus, nothing typed or typed back:
 * nothing written), the value as text for a reader. What was typed stays shown until the server takes it. */
export function Field({ label, value, hint, marker, multiline, numeric, editable, save }: FieldProps) {
	const id = useId();
	// What the person typed and the server hasn't taken yet; none: the field shows the value as it is now.
	const [draft, setDraft] = useState<string | undefined>(undefined);
	const shown = draft ?? value;
	const commit = async () => {
		if (draft === undefined) return;
		// Typed back to the value: nothing to write, and the field follows the value again.
		if (draft === value) {
			setDraft(undefined);
			return;
		}
		const sent = draft;
		const taken = await save(sent);
		// Taken: the field follows the value again, unless the person typed on since.
		if (taken) setDraft((now) => (now === sent ? undefined : now));
	};
	if (!editable) {
		return (
			<div className={styles.field} data-shop-field={marker}>
				<span className={styles.label}>{label}</span>
				<Text className={value === "" ? styles.emptyValue : styles.value}>{value === "" ? "—" : value}</Text>
			</div>
		);
	}
	return (
		<div className={styles.field} data-shop-field={marker}>
			<label className={styles.label} htmlFor={id}>
				{label}
			</label>
			{multiline === true ? (
				<TextArea
					id={id}
					rows={4}
					value={shown}
					onChange={(event) => setDraft(event.currentTarget.value)}
					onBlur={commit}
				/>
			) : (
				<Input
					id={id}
					inputMode={numeric === true ? "numeric" : undefined}
					value={shown}
					onChange={(event) => setDraft(event.currentTarget.value)}
					onBlur={commit}
				/>
			)}
			{hint === undefined ? null : <span className={styles.hint}>{hint}</span>}
		</div>
	);
}

/** A row of status chips: each shows its status, the current one filled; with `onPick` each is a button. */
export function StatusChips(props: {
	readonly statuses: readonly string[];
	readonly current: string;
	readonly label: (status: string) => string;
	readonly tone?: (status: string) => ChipTone;
	readonly onPick?: (status: string) => void;
	readonly marker: string;
}) {
	const { statuses, current, label, tone, onPick, marker } = props;
	return (
		<div className={styles.chips} data-shop-chips={marker}>
			{statuses.map((status) => {
				const active = status === current;
				const variant = active ? ("soft" as const) : ("outline" as const);
				const semantic = tone === undefined ? ("neutral" as const) : tone(status);
				return onPick === undefined ? (
					<Chip.Root
						key={status}
						data-shop-status={status}
						data-active={active ? "true" : undefined}
						density="compact"
						variant={variant}
						semantic={semantic}
					>
						<Chip.Label>{label(status)}</Chip.Label>
					</Chip.Root>
				) : (
					<Chip.Root
						key={status}
						data-shop-status={status}
						data-active={active ? "true" : undefined}
						density="compact"
						variant={variant}
						semantic={semantic}
						render={<button type="button" aria-pressed={active} onClick={() => onPick(status)} />}
					>
						<Chip.Label>{label(status)}</Chip.Label>
					</Chip.Root>
				);
			})}
		</div>
	);
}

/** A score from 0 (not scored, shown as —) to 5: a chip per step, a button each for a writer. */
export function ScoreRow(props: {
	readonly label: string;
	readonly value: number;
	readonly editable: boolean;
	readonly onPick?: (value: number) => void;
	readonly marker: string;
}) {
	const { label, value, editable, onPick, marker } = props;
	return (
		<div className={styles.scoreRow} data-shop-score-row={marker}>
			<span className={styles.label}>{label}</span>
			<div className={styles.chips}>
				{[0, 1, 2, 3, 4, 5].map((n) => {
					const active = n === value;
					const variant = active ? ("soft" as const) : ("outline" as const);
					const semantic = active ? ("positive" as const) : ("neutral" as const);
					const text = n === 0 ? "—" : String(n);
					return editable ? (
						<Chip.Root
							key={n}
							data-shop-score={n}
							data-active={active ? "true" : undefined}
							density="compact"
							variant={variant}
							semantic={semantic}
							render={
								<button
									type="button"
									aria-pressed={active}
									aria-label={`${label} ${n}`}
									onClick={() => onPick?.(n)}
								/>
							}
						>
							<Chip.Label>{text}</Chip.Label>
						</Chip.Root>
					) : (
						<Chip.Root
							key={n}
							data-shop-score={n}
							data-active={active ? "true" : undefined}
							density="compact"
							variant={variant}
							semantic={semantic}
						>
							<Chip.Label>{text}</Chip.Label>
						</Chip.Root>
					);
				})}
			</div>
		</div>
	);
}
