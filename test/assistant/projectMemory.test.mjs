// The notes file a project folder keeps (src/lib/projectMemory.ts, .kea-memory.md), which the project builder and the
// pipelines' notes step still write and the vault folds in at every start (docs/contracts/stage6.md): it round-trips,
// and an unchanged file is never rewritten. (What the AI saves while chatting goes to the vault: test/vault.)
// Bundled for Node the way the app bundles it, with Kea's file API kept in memory.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const disk = new Map();
let M;
before(async () => {
  globalThis.window = {
    api: {
      settings: { set() {}, get: async () => ({}), onChange() {} },
      readFile: async (p) => {
        if (!disk.has(p)) throw new Error('ENOENT');
        return { path: p, name: path.basename(p), data: disk.get(p) };
      },
      writeFile: async (p, data) => void disk.set(p, data)
    }
  };
  globalThis.document = { documentElement: { style: { setProperty() {} }, dataset: {}, classList: { toggle() {} } } };
  const out = path.join(os.tmpdir(), `kea-project-memory-${process.pid}.cjs`);
  await require('esbuild').build({ entryPoints: [path.resolve(here, '../../src/lib/projectMemory.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
  M = require(out);
  fs.rmSync(out, { force: true });
});

const P = { dir: 'C:\\Kea cloud\\Context folders\\YMCA', name: 'YMCA front desk', kind: 'work', exclude: [] };
const text = () => new TextDecoder().decode(disk.get(M.memoryPath(P.dir)));

test('the notes file sits in the folder as .kea-memory.md and round-trips by category', () => {
  assert.equal(M.memoryPath(P.dir), 'C:\\Kea cloud\\Context folders\\YMCA\\.kea-memory.md');
  const notes = [
    { id: 'a1', cat: 'People and availability', text: 'Ana Ruiz runs Saturday shifts.' },
    { id: 'b2', cat: 'Preferences', text: 'Sign reminders as Kaden, front desk lead.' }
  ];
  const md = M.writeMemoryText('YMCA front desk', notes);
  assert.match(md, /## Preferences\n- Sign reminders/);
  assert.ok(md.indexOf('## People and availability') < md.indexOf('## Preferences'), 'categories in a fixed order');
  assert.deepEqual(M.parseMemory(md).map((n) => n.text).sort(), notes.map((n) => n.text).sort());
});

test('a file is written only when its notes change (an unchanged file never syncs)', async () => {
  disk.clear();
  const notes = { facts: [{ id: 'a1', cat: 'Preferences', text: 'Keep reminder emails under 80 words.' }] };
  await M.saveNotes(P, notes);
  assert.deepEqual(M.parseMemory(text()).map((n) => n.text), ['Keep reminder emails under 80 words.']);
  let writes = 0;
  const w = globalThis.window.api.writeFile;
  globalThis.window.api.writeFile = async (p, d) => (writes++, w(p, d));
  await M.saveNotes(P, await M.readNotes(P.dir));
  assert.equal(writes, 0);
  globalThis.window.api.writeFile = w;
});
