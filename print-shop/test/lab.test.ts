import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { compareOrientations } from "../orientation.ts";
import { scanProject } from "../scan.ts";

it("scores a flat base separately from a downward ledge and tests both H2C modes", () => {
	const rows = compareOrientations({
		bounds: { min: [0, 0, 0], max: [322, 10, 1], size: [322, 10, 1] },
		parts: [{ positions: new Float32Array([0, 0, 0, 0, 10, 0, 10, 0, 0, 0, 0, 1, 0, 2, 1, 2, 0, 1]) }],
	});
	assert.equal(rows.length, 6);
	assert.equal(rows[0].face, "−Z");
	assert.equal(rows[0].contact, 50);
	assert.equal(rows[0].overhang, 2);
	assert.equal(rows[0].dual, false);
	assert.equal(rows[0].single, true);
	assert.equal(rows.find((row) => row.face === "+X")?.dual, true);
});
it("keeps imported originals selectable alongside a later export", async () => {
	const root = await mkdtemp(join(tmpdir(), "shop-import-"));
	try {
		const folder = "projects/gear-123";
		await mkdir(join(root, folder, "original"), { recursive: true });
		await mkdir(join(root, "exports"));
		await writeFile(join(root, folder, "original/gear-123.obj"), "v 0 0 0");
		await writeFile(join(root, "exports/gear-123-easy.stl"), "solid");
		const { files } = await scanProject(root, folder, Date.now());
		assert.deepEqual(
			files.exports.map((row) => row.path),
			["exports/gear-123-easy.stl", `${folder}/original/gear-123.obj`],
		);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
