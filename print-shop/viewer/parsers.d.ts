// Types for the vendored model parsers (`parsers.js`, from ~/Work/modelling/viewer).
import type { Bounds, Vec3 } from "./math.js";
export type ModelPart = {
	readonly id: number;
	readonly name: string;
	readonly color: number[];
	readonly triangleCount: number;
	readonly vertexCount: number;
	readonly edgeVertexCount: number;
	readonly positions: Float32Array;
	readonly normals: Float32Array;
	readonly edgePositions: Float32Array;
	readonly bounds: { readonly min: Vec3; readonly max: Vec3 };
	readonly volumeCm3: number;
};
export type Model = {
	readonly filename: string;
	readonly format: string;
	readonly parts: readonly ModelPart[];
	readonly triangleCount: number;
	readonly volumeCm3: number;
	readonly bounds: Bounds;
	readonly minZ: number;
	readonly fitsDual: boolean;
	readonly fitsSingle: boolean;
};
export declare function parseModelBuffer(buffer: ArrayBuffer, filename: string): Promise<Model>;
