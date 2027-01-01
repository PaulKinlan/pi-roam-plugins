import { PI_WORKSPACE, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	LayersIcon,
	useAction,
	useLinks,
	useMakeIn,
	useMessages,
	useThing,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import { useRef, useState } from "react";
import { ProjectKind, type WorkshopId, WorkshopKind } from "./contract.ts";
import { fullPath, useFiles } from "./file-access.tsx";
import { bytes } from "./format.ts";
import type { Listing } from "./lab-contract.ts";
import { messages } from "./messages.ts";
import { useWorkshopRoot } from "./project-view.tsx";
import styles from "./shop.module.css";
import { parseModelBuffer } from "./viewer/parsers.js";

/** Links are provenance, not arbitrary download targets. Only upload the file the person selects. */
function publicLink(value: string) {
	try {
		const url = new URL(value);
		if (url.protocol !== "https:" || url.username || url.password) return;
		return url.href;
	} catch {
		return;
	}
}
export function ImportModel({ workspace }: { workspace: WorkspaceId }) {
	const { t, locale } = useMessages(messages);
	const de = locale?.startsWith("de");
	const list = useThings(PI_WORKSPACE, { kind: WorkshopKind });
	const workshop = useThing(
		WorkshopKind,
		PI_WORKSPACE,
		list.kind === "ready" ? (list.rows[0]?.thing as WorkshopId | undefined) : undefined,
		[],
	);
	const market = workshop.kind === "ready" ? workshop.held.can.write : undefined;
	const [listing, setListing] = useState<Listing>();
	const [remote, setRemote] = useState<Listing["files"][number]>();
	const files = useFiles(workspace),
		root = useWorkshopRoot(),
		make = useMakeIn(),
		action = useAction(),
		links = useLinks();
	const [file, setFile] = useState<File>();
	const [source, setSource] = useState("");
	const [credit, setCredit] = useState("");
	const [error, setError] = useState<string>();
	const [over, setOver] = useState(false);

	const link = publicLink(source);
	const search = useAction();
	const version = useRef(0);
	const lookup = async (url: string) => {
		if (!market || action.pending) return;
		setError(undefined);
		setRemote(undefined);
		setListing(undefined);
		const request = ++version.current;
		const result = await search.overlap((ctx) => market.listing({ url }, ctx));
		if (request !== version.current) return;
		if (result.kind === "done") {
			const data = result.value;
			setListing(data);
			setCredit((existing) => existing || [data.creator, data.license].filter(Boolean).join(" · ").slice(0, 400));
		} else if (result.kind === "failed") setError(result.error);
	};
	const changeSource = (next: string) => {
		version.current++;
		if (listing) setCredit("");
		setSource(next);
		setListing(undefined);
		setRemote(undefined);
		setError(undefined);
	};
	const choose = (items: FileList) => {
		setRemote(undefined);
		if (!items.length) return;
		const item = items[0];
		setFile(undefined);
		if (
			items.length !== 1 ||
			!/\.(stl|obj|3mf)$/i.test(item.name) ||
			/\.gcode\.3mf$/i.test(item.name) ||
			!item.size ||
			item.size > 32 * 1024 * 1024
		) {
			setError(t("importInvalid"));
			return;
		}
		setFile(item);
		setError(undefined);
	};
	const create = async () => {
		version.current++;
		const selected = remote ?? file;
		if (action.pending || !selected || (source.trim() && !link)) return;
		const name =
			((remote && listing?.title) || selected.name)
				.replace(/\.[^.]+$/, "")
				.replace(/[_-]+/g, " ")
				.trim()
				.slice(0, 80) || "Model";
		const slug =
			name
				.toLowerCase()
				.replace(/[^a-z0-9]+/g, "-")
				.slice(0, 48) || "model";
		const id = `${slug}-${crypto.randomUUID().slice(0, 12)}`;
		const folder = `projects/${id}`;

		const filename = `${id}.${selected.name.split(".").pop()?.toLowerCase()}`;
		setError(undefined);
		const result = await action.run(async (ctx) => {
			let projectFolder = folder;
			if (remote && market) {
				const imported = await market.importMarket({ url: remote.url, filename: remote.name }, ctx);
				projectFolder = imported.folder;
			} else {
				if (!file || !root || files.kind !== "ready") throw new Error(t("importInvalid"));
				const original = fullPath(root, `${folder}/original`);
				const model = await parseModelBuffer(await file.arrayBuffer(), filename);
				if (!model.triangleCount) throw new Error(t("importInvalid"));
				await files.held.plain.makeFolder({ path: original }, ctx);
				const { url } = await files.held.plain.upload({ folder: original, name: filename }, ctx);
				const sent = await fetch(url, { method: "PUT", body: file, signal: ctx.abortSignal });
				if (sent.status !== 200) throw new Error(`${t("importFailed")} (${sent.status})`);
			}
			return await make(
				workspace,
				ProjectKind,
				{
					name,
					input: {
						folder: projectFolder,
						notes: [selected.name, link, credit.trim()].filter(Boolean).join("\n"),
						tags: "import",
						status: "designing",
					},
				},
				ctx,
			);
		});
		if (result.kind === "done") links.open({ kind: "thing", workspace, thing: result.value.thing });
		else if (result.kind === "failed") setError(result.error);
	};
	return (
		<details
			className={styles.importZone}
			data-shop-import=""
			data-over={over}
			onDragOver={(event) => {
				event.preventDefault();
				event.dataTransfer.dropEffect = "copy";
				setOver(true);
			}}
			onDragLeave={() => setOver(false)}
			onDrop={(event) => {
				event.preventDefault();
				setOver(false);
				if (action.pending) return;
				event.currentTarget.open = true;
				const data = event.dataTransfer;
				if (data.files.length) {
					choose(data.files);
					return;
				}
				const value =
					data
						.getData("text/uri-list")
						.split(/\r?\n/)
						.find((line) => line && !line.startsWith("#")) || data.getData("text/plain");
				if (!publicLink(value) || value.length > 2000) {
					setError(t("importLinkError"));
					return;
				}
				changeSource(value);
				if (market) void lookup(value);
			}}
		>
			<summary>
				<LayersIcon />
				{t("importTitle")}
			</summary>
			<form
				onSubmit={(event) => {
					event.preventDefault();
					void create();
				}}
			>
				<p className={styles.hint}>{t("importHelp")}</p>
				<label>
					{t("importSource")}
					<input
						type="url"
						placeholder="https://makerworld.com/…"
						value={source}
						maxLength={2000}
						disabled={action.pending}
						onChange={(event) => {
							changeSource(event.target.value);
							setError(undefined);
						}}
					/>
				</label>
				{link && (
					<a href={link} target="_blank" rel="noopener noreferrer">
						{t("importVisit")}
					</a>
				)}
				{link && market && (
					<button
						className={styles.labSort}
						type="button"
						disabled={action.pending || search.pending}
						data-shop-lookup=""
						onClick={() => void lookup(link)}
					>
						{search.pending ? "…" : de ? "Öffentliche Dateien suchen" : "Find public files"}
					</button>
				)}
				{listing && (
					<div className={styles.intake} data-shop-listing="">
						<strong>{listing.title}</strong>
						<p className={styles.hint}>{listing.note}</p>
						{listing.files.map((item) => (
							<button
								key={item.url}
								type="button"
								disabled={action.pending}
								aria-pressed={remote?.url === item.url}
								className={styles.labSort}
								onClick={() => {
									setFile(undefined);
									setRemote(item);
								}}
							>
								{remote?.url === item.url ? (de ? "Ausgewählt: " : "Selected: ") : ""}
								{item.name}
							</button>
						))}
					</div>
				)}
				<label>
					{t("importCredit")}
					<input
						value={credit}
						maxLength={400}
						disabled={action.pending}
						onChange={(event) => setCredit(event.target.value)}
					/>
				</label>
				<label className={styles.pickModel}>
					{file ? `${file.name} · ${bytes(file.size)}` : t("importPick")}
					<input
						aria-label={t("importPick")}
						type="file"
						accept=".stl,.3mf,.obj"
						disabled={action.pending}
						onChange={(event) => {
							if (event.target.files) choose(event.target.files);
							event.target.value = "";
						}}
					/>
				</label>
				<ErrorLine text={error ?? (source.trim() && !link ? t("importLinkError") : undefined)} />
				<button
					type="submit"
					className={styles.actionButton}
					data-kind="primary"
					disabled={
						(!remote && (!file || !root || files.kind !== "ready")) ||
						action.pending ||
						(!!source.trim() && !link)
					}
				>
					{action.pending ? t("importing") : t("importCreate")}
				</button>
			</form>
		</details>
	);
}
