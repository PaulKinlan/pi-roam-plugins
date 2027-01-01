// Check the index, not a newer or partially staged copy of a file on disk.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
const git = (...args) => execFileSync('git', args, {encoding: 'utf8'});
const files = new Set(git('ls-files', '-z').split('\0'));
const {workspaces, chord} = JSON.parse(git('show', ':package.json'));
const readme = git('show', ':README.md');
const plugins = [...files].filter(f => /^[^/]+\/plugin\.json$/.test(f)).map(f => f.split('/')[0]);
assert.deepEqual(chord.plugins.toSorted(), plugins.sort(), 'Keep chord.plugins in sync with plugin folders');
for (const dir of plugins) {
  assert.match(dir, /^[a-z][a-z0-9-]+$/);
  assert.ok(workspaces.includes(dir), `Add ${dir} to package.json workspaces`);
  assert.ok(files.has(`${dir}/README.md`), `Write ${dir}/README.md`);
  assert.ok(readme.includes(`](${dir}/)`), `Link ${dir}/ in README.md`);
}
