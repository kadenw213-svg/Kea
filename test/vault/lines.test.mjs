// One-line notes in a project's vault (electron/core/vault/lines.cjs), as the window calls them (`lines:*` with the
// folder a tool works in), and the older notes file going once it is folded in (fold.retire, docs/contracts/stage5.md).
//   node --test test/vault/lines.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const V = require('../../electron/core/vault/index.cjs');

function scratch() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-lines-'));
  const root = path.join(dir, 'spaces');
  fs.mkdirSync(path.join(root, 'Media', 'Pipelines', 'Ads'), { recursive: true });
  fs.writeFileSync(path.join(root, 'Media', '.kea-space.json'), '{"name":"Media"}');
  const outside = path.join(dir, 'Cooking');
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(outside, '.kea-project.json'), '{"name":"Cooking"}');
  const v = V.open({ root, profile: path.join(dir, 'profile'), now: () => new Date('2026-12-23T09:00:00') });
  return { dir, root, outside, v };
}

test('a folder’s notes are the notes of the project it is in: a workspace, a project folder, else Home', async () => {
  const s = scratch();
  try {
    await s.v.op('lines:add', { dir: path.join(s.root, 'Media', 'Pipelines', 'Ads'), notes: [{ text: 'Ads run 15 seconds.', category: 'decisions' }], src: 'pipeline Ads' });
    assert.match(s.v.vault.notes.read('Media', 'decisions').body, /- Ads run 15 seconds\. <!-- \{"id":"n\w+","at":"2026-12-23","src":"pipeline Ads"\} -->/);
    await s.v.op('lines:add', { dir: s.outside, notes: [{ text: 'Recipes cost under $5 a serving.' }] });
    assert.equal((await s.v.op('lines:read', { dir: s.outside })).total, 1);
    await s.v.op('lines:add', { dir: path.join(s.dir, 'nowhere', 'deep'), notes: [{ text: 'A loose pipeline keeps its notes in Home.' }] });
    assert.match(s.v.vault.notes.read('', 'facts').body, /A loose pipeline/);
    assert.equal((await s.v.op('lines:read', { dir: path.join(s.root, 'Media') })).total, 1, 'nothing crosses into another project');
  } finally {
    fs.rmSync(s.dir, { recursive: true, force: true });
  }
});

test('a line that ended is not read; a newer line about the same thing replaces the older one; history is bounded', async () => {
  const s = scratch();
  try {
    const p = s.v.lines.at(s.outside);
    s.v.lines.add(p, [{ text: 'Ana is away this week.', category: 'people', until: '2026-12-20' }, { text: 'Posting cadence: three videos a week.', category: 'decisions' }]);
    assert.deepEqual(s.v.lines.read(p).lines.map((l) => l.replace(/ \(id.*$/, '')), ['- [Decisions] Posting cadence: three videos a week.']);
    const said = s.v.lines.add(p, [{ text: 'Posting cadence: five videos a week.', category: 'decisions' }]);
    assert.match(said[0], /^Replaced “Posting cadence: three videos a week\.”/);
    for (let i = 0; i < 40; i++) s.v.lines.add(p, [{ text: `Posting cadence: ${i + 6} videos a week.`, category: 'decisions' }]);
    const body = s.v.vault.notes.read(p, 'decisions').body;
    assert.equal(body.split('## Earlier versions')[1].trim().split('\n').length, 30);
    assert.equal(s.v.lines.all(p).filter((l) => l.cat === 'Decisions').length, 1);
  } finally {
    fs.rmSync(s.dir, { recursive: true, force: true });
  }
});

test('the older notes file of a project is folded in, copied to the profile’s backups and removed when the project is first used', async () => {
  const s = scratch();
  try {
    fs.writeFileSync(path.join(s.outside, '.kea-memory.md'), '## Facts\n- The safe code changes on the 1st.\n');
    const r = await s.v.op('lines:read', { project: s.outside });
    assert.match(r.lines[0], /The safe code changes on the 1st/);
    assert.equal(fs.existsSync(path.join(s.outside, '.kea-memory.md')), false);
    const kept = fs.readdirSync(path.join(s.dir, 'profile', 'backups', '2026-12-23', 'vault-fold'));
    assert.equal(kept.length, 1);
    assert.equal(fs.readFileSync(path.join(s.dir, 'profile', 'backups', '2026-12-23', 'vault-fold', kept[0], '.kea-memory.md'), 'utf8'), '## Facts\n- The safe code changes on the 1st.\n');
  } finally {
    fs.rmSync(s.dir, { recursive: true, force: true });
  }
});
