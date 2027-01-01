import { arr, bool, EpochMs, int, obj, oneOf, type Static, str } from "@earendil-works/pi-roam/v1";
export const materials = ["PLA", "PETG", "ABS"] as const;
export const goals = ["fast", "economy", "strong", "fine"] as const;
export const Material = oneOf(...materials);
export type Material = Static<typeof Material>;
export const Goal = oneOf(...goals);
export type Goal = Static<typeof Goal>;
const path = str({ min: 1, max: 500 });
const lines = arr(str({ max: 1000 }));
export const MeshRequest = obj({ file: path, repair: bool() });
export const MeshReport = obj({
	file: path,
	modifiedAt: EpochMs,
	output: str({ max: 500 }),
	watertight: bool(),
	triangles: int({ min: 0 }),
	bodies: int({ min: 0 }),
	issues: lines,
	changes: lines,
	thin: str({ max: 1500 }),
});
export type MeshReport = Static<typeof MeshReport>;
export const SliceRequest = obj({ file: path, material: Material, goal: Goal });
export const SliceResult = obj({
	file: path,
	modifiedAt: EpochMs,
	material: Material,
	goal: Goal,
	seconds: int({ min: 1 }),
	milligrams: int({ min: 0 }),
	supportMg: int({ min: -1 }),
	artifact: path,
	profile: str({ max: 500 }),
	settings: str({ max: 1000 }),
	warnings: lines,
});
export type SliceResult = Static<typeof SliceResult>;
export const LabDoc = obj({ reports: arr(MeshReport), slices: arr(SliceResult) });
export type LabDoc = Static<typeof LabDoc>;
export const spoolKey = str({ min: 1, max: 80 });
export const Spool = obj({
	id: spoolKey,
	material: Material,
	label: str({ min: 1, max: 80 }),
	grams: int({ min: 0, max: 20000 }),
	price: int({ min: 0, max: 100000 }),
	slot: str({ max: 100 }),
});
export type Spool = Static<typeof Spool>;
export const Stock = obj({ spools: arr(Spool) });
export type Stock = Static<typeof Stock>;
const url = str({ min: 1, max: 4096 });
export const MarketRequest = obj({ url });
export const Listing = obj({
	title: str({ max: 1000 }),
	creator: str({ max: 1000 }),
	license: str({ max: 1000 }),
	files: arr(obj({ name: str({ max: 500 }), url })),
	note: str({ max: 2000 }),
});
export type Listing = Static<typeof Listing>;
export const MarketImport = obj({ url, filename: str({ min: 1, max: 500 }) });
export const Imported = obj({ folder: path });
