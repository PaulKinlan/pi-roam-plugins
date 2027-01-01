# Print shop

A full 3D printing shop for the Bambu Lab H2C and any other printer, in Pi: a dashboard with each printer's live
status, a library of everything in the `~/Work/modelling` workspace (models open in 3D), ideas, modelling projects you
can scan, build, verify, edit and ask an agent to change, and a print queue.

## Install this plugin only

[Download print-shop.zip](https://github.com/PaulKinlan/pi-roam-plugins/releases/latest/download/print-shop.zip) and extract it to a permanent location on the Pi Roam machine. From the directory containing `print-shop/`, run:

```sh
pi-roam plugin install "$PWD/print-shop"
```

Requires Pi Roam 1.12 and Node.js 26.15.1 or newer. No `npm install` or other plugin from this repository is needed. You can also use the same commands from the repository root. Review the source before installing. [Updates and removal](https://github.com/PaulKinlan/pi-roam-plugins#update-or-remove-one-plugin).

## Try it without a printer

> Save an idea called Cable hook with the pitch “Holds the cable”. Set it to Exploring with impact 4. Don't build or print anything.

![Cable hook idea in the Exploring stage with the impact and effort controls and design prompt](screenshots/idea.png)

For a queue example, ask **“Add a 42-minute test bracket to my Print shop queue and show the queue.”** The agent can use these Code Mode calls:

```js
await tools.paul__print_shop__job__make({ name: 'Test bracket', minutes: 42 });
return await tools.paul__print_shop__job__queue({});
```

The first call creates a persistent job. Repeat only the second call to check its status. The list is for planning; adding a job doesn't send instructions to a physical printer.

## Before using hardware

Start with **By hand** if you don't have the external Bambu LAN helper. The workspace, printer helper and project build scripts are not included. Keep credentials out of chats and project notes. Review build scripts before running them on the Pi machine. Verify the model dimensions, material, orientation and slicer preview before printing. If status looks stale, check the reading time and use **Refresh** rather than relying on the saved report.

## Getting started

0. **The dashboard**: Home's *Print shop* tile (or the command palette → Switch app → *Print shop*) opens it — printer
   cards on top, the board columns (Ideas, Projects, Print queue) below, then the Library of the workspace's files.
   Reload the page once after installing so the new page scripts load.
1. **The library**: a scan of the whole modelling workspace — every `.3mf`, `.stl` and `.obj` (exports first), every
   image, every script. Models open in a 3D viewer (drag to turn, shift-drag to pan, wheel to zoom, double-click to
   reset); images open as pictures. *Rescan* reads the workspace again.
2. **A project's page is a 3D editor**: the model fills a dark stage with a toolbar over it — Iso/Front/Right/Top,
   Edges, X-ray, Plate, a Z-slice slider — Build, Verify and Scan at the top, the size/triangles/H2C fit below, and a
   prompt box (*Ask*) at the bottom that sends a change to the project's chat; the side panel has tabs for the Model
   (exports, last run output, checks, parts to hide or show), Scripts (the editor) and Details (folder, notes, files).
   *New idea* opens a form with a pitch text box, scores, tags and notes (the name is proposed from the
   pitch). *New project* picks a project folder the scan found (or a typed one), and opens its page: the model in 3D,
   **Build** (runs its build script), **Verify** (runs `scripts/verify_model.py`), the last run's output, a script
   editor (read and save text files of the workspace) and **Ask for a change** — a prompt to the project's chat, a
   session of an agent working in the project's folder in the modelling workspace (the same chat answers later
   prompts).
3. **Printers**: the Bambu Lab H2C is seeded in Pi (its host, serial and access code come from the workspace's `.env`
   until set on its page). *Add printer* makes more, of any brand: driver *Bambu Lab (LAN)* reads through
   `scripts/bambu.py` (with the printer's host, serial and access code in its environment), or *By hand* with its
   state set on its page. Each printer's page shows state, job, progress, temperatures, nozzles and AMS trays, and its
   configuration.
4. **Ideas and the queue**: capture ideas with a pitch and score; queue print jobs with their project, plate,
   filament and minutes. A session's agent can do all of it from code mode, and every session's prompt carries what
   it holds.

## What it adds

| Thing | Kind | What it is for |
| --- | --- | --- |
| Idea | `paul.print-shop.idea` | Something worth designing or printing: a pitch, a status (spark → exploring → planned → building → shipped, or parked), an impact and effort score (0–5), tags and notes — and a chat (*Ask to design and build it*) whose agent designs and builds it in the modelling workspace. |
| Modelling project | `paul.print-shop.project` | A project tied to a folder (or script) in the modelling workspace: stage, notes, the files a scan found and the checks (a script newer than its export, no render yet…), its build script and last run, its files edited in place, and its chat. |
| Print job | `paul.print-shop.job` | One print in the queue or its history: queued → sliced → printing → done (or failed, cancelled), with project, plate, filament, minutes and notes. |
| Printer | `paul.print-shop.printer` | A printer: its name, the state, job, progress, temperatures, nozzles and trays it last reported, and how it is reached (driver, host, serial, access code, model, nozzle, build volume, notes). One H2C is seeded in Pi; more are made. |
| Workshop | `paul.print-shop.workshop` | One in Pi: the scan of the whole modelling workspace (models, images, scripts, project folders), what the library shows. |
| Print shop | `paul.print-shop.shop` | A workspace kind whose board shows the printer's last state and three columns of its ideas, projects and print jobs. |
| Print shop app | `paul.print-shop.app` | The dashboard the Home tile and Switch app open. |

### The modelling workspace

The workspace defaults to `~/Work/modelling` (set `PRINT_SHOP_WORKSPACE` in Pi's environment to point elsewhere).
Project folders are relative to it (`projects/phone-stand-blue`, `projects/gridfinity_drawer.py`); writes and edits
are confined to it and to text files.

### The printer driver

*Bambu Lab (LAN)* runs the workspace's `uv run python scripts/bambu.py status --json` with the printer's host,
serial and access code in its environment (an empty host reads the workspace's `.env`, as before). When the printer
can't be reached, the last reading stays and the reason shows where the status does. `.env` credentials are never
read by this plugin itself.

## Agent tools

In code mode (`api("paul__print_shop__idea")`, and likewise for `project`, `job` and `printer`):

- **idea**: `make`, `update`
- **project**: `status`, `make`, `update`, `scan`, `build`, `verify`, `prompt`, `read-file`, `write-file`, `set-script`
- **job**: `queue`, `make`, `update`
- **printer**: `status`, `refresh`, `rename`, `configure`, `set-state`
- **workshop**: `scan`

`printer.status({printer})` reads the stored report without contacting the printer. `printer.refresh({printer})`
asks for a new reading. Both show a live printer card in chat, with Refresh only for people who can ask the printer.

`job.queue({workspace})` shows active jobs visible at that place, including inherited jobs, not descendant workspaces.
Omit `workspace` for the session. This is the Print Shop list, not the printer firmware’s queue. Printing jobs come
first, then sliced, then queued, oldest first within each stage. The total adds known estimates, not time remaining.
Each reader sees the current jobs they can access, which can differ from the agent’s original result.

Each session's agent also gets a short note in its prompt with the ideas, projects, jobs, printer and workshop it
holds. A project's chat is a session made under the project's place, so its agent holds the project and can call the
same project tools (`build`, `verify`, `read-file`, `write-file`…) besides its own coding tools and bash.

## Develop

Run `npm ci` at the repository root, then from this plugin folder:

```sh
npm run check
npm test
npm run test:page
```

`test:page` runs the views in a page of a real browser (Chrome or Chromium; `CHROMIUM_BIN` names one it doesn't find).
`viewer/` holds the modelling workspace's own zero-dependency WebGL2 model viewer, vendored (`math.js`, `parsers.js`,
`renderer-webgl2.js`); Biome and tsc skip its JS and use the `.d.ts` beside it.
