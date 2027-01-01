// A print job's view: its status chips (a press sets any status), a primary button that moves it to the next step
// (queued → sliced → printing → done; done, failed and cancelled requeue), and its project, filament, minutes, plate
// and notes, each saved when the field loses focus.

import { Button, Stack, Text } from "@earendil-works/elanor-react";
import { ErrorLine, type ThingViewProps, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { JOB_STATUSES, type JobChange, type JobKind, type JobStatus } from "./contract.ts";
import { type ChipTone, Field, StatusChips } from "./fields.tsx";
import { JobNotes } from "./history.tsx";
import { messages } from "./messages.ts";
import styles from "./shop.module.css";

/** What the view reads: its registration's `read` (`web.tsx`), there in `held.data` from the first render. */
export const JOB_READ = ["doc"] as const;

/** The tint of each status' chip: done is positive, failed negative, printing in flight. */
export const JOB_TONE: Record<JobStatus, ChipTone> = {
	queued: "neutral",
	sliced: "neutral",
	printing: "warning",
	done: "positive",
	failed: "negative",
	cancelled: "neutral",
};

/** Where the primary button moves a job from each status. */
export const JOB_NEXT: Record<JobStatus, JobStatus> = {
	queued: "sliced",
	sliced: "printing",
	printing: "done",
	done: "queued",
	failed: "queued",
	cancelled: "queued",
};

/** The message naming the primary button's move from each status. */
export function advanceLabel(t: (key: string) => string, status: JobStatus): string {
	switch (status) {
		case "queued":
			return t("advanceQueued");
		case "sliced":
			return t("advanceSliced");
		case "printing":
			return t("advancePrinting");
		case "done":
			return t("advanceDone");
		case "failed":
			return t("advanceFailed");
		case "cancelled":
			return t("advanceCancelled");
	}
}

/** The message naming a job's status. */
export function jobLabel(t: (key: string) => string, status: string): string {
	switch (status) {
		case "queued":
			return t("statusQueued");
		case "sliced":
			return t("statusSliced");
		case "printing":
			return t("statusPrinting");
		case "done":
			return t("statusDone");
		case "failed":
			return t("statusFailed");
		case "cancelled":
			return t("statusCancelled");
		default:
			return status;
	}
}

/** A print job: its status, the next step, and its fields. */
export function JobScreen({ held, thing }: ThingViewProps<typeof JobKind, typeof JOB_READ>) {
	const { doc } = held.data;
	const write = held.can.write; // undefined without Write
	const action = useAction(held);
	const { t } = useMessages(messages);
	const tr = t as unknown as (key: string) => string;
	const set = (change: JobChange) => {
		if (write !== undefined) void action.run((ctx) => write.update(change, ctx));
	};
	const saveField =
		(toChange: (next: string) => JobChange) =>
		async (next: string): Promise<boolean> => {
			if (write === undefined) return false;
			const result = await action.overlap((ctx) => write.update(toChange(next), ctx));
			return result.kind === "done";
		};
	// A number's field: what was typed, read as a whole number from 0 to `max`; anything else is not saved.
	const saveNumber =
		(toChange: (value: number) => JobChange, max: number) =>
		async (next: string): Promise<boolean> => {
			if (write === undefined) return false;
			const trimmed = next.trim();
			const value = trimmed === "" ? 0 : Number(trimmed);
			if (!Number.isFinite(value) || value < 0) return false;
			const whole = Math.min(max, Math.round(value));
			const result = await action.overlap((ctx) => write.update(toChange(whole), ctx));
			return result.kind === "done";
		};
	return (
		<Stack gap="medium" data-job={doc.status}>
			<StatusChips
				statuses={JOB_STATUSES}
				current={doc.status}
				label={(status) => jobLabel(tr, status)}
				tone={(status) => JOB_TONE[status as JobStatus] ?? "neutral"}
				onPick={write === undefined ? undefined : (status) => set({ status: status as JobStatus })}
				marker="job-status"
			/>
			{write !== undefined && (
				<div className={styles.actions}>
					<Button
						hierarchy="primary"
						pending={action.pending}
						data-shop-advance={doc.status}
						onClick={() => set({ status: JOB_NEXT[doc.status] })}
					>
						{advanceLabel(tr, doc.status)}
					</Button>
				</div>
			)}
			<Field
				label={t("fieldProject")}
				value={doc.project}
				editable={write !== undefined}
				marker="job-project"
				save={saveField((next) => ({ project: next }))}
			/>
			<Field
				label={t("fieldMaterial")}
				value={doc.material}
				editable={write !== undefined}
				marker="job-material"
				save={saveField((next) => ({ material: next }))}
			/>
			<div className={styles.pair}>
				<Field
					label={t("fieldMinutes")}
					value={doc.minutes === 0 ? "" : String(doc.minutes)}
					numeric
					editable={write !== undefined}
					marker="job-minutes"
					save={saveNumber((value) => ({ minutes: value }), 100_000)}
				/>
				<Field
					label={t("fieldPlate")}
					value={doc.plate === 0 ? "" : String(doc.plate)}
					numeric
					editable={write !== undefined}
					marker="job-plate"
					save={saveNumber((value) => ({ plate: value }), 16)}
				/>
			</div>
			<JobNotes key={thing} doc={doc} editable={write !== undefined} save={saveField((next) => ({ notes: next }))} />
			<Text className={styles.hint}>{write === undefined ? t("readOnly") : t("saveHint")}</Text>
			<ErrorLine text={action.error} />
		</Stack>
	);
}
