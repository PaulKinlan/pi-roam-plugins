// A printer's page: what it last reported (state, job, progress, temperatures, nozzles, filament trays), the button
// that asks it again, and its configuration — its driver, where it is on the LAN, its model, nozzle, build volume and
// notes. A printer with the `manual` driver has its state set by hand.

import { Button, Chip, Stack, Text } from "@earendil-works/elanor-react";
import { ErrorLine, RefreshIcon, type ThingViewProps, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { PRINTER_DRIVERS, type PrinterConfigChange, type PrinterDriver, type PrinterKind } from "./contract.ts";
import { Field } from "./fields.tsx";
import { messages } from "./messages.ts";
import styles from "./shop.module.css";

/** What the view reads: its registration's `read` (`web.tsx`). */
export const PRINTER_READ = ["doc", "config"] as const;

/** The manual states a `manual` printer may be set to. */
const MANUAL_STATES = ["idle", "printing", "paused", "done", "error"] as const;

/** A temperature as it is now and where it is going: `215°C / 215°C`. */
function temp(now: number, target: number): string {
	return `${now}°C / ${target}°C`;
}

/** The tint of a printer's state, for its dot: running amber, idle green, error red, the rest neutral. */
export function stateTone(state: string): "neutral" | "positive" | "warning" | "negative" {
	const upper = state.toUpperCase();
	if (upper === "RUNNING" || upper === "PRINTING" || upper === "PAUSE" || upper === "PAUSED") return "warning";
	if (upper === "IDLE" || upper === "FINISH" || upper === "DONE" || upper === "FINISHED") return "positive";
	if (upper === "FAILED" || upper === "ERROR") return "negative";
	return "neutral";
}

/** The printer: its status, its trays, and how to reach it. */
export function PrinterScreen({ held }: ThingViewProps<typeof PrinterKind, typeof PRINTER_READ>) {
	const { doc, config } = held.data;
	const write = held.can.write; // undefined without Write
	const action = useAction(held);
	const { t } = useMessages(messages);
	const [now] = useState(() => Date.now());
	const live = doc.live;
	const asked = doc.fetchedAt !== 0 || live.state !== "";
	const trays = live.trays.filter((tray) => tray.material !== "");
	const before = (at: number): string => {
		const minutes = Math.floor(Math.max(0, now - at) / 60_000);
		if (minutes < 1) return t("agoJustNow");
		if (minutes < 60) return t("agoMinutes", minutes);
		const hours = Math.floor(minutes / 60);
		if (hours < 24) return t("agoHours", hours);
		return t("agoDays", Math.floor(hours / 24));
	};
	const refresh = () => {
		if (write !== undefined) void action.run((ctx) => write.refresh(ctx));
	};
	const configure =
		(toChange: (next: string) => PrinterConfigChange) =>
		async (next: string): Promise<boolean> => {
			if (write === undefined) return false;
			const result = await action.overlap((ctx) => write.configure(toChange(next), ctx));
			return result.kind === "done";
		};
	const configureNumber =
		(toChange: (value: number) => PrinterConfigChange, min: number, max: number) =>
		async (next: string): Promise<boolean> => {
			if (write === undefined) return false;
			const value = Number(next.trim());
			if (!Number.isFinite(value) || value < min) return false;
			const whole = Math.min(max, Math.round(value));
			const result = await action.overlap((ctx) => write.configure(toChange(whole), ctx));
			return result.kind === "done";
		};
	const setDriver = (driver: PrinterDriver) => {
		if (write !== undefined) void action.run((ctx) => write.configure({ driver }, ctx));
	};
	const setState = (state: string) => {
		if (write !== undefined) void action.run((ctx) => write.setState({ state }, ctx));
	};
	return (
		<Stack gap="medium" data-printer={live.state} data-printer-driver={config.driver}>
			<section className={styles.statusCard}>
				<div className={styles.statusHead}>
					<span className={styles.dot} data-tone={stateTone(live.state)} aria-hidden="true" />
					<span className={styles.statusState} data-shop-printer-state="">
						{live.state === "" ? t("printerUnknown") : live.state}
					</span>
					{live.job !== "" && <span className={styles.statusJob}>{live.job}</span>}
					<span className={styles.statusWhen}>
						{doc.fetchedAt === 0 ? t("printerNeverChecked") : t("printerChecked", before(doc.fetchedAt))}
					</span>
					{write !== undefined && (
						<Button
							density="compact"
							iconStart={<RefreshIcon />}
							pending={action.pending}
							data-shop-printer-refresh=""
							onClick={refresh}
						>
							{action.pending ? t("printerRefreshing") : t("printerRefresh")}
						</Button>
					)}
				</div>
				{live.percent > 0 && (
					<div className={styles.progressRow}>
						<div
							className={styles.progress}
							role="progressbar"
							aria-valuenow={live.percent}
							aria-valuemin={0}
							aria-valuemax={100}
							aria-label={t("printerProgress")}
						>
							<div className={styles.progressFill} style={{ width: `${live.percent}%` }} />
						</div>
						<span className={styles.hint}>
							{`${live.percent}%${live.totalLayers > 0 ? ` · ${t("printerLayers", live.layer, live.totalLayers)}` : ""}${live.remainingMinutes > 0 ? ` · ${t("printerMinutes", live.remainingMinutes)}` : ""}`}
						</span>
					</div>
				)}
				{doc.error === "" ? null : <ErrorLine text={doc.error} />}
				{asked && (
					<div className={styles.statRow} data-shop-printer-live="">
						<span className={styles.stat}>
							<span className={styles.statLabel}>{t("printerNozzle")}</span>
							{temp(live.nozzleTemp, live.nozzleTarget)}
						</span>
						<span className={styles.stat}>
							<span className={styles.statLabel}>{t("printerBed")}</span>
							{temp(live.bedTemp, live.bedTarget)}
						</span>
						<span className={styles.stat}>
							<span className={styles.statLabel}>{t("printerChamber")}</span>
							{`${live.chamberTemp}°C`}
						</span>
						{live.nozzles.length > 0 && (
							<span className={styles.stat}>
								<span className={styles.statLabel}>{t("printerNozzles")}</span>
								{live.nozzles.map((nozzle) => `E${nozzle.id} ${nozzle.temp}°C`).join(" · ")}
							</span>
						)}
					</div>
				)}
				{asked && trays.length > 0 && (
					<ul className={styles.trays} data-shop-trays="">
						{trays.map((tray) => (
							<li key={tray.slot} className={styles.tray} data-shop-tray={tray.slot}>
								<span
									className={styles.trayColor}
									style={{ background: tray.color === "" ? undefined : `#${tray.color.slice(0, 6)}` }}
									aria-hidden="true"
								/>
								<span>{`${t("printerSlot", tray.slot)} · ${tray.material}`}</span>
							</li>
						))}
					</ul>
				)}
				{asked && trays.length === 0 && <Text className={styles.hint}>{t("printerNoTrays")}</Text>}
				<Text className={styles.hint}>{t("printerWhere")}</Text>
			</section>

			{config.driver === "manual" && (
				<section className={styles.section} data-shop-manual="">
					<Text className={styles.sectionTitle}>{t("printerManualState")}</Text>
					<div className={styles.chips}>
						{MANUAL_STATES.map((state) => {
							const active = live.state.toLowerCase() === state;
							return write === undefined ? (
								<Chip.Root key={state} density="compact" variant={active ? "soft" : "outline"}>
									<Chip.Label>{state}</Chip.Label>
								</Chip.Root>
							) : (
								<Chip.Root
									key={state}
									density="compact"
									variant={active ? "soft" : "outline"}
									semantic={stateTone(state)}
									render={
										<button
											type="button"
											aria-pressed={active}
											data-shop-set-state={state}
											onClick={() => setState(state)}
										/>
									}
								>
									<Chip.Label>{state}</Chip.Label>
								</Chip.Root>
							);
						})}
					</div>
				</section>
			)}

			<section className={styles.section} data-shop-printer-config="">
				<h2 className={styles.sectionTitle}>{t("printerSettings")}</h2>
				<Field
					label={t("fieldName")}
					value={doc.name}
					editable={write !== undefined}
					marker="printer-name"
					save={async (next) => {
						if (write === undefined) return false;
						const name = next.trim();
						if (name === "") return false;
						const result = await action.overlap((ctx) => write.rename({ name }, ctx));
						return result.kind === "done";
					}}
				/>
				<div className={styles.field}>
					<span className={styles.label}>{t("fieldDriver")}</span>
					<div className={styles.chips}>
						{PRINTER_DRIVERS.map((driver) => {
							const active = config.driver === driver;
							const text = driver === "bambu" ? t("driverBambu") : t("driverManual");
							return write === undefined ? (
								<Chip.Root key={driver} density="compact" variant={active ? "soft" : "outline"}>
									<Chip.Label>{text}</Chip.Label>
								</Chip.Root>
							) : (
								<Chip.Root
									key={driver}
									density="compact"
									variant={active ? "soft" : "outline"}
									render={
										<button
											type="button"
											aria-pressed={active}
											data-shop-driver={driver}
											onClick={() => setDriver(driver)}
										/>
									}
								>
									<Chip.Label>{text}</Chip.Label>
								</Chip.Root>
							);
						})}
					</div>
					<span className={styles.hint}>{t("hintDriver")}</span>
				</div>
				<div className={styles.pair}>
					<Field
						label={t("fieldHost")}
						value={config.host}
						editable={write !== undefined}
						marker="printer-host"
						save={configure((next) => ({ host: next.trim() }))}
					/>
					<Field
						label={t("fieldSerial")}
						value={config.serial}
						editable={write !== undefined}
						marker="printer-serial"
						save={configure((next) => ({ serial: next.trim() }))}
					/>
				</div>
				<Field
					label={t("fieldAccessCode")}
					value={config.accessCode}
					editable={write !== undefined}
					marker="printer-access"
					save={configure((next) => ({ accessCode: next.trim() }))}
				/>
				<div className={styles.pair}>
					<Field
						label={t("fieldModel")}
						value={config.model}
						editable={write !== undefined}
						marker="printer-model"
						save={configure((next) => ({ model: next.trim() }))}
					/>
					<Field
						label={t("fieldNozzle")}
						value={config.nozzle}
						editable={write !== undefined}
						marker="printer-nozzle"
						save={configure((next) => ({ nozzle: next.trim() }))}
					/>
				</div>
				<div className={styles.pair}>
					<Field
						label={t("fieldVolumeX")}
						value={String(config.volumeX)}
						numeric
						editable={write !== undefined}
						marker="printer-volume-x"
						save={configureNumber((value) => ({ volumeX: value }), 1, 2_000)}
					/>
					<Field
						label={t("fieldVolumeY")}
						value={String(config.volumeY)}
						numeric
						editable={write !== undefined}
						marker="printer-volume-y"
						save={configureNumber((value) => ({ volumeY: value }), 1, 2_000)}
					/>
					<Field
						label={t("fieldVolumeZ")}
						value={String(config.volumeZ)}
						numeric
						editable={write !== undefined}
						marker="printer-volume-z"
						save={configureNumber((value) => ({ volumeZ: value }), 1, 2_000)}
					/>
				</div>
				<Field
					label={t("fieldNotes")}
					hint={t("hintNotes")}
					value={config.notes}
					multiline
					editable={write !== undefined}
					marker="printer-notes"
					save={configure((next) => ({ notes: next }))}
				/>
				<Text className={styles.hint}>{write === undefined ? t("readOnly") : t("saveHint")}</Text>
			</section>
			<ErrorLine text={action.error} />
		</Stack>
	);
}
