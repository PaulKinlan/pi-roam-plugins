// The library: every model, image and script of the modelling workspace, from the workshop's scan. Models open in the
// 3D viewer, images as pictures; a search narrows the list. Nothing here writes to the workspace.

import { Button, Text } from "@earendil-works/elanor-react";
import { PI_WORKSPACE, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ErrorLine, RefreshIcon, useAction, useMessages, useThing, useThings } from "@earendil-works/pi-roam/v1/web";
import { type ComponentProps, useMemo, useState } from "react";
import { type WorkshopId, WorkshopKind, type WorkspaceFile } from "./contract.ts";
import { type FilesHold, fullPath, useFileBytes, useFiles, useImageUrl } from "./file-access.tsx";
import { bytes, day } from "./format.ts";
import { messages } from "./messages.ts";
import { type ModelInfo, ModelView } from "./model-view.tsx";
import { RenderThumb } from "./render-thumb.tsx";
import styles from "./shop.module.css";

/** What the library shows: one of its three lists. */
type Shelf = "models" | "images" | "scripts";

/** What is open over the library: a model in 3D, or an image as a picture. */
type Preview = {
	readonly shelf: "model" | "image" | "script";
	readonly path: string;
	readonly name: string;
};

/** The library section: the workshop's scan, a search, and the preview of a model or an image. */
export function LibrarySection({ workspace }: { readonly workspace: WorkspaceId }) {
	const { t } = useMessages(messages);
	const list = useThings(PI_WORKSPACE, { kind: WorkshopKind });
	const row = list.kind === "ready" ? list.rows[0] : undefined;
	if (row === undefined) {
		return (
			<section className={styles.section} data-shop-library="">
				<h2 className={styles.homeTitle}>{t("library")}</h2>
				<Text className={styles.hint}>{list.kind === "failed" ? list.error : t("libraryLoading")}</Text>
			</section>
		);
	}
	return <LibraryHold workspace={workspace} thing={row.thing as unknown as WorkshopId} />;
}

