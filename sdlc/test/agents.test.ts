// The SDLC specialist agents: distinct experts, each with a charter, skills and checklists; and the first
// message a session started with an agent receives.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_AGENTS } from "../agents.ts";
import { agentSessionPrompt } from "../work.ts";

describe("the default SDLC agents", () => {
	it("has one agent per role, each with a unique title, charter and special skills", () => {
		assert.equal(DEFAULT_AGENTS.length, 31);
		for (const key of ["title", "role"] as const)
			assert.equal(new Set(DEFAULT_AGENTS.map((agent) => agent[key])).size, DEFAULT_AGENTS.length);
		for (const agent of DEFAULT_AGENTS) {
			assert.ok(agent.tagline.length > 20, `${agent.title} has a tagline`);
			assert.ok(agent.charter.length > 80, `${agent.title} has a charter`);
			assert.ok(agent.skills.length >= 3, `${agent.title} has at least three skills`);
			for (const skill of agent.skills) {
				assert.ok(skill.name.length > 3, `${agent.title}'s skill has a name`);
				assert.ok(skill.description.length > 20, `${agent.title}'s ${skill.name} has a description`);
				assert.ok(skill.checklist.length >= 2, `${agent.title}'s ${skill.name} has a checklist`);
			}
		}
	});

	it("briefs lifecycle specialists on their scope, evidence and permission boundaries", () => {
		const required = {
			dispatcher: "change-surface",
			investigator: "minimal-reproduction",
			"test-engineer": "contract-cases",
			verifier: "independent-oracle",
			"conflict-resolver": "three-way-analysis",
			"ci-engineer": "failure-trace",
			"product-manager": "problem-framing",
			"technical-planner": "architecture-map",
			"design-engineer": "task-flow",
			"browser-qa": "journey-fixtures",
			documentation: "documentation-impact",
			"duplicate-detective": "candidate-search",
			"release-manager": "candidate-inventory",
			"production-observer": "deployment-correlation",
			"incident-investigator": "impact-boundary",
			"dependency-caretaker": "dependency-inventory",
			"repository-gardener": "branch-inventory",
			"cost-controller": "usage-attribution",
		};
		for (const [role, skill] of Object.entries(required)) {
			const agent = DEFAULT_AGENTS.find((agent) => agent.role === role);
			assert.ok(agent, role);
			assert.ok(
				agent.skills.some((s) => s.name === skill),
				role,
			);
			assert.match(agent.charter, /read only|never|do not/i, role);
			assert.ok(agent.output.length > 40, role);
			const prompt = agentSessionPrompt(agent, undefined);
			assert.ok(prompt.includes(agent.charter) && prompt.includes(agent.output) && prompt.includes(skill), role);
		}
	});
	it("has the three do-er agents: implementation, landing and tracker publishing", () => {
		for (const role of ["implementation", "landing", "publisher"]) {
			const agent = DEFAULT_AGENTS.find((candidate) => candidate.role === role);
			assert.ok(agent !== undefined, `has ${role}`);
			assert.ok(agent.skills.length >= 3, `${agent.title} has skills`);
		}
	});

	it("gives the security reviewer skills for authz, injection, supply chain and prompt injection", () => {
		const security = DEFAULT_AGENTS.find((agent) => agent.role === "security");
		assert.ok(security !== undefined);
		const names = security.skills.map((skill) => skill.name);
		for (const expected of [
			"threat-modeling",
			"authz-and-secrets",
			"injection-and-input",
			"supply-chain",
			"ai-prompt-injection",
		]) {
			assert.ok(names.includes(expected), `security has ${expected}`);
		}
	});
});

describe("a session started with an agent", () => {
	it("gets the agent's title, charter, skills, checklists, reporting style and folder", () => {
		const security = DEFAULT_AGENTS.find((agent) => agent.role === "security");
		assert.ok(security !== undefined);
		const text = agentSessionPrompt(security, "/home/paul/Code/aifocus");
		assert.match(text, /You are Security reviewer, an SDLC specialist agent\./);
		assert.match(text, /Your charter:/);
		assert.match(text, /Your special skills:/);
		assert.match(text, /- authz-and-secrets:/);
		assert.match(text, /Check server-side authorization on every changed handler/);
		assert.match(text, /How you report:/);
		assert.match(text, /You are working in `\/home\/paul\/Code\/aifocus`\./);
		assert.match(text, /Wait for the person's task/);
	});
});
