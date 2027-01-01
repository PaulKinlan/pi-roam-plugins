import { readFile, writeFile } from "node:fs/promises";

const check = process.argv.includes("--check");
for (const file of ["card-contract.ts", "card-web.tsx"]) {
	const source = await readFile(new URL(file, import.meta.url), "utf8");
	for (const plugin of ["code-dashboard", "sdlc", "github-inbox"]) {
		const target = new URL(`../${plugin}/${file}`, import.meta.url);
		const existing = await readFile(target, "utf8").catch((e) => {
			if (e.code !== "ENOENT") throw e;
		});
		if (existing === source) continue;
		if (check) {
			console.error(`Out of sync: ${target.pathname}. Run npm run vendor in interactive-cards.`);
			process.exitCode = 1;
		} else await writeFile(target, source);
	}
}
