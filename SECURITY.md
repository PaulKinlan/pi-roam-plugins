# Before sharing a plugin

This repository is public. Use synthetic fixtures for docs and tests. Never include real tokens, session exports, device codes, printer identifiers, private repository data, environment files, private keys or personal configuration. Keep secrets in the operator's environment or credential store. Never paste a secret into an issue or a scanner exception.

## Enable local checks for each clone

Install [Gitleaks](https://github.com/gitleaks/gitleaks/releases) v8.30.1 on your PATH or place the verified executable at `.git/tools/gitleaks`. Review the hooks before enabling them. If you already have hooks, integrate the checks into those instead of replacing them.

```sh
git config --local core.hooksPath .githooks
bash scripts/guard.sh history
```

The hooks require Bash 4+, Git and Gitleaks. The commit hook checks staged names and scans the index. It also checks that top-level plugin manifests in the index have workspace entries, a README and a listing in the root README. The push hook checks history across local refs. The packager scans history and the extracted ZIP contents. Missing scanners and findings stop these operations. These are local guards, not server enforcement. A new clone doesn't inherit Git configuration.

## Manual review

- Stage specific files. Inspect `git diff --cached --stat` and `git diff --cached` locally. Check lockfiles for private URLs and generated code for embedded data. Inspect images visually, including the edges, and strip metadata. The scanner cannot reliably spot private information or text in images.
- Don't upload archives from the working directory. Use the package script on a clean commit. Review each ZIP and verify checksums before sharing.
- If a secret is found, stop. Remove it from the staged files and any affected commits. If it may have left the machine, revoke or rotate it immediately, notify the maintainer privately and coordinate cleanup of history and releases. A later deletion alone doesn't remove it from Git.

## Dependency checks

`bash scripts/package-plugins.sh` audits the workspace and each standalone plugin lockfile with npm before building a release. Moderate or higher findings and registry failures block packaging. To repeat the checks for the current two lockfiles:

```sh
npm audit
npm audit --prefix mcp-apps --workspaces=false
```

npm uses only the install root's `overrides`. Keep fixes in both manifests until upstream pins are safe. Check fresh installs and the MCP clock and budget demos before removing an override. A clean audit covers known advisories for those dependency trees, not a separately installed Pi Roam server.
