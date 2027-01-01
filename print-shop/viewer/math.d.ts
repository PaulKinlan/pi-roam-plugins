// Types for the vendored orbit camera (`math.js`, from ~/Work/modelling/viewer).
export type Vec3 = [number, number, number];
export type Bounds = { readonly min: Vec3; readonly max: Vec3; readonly size: Vec3 };
export declare class OrbitCamera {
	target: Vec3;
	azimuth: number;
	elevation: number;
	distance: number;
	fov: number;
	ortho: boolean;
	aspect: number;
	boundsRadius: number;
	getEye(target?: Vec3, az?: number, el?: number, dist?: number): Vec3;
	fitBounds(bounds: Bounds, instant?: boolean): void;
	setPreset(name: string, instant?: boolean): boolean;
	rotate(deltaX: number, deltaY: number): void;
	pan(deltaX: number, deltaY: number, viewportHeight: number): void;
	zoom(delta: number): void;
	spin(dt: number): void;
	update(dt: number): boolean;
	computeMatrices(aspect: number, zeroToOne?: boolean): { viewProj: Float32Array; eye: Vec3 };
}
