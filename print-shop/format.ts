// Small formatters the print shop's views share: a file's size and the day it changed.

/** A file's size in words: bytes, KB or MB. */
export function bytes(size: number): string {
	if (size < 1024) return `${size} B`;
	if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
	return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

/** The day a time (ms since the epoch) fell on, as `YYYY-MM-DD`; `—` for none. */
export function day(at: number): string {
	if (at <= 0) return "—";
	return new Date(at).toISOString().slice(0, 10);
}
