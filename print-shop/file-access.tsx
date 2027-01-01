// Files of This device shown in the print shop's views: the files plugin's `Files { workspace, machine }` data, held
// while the component shows, and the hooks that fetch a file's bytes or picture through its signed download address.

import { type Context, PI_WORKSPACE, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { Files } from "@earendil-works/pi-roam/v1/files";
import { type Hold, useAction, useHeld, useThings } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useRef, useState } from "react";

/** A `Files` hold reading no state member: the part calls methods only. */
export type FilesHold = Hold<typeof Files, readonly []>;

/** What a file load is: loading, failed (its words), or ready with its value. */
export type Loaded<T> =
	| { readonly kind: "loading" }
	| { readonly kind: "failed"; readonly message: string }
	| { readonly kind: "ready"; readonly value: T };

/** This device's machine id (the "This device" thing's id); undefined while loading or when there is none. */
export function useThisMachine(): MachineId | undefined {
	const list = useThings(PI_WORKSPACE, { kind: ThisDevice });
	return list.kind === "ready" ? (list.rows[0]?.thing as unknown as MachineId | undefined) : undefined;
}

/** `Files` of This device from `workspace`, held while the component shows (reading no state member). */
export function useFiles(workspace: WorkspaceId): FilesHold {
	const machine = useThisMachine();
	return useHeld(Files, machine === undefined ? undefined : { workspace, machine }, []);
}

/** A file's signed download address, fetched: `path` is the full path on This device. */
async function fetchBlob(files: FilesHold | undefined, path: string, ctx: Context): Promise<Blob> {
	if (files === undefined || files.kind !== "ready") throw new Error("files are not ready");
	const { url } = await files.held.plain.download({ path, lasts: "hour" }, ctx);
	const response = await fetch(url, { signal: ctx.abortSignal });
	if (!response.ok) throw new Error(`the download answered ${response.status}`);
	return await response.blob();
}

/** File `path`'s bytes as an ArrayBuffer (for the 3D viewer). */
export function useFileBytes(files: FilesHold | undefined, path: string | undefined): Loaded<ArrayBuffer> {
	const ask = useEffectEvent(useAction().overlap);
	const filesNow = useRef(files);
	filesNow.current = files;
	const ready = files !== undefined && files.kind === "ready";
	const [state, setState] = useState<{ path: string; value: Loaded<ArrayBuffer> }>();
	useEffect(() => {
		if (path === undefined || !ready) return;
		let cancelled = false;
		setState({ path, value: { kind: "loading" } });
		void ask(async (ctx) => await (await fetchBlob(filesNow.current, path, ctx)).arrayBuffer()).then((result) => {
			if (cancelled) return;
			if (result.kind === "done") setState({ path, value: { kind: "ready", value: result.value } });
			else if (result.kind === "failed") setState({ path, value: { kind: "failed", message: result.error } });
		});
		return () => {
			cancelled = true;
		};
	}, [ready, path]);
	if (path === undefined) return { kind: "loading" };
	const current = state !== undefined && state.path === path ? state.value : undefined;
	return current ?? { kind: "loading" };
}

/** File `path`'s picture as a blob URL (released when the file changes or the component leaves). */
export function useImageUrl(files: FilesHold | undefined, path: string | undefined): Loaded<string> {
	const ask = useEffectEvent(useAction().overlap);
	const filesNow = useRef(files);
	filesNow.current = files;
	const ready = files !== undefined && files.kind === "ready";
	const [state, setState] = useState<{ path: string; value: Loaded<string> }>();
	useEffect(() => {
		if (path === undefined || !ready) return;
		let cancelled = false;
		let made: string | undefined;
		setState({ path, value: { kind: "loading" } });
		void ask(async (ctx) => URL.createObjectURL(await fetchBlob(filesNow.current, path, ctx))).then((result) => {
			if (result.kind !== "done") {
				if (!cancelled && result.kind === "failed") {
					setState({ path, value: { kind: "failed", message: result.error } });
				}
				return;
			}
			if (cancelled) {
				URL.revokeObjectURL(result.value);
				return;
			}
			made = result.value;
			setState({ path, value: { kind: "ready", value: result.value } });
		});
		return () => {
			cancelled = true;
			if (made !== undefined) URL.revokeObjectURL(made);
		};
	}, [ready, path]);
	if (path === undefined) return { kind: "loading" };
	const current = state !== undefined && state.path === path ? state.value : undefined;
	return current ?? { kind: "loading" };
}

/** Joins the modelling workspace `root` and a file's path relative to it: the full path on This device. */
export function fullPath(root: string, relative: string): string {
	const base = root.endsWith("/") ? root.slice(0, -1) : root;
	const rest = relative.replace(/^\/+/, "");
	return `${base}/${rest}`;
}
