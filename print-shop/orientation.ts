import type { Model } from "./viewer/parsers.js";

/** Surface-area estimates in mm², not sliced support or time estimates. Face names use the file's axes. */
export function compareOrientations(model: { bounds: Model["bounds"]; parts: readonly { positions: Float32Array }[] }) {
	const { size, min, max } = model.bounds;
	const choices = [2, 0, 1].flatMap((axis) =>
		[-1, 1].map((sign) => {
			const width = size[axis === 0 ? 2 : 0],
				depth = size[axis === 1 ? 2 : 1],
				height = size[axis];
			const fits = (x: number, y: number, z: number) =>
				height <= z && ((width <= x && depth <= y) || (depth <= x && width <= y));
			return {
				face: `${sign < 0 ? "−" : "+"}${"XYZ"[axis]}`,
				axis,
				sign,
				level: sign < 0 ? min[axis] : max[axis],
				height,
				dual: fits(300, 320, 325),
				single: fits(325, 320, 320),
				contact: 0,
				overhang: 0,
			};
		}),
	);
	// Compare the six possible bed planes in a single pass over the mesh. Winding must be outward.
	const normal = [0, 0, 0];
	for (const { positions: p } of model.parts) {
		for (let i = 0; i + 8 < p.length; i += 9) {
			const ax = p[i + 3] - p[i],
				ay = p[i + 4] - p[i + 1],
				az = p[i + 5] - p[i + 2];
			const bx = p[i + 6] - p[i],
				by = p[i + 7] - p[i + 1],
				bz = p[i + 8] - p[i + 2];
			normal[0] = ay * bz - az * by;
			normal[1] = az * bx - ax * bz;
			normal[2] = ax * by - ay * bx;
			const twice = Math.hypot(normal[0], normal[1], normal[2]);
			if (!Number.isFinite(twice) || !twice) continue;
			for (const choice of choices) {
				const { axis, sign, level } = choice;
				const down = normal[axis] * sign;
				if (down < twice * Math.SQRT1_2) continue;
				const j = i + axis;
				if (Math.max(Math.abs(p[j] - level), Math.abs(p[j + 3] - level), Math.abs(p[j + 6] - level)) <= 0.05)
					choice.contact += down / 2;
				else choice.overhang += twice / 2;
			}
		}
	}
	// Prefer a fitting face with a flat base, then less steep surface, then more contact and fewer layers.
	const rank = (c: (typeof choices)[number]) => Number(!c.dual && !c.single) * 2 + Number(c.contact < 1);
	return choices.sort(
		(a, b) =>
			rank(a) - rank(b) ||
			Math.round(a.overhang) - Math.round(b.overhang) ||
			Math.round(b.contact) - Math.round(a.contact) ||
			a.height - b.height,
	);
}
