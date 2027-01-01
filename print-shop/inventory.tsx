import { PI_WORKSPACE, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	useAction,
	useHeldEach,
	useMessages,
	useSelection,
	useThing,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { AllPrinters, type PrinterId, PrinterKind, type WorkshopId, WorkshopKind } from "./contract.ts";
import styles from "./lab.module.css";
import { type Material, materials, type Spool } from "./lab-contract.ts";
import { messages } from "./messages.ts";
export function useWorkshopStock() {
	const list = useThings(PI_WORKSPACE, { kind: WorkshopKind });
	const id = list.kind === "ready" ? (list.rows[0]?.thing as WorkshopId | undefined) : undefined;
	return useThing(WorkshopKind, PI_WORKSPACE, id, ["stock"]);
}
const blank: Spool = { label: "", id: "", material: "PLA", grams: 1000, price: 0, slot: "" };
export function Inventory({ workspace }: { workspace: WorkspaceId }) {
	const stock = useWorkshopStock();
	const { locale } = useMessages(messages);
	const de = locale?.startsWith("de");
	const held = stock.kind === "ready" ? stock.held : undefined;
	const action = useAction(held);
	const write = held?.can.write;
	const spools = held?.data.stock.spools ?? [];
	const printers = useSelection(AllPrinters, { workspace });
	const rows = printers.kind === "ready" ? printers.rows : [];
	const devices = useHeldEach(
		PrinterKind.contract,
		rows.map((row) => ({ workspace: row.parent, thing: row.row as PrinterId })),
		["doc"],
	);
	const [edit, setEdit] = useState<Spool>();
	const [remove, setRemove] = useState("");
	const trays = devices.flatMap((hold, i) =>
		hold.kind !== "ready" || hold.held.data.doc.error
			? []
			: hold.held.data.doc.live.trays.flatMap((tray) => {
					const material = materials.find((m) => m === tray.material.toUpperCase());
					if (!material) return [];
					return [
						{
							...blank,
							material,
							label: `${material} ${tray.color ? `#${tray.color}` : ""}`.trim(),
							slot: `${rows[i].name} · ${tray.slot}`.slice(0, 100),
							grams: 0,
						},
					];
				}),
	);
	return (
		<section className={styles.lab} data-shop-inventory="">
			<div className={styles.row}>
				<h2>
					{de ? "Filament" : "Filament"} · {spools.length}
				</h2>
				{write && (
					<button
						type="button"
						onClick={() => {
							setEdit(blank);
							setRemove("");
						}}
					>
						{de ? "Spule hinzufügen" : "Add spool"}
					</button>
				)}
			</div>
			{!spools.length && (
				<p>
					{de ? "Restmenge und Kosten pro Spule verfolgen." : "Track remaining grams and estimate material costs."}
				</p>
			)}
			{spools.map((s) => (
				<div key={s.id} className={styles.spool}>
					<span>
						<strong>{s.label}</strong>
						<small>
							{s.material} · {s.grams} g {s.slot && ` · ${s.slot}`}
						</small>
					</span>
					{write && (
						<button
							type="button"
							onClick={() => {
								setEdit(s);
								setRemove("");
							}}
						>
							{de ? "Bearbeiten" : "Edit"}
						</button>
					)}
				</div>
			))}
			{write && trays.length > 0 && (
				<details>
					<summary>{de ? "Letzte AMS-Meldung" : "Last reported AMS slots"}</summary>
					{trays.map((tray) => (
						<button key={tray.slot} type="button" onClick={() => setEdit(tray)}>
							{tray.slot} · {tray.label}
						</button>
					))}
				</details>
			)}
			{write && edit && (
				<form
					key={`${edit.id}:${edit.slot}`}
					onSubmit={async (event) => {
						event.preventDefault();
						const data = new FormData(event.currentTarget);
						const label = String(data.get("label")).trim();
						if (!label) return;
						const result = await action.run((ctx) =>
							write.putSpool(
								{
									id: edit.id || crypto.randomUUID(),
									material: data.get("material") as Material,
									label,
									grams: Number(data.get("grams")),
									price: Math.round(Number(data.get("price")) * 100),
									slot: String(data.get("slot")).trim(),
								},
								ctx,
							),
						);
						if (result.kind === "done") setEdit(undefined);
					}}
				>
					<label>
						{de ? "Name / Farbe" : "Name / colour"}
						<input name="label" required maxLength={80} defaultValue={edit.label} />
					</label>
					<label>
						Material
						<select name="material" defaultValue={edit.material}>
							{materials.map((m) => (
								<option key={m}>{m}</option>
							))}
						</select>
					</label>
					<label>
						{de ? "Restmenge (g)" : "Remaining (g)"}
						<input name="grams" type="number" min={0} max={20000} required defaultValue={edit.grams} />
					</label>
					<label>
						{de ? "Preis pro kg (£)" : "Price per kg (£)"}
						<input name="price" type="number" min={0} max={1000} step="0.01" defaultValue={edit.price / 100} />
					</label>
					<label>
						{de ? "Fach / Lagerort" : "Slot / location"}
						<input name="slot" maxLength={100} defaultValue={edit.slot} />
					</label>
					<div className={styles.actions}>
						<button type="submit" className={styles.primary} disabled={action.pending}>
							{de ? "Speichern" : "Save spool"}
						</button>
						<button type="button" onClick={() => setEdit(undefined)}>
							{de ? "Abbrechen" : "Cancel"}
						</button>
						{edit.id && (
							<button
								type="button"
								disabled={action.pending}
								onClick={async () => {
									if (remove !== edit.id) {
										setRemove(edit.id);
										return;
									}
									const result = await action.run((ctx) => write.removeSpool({ id: edit.id }, ctx));
									if (result.kind === "done") setEdit(undefined);
								}}
							>
								{remove === edit.id
									? de
										? "Löschen bestätigen"
										: "Confirm removal"
									: de
										? "Löschen"
										: "Remove"}
							</button>
						)}
					</div>
				</form>
			)}
			<ErrorLine text={action.error} />
		</section>
	);
}
