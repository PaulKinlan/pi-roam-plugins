// The forms "+ New" opens for each kind of the print shop: an idea with its pitch and scores, a modelling project
// picking its folder in the modelling workspace (or typing one), a print job with its project, filament, minutes and
// plate, and a printer with its driver and where it is.

import { Chip, Input, Stack, Text, TextArea } from "@earendil-works/elanor-react";
import { PI_WORKSPACE } from "@earendil-works/pi-roam/v1";
import { type MakeProps, useMakeState, useMessages, useThing, useThings } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useId, useState } from "react";
import {
	type IdeaInput,
	type JobInput,
	PRINTER_DRIVERS,
	type PrinterDriver,
	type PrinterInput,
	type ProjectInput,
	type WorkshopId,
	WorkshopKind,
} from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./shop.module.css";

/** The make form of an idea: a pitch (the text box that describes it), its impact and effort scores, its tags and
 * notes. Its name is proposed from the pitch's first line. */
export function IdeaMake({ blocked, onState, prefill }: MakeProps<IdeaInput>) {
	const { t } = useMessages(messages);
	const [pitch, setPitch] = useState(prefill?.pitch ?? "");
	const [impact, setImpact] = useState(prefill?.impact ?? 0);
	const [effort, setEffort] = useState(prefill?.effort ?? 0);
	const [tags, setTags] = useState(prefill?.tags ?? "");
	const [notes, setNotes] = useState(prefill?.notes ?? "");
	useMakeState(
		onState,
		() => ({
			kind: "ready",
			input: { pitch, impact, effort, tags, notes },
			name: pitch.split("\n")[0].trim().slice(0, 60),
		}),
		[pitch, impact, effort, tags, notes],
	);
	return (
		<Stack gap="small" data-shop-make="idea">
			<Labelled label={t("fieldPitch")}>
				{(id) => (
					<TextArea
						id={id}
						rows={3}
						disabled={blocked}
						placeholder={t("hintPitch")}
						value={pitch}
						onChange={(event) => setPitch(event.currentTarget.value)}
					/>
				)}
			</Labelled>
			<ScorePick label={t("fieldImpact")} value={impact} onChange={setImpact} marker="idea-impact" />
			<ScorePick label={t("fieldEffort")} value={effort} onChange={setEffort} marker="idea-effort" />
			<Labelled label={t("fieldTags")}>
				{(id) => (
					<Input
						id={id}
						disabled={blocked}
						placeholder={t("hintTags")}
						value={tags}
						onChange={(event) => setTags(event.currentTarget.value)}
					/>
				)}
			</Labelled>
			<Labelled label={t("fieldNotes")}>
				{(id) => (
					<TextArea
						id={id}
						rows={2}
						disabled={blocked}
						value={notes}
						onChange={(event) => setNotes(event.currentTarget.value)}
					/>
				)}
			</Labelled>
		</Stack>
	);
}

/** The make form of a modelling project: its folder (picked from the folders the workshop found, or typed), its
 * summary and its tags. Its name is proposed from the folder's name. */
export function ProjectMake({ blocked, onState, prefill }: MakeProps<ProjectInput>) {
	const { t } = useMessages(messages);
	const folders = useWorkshopFolders();
	const [folder, setFolder] = useState(prefill?.folder ?? "");
	const [summary, setSummary] = useState(prefill?.summary ?? "");
	const [tags, setTags] = useState(prefill?.tags ?? "");
	// biome-ignore lint/correctness/useExhaustiveDependencies: the form's own fields, reported when changed
	useMakeState(onState, () => {
		const chosen = folder.trim();
		if (chosen === "") return { kind: "missing", line: t("makeProjectNeedsFolder") };
		return {
			kind: "ready",
			input: { folder: chosen, summary, tags },
			name:
				chosen
					.split("/")
					.filter(Boolean)
					.pop()
					?.replace(/\.(py|scad)$/i, "") ?? "",
		};
	}, [folder, summary, tags]);
	return (
		<Stack gap="small" data-shop-make="project">
			{folders.length > 0 && (
				<div className={styles.field}>
					<span className={styles.label}>{t("makeProjectFolders")}</span>
					<div className={styles.chips}>
						{folders.map((found) => {
							const active = folder.trim() === found;
							return (
								<Chip.Root
									key={found}
									density="compact"
									variant={active ? "soft" : "outline"}
									render={
										<button
											type="button"
											aria-pressed={active}
											data-shop-make-folder={found}
											disabled={blocked}
											onClick={() => setFolder(found)}
										/>
									}
								>
									<Chip.Label>{found}</Chip.Label>
								</Chip.Root>
							);
						})}
					</div>
				</div>
			)}
			<Labelled label={t("fieldFolder")} hint={t("hintFolder")}>
				{(id) => (
					<Input
						id={id}
						disabled={blocked}
						placeholder={t("hintFolder")}
						value={folder}
						onChange={(event) => setFolder(event.currentTarget.value)}
					/>
				)}
			</Labelled>
			<Labelled label={t("fieldSummary")}>
				{(id) => (
					<TextArea
						id={id}
						rows={2}
						disabled={blocked}
						value={summary}
						onChange={(event) => setSummary(event.currentTarget.value)}
					/>
				)}
			</Labelled>
			<Labelled label={t("fieldTags")}>
				{(id) => (
					<Input
						id={id}
						disabled={blocked}
						placeholder={t("hintTags")}
						value={tags}
						onChange={(event) => setTags(event.currentTarget.value)}
					/>
				)}
			</Labelled>
		</Stack>
	);
}

