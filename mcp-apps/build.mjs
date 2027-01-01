// The client SDK also ships OAuth code with dynamic imports, not permitted in Roam web facets.
// Bundle just the static browser bridge before the facet build. No runtime network loader.

import { readFile, writeFile } from "node:fs/promises";
import { build } from "esbuild";

const result = await build({
	stdin: { contents: await readFile("viewer/bridge.d.ts", "utf8"), resolveDir: process.cwd() },
	bundle: true,
	platform: "browser",
	format: "esm",
	target: "es2022",
	minify: true,
	legalComments: "inline",
	write: false,
	metafile: true,
});
if (Object.values(result.metafile.outputs).some((file) => file.imports.length))
	throw Error("Unexpected imports in bridge");
await writeFile("viewer/bridge.js", result.outputFiles[0].contents);
