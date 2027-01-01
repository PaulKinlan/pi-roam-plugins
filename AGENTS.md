# Maintaining PaulKinlan/pi-roam-plugins

For every new Pi Roam plugin, use a dedicated top-level folder here. If a plugin started elsewhere, bring over reviewed source files only. Keep each plugin independently installable. Do not add local state, machine configuration or an entire home-directory tree.

1. Add the folder to `workspaces` and `chord.plugins` in `package.json`. Keep shared libraries out of `chord.plugins`. Refresh the lockfile with `npm install --package-lock-only --ignore-scripts` and review the diff.
2. Add a README with prerequisites, individual installation, a chat prompt, tool examples, expected results, safety advice and troubleshooting. Include a real Chromium screenshot with synthetic data when possible. Add a row and ZIP link to the root README. Don't advertise a ZIP as available before release.
3. Run plugin checks and relevant tests. Check a standalone install, especially if a package needs local dependencies. Keep runtime dependencies out of sibling plugin directories.
4. Before committing or pushing, follow SECURITY.md. Stage explicit reviewed paths only. Inspect staged changes, including screenshots, bundled files and generated artifacts. Use synthetic examples, never personal machine data. Do not disable hooks. Stop if the scanner is missing or a finding is unresolved.
5. Commit the new plugin and its registration, then push the reviewed commits to `PaulKinlan/pi-roam-plugins` (public; assume anyone can read every commit). Do not push unrelated changes, change visibility or publish to npm. If another agent is editing shared files, coordinate before committing. Build individual ZIPs for a release with `bash scripts/package-plugins.sh`; review before uploading. Keep existing snapshot tags intact.