/** The make form of a print job: its project, filament, minutes, plate and notes. */
export function JobMake({ blocked, onState, prefill }: MakeProps<JobInput>) {
	const { t } = useMessages(messages);
	const [project, setProject] = useState(prefill?.project ?? "");
	const [material, setMaterial] = useState(prefill?.material ?? "");
	const [minutes, setMinutes] = useState(prefill?.minutes === undefined ? "" : String(prefill.minutes));
	const [plate, setPlate] = useState(prefill?.plate === undefined ? "" : String(prefill.plate));
	const [notes, setNotes] = useState(prefill?.notes ?? "");
	const number = (text: string, fallback: number, max: number): number => {
		const value = Number(text.trim());
		return text.trim() === "" || !Number.isFinite(value) || value < 0 ? fallback : Math.min(max, Math.round(value));
	};
	// biome-ignore lint/correctness/useExhaustiveDependencies: the form's own fields, reported when changed
	useMakeState(
		onState,
		() => ({
			kind: "ready",
			input: {
				project,
				material,
				minutes: number(minutes, 0, 100_000),
				plate: number(plate, 0, 16),
				notes,
			},
			name: project.trim() === "" ? "" : `${project.trim()} plate`,
		}),
		[project, material, minutes, plate, notes],
	);
	return (
		<Stack gap="small" data-shop-make="job">
			<Labelled label={t("fieldProject")}>
				{(id) => (
					<Input
						id={id}
						disabled={blocked}
						value={project}
						onChange={(event) => setProject(event.currentTarget.value)}
					/>
				)}
			</Labelled>
			<Labelled label={t("fieldMaterial")}>
				{(id) => (
					<Input
						id={id}
						disabled={blocked}
						value={material}
						onChange={(event) => setMaterial(event.currentTarget.value)}
					/>
				)}
			</Labelled>
			<div className={styles.pair}>
				<Labelled label={t("fieldMinutes")}>
					{(id) => (
						<Input
							id={id}
							inputMode="numeric"
							disabled={blocked}
							value={minutes}
							onChange={(event) => setMinutes(event.currentTarget.value)}
						/>
					)}
				</Labelled>
				<Labelled label={t("fieldPlate")}>
					{(id) => (
						<Input
							id={id}
							inputMode="numeric"
							disabled={blocked}
							value={plate}
							onChange={(event) => setPlate(event.currentTarget.value)}
						/>
					)}
				</Labelled>
			</div>
			<Labelled label={t("fieldNotes")}>
				{(id) => (
					<TextArea
						id={id}
						rows={2}
						disabled={blocked}
						value={notes}
						onChange={(event) => setNotes(event.currentTarget.value)}
					/>
				)}
			</Labelled>
		</Stack>
	);
}

/** The make form of a printer: its driver, its model, and where it is on the LAN. Its name is proposed from the
 * model. */
