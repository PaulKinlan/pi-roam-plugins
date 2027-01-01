import type { JobDoc, JobId } from "./contract.ts";

/** The shop tracks jobs, not a printer's hardware queue. Show running jobs first, then oldest first in each stage. */
export type QueueEntry = { job: JobId; name: string; doc: JobDoc };
const stages = ["printing", "sliced", "queued"];
export function activeJobs(entries: QueueEntry[]) {
	return entries
		.filter(({ doc }) => stages.includes(doc.status))
		.sort(
			(a, b) =>
				stages.indexOf(a.doc.status) - stages.indexOf(b.doc.status) ||
				a.doc.createdAt - b.doc.createdAt ||
				a.job.localeCompare(b.job),
		);
}
