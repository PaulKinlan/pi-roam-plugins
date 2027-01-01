// An SDLC agent's view: who it is, its charter, its special skills and checklists, how it reports, and a button to
// start a session with it. Pretty, quiet, readable: a hero for the role, then the working detail.

import { Button, Chip, Text } from "@earendil-works/elanor-react";
import { PI_WORKSPACE } from "@earendil-works/pi-roam/v1";
import {
	CheckIcon,
	ErrorLine,
	type ThingViewProps,
	useAction,
	useLinks,
	useMessages,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useCallback, useState } from "react";
import { AgentModelPicker } from "./agent-models.tsx";
import type { AgentKind, AgentRole, AgentSkill } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./sdlc.module.css";

/** What the agent view reads: its registration's `read` (`web.tsx`). */
export const AGENT_READ = ["profile"] as const;

/** The message naming each role. */
const ROLE_LABEL = {
	security: "roleSecurity",
	performance: "rolePerformance",
	accessibility: "roleAccessibility",
	"ui-ux": "roleUiUx",
	correctness: "roleCorrectness",
	maintainability: "roleMaintainability",
	"product-fit": "roleProductFit",
	feasibility: "roleFeasibility",
	effort: "roleEffort",
	lead: "roleLead",
	implementation: "roleImplementation",
	landing: "roleLanding",
	publisher: "rolePublisher",
	dispatcher: "roleDispatcher",
	investigator: "roleInvestigator",
	"test-engineer": "roleTestEngineer",
	verifier: "roleVerifier",
	"conflict-resolver": "roleConflictResolver",
	"ci-engineer": "roleCiEngineer",
	"product-manager": "roleProductManager",
	"technical-planner": "roleTechnicalPlanner",
	"design-engineer": "roleDesignEngineer",
	"browser-qa": "roleBrowserQa",
	documentation: "roleDocumentation",
	"duplicate-detective": "roleDuplicateDetective",
	"release-manager": "roleReleaseManager",
	"production-observer": "roleProductionObserver",
	"incident-investigator": "roleIncidentInvestigator",
	"dependency-caretaker": "roleDependencyCaretaker",
	"repository-gardener": "roleRepositoryGardener",
	"cost-controller": "roleCostController",
} as const satisfies Record<AgentRole, string>;

/** An agent's view. */
export function AgentScreen({ held }: ThingViewProps<typeof AgentKind, typeof AGENT_READ>) {
	const { profile } = held.data;
	const root = useWorkspace(PI_WORKSPACE, ["info"]);
	const offered = useSessionModels(root.kind === "ready" ? root.held.data.info.workspace : undefined, "new");
	const write = held.can.write;
	const action = useAction(held);
	const links = useLinks();
	const { t } = useMessages(messages);
	const [starting, setStarting] = useState(false);
	const start = useCallback(() => {
		if (write === undefined) return;
		setStarting(true);
		void action
			.run((ctx) => write.startSession({}, ctx))
			.then((result) => {
				setStarting(false);
				if (result.kind === "done") links.open({ kind: "workspace", workspace: result.value.session });
			})
			.catch(() => setStarting(false));
	}, [action, links, write]);
	return (
		<div className={styles.agent} data-sdlc-agent-view="">
			<header className={styles.agentHero} data-sdlc-agent-role={profile.role}>
				<div className={styles.agentGlyph} aria-hidden="true">
					{profile.title.trim().slice(0, 1).toUpperCase()}
				</div>
				<div className={styles.agentHeroText}>
					<Chip.Root density="compact" variant="soft" semantic="neutral">
						<Chip.Label>{t(ROLE_LABEL[profile.role])}</Chip.Label>
					</Chip.Root>
					<h2 className={styles.agentName}>{profile.title}</h2>
					<Text render={<p />} className={styles.agentTagline}>
						{profile.tagline}
					</Text>
					<div className={styles.agentStartRow}>
						{write !== undefined && (
							<Button data-sdlc-agent-start="" hierarchy="primary" pending={starting} onClick={start}>
								{starting ? t("agentStarting") : t("agentStart")}
							</Button>
						)}
						<span className={styles.agentHint}>{t("agentStartHint")}</span>
					</div>
				</div>
			</header>
			<AgentModelPicker held={held} offered={offered} />
			{action.error !== undefined && <ErrorLine text={action.error} />}
			<section className={styles.agentSection} data-sdlc-agent-charter="">
				<h3>{t("agentCharter")}</h3>
				<p className={styles.prose}>{profile.charter}</p>
			</section>
			<section className={styles.agentSection} data-sdlc-agent-skills="">
				<h3>{t("agentSkills")}</h3>
				<ul className={styles.skillGrid}>
					{profile.skills.map((skill) => (
						<SkillCard key={skill.name} skill={skill} />
					))}
				</ul>
			</section>
			<section className={styles.agentSection} data-sdlc-agent-output="">
				<h3>{t("agentOutput")}</h3>
				<p className={styles.prose}>{profile.output}</p>
			</section>
		</div>
	);
}

/** One skill: its name, what it does and the checks it performs. */
function SkillCard({ skill }: { readonly skill: AgentSkill }) {
	return (
		<li className={styles.skillCard} data-sdlc-skill={skill.name}>
			<h4>{skill.name}</h4>
			<p className={styles.skillDescription}>{skill.description}</p>
			{skill.checklist.length > 0 && (
				<ul className={styles.skillChecks}>
					{skill.checklist.map((item, index) => (
						<li key={`${skill.name}-${index}`}>
							<CheckIcon aria-hidden="true" />
							<span>{item}</span>
						</li>
					))}
				</ul>
			)}
		</li>
	);
}
