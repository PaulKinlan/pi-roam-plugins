// The 3D model viewer: the vendored WebGL2 renderer and parsers of the modelling workspace's own viewer, in a canvas
// that drags to turn and wheels to zoom, with the controls an editor needs: named view presets, edges, X-ray, the build
// plate, part visibility and a Z slice. Nothing loads here: the caller hands the bytes.

import { useEffect, useRef, useState } from "react";
import { compareOrientations } from "./orientation.ts";
import styles from "./shop.module.css";
import { OrbitCamera } from "./viewer/math.js";
import { type Model, parseModelBuffer } from "./viewer/parsers.js";
import { createWebGL2Renderer, type WebGL2Renderer } from "./viewer/renderer-webgl2.js";

/** What a model is, for the panels beside the canvas. */
export type ModelInfo = {
	readonly orientations: ReturnType<typeof compareOrientations>;
	readonly triangles: number;
	readonly size: readonly [number, number, number];
	readonly minZ: number;
	readonly volumeCm3: number;
	readonly fitsDual: boolean;
	readonly fitsSingle: boolean;
	readonly parts: readonly {
		readonly id: number;
		readonly name: string;
		readonly color: readonly number[];
		readonly triangles: number;
	}[];
};

/** The renderer's display options: edges of the bodies, X-ray, and the grid plate under the model. */
export type ModelOptions = {
	readonly edges?: boolean;
	readonly xray?: boolean;
	readonly plate?: boolean;
};

