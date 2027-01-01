import { ThingPlace, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { locatedThing, useHeld, useLinks, useLocate, useMessages, useThing } from "@earendil-works/pi-roam/v1/web";
import type { CardCall, ToolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ProjectId, ProjectKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { projectLabel } from "./project-view.tsx";
import styles from "./shop.module.css";

// A settled script's arguments can be truncated or rewritten. Only its recorded subject identifies the project.
export function projectOf({ args, subject }: Pick<CardCall, "args" | "subject">) {
	const id = subject === undefined && args.kind === "object" ? args.value.project : subject?.project;
	return typeof id === "string" && id.length > 0 ? (id as ProjectId) : undefined;
}
export const projectStatusCard: ToolCard = {
	describe: () => ({ kind: "read", verb: messages.message("cardChecked") }),
	hasResult: (call) => call.status === "done" && projectOf(call) !== undefined,
	result: ({ call }) => {
		const project = projectOf(call);
		return project ? <ProjectCard session={call.session} project={project} /> : null;
	},
};
const PLACE = ["workspace"] as const;
const READ = ["doc", "work"] as const;
export function ProjectCard({ session, project }: { session: WorkspaceId; project: ProjectId }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const place = useHeld(ThingPlace, { thing: project }, PLACE);
	const home = (place.kind === "ready" && place.held.data.workspace) || undefined;
	const location = useLocate(home ? { kind: "thing", workspace: home, thing: project } : undefined);
	const row = locatedThing(location);
	const atHome = home && row?.letIn && !row.hidden;
	const pending = place.kind === "loading" || (home && location.kind === "loading");
	const fallback = useLocate(!pending && !atHome ? { kind: "thing", workspace: session, thing: project } : undefined);
	const seen = atHome ? row : locatedThing(fallback);
	const workspace = atHome ? home : session;
	const allowed = seen?.letIn && !seen.hidden && seen.kind === ProjectKind.name;
	const hold = useThing(ProjectKind, workspace, allowed ? project : undefined, READ);
	if (pending || (!atHome && fallback.kind === "loading") || (allowed && hold.kind === "loading")) return null;
	if (!allowed || hold.kind !== "ready") return <span>{t("cardUnavailable")}</span>;
	const { doc, work } = hold.held.data;
	const run = work.lastRun;
	return (
		<div className={styles.projectResult}>
			<a href={links.href({ kind: "thing", workspace, thing: project })}>{seen.name}</a>
			<div>
				{t("cardLive")}: <strong>{projectLabel(t as unknown as (key: string) => string, doc.status)}</strong> ·{" "}
				{t("filesExports")}: {doc.files.exports.length}
			</div>
			<div>
				{run.at
					? `${t(run.kind === "build" ? "btnBuild" : "btnVerify")} · ${t(run.ok ? "runOk" : "runFailed")}`
					: t("cardNoRun")}
			</div>
			{doc.scanError && <div>{doc.scanError}</div>}
			{doc.files.checks.length > 0 && (
				<details>
					<summary>{t("cardIssues", doc.files.checks.length)}</summary>
					<ul>
						{doc.files.checks.map((check, i) => (
							<li key={`${i}-${check}`}>{check}</li>
						))}
					</ul>
				</details>
			)}
		</div>
	);
}
