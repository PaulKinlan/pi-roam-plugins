// The print shop's views in a page of a real browser on a real Pi (`componentPage`): an idea's chips, score and
// fields; a project's page (scan, 3D model, build and verify, script editor, chat); a print job's statuses; the shop
// board; a printer's page; the dashboard (printers, board, library); the Home tile; the app. Needs Chrome or Chromium
// (`CHROMIUM_BIN` names one it doesn't find by itself).
import assert from "node:assert/strict";
import { it } from "node:test";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { homePath, PageView, usePageView, useThing, type WorkspaceViewProps } from "@earendil-works/pi-roam/v1/web";
import type { HomeTile } from "@earendil-works/pi-roam/v1/web/home";
import { waitFor } from "@testing-library/dom";
import {
	IdeaKind,
	IdeaView,
	JobKind,
	JobView,
	type PrinterId,
	PrinterKind,
	PrintShopApp,
	ProjectKind,
	ProjectView,
} from "../contract.ts";
import { Dashboard, PrintShopAppView } from "../dashboard.tsx";
import { PrintShopTile } from "../print-shop-tile.tsx";
import { PrinterScreen } from "../printer-view.tsx";
import { ShopBoard } from "../shop-board.tsx";

/** The text a box holds now. */
function boxValue(element: Element | null): string | undefined {
	return (element as HTMLInputElement | HTMLTextAreaElement | null)?.value;
}

/** The seeded printer's id, found in Pi's places. */
async function seededPrinter(page: Awaited<ReturnType<typeof componentPage>>): Promise<PrinterId> {
	const places = await page.things.placesIn(page.pi);
	const row = places.find((place) => place.kind === PrinterKind.name);
	assert.ok(row !== undefined, "the printer is seeded in Pi");
	return row.thing as unknown as PrinterId;
}

/** The printer's page for the test: holds the printer through `workspace` first (the view takes its hold). */
function PrinterProbe({ workspace, thing }: { readonly workspace: WorkspaceId; readonly thing: PrinterId }) {
	const hold = useThing(PrinterKind, workspace, thing, ["doc", "config"]);
	if (hold.kind !== "ready") return <p data-probe="">{hold.kind}</p>;
	return <PrinterScreen workspace={workspace} thing={thing} held={hold.held} route={undefined as never} />;
}

it("shows an idea, moves its status and score, saves notes on blur and reads only without Write", async () => {
	const page = await componentPage({ as: "participant" });
	const idea = await page.make(IdeaKind, { name: "Cable hook", input: { pitch: "Holds the cable" } });
	page.show(idea, IdeaView);
	const pitch = await page.screen.findByRole("textbox", { name: "Pitch" });
	assert.equal(boxValue(pitch), "Holds the cable");
	assert.equal(document.querySelector("[data-idea]")?.getAttribute("data-idea"), "spark");

	const stage = document.querySelector("#shop-idea-stage") as HTMLSelectElement;
	stage.value = "exploring";
	stage.dispatchEvent(new Event("change", { bubbles: true }));
	await waitFor(() =>
		assert.equal(document.querySelector("[data-idea]")?.getAttribute("data-idea"), "exploring", "the status"),
	);

	// A score chip sets the impact.
	await page.user.click(await page.screen.findByRole("button", { name: "Impact 4" }));
	await waitFor(() =>
		assert.equal(
			document
				.querySelector('[data-shop-score-row="idea-impact"] [data-shop-score="4"]')
				?.getAttribute("data-active"),
			"true",
			"the impact",
		),
	);

	// Notes save when the field loses its focus (Tab); a Viewer then reads them as text.
	const notes = await page.screen.findByRole("textbox", { name: "Notes" });
	await page.user.clear(notes);
	await page.user.type(notes, "Print in blue PETG");
	await page.user.tab();
	await waitFor(() =>
		assert.ok(
			page.calls.log.some((call) => call.method === "update" && JSON.stringify(call.args).includes("blue PETG")),
			"the notes call",
		),
	);
	// The prompt box asks the idea's chat to design and build it; a refused ask shows its words over the stage.
	assert.ok(document.querySelector("[data-shop-brief]") !== null, "the brief is on the stage");
	assert.ok(document.querySelector("[data-shop-dictate]") !== null, "the composer's dictation button");
	page.calls.refuse(IdeaKind, "prompt", new Error("No chat here."));
	const prompt = await page.screen.findByRole("textbox", { name: "Ask to design and build it" });
	await page.user.type(prompt, "Build it in PETG");
	await page.user.click(document.querySelector("[data-shop-ask]") as Element);
	await waitFor(() => assert.match(document.querySelector("[data-error-line]")?.textContent ?? "", /No chat here\./));
	assert.equal(boxValue(prompt), "Build it in PETG", "the prompt stays to try again");

	await page.setRole("viewer");
	await page.screen.findAllByText("Print in blue PETG");
	await waitFor(() =>
		assert.ok((document.querySelector("#shop-idea-stage") as HTMLSelectElement)?.disabled, "read-only stage"),
	);
	assert.ok(page.screen.queryByRole("textbox", { name: "Notes" }) === null, "no fields");
	await page.screen.findByText("You can read this, not change it.");

	// Without a role the idea is not available.
	await page.setRole("none");
	await waitFor(() => assert.ok(page.screen.queryByText("Print in blue PETG") === null, "gone"));
});

