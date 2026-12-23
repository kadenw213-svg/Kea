// The Sessions area's pure helpers (src/lib/sessionsCore.ts): grouping by folder (a linked folder wins over where it
// ran, however the path is written), names, filters (Kea's own runs hidden unless named), warnings for modes that
// skip permission checks.
//   node --test test/sessions/core.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundleWith } from '../../packs/pipelines/test/stubBundle.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const C = await bundleWith("export * from '../../../src/lib/sessionsCore';", {}, path.join(here, '../../packs/pipelines/lib'));
const s = (key, folder, last, extra = {}) => ({ key, cli: key.split(':')[0], id: key.split(':')[1], folder, start: last - 1000, last, title: '', firstPrompt: `prompt ${key}`, messages: 2, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, files: [], kea: false, ...extra });

test('grouped by folder: the linked folder wins, paths match however written, newest folder first', () => {
  const list = [s('claude:a', 'C:/Work/site', 100), s('claude:b', 'c:\\work\\site\\', 300), s('codex:c', 'D:\\Other', 200), s('claude:d', 'D:\\Other', 50)];
  const meta = { 'claude:d': { folder: 'C:\\Work\\Site' } };
  const g = C.groupByFolder(list, meta);
  assert.equal(g.length, 2);
  assert.deepEqual(
    g[0].sessions.map((x) => x.key),
    ['claude:b', 'claude:a', 'claude:d']
  );
  assert.equal(g[0].linked, 1);
  assert.equal(g[1].label, 'D:\\Other');
  assert.equal(C.folderLabel('D:\\PROJECTS\\Kea Suite\\repos\\Kea'), 'repos\\Kea');
  assert.equal(C.folderLabel(''), 'No folder');
});

test('names: yours, then the tool’s title, then the first prompt', () => {
  assert.equal(C.sessionName({ title: 'T', firstPrompt: 'P', id: 'x' }, { name: 'Mine' }), 'Mine');
  assert.equal(C.sessionName({ title: 'T', firstPrompt: 'P', id: 'x' }), 'T');
  assert.equal(C.sessionName({ title: '', firstPrompt: '', id: 'abcdef123' }), 'Session abcdef12');
});

test('filters: tool, tag, and Kea’s own runs hidden unless named or linked', () => {
  const list = [s('claude:a', 'C:/x', 1), s('claude:k', 'C:/kea', 2, { kea: true }), s('claude:n', 'C:/kea', 3, { kea: true }), s('codex:c', 'C:/y', 4)];
  const meta = { 'claude:n': { name: 'kept', tags: ['web'] }, 'codex:c': { tags: ['web'] } };
  assert.deepEqual(
    C.filterSessions(list, meta, {}).map((x) => x.key),
    ['claude:a', 'claude:n', 'codex:c']
  );
  assert.equal(C.filterSessions(list, meta, { keaRuns: true }).length, 4);
  assert.deepEqual(
    C.filterSessions(list, meta, { cli: 'codex' }).map((x) => x.key),
    ['codex:c']
  );
  assert.deepEqual(
    C.filterSessions(list, meta, { tag: 'web' }).map((x) => x.key),
    ['claude:n', 'codex:c']
  );
});

test('modes that skip permission checks carry a warning; the default asks', () => {
  assert.match(C.modeWarning('claude', 'bypassPermissions'), /without asking/);
  assert.match(C.modeWarning('codex', 'danger-full-access'), /without a sandbox/);
  assert.equal(C.modeWarning('claude', ''), '');
  assert.equal(C.CLAUDE_MODES[0].value, '');
  assert.equal(C.tokensText({ input: 1200, output: 300, cacheRead: 0, cacheWrite: 0 }), '1.5k tokens');
});
