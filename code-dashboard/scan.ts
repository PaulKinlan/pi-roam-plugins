// The scan the board reads: runs the dashboard's own scan script on This device (`~/.local/share/code-dashboard/scan.sh`)
// and answers the JSON it writes (`<tmp>/code-dash/widget-data.json`). Tests give their own `BoardDeps`.

import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

/** How the board reads the world: a test gives its own. */
export type BoardDeps = {
	/** Runs the scan and answers the JSON it wrote (the dashboard's `widget-data.json`). */
	readonly scan: () => Promise<string>;
};

/** The scan script: the pipeline that inventories `~/Code`, reads GitHub and Beads and writes the dashboard's JSON. */
export function scanScript(): string {
	return join(homedir(), ".local/share/code-dashboard", "scan.sh");
}

/** Where the scan writes its JSON (its build folder is `<tmp>/code-dash`). */
export function scanOutput(): string {
	return join(tmpdir(), "code-dash", "widget-data.json");
}

/** How long a scan may run before it is stopped: 200 repositories' git state and GitHub metadata take a while. */
const SCAN_TIMEOUT_MS = 300_000;

/** The real scan: `bash scan.sh`, then the JSON it wrote. */
export const BOARD_DEPS: BoardDeps = {
	scan: async () => {
		await run("bash", [scanScript()], { timeout: SCAN_TIMEOUT_MS, maxBuffer: 8 << 20 });
		return await readFile(scanOutput(), "utf8");
	},
};