it("a project's page: a 3D editor — stage tools, tabs, script editor, and why Build and Ask were refused", async () => {
	const page = await componentPage({ as: "owner" });
	const project = await page.make(ProjectKind, {
		name: "Phone stand",
		input: { folder: "projects/phone-stand-blue" },
	});
	page.show(project, ProjectView);
	// The stage: the export in 3D with the toolbar over it.
	await waitFor(() => assert.ok(document.querySelector("[data-shop-model-canvas]") !== null, "the 3D canvas"));
	assert.ok(document.querySelector("[data-shop-toolbar]") !== null, "the toolbar");
	await waitFor(() => assert.ok(document.querySelector("[data-shop-model-info]") !== null, "the model's size"), {
		timeout: 8000,
	});
	assert.equal(document.querySelectorAll("[data-shop-advisor] tbody tr").length, 6, "six bed orientations");
	const layout = () =>
		["[data-shop-panel]", "[data-shop-model-canvas]"].map((selector) =>
			document.querySelector(selector)!.getBoundingClientRect().toJSON(),
		);
	await page.user.click(document.querySelector('[data-shop-tab="prepare"]') as Element);
	await page.screen.findByText("Prepare to print");
	page.calls.refuse(ProjectKind, "mesh", new Error("Inspection refused."));
	await page.user.click(document.querySelector("[data-shop-inspect]") as Element);
	await waitFor(() => assert.match(document.body.textContent ?? "", /Inspection refused/));
	await page.user.click(document.querySelector('[data-shop-tab="model"]') as Element);
	// Stage is metadata, not a floating control over the model.
	assert.equal(document.querySelector("#shop-project-stage"), null);
	await page.user.click(document.querySelector('[data-shop-tab="details"]') as Element);
	const stage = document.querySelector("#shop-project-stage") as HTMLSelectElement;
	stage.value = "ready";
	stage.dispatchEvent(new Event("change", { bubbles: true }));
	await waitFor(() =>
		assert.equal(document.querySelector("[data-project]")?.getAttribute("data-project"), "ready", "the stage moved"),
	);
	assert.match(
		document.querySelector("[data-shop-stage-hint]")?.textContent ?? "",
		/Checked and ready/,
		"the hint follows the stage",
	);
	await page.user.click(document.querySelector('[data-shop-tab="model"]') as Element);
	// The toolbar turns the view and toggles display; a part can be hidden.
	await page.user.click(document.querySelector('[data-shop-preset="front"]') as Element);
	await waitFor(() =>
		assert.equal(document.querySelector('[data-shop-preset="front"]')?.getAttribute("aria-pressed"), "true"),
	);
	await page.user.click(document.querySelector('[data-shop-toggle="xray"]') as Element);
	await waitFor(() =>
		assert.equal(document.querySelector('[data-shop-toggle="xray"]')?.getAttribute("aria-pressed"), "true"),
	);
	const part = await waitFor(() => {
		const first = document.querySelector("[data-shop-part]");
		assert.ok(first !== null, "a part in the panel");
		return first;
	});
	await page.user.click(part);
	await waitFor(() => assert.equal(part.getAttribute("aria-pressed"), "false", "the part is hidden"));
	await page.user.click(document.querySelector('[data-shop-toggle="slice"]') as Element);
	await waitFor(() => assert.ok(document.querySelector("[data-shop-slice]") !== null, "the slice bar"));

	// The panel's tabs: the Model tab lists the exports; the Scripts tab loads the first script's text.
	assert.ok(document.querySelector('[data-shop-export="exports/phone_stand_blue_h2c.3mf"]') !== null, "an export");
	assert.ok(document.querySelector("[data-shop-dictate]") !== null, "the composer's dictation button");
	// The tools, inspector and dock must remain separate at phone and desktop widths.
	const editor = document.querySelector("[data-project]") as HTMLElement;
	const rect = (selector: string) => (editor.querySelector(selector) as HTMLElement).getBoundingClientRect();
	for (const width of [375, 1180]) {
		editor.style.inlineSize = `${width}px`;
		editor.style.blockSize = "740px";
		const initialLayout = layout();
		for (const tab of ["prepare", "scripts", "chat", "details", "model"]) {
			await page.user.click(document.querySelector(`[data-shop-tab="${tab}"]`) as Element);
			assert.deepEqual(layout(), initialLayout, `stable inspector and model on ${tab} at ${width}px`);
		}
		assert.ok(rect("[data-shop-build]").bottom <= rect("[data-shop-toolbar]").top, "actions above toolbar");
		assert.ok(rect("[data-shop-panel]").bottom <= rect("[data-shop-slice]").top, "inspector above slice");
		assert.ok(rect("[data-shop-slice]").bottom <= rect("[data-shop-composer]").top, "slice above prompt");
		assert.ok(
			rect("[data-shop-panel]").left >= rect("[data-shop-toolbar]").right ||
				rect("[data-shop-panel]").top >= rect("[data-shop-toolbar]").bottom,
			"toolbar clear of inspector",
		);
	}
	editor.style.removeProperty("inline-size");
	editor.style.removeProperty("block-size");
	// The panel floats over the stage and folds away; the toggle brings it back.
	await page.user.click(document.querySelector("[data-shop-panel-toggle]") as Element);
	await waitFor(() => assert.ok(document.querySelector("[data-shop-panel]") === null, "the panel folded"));
	await page.user.click(document.querySelector("[data-shop-panel-toggle]") as Element);
	await waitFor(() => assert.ok(document.querySelector("[data-shop-panel]") !== null, "the panel is back"));
	await page.user.click(document.querySelector('[data-shop-tab="scripts"]') as Element);
	await waitFor(() => {
		const boxes = [...document.querySelectorAll("textarea")].filter(
			(box) => (box as HTMLTextAreaElement).value.length > 100,
		);
		assert.ok(boxes.length > 0, "the script's text loaded into the editor");
	});
	const script = document.querySelector("[data-shop-project-editor] textarea") as HTMLTextAreaElement;
	await page.user.type(script, "# draft");
	const edited = script.value;
	assert.match(edited, /# draft/);
	await page.user.click(document.querySelector('[data-shop-tab="chat"]') as Element);
	await page.user.click(await page.screen.findByRole("button", { name: "Review edits" }));
	assert.equal(
		boxValue(document.querySelector("[data-shop-project-editor] textarea")),
		edited,
		"draft survives changing tabs",
	);
	assert.ok(!page.calls.log.some((call) => call.method === "build"), "review does not build stale code");
	page.calls.refuse(ProjectKind, "writeFile", new Error("Cannot save script."));
	await page.user.click(document.querySelector("[data-shop-save-script]") as Element);
	await waitFor(() =>
		assert.match(document.querySelector("[data-error-line]")?.textContent ?? "", /Cannot save script/),
	);
	assert.equal(
		boxValue(document.querySelector("[data-shop-project-editor] textarea")),
		edited,
		"failed save preserves draft",
	);
	await page.user.click(document.querySelector("[data-shop-discard]") as Element);
	await waitFor(() => assert.ok(document.querySelector("[data-shop-project-editor] textarea")));
	assert.notEqual(boxValue(document.querySelector("[data-shop-project-editor] textarea")), edited);
	await page.user.click(document.querySelector('[data-shop-tab="model"]') as Element);

	// Build is refused: its words show over the stage.
	page.calls.refuse(ProjectKind, "build", new Error("The build could not start."));
	await page.user.click(document.querySelector("[data-shop-build]") as Element);
	await waitFor(() =>
		assert.match(document.querySelector("[data-error-line]")?.textContent ?? "", /The build could not start\./),
	);

	// Asking the chat is refused: its words show, and the prompt stays. Shift+Enter makes a new line; Enter sends.
	page.calls.refuse(ProjectKind, "prompt", new Error("No chat here."));
	const ask = await page.screen.findByRole("textbox", { name: "Ask for a change" });
	await page.user.type(ask, "Make it taller");
	await page.user.keyboard("{Shift>}{Enter}{/Shift}");
	await page.user.type(ask, "and blue");
	assert.match(boxValue(ask) ?? "", /Make it taller\nand blue/, "Shift+Enter made a new line");
	await page.user.keyboard("{Enter}");
	await waitFor(() => assert.match(document.querySelector("[data-error-line]")?.textContent ?? "", /No chat here\./));
	assert.match(boxValue(ask) ?? "", /and blue/, "the prompt stays to try again");
});

it("moves a print job along its statuses with the primary button and its chips", async () => {
	const page = await componentPage({ as: "participant" });
	const job = await page.make(JobKind, {
		name: "Plate 1",
		input: { project: "Phone stand", minutes: 45, plate: 1 },
	});
	page.show(job, JobView);
	assert.equal(boxValue(await page.screen.findByRole("textbox", { name: "Minutes" })), "45");
	assert.equal(boxValue(await page.screen.findByRole("textbox", { name: "Project" })), "Phone stand");
	assert.equal(document.querySelector("[data-job]")?.getAttribute("data-job"), "queued");

	await page.user.click(await page.screen.findByRole("button", { name: "Mark sliced" }));
	await waitFor(() => assert.equal(document.querySelector("[data-job]")?.getAttribute("data-job"), "sliced"));
	await page.user.click(await page.screen.findByRole("button", { name: "Start printing" }));
	await waitFor(() => assert.equal(document.querySelector("[data-job]")?.getAttribute("data-job"), "printing"));
	await page.user.click(await page.screen.findByRole("button", { name: "Mark done" }));
	await waitFor(() => assert.equal(document.querySelector("[data-job]")?.getAttribute("data-job"), "done"));
	// Done requeues with its button; a status chip can set any status straight.
	await page.user.click(await page.screen.findByRole("button", { name: "Requeue" }));
	await waitFor(() => assert.equal(document.querySelector("[data-job]")?.getAttribute("data-job"), "queued"));
	await page.user.click(await page.screen.findByRole("button", { name: "Failed" }));
	await waitFor(() => assert.equal(document.querySelector("[data-job]")?.getAttribute("data-job"), "failed"));

	// Minutes save a whole number when the field loses its focus.
	const minutes = await page.screen.findByRole("textbox", { name: "Minutes" });
	await page.user.clear(minutes);
	await page.user.type(minutes, "60");
	await page.user.tab();
	await waitFor(() =>
		assert.ok(
			page.calls.log.some((call) => call.method === "update" && JSON.stringify(call.args).includes("60")),
			"the minutes call",
		),
	);

	// Without Write there is no button and no field.
	await page.setRole("viewer");
	await waitFor(() => assert.ok(page.screen.queryByRole("button", { name: "Failed" }) === null, "no chips"));
	assert.ok(page.screen.queryByRole("textbox", { name: "Minutes" }) === null, "no fields");
	await page.screen.findByText("Phone stand");
});

it("board: lists an idea, a project and a job with their statuses in a workspace", async () => {
	const page = await componentPage({ as: "editor" });
	await page.make(IdeaKind, { name: "Cable hook", input: { pitch: "Holds the cable" } });
	await page.make(ProjectKind, { name: "Phone stand", input: { folder: "projects/phone-stand-blue" } });
	await page.make(JobKind, { name: "Plate 1", input: { minutes: 45 } });
	// The board is a workspace kind's view: drawn here with the workspace it shows.
	page.render(<ShopBoard {...({ workspace: page.team } as WorkspaceViewProps)} />);
	await page.screen.findByText("Cable hook");
	assert.ok(document.querySelector('[data-shop-column="ideas"]') !== null, "the ideas column");
	assert.ok(document.querySelector('[data-shop-column="projects"]') !== null, "the projects column");
	assert.ok(document.querySelector('[data-shop-column="jobs"]') !== null, "the jobs column");
	await page.screen.findByText("Spark");
	await page.screen.findByText("Idea");
	await page.screen.findByText("Queued");
	await page.screen.findByText("45 min");
	await page.loaded();
	assert.ok(page.screen.queryByRole("button", { name: "New idea" }) !== null, "New idea is offered");
	assert.ok(page.screen.queryByRole("button", { name: "New project" }) !== null, "New project is offered");
	assert.ok(page.screen.queryByRole("button", { name: "New job" }) !== null, "New job is offered");
});

it("a printer's page: its status, its settings, asking it again, and switching its driver", async () => {
	const page = await componentPage({ as: "owner" });
	const printer = await seededPrinter(page);
	page.render(<PrinterProbe workspace={page.pi} thing={printer} />);
	await page.loaded();
	const name = await page.screen.findByRole("textbox", { name: "Name" });
	assert.equal(boxValue(name), "Bambu Lab H2C");
	assert.equal(document.querySelector("[data-printer-driver]")?.getAttribute("data-printer-driver"), "bambu");
	assert.ok(page.screen.queryByRole("button", { name: "Bambu Lab (LAN)" }) !== null, "the driver chips");
	await page.screen.findByText("Not asked yet", { selector: "[data-shop-printer-state]" }).catch(async () => {
		await page.screen.findByText("Not asked yet");
	});

	// Asking the printer again: a refusal from the server says why below the controls.
	page.calls.refuse(PrinterKind, "refresh", new Error("the printer did not answer: No route to host"));
	await page.user.click(await page.screen.findByRole("button", { name: "Ask the printer" }));
	await waitFor(() =>
		assert.match(
			document.querySelector("[data-error-line]")?.textContent ?? "",
			/the printer did not answer: No route to host/,
			"its words",
		),
	);

	// Switching the driver to "By hand": the manual state chips appear.
	await page.user.click(await page.screen.findByRole("button", { name: "By hand" }));
	await waitFor(() =>
		assert.equal(document.querySelector("[data-printer-driver]")?.getAttribute("data-printer-driver"), "manual"),
	);
	await page.screen.findByText("State");
	assert.ok(document.querySelector("[data-shop-set-state]") !== null, "the manual state chips");
});

it("a printer's page without Write: no button, no fields, the name as text", async () => {
	const page = await componentPage({ as: "viewer" });
	const printer = await seededPrinter(page);
	page.render(<PrinterProbe workspace={page.team} thing={printer} />);
	await page.loaded();
	await page.screen.findAllByText("Bambu Lab H2C");
	assert.ok(page.screen.queryByRole("button", { name: "Ask the printer" }) === null, "no refresh button");
	assert.ok(page.screen.queryByRole("textbox", { name: "Name" }) === null, "no name field");
});

it("the dashboard at Pi: printers, the board's columns across places, and the library of the workspace", async () => {
	const page = await componentPage({ as: "owner" });
	await page.make(IdeaKind, { name: "Cable hook", input: { pitch: "Holds the cable" } });
	await page.make(JobKind, { name: "Plate 1", input: { minutes: 45 } });
	page.render(<Dashboard workspace={page.pi} />);
	// The printer seeded in Pi sits in the printers row.
	await page.screen.findByText("Bambu Lab H2C");
	// The board lists a thing made below Pi (in Team).
	await page.screen.findByText("Cable hook");
	await page.screen.findByText("Plate 1");
	await page.screen.findByText("45 min");
	assert.ok(document.querySelector('[data-shop-column="ideas"]') !== null, "the ideas column");
	assert.ok(document.querySelector('[data-shop-column="jobs"]') !== null, "the jobs column");

	// The library: the modelling workspace's models, from the workshop's scan.
	await page.screen.findByText("Library");
	const model = await waitFor(() => {
		const card = document.querySelector('[data-shop-file="exports/phone_stand_blue_h2c.3mf"]');
		assert.ok(card !== null, "the model card");
		return card;
	});
	// A press opens it in the 3D viewer.
	await page.user.click(model);
	const dialog = await page.screen.findByRole("dialog");
	await waitFor(() =>
		assert.ok(dialog.querySelector("[data-shop-model-canvas]") !== null, "the 3D canvas in the dialog"),
	);
	await page.user.click(dialog.querySelector("[data-shop-preview-close]") as Element);
	await waitFor(() => assert.ok(page.screen.queryByRole("dialog") === null, "the dialog closed"));

	const sort = (await page.screen.findByRole("combobox", { name: "Sort library" })) as HTMLSelectElement;
	sort.value = "name";
	sort.dispatchEvent(new Event("change", { bubbles: true }));
	await waitFor(() =>
		assert.match(document.querySelector("[data-shop-library] output")?.textContent ?? "", /Name A–Z/),
	);
	assert.equal(
		model,
		document.querySelector('[data-shop-file="exports/phone_stand_blue_h2c.3mf"]'),
		"sort retains the row",
	);
	// The search narrows the shelf.
	const search = await page.screen.findByRole("textbox", { name: "Search the library" });
	await page.user.type(search, "phone stand");
	await waitFor(() => assert.ok(page.screen.queryByRole("button", { name: /demo/i }) === null, "nothing else shows"));
	await page.screen.findByText("phone_stand_blue_h2c.3mf");

	// Images shelf.
	await page.user.clear(search);
	await page.user.click(await page.screen.findByRole("tab", { name: /Images/ }));
	await waitFor(() =>
		assert.ok(
			document.querySelector('[data-shop-file="renders/phone_stand_blue_plate.png"]') !== null,
			"the render is on the images shelf",
		),
	);
});

it("the Home tile tells Home its title and opens the print shop app", async () => {
	const page = await componentPage({});
	const told: (HomeTile | null)[] = [];
	page.render(
		<div data-tile-part="">
			<PrintShopTile onTile={(tile) => told.push(tile)} />
		</div>,
	);
	await waitFor(() => assert.equal(told.at(-1)?.title, "Print shop"));
	assert.equal(told.at(-1)?.path, homePath([], PrintShopApp));
	assert.equal(document.querySelector("[data-tile-part]")?.childElementCount, 0);
});

it("the app draws the dashboard at home: every idea, project and job below Pi, with the printers and the library", async () => {
	const page = await componentPage({ as: "owner" });
	page.render(<PrintShopAppView root={null} path={[]} focus={null} route={undefined as never} />);
	await page.screen.findByText("Idea queue");
	await page.screen.findByText("Projects");
	await page.screen.findByText("Print queue");
	await page.screen.findByText(/Bambu Lab H2C/);
	await page.screen.findByText("Library");
	await page.make(IdeaKind, { name: "Desk tray", input: { pitch: "For the drawer" } });
	await page.screen.findByText("Desk tray");
	await page.screen.findByText("Spark");
});

it("New idea on the dashboard puts the cursor in the home's prompt box", async () => {
	const page = await componentPage({ as: "owner" });
	page.render(<Dashboard workspace={page.pi} />);
	await page.loaded();
	await page.user.click(await page.screen.findByRole("button", { name: "New idea" }));
	await waitFor(() =>
		assert.equal((document.activeElement as HTMLElement | null)?.id, "shop-hero-input", "the prompt box focused"),
	);
});

/** The page's frame, drawing what the address shows (the address is at the app). */
function Frame() {
	const shown = usePageView();
	return <PageView page={shown} current />;
}

it("the app: pressing an idea or a project row opens it in the app; the back link returns to the dashboard", async () => {
	const page = await componentPage({ as: "owner", address: "/?app=paul.print-shop.app" });
	page.render(<Frame />);
	// The app opens on the dashboard.
	await page.screen.findByText("Library");
	// Things made below Pi show in the board's lists.
	await page.make(IdeaKind, { name: "Cable hook", input: { pitch: "Holds the cable" } });
	await page.make(ProjectKind, { name: "Phone stand", input: { folder: "projects/phone-stand-blue" } });
	await page.screen.findByText("Cable hook");
	await page.screen.findByText("Phone stand");
	await page.loaded();

	// Pressing the idea's row opens the idea's view in the app.
	await page.user.click(page.screen.getByRole("link", { name: /Cable hook/ }));
	await waitFor(() => assert.ok(document.querySelector("[data-idea]") !== null, "the idea's view is drawn"), {
		timeout: 5000,
	});
	await page.screen.findByRole("textbox", { name: "Pitch" });

	// The back link returns to the dashboard; pressing the project's row opens the project's page.
	await page.user.click(document.querySelector("[data-shop-back]") as Element);
	await page.screen.findByText("Library");
	await page.screen.findByText("Phone stand");
	await page.loaded();
	await page.user.click(page.screen.getByRole("link", { name: /Phone stand/ }));
	await waitFor(() => assert.ok(document.querySelector("[data-project]") !== null, "the project's page is drawn"), {
		timeout: 5000,
	});
	await page.screen.findByRole("button", { name: "Build" });
});

it("the home's prompt box: type what to make, Start makes the idea and asks its chat to design it", async () => {
	const page = await componentPage({ as: "owner" });
	page.render(<Dashboard workspace={page.pi} />);
	await page.loaded();
	assert.ok(document.querySelector("[data-shop-hero-composer]") !== null, "the prompt box at the top");
	const box = await page.screen.findByRole("textbox", { name: "Start a new idea" });
	assert.ok(document.querySelector("[data-shop-dictate]") !== null, "the dictation button");
	assert.ok(document.querySelector("[data-shop-hero-composer] input[type=file]") !== null, "the image picker");
	await page.user.type(box, "A sleeping kitten curled on a desk");
	page.calls.refuse(IdeaKind, "prompt", new Error("No chat here."));
	await page.user.click(document.querySelector("[data-shop-start]") as Element);
	// The idea was made with its pitch, and the board lists it.
	await waitFor(() =>
		assert.ok(
			page.calls.log.some(
				(call) => call.method === "makeThing" && JSON.stringify(call.args).includes("sleeping kitten"),
			),
			"the make call",
		),
	);
	await page.screen.findByText("A sleeping kitten curled on a desk");
	// Its chat was asked for the first design; the refusal shows.
	await waitFor(() => assert.match(document.body.textContent ?? "", /No chat here\./));
});

it("model intake: drop a source link and a file, refuse sliced jobs, keep the source", async () => {
	const page = await componentPage({ as: "owner" });
	page.render(<Dashboard workspace={page.pi} />);
	await page.loaded();
	const zone = document.querySelector("[data-shop-import]") as HTMLDetailsElement;
	const drop = (input: string | File) => {
		const data = new DataTransfer();
		if (typeof input === "string") data.setData("text/uri-list", input);
		else data.items.add(input);
		zone.dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }));
	};
	const source = "https://cdn.thingiverse.com/thing/assets/wheel.obj";
	drop(source);
	await waitFor(() => assert.equal(zone.querySelector("a")?.href, source));
	assert.ok(zone.open);
	drop(new File(["no"], "plate.gcode.3mf"));
	await page.screen.findByText(/Choose one unsliced/);
	drop(new File(["v 0 0 0"], "wheel.obj"));
	await waitFor(() => assert.equal(zone.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled, false));
	assert.equal(zone.querySelector("a")?.href, source);
});
