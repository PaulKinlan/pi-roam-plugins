#!/usr/bin/env bash
# Run at the repository root. Only reviewed, committed plugin trees enter a release.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
if [[ -n $(git status --porcelain) ]]; then echo 'Commit or set aside pending changes first.' >&2; exit 1; fi
bash scripts/guard.sh history
# Workspace overrides do not apply when a ZIP is installed on its own.
npm audit --audit-level=moderate
out="release-zips/$(git rev-parse --short HEAD)"
mkdir -p "$out"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
node --input-type=module <<'JS' > "$tmp/list"
import {readFileSync,readdirSync,existsSync} from 'node:fs';
import assert from 'node:assert/strict';
const {chord,workspaces}=JSON.parse(readFileSync('package.json'));
const found=readdirSync('.').filter(d=>existsSync(`${d}/plugin.json`));
assert.deepEqual(chord.plugins.toSorted(),found.sort(),'Update chord.plugins before releasing');
for (const d of found){
 assert.match(d,/^[a-z][a-z0-9-]+$/);
 assert.ok(workspaces.includes(d)&&existsSync(`${d}/README.md`),`Missing workspace or README: ${d}`);
 console.log(d);
}
JS
while read -r plugin; do
  git archive --format=zip -o "$tmp/$plugin.zip" HEAD -- "$plugin/"
  unzip -q "$tmp/$plugin.zip" -d "$tmp/unpacked"
  if [[ -f "$tmp/unpacked/$plugin/package-lock.json" ]]; then
    npm audit --prefix "$tmp/unpacked/$plugin" --workspaces=false --audit-level=moderate
  fi
  pi-roam plugin check "$tmp/unpacked/$plugin"
done < "$tmp/list"
bash scripts/guard.sh archive "$tmp/unpacked"
cp "$tmp"/*.zip "$out/"
(cd "$out" && sha256sum -- *.zip > SHA256SUMS)
echo "Archives ready for manual review: $out"
