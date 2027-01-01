import {
	arr,
	bool,
	editor,
	int,
	method,
	obj,
	oneOf,
	opt,
	participant,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { sdlcPlugin } from "./plugin.ts";

export const words = sdlcPlugin.messages(
	{
		en: {
			title: "Mission",
			missions: "Missions",
			read: "Read mission",
			edit: "Edit mission",
			create: "Create mission",
			name: "Mission name",
			goal: "Outcome",
			budget: "Budget (USD)",
			priority: "Priority",
			high: "High",
			normal: "Normal",
			low: "Low",
			tasks: "Tasks",
			addTask: "Add task",
			addNote: "Add project knowledge",
			notes: "Project knowledge",
			save: "Save changes",
			cancel: "Cancel",
			remove: "Remove",
			repo: "Repository (owner/name)",
			task: "Task",
			criteria: "Acceptance criteria",
			evidence: "Evidence (test results or links)",
			done: "Accepted",
			ready: "Ready",
			blocked: "Blocked",
			verify: "Edit the task to add evidence and accept it.",
			accept: "Check the evidence, then accept the task in Edit.",
			work: "Implement issue",
			fix: "Fix PR findings",
			readOnly: "Write access to the mission and pipeline is required.",
			inspect: "Check the action that stopped in the pipeline.",
			restore: "Restore the item in the pipeline first.",
			recheck: "Review the latest changes first.",
			loading: "Loading pipeline…",
			depends: "Depends on",
			cost: "Spent (USD)",
			note: "Knowledge",
			source: "Source or revision",
			change: "Edit",
			waiting: (names: string) => `Waiting for ${names}`,
			progress: (done: number, total: number) => `${done}/${total} accepted`,
			spend: (spent: string, budget: string) => `${spent} spent of ${budget}`,
			over: "Over budget",
			empty: "No missions yet.",
			none: "No tasks yet.",
			manual:
				"Link a task to review an item or start a recommended fix. Record costs and accept tasks manually with evidence.",
			item: "Pipeline item (owner/repo#number, optional)",
			pipeline: "Pipeline",
			choose: "Choose a pipeline",
			reviewFor: (item: string) => `Queue review for ${item}`,
			missing: "Item not found in this pipeline.",
			noPipeline: "No pipeline available. Create one to review linked items.",
			queue: "Queue review",
			notQueued: "Not queued. Check the item and repository policy.",
			pendingSteps: "Wait for pending actions in the pipeline.",
			fromFinding: "Create mission from finding",
			created: "Mission created. Open Missions to follow up.",
			unavailable: "You need editor access to create missions.",
			check: (title: string) => `Verify the fix for “${title}” and record a regression test result.`,
			readyCount: (count: number) => `${count} ready`,
			backlog: "Not queued",
			new: "Queued",
			reviewing: "Reviewing",
			reviewed: "Reviewed",
			working: "Working",
			ignored: "Ignored",
			failed: "Review failed",
			stale: "Outdated review",
			conflict: "The mission changed. Cancel and reopen the editor before saving.",
		},
	},
	"mission",
);

const Priority = oneOf("high", "normal", "low");
const Repository = str({ min: 3, max: 160 });
const Money = int({ min: 0, max: 100_000_000 });
const Id = int({ min: 1, max: 1_000_000 });
const Item = str({ min: 5, max: 180 });
const Task = obj({
	item: opt(Item),
	id: Id,
	repo: Repository,
	title: str({ min: 1, max: 200 }),
	priority: Priority,
	criteria: str({ min: 1, max: 1500 }),
	evidence: str({ max: 3000 }),
	accepted: bool(),
	depends: arr(Id, { max: 100 }),
	spent: Money,
});
const Note = obj({ id: Id, repo: Repository, body: str({ min: 1, max: 3000 }), source: str({ min: 1, max: 500 }) });
export type MissionTask = Static<typeof Task>;
export type MissionNote = Static<typeof Note>;
const briefFields = { goal: str({ min: 1, max: 500 }), priority: Priority, budget: Money };
export const Brief = obj({
	...briefFields,
	finding: opt(
		obj({
			repo: Repository,
			item: opt(Item),
			title: str({ min: 1, max: 200 }),
			criteria: str({ min: 1, max: 1500 }),
			context: str({ max: 3000 }),
		}),
	),
});
export type Brief = Static<typeof Brief>;
export const Mission = obj({
	...briefFields,
	revision: int({ min: 0 }),
	tasks: arr(Task, { max: 100 }),
	notes: arr(Note, { max: 100 }),
});
export type Mission = Static<typeof Mission>;
export const MissionView = sdlcPlugin.view("mission");
export const MissionKind = sdlcPlugin.thing("mission", {
	version: 1,
	make: { atLeast: editor },
	input: Brief,
	state: { plan: Mission },
	methods: {
		save: method(Mission, obj({})),
		prepareReview: method(obj({ revision: int({ min: 0 }), task: Id }), obj({ item: Item })),
	},
	ticks: {
		read: { label: words.message("read"), gives: ["plan"], atLeast: viewer },
		write: { label: words.message("edit"), gives: ["read", "save", "prepareReview"], atLeast: participant },
	},
});

export const priorities = ["high", "normal", "low"] as const;
export function waitingFor(task: MissionTask, tasks: MissionTask[]) {
	return tasks.filter((other) => task.depends.includes(other.id) && !other.accepted);
}
export function spend(plan: Mission) {
	return plan.tasks.reduce((sum, t) => sum + t.spent, 0);
}

/** Check the whole graph on every write, including when reopening a prerequisite. */
export function missionProblem(plan: Mission): string | undefined {
	if (!plan.goal.trim()) return "Enter a mission outcome.";
	for (const row of [...plan.tasks, ...plan.notes])
		if (!/^[\w.-]+\/[\w.-]+$/.test(row.repo) || row.repo.split("/").some((s) => s === "." || s === ".."))
			return "Use owner/name for each repository.";
	if (plan.notes.some((note) => !note.body.trim() || !note.source.trim())) return "Include knowledge and its source.";
	const tasks = new Map(plan.tasks.map((t) => [t.id, t]));
	if (tasks.size !== plan.tasks.length || new Set(plan.notes.map((n) => n.id)).size !== plan.notes.length)
		return "Duplicate record ID.";
	const visiting = new Set<number>();
	const checked = new Set<number>();
	function visit(task: MissionTask): string | undefined {
		if (checked.has(task.id)) return;
		if (visiting.has(task.id)) return `Circular dependency at ${task.title}.`;
		visiting.add(task.id);
		if (
			task.item &&
			(!/^[\w.-]+\/[\w.-]+#[1-9]\d*$/.test(task.item) ||
				task.item.split("#")[0].toLowerCase() !== task.repo.toLowerCase())
		)
			return "Link an owner/repo#number in the task repository.";
		if (!task.title.trim() || !task.criteria.trim()) return "Give each task a title and acceptance criteria.";
		if (new Set(task.depends).size !== task.depends.length) return "Duplicate dependency.";
		for (const id of task.depends) {
			const other = tasks.get(id);
			if (!other) return `Remove the missing dependency from ${task.title}.`;
			const error = visit(other);
			if (error) return error;
			if (task.accepted && !other.accepted) return `Accept ${other.title} before ${task.title}.`;
		}
		if (task.accepted && !task.evidence.trim()) return `Add evidence before accepting ${task.title}.`;
		visiting.delete(task.id);
		checked.add(task.id);
	}
	for (const task of plan.tasks) {
		const problem = visit(task);
		if (problem) return problem;
	}
}

export function ready(task: MissionTask, tasks: MissionTask[]) {
	return !task.accepted && !waitingFor(task, tasks).length;
}

export function startPlan({ finding, ...brief }: Brief): Mission {
	const plan: Mission = { ...brief, revision: 0, tasks: [], notes: [] };
	if (finding) {
		const { context, ...task } = finding;
		plan.tasks.push({
			...task,
			id: 1,
			priority: brief.priority,
			accepted: false,
			spent: 0,
			depends: [],
			evidence: "",
		});
		if (context.trim()) plan.notes.push({ id: 1, repo: task.repo, source: task.item ?? task.title, body: context });
	}
	return plan;
}