/** The library, once the workshop thing is known: its scan held live, and Rescan for those who may write. */
function LibraryHold({ workspace, thing }: { readonly workspace: WorkspaceId; readonly thing: WorkshopId }) {
	const { t } = useMessages(messages);
	const hold = useThing(WorkshopKind, PI_WORKSPACE, thing, ["doc"]);
	const files = useFiles(workspace);
	const action = useAction(hold.kind === "ready" ? hold.held : undefined);
	const [shelf, setShelf] = useState<Shelf>("models");
	const [sort, setSort] = useState("recent");
	const [query, setQuery] = useState("");
	const [preview, setPreview] = useState<Preview | undefined>(undefined);
	const doc = hold.kind === "ready" ? hold.held.data.doc : undefined;
	const write = hold.kind === "ready" ? hold.held.can.write : undefined;

	const matching = useMemo(() => {
		const q = query.trim().toLowerCase();
		const terms = q.split(/\s+/);
		const keep = (file: WorkspaceFile): boolean => terms.every((term) => file.path.toLowerCase().includes(term));
		const scan = doc?.scan;
		return {
			models: (scan?.models ?? []).filter(keep),
			images: (scan?.images ?? []).filter(keep),
			scripts: (scan?.scripts ?? []).filter(keep),
		};
	}, [doc, query]);

	const scan = () => {
		if (write !== undefined) void action.run((ctx) => write.scan(ctx));
	};
	const root = doc?.root ?? "";
	const open = (nextShelf: "model" | "image" | "script", file: WorkspaceFile) => {
		setPreview({ shelf: nextShelf, path: fullPath(root, file.path), name: file.name });
	};
	const shown = useMemo(() => {
		const groups = new Map<string, WorkspaceFile[]>();
		for (const file of matching[shelf]) {
			const key = shelf === "models" ? file.path.replace(/\.[^.]+$/, "") : file.path;
			const group = groups.get(key) ?? [];
			group.push(file);
			groups.set(key, group);
		}
		return Array.from(groups, ([key, files]) => ({
			key,
			files,
			primary: files.find((file) => /\.3mf$/i.test(file.name)) ?? files[0],
			size: files.reduce((n, f) => n + f.sizeBytes, 0),
			modified: Math.max(...files.map((f) => f.modifiedAt)),
		})).sort(
			(a, b) =>
				(sort === "recent" ? b.modified - a.modified : sort === "size" ? b.size - a.size : 0) ||
				a.primary.name.localeCompare(b.primary.name, undefined, { numeric: true }),
		);
	}, [matching, shelf, sort]);
	const pictures = useMemo(() => new Map(doc?.scan.images.map((file) => [file.path, file])), [doc]);
	const sortLabel = sort === "recent" ? t("sortRecent") : sort === "size" ? t("sortSize") : t("sortName");

	return (
		<section className={styles.section} data-shop-library="">
			<div className={styles.sectionHead}>
				<div className={styles.sectionTitles}>
					<h2 className={styles.homeTitle}>{t("library")}</h2>
					{(!doc || doc.error) && <Text className={styles.hint}>{doc?.error || t("libraryLoading")}</Text>}
				</div>
				<div className={styles.sectionActions}>
					{write !== undefined && (
						<Button
							density="compact"
							hierarchy="secondary"
							iconStart={<RefreshIcon />}
							pending={action.pending}
							data-shop-rescan=""
							onClick={scan}
						>
							{action.pending ? t("scanning") : t("rescan")}
						</Button>
					)}
				</div>
			</div>
			<div className={styles.libraryBar}>
				<div className={styles.shelfTabs} role="tablist" aria-label={t("library")}>
					{(["models", "images", "scripts"] as const).map((name) => {
						const active = shelf === name;
						return (
							<button
								key={name}
								type="button"
								role="tab"
								aria-selected={active}
								data-shop-shelf={name}
								onClick={() => setShelf(name)}
							>{`${t(`shelf_${name}`)} · ${matching[name].length}`}</button>
						);
					})}
				</div>
				<select
					className={styles.labSort}
					aria-label={t("sortFiles")}
					value={sort}
					onChange={(event) => setSort(event.currentTarget.value)}
				>
					<option value="recent">{t("sortRecent")}</option>
					<option value="name">{t("sortName")}</option>
					<option value="size">{t("sortSize")}</option>
				</select>
				<output className={styles.sortAnnouncement}>
					{sortLabel} · {shown.length}
				</output>
				<input
					className={styles.librarySearch}
					aria-label={t("librarySearch")}
					placeholder={t("librarySearch")}
					value={query}
					onChange={(event) => setQuery(event.currentTarget.value)}
				/>
			</div>
			{hold.kind === "failed" && <ErrorLine text={hold.error} />}
			{shown.length === 0 ? (
				<Text className={styles.hint}>{t("libraryEmpty")}</Text>
			) : (
				<ul className={styles.cards} data-shop-shelf-list={shelf}>
					{shown.map(({ key, files: variants, primary: file, modified, size }) => {
						const thumb =
							shelf === "images"
								? file
								: shelf === "models" && key.startsWith("exports/")
									? pictures.get(`renders/${key.slice(8)}_views.png`)
									: undefined;
						const kind = shelf === "models" ? "model" : shelf === "images" ? "image" : "script";
						const folder = file.path.slice(0, -file.name.length).replace(/\/$/, "");
						return (
							<li key={key} className={styles.assetRow}>
								<button
									type="button"
									className={styles.assetMain}
									data-shop-file={file.path}
									onClick={() => open(kind, file)}
									title={file.path}
								>
									{shelf !== "scripts" && (
										<RenderThumb
											files={files}
											path={thumb ? fullPath(root, thumb.path) : undefined}
											sheet={kind === "model"}
										/>
									)}
									<span className={styles.labCaption}>
										<span className={styles.rowName}>{file.name}</span>
										<span className={styles.labDetail}>{folder}</span>
									</span>
								</button>
								<div className={styles.assetFormats}>
									{variants.map((variant) => (
										<button
											type="button"
											key={variant.path}
											data-shop-file={variant === file ? undefined : variant.path}
											title={`${variant.name} · ${bytes(variant.sizeBytes)}`}
											aria-label={`${variant.name} · ${bytes(variant.sizeBytes)}`}
											onClick={() => open(kind, variant)}
										>
											{variant.name.split(".").pop()?.toUpperCase()}
										</button>
									))}
								</div>
								<span className={styles.assetSize}>{bytes(size)}</span>
								<time className={styles.assetDate}>{day(modified)}</time>
							</li>
						);
					})}
				</ul>
			)}
			{preview !== undefined && (
				<PreviewModal preview={preview} files={files} onClose={() => setPreview(undefined)} />
			)}
			<ErrorLine text={action.error} />
		</section>
	);
}

