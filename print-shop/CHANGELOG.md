## [0.3.0]

### Changed (a project's page is a 3D editor)

- The project page is now a full 3D editor: a dark stage where the selected export fills the view, with tools floating
  over it — view presets (Iso / Front / Right / Top), Edges, X-ray, Plate, Z-slice with a height slider, Build, Verify
  and Scan at the top, the model's size, triangles, H2C fit and body count bottom-left, and the prompt box (Ask) at the
  bottom with a link to the project's chat.
- A side panel with tabs: Model (exports to pick, the last run's output, checks, parts with colour swatches to hide
  or show each body), Scripts (the script editor, loaded only when the tab shows), Details (folder, summary, tags,
  notes, files).
- The viewer learned the controls the editor needs: named presets, edges/X-ray/plate options, part visibility, Z slice
  and view reset.

### Changed (an idea's page is a studio)

- An idea's page is now a studio like a project's: a dark blueprint stage with its brief in the middle (headline,
  scores as meters, tags, notes), the stage pills floating top-left with a line saying what the stage means, and a
  prompt box at the bottom: *Ask to design and build it* sends the idea (pitch, scores, status, notes and the
  modelling workspace's rules) to the idea's chat — an agent session that designs and builds it there (script, exports,
  verified renders) and can make a project thing for it with the print shop's tools. The panel holds the brief's fields.
- Ideas have a chat (`work.chat`, `prompt`) like projects: an idea living in a session sends to that session; else a
  chat of its own starts under its place, or under Pi.

### Fixed

- The scan's checks and the last build or verify run's output (its warnings included) now go into every prompt to the
  project's chat, the first message and later ones, so "fix the warnings" works without pasting anything; a *Ask the
  agent to fix this* button by the run output and the checks fills the prompt box with that request; a new
  `project__status` agent tool reads the stage, checks and last run on demand.

- Pressing an idea, project, job or printer on the dashboard did nothing: the app drew the dashboard whatever the
  address focused. The app now has its own piece of the address and hosts the focused target's view (a project's
  page, an idea's view, a printer's page) in place of the dashboard, with a "← Print shop" link back to it.

### Added

- The dashboard (the Home tile and the app switcher) now has three parts: a row of printer cards (state, job, progress,
  temperatures, tray colours, Ask), the board columns across places, and the library of the modelling workspace.
- The library: every model (.3mf, .stl, .obj), image and script in the workspace from a new seeded *workshop* thing's
  scan, with tabs, search, and a preview: models open in a 3D viewer (the workspace's own WebGL2 renderer, vendored)
  with size, triangles and H2C fit; images open as pictures; Rescan re-reads the workspace.
- Project pages: the model in 3D (choose among its exports), Build (runs its build script in the workspace), Verify
  (runs scripts/verify_model.py with the packages 3MF needs), the last run's output, a script editor that reads and
  saves text files of the workspace, and a chat: a prompt starts (or continues) a session of an agent working in the
  project's folder.
- Printers: more than one, of any brand — a printer has a configuration (driver: Bambu Lab over LAN, or by hand;
  host, serial, access code, model, nozzle, build volume, notes), editable on its page; manual printers have their
  state set by hand; a host given reaches that printer (passed to bambu.py's environment).
- "+ New" forms for ideas (pitch text box, impact and effort, tags, notes; the name proposed from the pitch), projects
  (picks a folder the workshop found, or a typed one), print jobs (project, filament, minutes, plate) and printers
  (driver, model, where it is).
- Agent tools: `project__build`, `project__verify`, `project__prompt`, `project__read-file`, `project__write-file`,
  `project__set-script`, `printer__configure`, `printer__set-state`, and the workshop's `scan` tool with its prompt
  note. A project's chat is made under the project's place so its agent holds the project and its tools answer to it.
- German and English texts for all of it.

## [0.1.0]

### Added

- Ideas: a pitch, a status from spark to shipped (or parked), an impact and effort score, tags and notes; a view whose
  status chips, score chips and fields save as you go; agent tools `make` and `update`.
- Modelling projects: a folder (or script) in the `~/Work/modelling` workspace, its stage and notes, and the scripts,
  folder files, exports, renders and checks a scan finds; rescans on a new folder and by its Scan button; agent tools
  `make`, `update` and `scan`.
- Print jobs: queued → sliced → printing → done (or failed, cancelled), with project, plate, filament, minutes and
  notes; a primary next-step button; agent tools `make` and `update`.
- The printer: one seeded in Pi with its name and the live status it reports through the workspace's `bambu.py`
  (state, job, progress, temperatures, nozzles, AMS trays); rename with Edit, ask again with Write; agent tools
  `refresh` and `rename`. The last reading stays when the printer can't be reached, with the reason.
- The print shop workspace kind: a board of three columns (ideas, projects, print jobs) with each row's status and
  the printer's last state above them, and a New button per column.
- A dashboard app (`paul.print-shop.app`) and its tile on Home: the printer's strip above three columns listing every
  idea, project and print job below the place it is drawn at (sessions and places below, Pi at home), rows linking to
  their things with a status chip, Show more for longer lists, and a New button per column where the reader may make.
- A note in every session agent's prompt listing the ideas, projects, jobs and printer it holds.
- English and German texts.
