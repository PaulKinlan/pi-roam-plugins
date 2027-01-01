// What the print shop's server code reaches outside itself: programs it runs (`uv run python scripts/bambu.py` in the
// modelling workspace on This device), the clock, the home folder and the environment. A test gives its own.
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";

/** What running a program printed: its exit code (null when a signal ended it) and its outputs. */
export type ProgramOutput = {
	readonly code: number | null;
	readonly stdout: Buffer;
	readonly stderr: Buffer;
};

/** How a program runs: its environment, its folder, its deadline (ms) and the most either output may print (bytes). */
export type ProgramOptions = {
	readonly env: Readonly<Record<string, string | undefined>>;
	readonly cwd: string;
	readonly timeoutMs: number;
	readonly maxBytes: number;
};

/** Why a program run failed: it could not start, ran past its deadline, or printed more than its bound. */
export class ProgramFailed extends Error {
	readonly reason: "start" | "long" | "much";

	constructor(reason: "start" | "long" | "much", text: string) {
		super(text);
		this.reason = reason;
	}
}

/** Runs `file` with `args`, its input closed, both outputs kept up to `maxBytes`; killed at its deadline. */
export function runProgram(file: string, args: readonly string[], options: ProgramOptions): Promise<ProgramOutput> {
	return new Promise((resolve, reject) => {
		let child: ReturnType<typeof spawn>;
		try {
			child = spawn(file, [...args], {
				env: { ...options.env },
				cwd: options.cwd,
				stdio: ["ignore", "pipe", "pipe"],
				windowsHide: true,
			});
		} catch {
			reject(new ProgramFailed("start", "the program could not be started"));
			return;
		}
		const out: Buffer[] = [];
		const err: Buffer[] = [];
		let size = 0;
		let settled = false;
		const finish = (settle: () => void) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			settle();
		};
		const fail = (reason: "start" | "long" | "much", text: string) => {
			finish(() => reject(new ProgramFailed(reason, text)));
			try {
				child.kill("SIGKILL");
			} catch {
				// Gone already.
			}
		};
		const timer = setTimeout(() => fail("long", "the program took too long to answer"), options.timeoutMs);
		child.stdout?.on("data", (chunk: Buffer) => {
			size += chunk.length;
			if (size > options.maxBytes) fail("much", "the program printed too much");
			else out.push(chunk);
		});
		child.stderr?.on("data", (chunk: Buffer) => {
			size += chunk.length;
			if (size > options.maxBytes) fail("much", "the program printed too much");
			else err.push(chunk);
		});
		child.on("error", () => fail("start", "the program could not be started"));
		child.on("close", (code) => {
			finish(() => resolve({ code, stdout: Buffer.concat(out), stderr: Buffer.concat(err) }));
		});
	});
}

/** How the print shop reads the world: its program runner, the clock, the home folder and the environment. */
export type ShopDeps = {
	readonly run: (file: string, args: readonly string[], options: ProgramOptions) => Promise<ProgramOutput>;
	readonly now: () => number;
	readonly home: string;
	readonly env: Readonly<Record<string, string | undefined>>;
};

/** What the print shop really uses: programs on This device, this process's environment and clock. */
export const SHOP_DEPS: ShopDeps = {
	run: runProgram,
	now: () => Date.now(),
	home: homedir(),
	env: process.env,
};

/** The modelling workspace's folder: `PRINT_SHOP_WORKSPACE` when set (a `~` at its start is the home folder), else
 * `~/Work/modelling`. */
export function workspaceRoot(deps: ShopDeps): string {
	const given = deps.env.PRINT_SHOP_WORKSPACE?.trim();
	if (given === undefined || given === "") return join(deps.home, "Work", "modelling");
	return given.startsWith("~/") ? join(deps.home, given.slice(2)) : given;
}
