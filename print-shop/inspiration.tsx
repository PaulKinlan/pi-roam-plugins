// Inspiration images for a prompt: picked in the composer (a file input), uploaded to the modelling workspace's
// `inspiration/` folder through the files plugin's upload address, shown as thumbnails, and named in the prompt's text
// so the agent looks at them.

import { ImageIcon, useAction } from "@earendil-works/pi-roam/v1/web";
import { type ChangeEvent, useState } from "react";
import { type FilesHold, fullPath, useImageUrl } from "./file-access.tsx";
import styles from "./shop.module.css";

/** One inspiration image uploaded: its path under the modelling workspace and its file's name. */
export type Inspiration = { readonly path: string; readonly name: string };

/** Counts the uploads of this page: one in every new name, so two of one name never collide. */
let uploads = 0;

/** Lets a prompt carry images: pick files, they upload at once, and the prompt's text names them. */
export function useInspiration(files: FilesHold, root: string | undefined) {
	const action = useAction();
	const [items, setItems] = useState<readonly Inspiration[]>([]);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | undefined>(undefined);
	const attach = (picked: FileList | readonly File[]) => {
		const list = Array.from(picked);
		if (list.length === 0) return;
		if (files.kind !== "ready" || root === undefined) {
			setError("Images can't be uploaded here yet.");
			return;
		}
		const folder = fullPath(root, "inspiration");
		setBusy(true);
		setError(undefined);
		void (async () => {
			for (const file of list) {
				const safe = file.name.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(-80) || "image.png";
				uploads += 1;
				const name = `${Date.now().toString(36)}-${uploads}-${safe}`;
				const rel = `inspiration/${name}`;
				const result = await action.overlap(async (ctx) => {
					const { url } = await files.held.plain.upload({ folder, name }, ctx);
					const response = await fetch(url, { method: "PUT", body: file });
					if (response.status !== 200) throw new Error(`the upload answered ${response.status}`);
					return rel;
				});
				if (result.kind === "done") setItems((current) => [...current, { path: result.value, name: file.name }]);
				else if (result.kind === "failed") setError(result.error);
			}
			setBusy(false);
		})();
	};
	const remove = (path: string) => setItems((current) => current.filter((item) => item.path !== path));
	const clear = () => setItems([]);
	/** The lines a prompt carries for the images picked: their full paths on This device, for the agent to look at. */
	const note = (): string =>
		items.length === 0 || root === undefined
			? ""
			: `\n\nInspiration images (look at them before designing):\n${items.map((item) => `- ${fullPath(root, item.path)}`).join("\n")}`;
	return { items, busy, error, attach, remove, clear, note };
}

/** What a composer's image controls take. */
export type InspirationState = ReturnType<typeof useInspiration>;

/** The picked images as thumbnails (a press on × takes one out), and any upload failure. */
export function InspirationStrip({
	files,
	root,
	inspiration,
}: {
	readonly files: FilesHold;
	readonly root: string | undefined;
	readonly inspiration: InspirationState;
}) {
	const { items, error, remove } = inspiration;
	return (
		<>
			{items.length > 0 && (
				<div className={styles.inspirationRow} data-shop-inspiration="">
					{items.map((item) => (
						<Thumb
							key={item.path}
							files={files}
							path={root === undefined ? undefined : fullPath(root, item.path)}
							name={item.name}
							onRemove={() => remove(item.path)}
						/>
					))}
				</div>
			)}
			{error !== undefined && (
				<span className={styles.inspirationError} data-shop-inspiration-error="">
					{error}
				</span>
			)}
		</>
	);
}

/** One picked image: its picture once it lands, its name meanwhile (or if it can't be shown); × takes it out. */
function Thumb({
	files,
	path,
	name,
	onRemove,
}: {
	readonly files: FilesHold;
	readonly path: string | undefined;
	readonly name: string;
	readonly onRemove: () => void;
}) {
	const picture = useImageUrl(files, path);
	return (
		<span className={styles.inspirationThumb} data-shop-inspiration-item={name}>
			{picture.kind === "ready" ? (
				<img src={picture.value} alt={name} />
			) : (
				<span className={styles.inspirationName}>{name}</span>
			)}
			<button type="button" className={styles.inspirationRemove} aria-label={`Remove ${name}`} onClick={onRemove}>
				×
			</button>
		</span>
	);
}

/** The composer's image picker: a press opens the device's file picker for images; the chosen ones upload at once. */
export function AttachImage({
	inspiration,
	label,
	onPage,
}: {
	readonly inspiration: InspirationState;
	readonly label: string;
	/** The button stands on the page's own surface (the home's prompt box) rather than on a dark stage. */
	readonly onPage?: boolean;
}) {
	const picked = (event: ChangeEvent<HTMLInputElement>) => {
		const chosen = event.currentTarget.files;
		if (chosen !== null) inspiration.attach(chosen);
		event.currentTarget.value = "";
	};
	return (
		<label className={onPage === true ? styles.attachButtonPage : styles.attachButton} title={label}>
			<input
				type="file"
				accept="image/*"
				multiple
				className={styles.attachInput}
				aria-label={label}
				onChange={picked}
			/>
			<ImageIcon />
			{label}
		</label>
	);
}
