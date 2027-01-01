import assert from "node:assert/strict";
import { it } from "node:test";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor } from "@testing-library/dom";
import { ProjectKind } from "../contract.ts";
import { ProjectCard, projectOf } from "../project-card.tsx";

it("uses the executed subject for nested calls and never guesses from a cut or legacy call", () => {
	const args = { kind: "object", value: { project: "requested" } } as const;
	assert.equal(projectOf({ args }), "requested");
	assert.equal(projectOf({ args, subject: null }), undefined);
	assert.equal(projectOf({ args, subject: { project: "actual" } }), "actual");
	assert.equal(projectOf({ args: { kind: "cut", text: "..." }, subject: { project: "actual" } }), "actual");
});

it("shows current project data to a reader and removes it on revocation", async () => {
	const page = await componentPage({ as: "participant" });
	const project = await page.make(ProjectKind, { name: "Cable stand", input: { status: "ready" } });
	page.render(<ProjectCard session={page.team} project={project} />);
	const link = await page.screen.findByRole("link", { name: "Cable stand" });
	assert.ok(link.getAttribute("href"));
	await page.screen.findByText("Ready");
	await page.screen.findByText("No runs yet");
	await page.setRole("none");
	await page.screen.findByText("Project unavailable");
	await waitFor(() => assert.equal(page.screen.queryByText("Cable stand"), null));
});