/** What `ModelView` shows: a model as a canvas that turns, or why it could not. */
export function ModelView(props: {
	readonly bytes: ArrayBuffer;
	readonly name: string;
	readonly onInfo?: (info: ModelInfo) => void;
	readonly className?: string;
	/** A named view to turn to: `iso`, `front`, `right`, `top`, `back`, `bottom`; applied when it changes. */
	readonly preset?: string;
	/** A counter: each new value fits the model again and returns to the isometric view. */
	readonly reset?: number;
	/** The parts (by id) drawn hidden. */
	readonly hiddenParts?: readonly number[];
	readonly options?: ModelOptions;
	/** The Z of the slice plane in mm; `null` or left out: no slice. */
	readonly slice?: number | null;
}) {
	const { bytes, name, onInfo, className, preset, reset, hiddenParts, options, slice } = props;
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const [error, setError] = useState<string | undefined>(undefined);
	const [loading, setLoading] = useState(true);
	const [ready, setReady] = useState(0);
	const redraw = useRef<() => void>(() => {});
	const apiRef = useRef<{ camera: OrbitCamera; renderer: WebGL2Renderer; bounds: Model["bounds"] } | undefined>(
		undefined,
	);
	// The callback of the latest render, read when a model parsed without restarting the viewer.
	const infoRef = useRef(onInfo);
	useEffect(() => {
		infoRef.current = onInfo;
	}, [onInfo]);

	useEffect(() => {
		const canvas = canvasRef.current;
		if (canvas === null) return;
		let renderer: WebGL2Renderer | null = null;
		try {
			renderer = createWebGL2Renderer(canvas);
		} catch {
			renderer = null;
		}
		if (renderer === null) {
			setError("3D preview needs WebGL2, which this window does not have.");
			setLoading(false);
			return;
		}
		const shown: WebGL2Renderer = renderer;
		const camera = new OrbitCamera();
		let frame = 0;
		let last = performance.now();
		let cancelled = false;
		let dragging = false;
		let lastX = 0;
		let lastY = 0;
		setError(undefined);
		setLoading(true);
		setReady(0);
		apiRef.current = undefined;

		// Render only on changes, continuing while the orbit camera eases to its target.
		const invalidate = () => {
			if (!cancelled && !frame && apiRef.current) frame = requestAnimationFrame(tick);
		};
		const tick = (now: number) => {
			frame = 0;
			const moving = camera.update(Math.min(0.1, (now - last) / 1000));
			last = now;
			const w = canvas.clientWidth,
				h = canvas.clientHeight;
			if (!w || !h) return;
			if (canvas.width !== w || canvas.height !== h) shown.resize(w, h);
			shown.render(camera);
			if (moving) invalidate();
		};
		redraw.current = invalidate;
		const observer = new ResizeObserver(invalidate);
		observer.observe(canvas);
		const down = (event: PointerEvent) => {
			dragging = true;
			lastX = event.clientX;
			lastY = event.clientY;
			canvas.setPointerCapture?.(event.pointerId);
		};
		const move = (event: PointerEvent) => {
			if (!dragging) return;
			const dx = event.clientX - lastX;
			const dy = event.clientY - lastY;
			lastX = event.clientX;
			lastY = event.clientY;
			if (event.shiftKey) camera.pan(dx, dy, canvas.clientHeight);
			else camera.rotate(dx, dy);
			invalidate();
		};
		const up = (event: PointerEvent) => {
			dragging = false;
			canvas.releasePointerCapture?.(event.pointerId);
		};
		const wheel = (event: WheelEvent) => {
			event.preventDefault();
			camera.zoom(event.deltaY);
			invalidate();
		};
		const dbl = () => {
			if (apiRef.current) camera.fitBounds(apiRef.current.bounds, true);
			camera.setPreset("iso");
			invalidate();
		};
		canvas.addEventListener("pointerdown", down);
		canvas.addEventListener("pointermove", move);
		canvas.addEventListener("pointerup", up);
		canvas.addEventListener("pointercancel", up);
		canvas.addEventListener("wheel", wheel, { passive: false });
		canvas.addEventListener("dblclick", dbl);

		void parseModelBuffer(bytes, name)
			.then((model: Model) => {
				if (cancelled) return;
				camera.aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
				camera.fitBounds(model.bounds, true);
				camera.setPreset("iso", true);
				shown.setModel(model);
				apiRef.current = { camera, renderer: shown, bounds: model.bounds };
				setLoading(false);
				infoRef.current?.({
					orientations: compareOrientations(model),
					triangles: model.triangleCount,
					size: model.bounds.size,
					minZ: model.minZ,
					volumeCm3: model.volumeCm3,
					fitsDual: model.fitsDual,
					fitsSingle: model.fitsSingle,
					parts: model.parts.map((part) => ({
						id: part.id,
						name: part.name,
						color: part.color,
						triangles: part.triangleCount,
					})),
				});
				invalidate();
				setReady((n) => n + 1);
			})
			.catch((error: unknown) => {
				if (cancelled) return;
				setLoading(false);
				setError(`Could not read ${name}: ${error instanceof Error ? error.message : String(error)}`);
			});

		return () => {
			cancelled = true;
			observer.disconnect();
			cancelAnimationFrame(frame);
			canvas.removeEventListener("pointerdown", down);
			canvas.removeEventListener("pointermove", move);
			canvas.removeEventListener("pointerup", up);
			canvas.removeEventListener("pointercancel", up);
			canvas.removeEventListener("wheel", wheel);
			canvas.removeEventListener("dblclick", dbl);
			apiRef.current = undefined;
			shown.dispose();
		};
	}, [bytes, name]);

	// ---- The controls: each tells the live renderer what it shows ------------------------------------------------
	const edges = options?.edges ?? true;
	const xray = options?.xray ?? false;
	const plate = options?.plate ?? true;
	useEffect(() => {
		const api = apiRef.current;
		if (api === undefined || ready === 0) return;
		redraw.current();
		api.renderer.setOptions({ edges, xray, plate });
	}, [ready, edges, xray, plate]);
	useEffect(() => {
		const api = apiRef.current;
		if (api === undefined || ready === 0) return;
		redraw.current();
		api.renderer.setPartVisibility(new Map((hiddenParts ?? []).map((id) => [id, false] as const)));
	}, [ready, hiddenParts]);
	useEffect(() => {
		const api = apiRef.current;
		if (api === undefined || ready === 0) return;
		redraw.current();
		if (slice === null || slice === undefined) api.renderer.setOptions({ sliceEnabled: false });
		else api.renderer.setOptions({ sliceEnabled: true, sliceZ: slice });
	}, [ready, slice]);
	useEffect(() => {
		const api = apiRef.current;
		if (api === undefined || ready === 0 || reset === undefined) return;
		redraw.current();
		api.camera.fitBounds(api.bounds, true);
		api.camera.setPreset(preset ?? "iso", true);
	}, [ready, reset, preset]);

	return (
		<div className={className === undefined ? styles.viewer : `${styles.viewer} ${className}`} data-shop-model={name}>
			<canvas ref={canvasRef} className={styles.viewerCanvas} data-shop-model-canvas="" />
			{loading && <span className={styles.viewerNote}>Loading {name}…</span>}
			{error !== undefined && <span className={styles.viewerError}>{error}</span>}
			<span className={styles.viewerHint}>
				Drag to turn · Shift-drag to pan · Wheel to zoom · Double-click to reset
			</span>
		</div>
	);
}
