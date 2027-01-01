import { mayMake } from "@earendil-works/pi-roam/v1";
import { ErrorLine, useAction, useLinks, useMakeIn, useMessages, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import { JobKind, type ShopFile } from "./contract.ts";
import { fullPath, useFiles } from "./file-access.tsx";
import { useWorkshopStock } from "./inventory.tsx";
import styles from "./lab.module.css";
import { type Goal, goals, materials, type SliceResult } from "./lab-contract.ts";
import { messages } from "./messages.ts";
import type { ProjectProps } from "./project-view.tsx";

export function Prepare({
	held,
	workspace,
	model,
	root,
	select,
}: {
	held: ProjectProps["held"];
	workspace: ProjectProps["workspace"];
	model: ShopFile;
	root?: string;
	select: (path: string) => void;
}) {
	const { locale } = useMessages(messages);
	const de = locale?.startsWith("de");
	const words = (en: string, ger: string) => (de ? ger : en);
	const labels: Record<Goal, string> = {
		fast: words("Speed", "Tempo"),
		economy: words("Low cost", "Sparsam"),
		strong: words("Strength", "Stabil"),
		fine: words("Finish", "Fein"),
	};
	const stock = useWorkshopStock();
	const spools = stock.kind === "ready" ? stock.held.data.stock.spools : [];
	const files = useFiles(workspace);
	const action = useAction(held);
	const write = held.can.write;
	const make = useMakeIn(),
		links = useLinks();
	const maker = useWorkspace(workspace, ["makes", "info"]);
	const where = maker.kind === "ready" ? maker.held.data.info.workspace : undefined;
	const target = maker.kind === "ready" && mayMake(maker.held.data.makes, JobKind) ? where : undefined;
	const [pick, setPick] = useState("PLA");
	const [goal, setGoal] = useState<Goal>("fast");
	const [progress, setProgress] = useState("");
	const [selected, setSelected] = useState<Goal>();
	const [queued, setQueued] = useState("");
	const spool = spools.find((s) => s.id === pick);
	const material = spool?.material ?? materials.find((m) => m === pick) ?? "PLA";
	const lab = held.data.lab;
	const current = (r: { file: string; modifiedAt: number }) =>
		r.file === model.path && r.modifiedAt === model.modifiedAt;
	const report = lab.reports.find(current);
	const results = lab.slices.filter((r) => current(r) && r.material === material);
	const time = (r: SliceResult) => Math.ceil(r.seconds / 60);
	const cost = (r: SliceResult) => (spool?.price ? `£${((r.milligrams * spool.price) / 100000000).toFixed(2)}` : "—");
	const weight = (r: SliceResult) => `${(r.milligrams / 1000).toFixed(1)} g`;
	const eligible = results.filter(
		(r) => !r.warnings.some((w) => w.startsWith("Bambu Studio:")) && (!spool || spool.grams * 1000 >= r.milligrams),
	);
	const best =
		goal === "fast" || goal === "economy"
			? [...eligible].sort((a, b) => (goal === "fast" ? a.seconds - b.seconds : a.milligrams - b.milligrams))[0]
			: eligible.find((r) => r.goal === goal);
	const choice = results.find((r) => r.goal === selected) ?? best ?? results[0];
	const recommended = choice
		? spools
				.filter((s) => s.material === material && s.grams * 1000 >= choice.milligrams)
				.sort((a, b) => (a.price || Infinity) - (b.price || Infinity) || a.grams - b.grams)[0]
		: undefined;
	const mounted = useRef(true);
	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
		};
	}, []);
	const busy = !!progress || action.pending;
	const compare = async (all: boolean) => {
		if (!write || busy) return;
		setSelected(undefined);
		setQueued("");
		const presets = all ? [goal, ...goals.filter((g) => g !== goal)] : [goal];
		try {
			for (const [i, preset] of presets.entries()) {
				setProgress(`${words("Slicing", "Schneiden")} ${i + 1}/${presets.length} · ${labels[preset]}…`);
				const result = await action.run((ctx) => write.slice({ file: model.path, material, goal: preset }, ctx));
				if (!mounted.current || result.kind !== "done") break;
			}
		} finally {
			setProgress("");
		}
	};
	const inspect = async (repair: boolean) => {
		if (!write || busy) return;
		setProgress(repair ? words("Repairing a copy…", "Repariere Kopie…") : words("Checking mesh…", "Prüfe Netz…"));
		try {
			await action.run((ctx) => write.mesh({ file: model.path, repair }, ctx));
		} finally {
			setProgress("");
		}
	};
	const download = async (r: SliceResult) => {
		if (!root || files.kind !== "ready") return;
		const result = await action.run((ctx) =>
			files.held.plain.download({ path: fullPath(root, r.artifact), lasts: "hour" }, ctx),
		);
		if (result.kind !== "done") return;
		const a = document.createElement("a");
		a.href = result.value.url;
		a.download = r.artifact.split("/").pop() ?? "plate.3mf";
		a.click();
	};
	const queue = async (r: SliceResult) => {
		if (!target || busy) return;
		const result = await action.run((ctx) =>
			make(
				target,
				JobKind,
				{
					name: `${model.name.slice(0, 60)} · ${labels[r.goal]}`,
					input: {
						project: held.data.doc.folder.slice(0, 300),
						plate: 1,
						minutes: time(r),
						material: [material, spool?.label, spool?.slot].filter(Boolean).join(" · ").slice(0, 200),
						notes: [r.profile, r.settings, `${weight(r)} · ${cost(r)}`, r.artifact, ...r.warnings]
							.join("\n")
							.slice(0, 3500),
					},
				},
				ctx,
			),
		);
		if (result.kind === "done") {
			setQueued(r.artifact);
			links.open({ kind: "thing", workspace: target, thing: result.value.thing });
		}
	};
	return (
		<section className={styles.lab} data-shop-prepare="">
			<h2>{words("Prepare to print", "Druck vorbereiten")}</h2>
			<p>{model.name} · H2C · 0.4 mm · Textured PEI</p>
			<h3>{words("Mesh health", "Netzprüfung")}</h3>
			{write && (
				<div className={styles.actions}>
					<button type="button" disabled={busy} onClick={() => void inspect(false)} data-shop-inspect="">
						{words("Inspect mesh", "Netz prüfen")}
					</button>
					<button type="button" disabled={busy} onClick={() => void inspect(true)} data-shop-repair="">
						{words("Repair a copy", "Kopie reparieren")}
					</button>
				</div>
			)}
			<p>
				{words(
					"Repair removes duplicate and degenerate faces and fixes winding where possible. It saves a new single-material STL, not the colours or print settings.",
					"Reparatur entfernt doppelte und entartete Flächen und korrigiert die Ausrichtung, wenn möglich. Neue STL ohne Farben und Druckeinstellungen.",
				)}
			</p>
			{report && (
				<div className={styles.results} data-shop-mesh-report="">
					<strong>
						{report.output ? words("Copy", "Kopie") : words("Source", "Original")} ·{" "}
						{report.watertight ? words("Watertight", "Wasserdicht") : words("Open mesh", "Offenes Netz")} ·{" "}
						{report.bodies} {words(report.bodies === 1 ? "body" : "bodies", "Körper")}
					</strong>
					<p>{report.thin}</p>
					{[...report.changes, ...report.issues].map((item) => (
						<p key={item}>{item}</p>
					))}
					{report.output && (
						<button type="button" onClick={() => select(report.output)}>
							{words("View repaired copy", "Kopie anzeigen")}
						</button>
					)}
				</div>
			)}
			<div className={styles.results}>
				<h3>{words("Bambu Studio · single material", "Bambu Studio · ein Material")}</h3>
				<label>
					Filament
					<select
						disabled={busy}
						value={spool?.id ?? material}
						onChange={(e) => {
							setPick(e.target.value);
							setSelected(undefined);
						}}
					>
						{materials.map((m) => (
							<option key={m} value={m}>
								{words("Generic", "Standard")} {m}
							</option>
						))}
						{spools.map((s) => (
							<option key={s.id} value={s.id}>
								{s.material} · {s.label} · {s.grams} g
							</option>
						))}
					</select>
				</label>
				<p>
					{material === "PLA"
						? words(
								"PLA is a good starting point for indoor models. Avoid heat.",
								"PLA eignet sich für Innenräume. Hitze vermeiden.",
							)
						: material === "PETG"
							? words(
									"PETG suits functional parts exposed to moisture. Dry it before use.",
									"PETG eignet sich für feuchte Umgebungen. Vor Gebrauch trocknen.",
								)
							: words(
									"ABS suits higher temperatures. Use an enclosure and effective exhaust ventilation.",
									"ABS eignet sich für höhere Temperaturen. Mit Einhausung und wirksamer Abluft drucken.",
								)}
				</p>
				<label>
					{words("Optimise for", "Optimieren für")}
					<select
						value={goal}
						disabled={busy}
						onChange={(e) => {
							setGoal(e.target.value as Goal);
							setSelected(undefined);
						}}
					>
						{goals.map((g) => (
							<option key={g} value={g}>
								{labels[g]}
							</option>
						))}
					</select>
				</label>
				<p>
					{words(
						"Uses the file’s orientation, generic filament and automatic tree supports. All parts use one material. Check the toolpath in Studio before printing.",
						"Dateiausrichtung, generisches Filament und automatische Baumstützen. Ein Material für alle Teile. Werkzeugpfad vor dem Druck prüfen.",
					)}
				</p>
				{write && (
					<div className={styles.actions}>
						<button
							type="button"
							disabled={busy}
							data-shop-slice-one=""
							className={styles.primary}
							onClick={() => void compare(false)}
						>
							{words("Slice preset", "Profil slicen")}
						</button>
						<button type="button" disabled={busy} data-shop-compare="" onClick={() => void compare(true)}>
							{words("Compare all four", "Alle vier vergleichen")}
						</button>
					</div>
				)}
				<output>{progress}</output>
				<ErrorLine text={action.error} />
			</div>
			{choice && (
				<div className={styles.results}>
					<p>
						{words(
							"Time and weight are slicer estimates. Support is included. Strength and finish are preset goals, not measurements.",
							"Zeit und Menge sind Schätzungen inklusive Stützen. Festigkeit und Oberfläche sind Ziele, keine Messungen.",
						)}
					</p>
					<div className={styles.comparison} data-shop-results="">
						<table>
							<caption>{words("Select a result", "Ergebnis auswählen")}</caption>
							<thead>
								<tr>
									<th>{words("Preset", "Profil")}</th>
									<th>min</th>
									<th>g</th>
									<th>{words("Support g", "Stützen g")}</th>
									{!!spool?.price && <th>£</th>}
								</tr>
							</thead>
							<tbody>
								{goals
									.map((g) => results.find((r) => r.goal === g))
									.map(
										(r) =>
											r && (
												<tr key={r.goal} data-chosen={choice === r}>
													<th scope="row">
														<button
															type="button"
															aria-pressed={choice === r}
															onClick={() => setSelected(r.goal)}
														>
															{labels[r.goal]}
														</button>
													</th>
													<td>{time(r)}</td>
													<td>{(r.milligrams / 1000).toFixed(1)}</td>
													<td>{r.supportMg < 0 ? "—" : (r.supportMg / 1000).toFixed(1)}</td>
													{!!spool?.price && <td>{cost(r)}</td>}
												</tr>
											),
									)}
							</tbody>
						</table>
					</div>
					{best && results.length > 1 && (
						<strong>
							{words("Suggested", "Empfehlung")}: {labels[best.goal]}
						</strong>
					)}
					<p>{choice.profile}</p>
					<p>{choice.settings}</p>
					{choice.warnings.length > 0 && (
						<strong>{words("Review before printing", "Vor dem Druck prüfen")}</strong>
					)}
					{choice.warnings.map((w) => (
						<p key={w}>{w}</p>
					))}
					{recommended && recommended.id !== spool?.id && (
						<button type="button" disabled={busy} onClick={() => setPick(recommended.id)}>
							{words("Use stocked spool", "Spule aus Vorrat verwenden")}: {recommended.label} ·{" "}
							{recommended.grams} g{" "}
							{recommended.price ? `· £${((recommended.price * choice.milligrams) / 100000000).toFixed(2)}` : ""}
						</button>
					)}
					{spool && (
						<strong>
							{spool.grams * 1000 < choice.milligrams
								? words("Not enough filament on this spool.", "Zu wenig Filament auf der Spule.")
								: `${spool.grams - Math.ceil(choice.milligrams / 1000)} g ${words("left after this print", "nach dem Druck übrig")}`}
						</strong>
					)}
					<div className={styles.actions}>
						<button
							type="button"
							disabled={busy || !root || files.kind !== "ready"}
							onClick={() => void download(choice)}
						>
							{words("Download plate", "Platte laden")}
						</button>
						{target && (
							<button
								type="button"
								disabled={
									busy || queued === choice.artifact || !!(spool && spool.grams * 1000 < choice.milligrams)
								}
								onClick={() => void queue(choice)}
							>
								{words("Add to queue", "Einreihen")}
							</button>
						)}
					</div>
					<p>
						{words("Queue only. Nothing is sent to the printer.", "Nur Warteschlange. Kein automatischer Druck.")}
					</p>
				</div>
			)}
		</section>
	);
}
