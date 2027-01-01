// Types for the vendored WebGL2 renderer (`renderer-webgl2.js`, from ~/Work/modelling/viewer).
import type { OrbitCamera } from "./math.js";
import type { Model } from "./parsers.js";
export type RenderOptions = {
	edits?: boolean;
	edges?: boolean;
	xray?: boolean;
	plate?: boolean;
	sliceEnabled?: boolean;
	sliceZ?: number;
};
export type WebGL2Renderer = {
	readonly backend: string;
	setModel(model: Model | null): void;
	setPartVisibility(map: ReadonlyMap<number, boolean>): void;
	setHighlight(partId: number | null): void;
	setOptions(next: RenderOptions): void;
	resize(width: number, height: number): void;
	render(camera: Pick<OrbitCamera, "computeMatrices">): void;
	dispose(): void;
};
export declare function createWebGL2Renderer(canvas: HTMLCanvasElement): WebGL2Renderer | null;