export function PrinterMake({ blocked, onState, prefill }: MakeProps<PrinterInput>) {
	const { t } = useMessages(messages);
	const [driver, setDriver] = useState<PrinterDriver>(prefill?.driver ?? "manual");
	const [model, setModel] = useState(prefill?.model ?? "");
	const [host, setHost] = useState(prefill?.host ?? "");
	const [serial, setSerial] = useState(prefill?.serial ?? "");
	const [accessCode, setAccessCode] = useState(prefill?.accessCode ?? "");
	useMakeState(
		onState,
		() => ({
			kind: "ready",
			input: { driver, model, host, serial, accessCode },
			name: model.trim().slice(0, 60),
		}),
		[driver, model, host, serial, accessCode],
	);
	return (
		<Stack gap="small" data-shop-make="printer">
			<div className={styles.field}>
				<span className={styles.label}>{t("fieldDriver")}</span>
				<div className={styles.chips}>
					{PRINTER_DRIVERS.map((name) => {
						const active = driver === name;
						const label = name === "bambu" ? t("driverBambu") : t("driverManual");
						return (
							<Chip.Root
								key={name}
								density="compact"
								variant={active ? "soft" : "outline"}
								render={
									<button
										type="button"
										aria-pressed={active}
										data-shop-make-driver={name}
										disabled={blocked}
										onClick={() => setDriver(name)}
									/>
								}
							>
								<Chip.Label>{label}</Chip.Label>
							</Chip.Root>
						);
					})}
				</div>
				<span className={styles.hint}>{t("hintDriver")}</span>
			</div>
			<Labelled label={t("fieldModel")}>
				{(id) => (
					<Input
						id={id}
						disabled={blocked}
						placeholder="Bambu Lab H2C, Prusa MK4…"
						value={model}
						onChange={(event) => setModel(event.currentTarget.value)}
					/>
				)}
			</Labelled>
			{driver === "bambu" && (
				<>
					<div className={styles.pair}>
						<Labelled label={t("fieldHost")}>
							{(id) => (
								<Input
									id={id}
									disabled={blocked}
									value={host}
									onChange={(event) => setHost(event.currentTarget.value)}
								/>
							)}
						</Labelled>
						<Labelled label={t("fieldSerial")}>
							{(id) => (
								<Input
									id={id}
									disabled={blocked}
									value={serial}
									onChange={(event) => setSerial(event.currentTarget.value)}
								/>
							)}
						</Labelled>
					</div>
					<Labelled label={t("fieldAccessCode")}>
						{(id) => (
							<Input
								id={id}
								disabled={blocked}
								value={accessCode}
								onChange={(event) => setAccessCode(event.currentTarget.value)}
							/>
						)}
					</Labelled>
					<Text className={styles.hint}>{t("printerWhere")}</Text>
				</>
			)}
		</Stack>
	);
}

/** A labelled field: its label bound to the control by id (the control is Elanor's Input or TextArea). */
function Labelled(props: {
	readonly label: string;
	readonly hint?: string;
	readonly children: (id: string) => ReactNode;
}) {
	const id = useId();
	return (
		<div className={styles.field}>
			<label className={styles.label} htmlFor={id}>
				{props.label}
			</label>
			{props.children(id)}
			{props.hint === undefined ? null : <span className={styles.hint}>{props.hint}</span>}
		</div>
	);
}

/** A score from 0 (—) to 5: a chip per step, a button each. */
function ScorePick(props: {
	readonly label: string;
	readonly value: number;
	readonly onChange: (value: number) => void;
	readonly marker: string;
}) {
	const { label, value, onChange, marker } = props;
	return (
		<div className={styles.scoreRow} data-shop-score-row={marker}>
			<span className={styles.label}>{label}</span>
			<div className={styles.chips}>
				{[0, 1, 2, 3, 4, 5].map((n) => {
					const active = n === value;
					return (
						<Chip.Root
							key={n}
							data-shop-score={n}
							data-active={active ? "true" : undefined}
							density="compact"
							variant={active ? "soft" : "outline"}
							render={
								<button
									type="button"
									aria-pressed={active}
									aria-label={`${label} ${n}`}
									onClick={() => onChange(n)}
								/>
							}
						>
							<Chip.Label>{n === 0 ? "—" : String(n)}</Chip.Label>
						</Chip.Root>
					);
				})}
			</div>
		</div>
	);
}

/** The project folders (and scripts) the workshop's scan found under `projects/`, for the project make form's
 * picks; empty while the scan is not in or has none. */
function useWorkshopFolders(): readonly string[] {
	const list = useThings(PI_WORKSPACE, { kind: WorkshopKind });
	const row = list.kind === "ready" ? list.rows[0] : undefined;
	const hold = useThing(WorkshopKind, PI_WORKSPACE, row?.thing as unknown as WorkshopId | undefined, ["doc"]);
	const doc = hold.kind === "ready" ? hold.held.data.doc : undefined;
	return doc === undefined ? [] : doc.scan.projects.map((project) => project.folder);
}