/** What is open over the library: a model in the 3D viewer with its size and fit, or an image as a picture. */
function PreviewModal(props: { readonly preview: Preview; readonly files: FilesHold; readonly onClose: () => void }) {
	const { preview, files, onClose } = props;
	const { t } = useMessages(messages);
	const [info, setInfo] = useState<ModelInfo | undefined>(undefined);
	const text = preview.shelf !== "image" && !preview.name.toLowerCase().endsWith(".blend") ? preview.path : undefined;
	const raw = preview.shelf === "image" ? preview.path : undefined;
	const bytesOf = useFileBytes(files, text);
	const picture = useImageUrl(files, raw);
	return (
		<div className={styles.modalWrap}>
			<button type="button" className={styles.modalBackdrop} aria-label={t("close")} onClick={onClose} />
			<div className={styles.modal} role="dialog" aria-label={preview.name} data-shop-preview={preview.shelf}>
				<header className={styles.modalHead}>
					<h3 className={styles.modalTitle}>{preview.name}</h3>
					<Button density="compact" hierarchy="tertiary" data-shop-preview-close="" onClick={onClose}>
						{t("close")}
					</Button>
				</header>
				{preview.shelf === "script" ? (
					text === undefined ? (
						<Text>{t("showSource")}</Text>
					) : bytesOf.kind === "ready" ? (
						<pre className={styles.sourcePreview} data-shop-source="">
							{new TextDecoder().decode(bytesOf.value.slice(0, 500000))}
							{bytesOf.value.byteLength > 500000 ? "\n…" : ""}
						</pre>
					) : bytesOf.kind === "failed" ? (
						<ErrorLine text={bytesOf.message} />
					) : (
						<Text>{t("libraryLoading")}</Text>
					)
				) : preview.shelf === "model" ? (
					<>
						{bytesOf.kind === "ready" ? (
							<ModelView bytes={bytesOf.value} name={preview.name} onInfo={setInfo} />
						) : bytesOf.kind === "failed" ? (
							<ErrorLine text={bytesOf.message} />
						) : (
							<Text className={styles.hint}>{t("libraryLoading")}</Text>
						)}
						{info !== undefined && (
							<div className={styles.modelInfo} data-shop-model-info="">
								<span>{t("modelSize", info.size.map((n) => n.toFixed(1)).join(" × "))}</span>
								<span>{t("modelTriangles", info.triangles)}</span>
								<span className={info.fitsDual ? styles.fitOk : styles.fitBad}>
									{info.fitsDual
										? t("modelFitsDual")
										: info.fitsSingle
											? t("modelFitsSingle")
											: t("modelTooBig")}
								</span>
								{info.parts.length > 1 && <span>{t("modelBodies", info.parts.length)}</span>}
							</div>
						)}
					</>
				) : picture.kind === "ready" ? (
					<img className={styles.previewPicture} src={picture.value} alt={preview.name} data-shop-picture="" />
				) : picture.kind === "failed" ? (
					<ErrorLine text={picture.message} />
				) : (
					<Text className={styles.hint}>{t("libraryLoading")}</Text>
				)}
			</div>
		</div>
	);
}

/** Re-exported for the project view: a model in 3D from the files of This device, with the editor's controls passed
 * through to the viewer. */
export function FileModel(
	props: {
		readonly files: FilesHold;
		readonly path: string;
		readonly name: string;
		readonly onInfo: (info: ModelInfo) => void;
	} & Pick<ComponentProps<typeof ModelView>, "preset" | "reset" | "hiddenParts" | "options" | "slice" | "className">,
) {
	const loaded = useFileBytes(props.files, props.path);
	if (loaded.kind === "ready") {
		return (
			<ModelView
				bytes={loaded.value}
				name={props.name}
				onInfo={props.onInfo}
				preset={props.preset}
				reset={props.reset}
				hiddenParts={props.hiddenParts}
				options={props.options}
				slice={props.slice}
				className={props.className}
			/>
		);
	}
	if (loaded.kind === "failed") return <ErrorLine text={loaded.message} />;
	return <Text className={styles.hint}>…</Text>;
}
