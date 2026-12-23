// Claude Code and Codex sessions are a feature you turn on: off by default, under Settings → AI & tools → Advanced;
// while off the main process refuses every request (nothing is read, nothing runs), the rail has no Sessions and the
// pipeline step isn't offered (pipeline.test.mjs). With it on, the same requests work. Electron is a stand-in here.
//   node --test test/sessions/toggle.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { bundleWith } from '../../packs/pipelines/test/stubBundle.mjs';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
globalThis.window ||= globalThis;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-sessions-toggle-'));
fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ 'scholar.cloud': 'off' }));

// A stand-in Electron: the IPC handlers are kept to be called as Kea's own page would.
const handlers = {};
const electron = {
  app: { getPath: (k) => (k === 'home' ? os.homedir() : profile), isPackaged: false, on() {} },
  ipcMain: { handle: (name, fn) => (handlers[name] = fn), on() {} },
  BrowserWindow: { getAllWindows: () => [] },
  Notification: Object.assign(function () {}, { isSupported: () => false }),
  shell: { openPath: async () => '' }
};
const load = Module._load;
Module._load = function (req, ...rest) {
  return req === 'electron' ? electron : load.call(this, req, ...rest);
};
const fromApp = { senderFrame: { url: 'app://kea/index.html', parent: null } };
const call = (op, a) => handlers.sessions(fromApp, op, a);

test('settings: off by default, an Advanced setting in AI & tools, its options only shown while on', async () => {
  const M = await bundleWith("export { SECTIONS, DEFAULTS } from '../../../src/core/settings'; export { CATEGORIES } from '../../../src/core/settings/search';", {}, path.join(here, '../../packs/pipelines/lib'));
  assert.equal(M.DEFAULTS['sessions.enabled'], false);
  const sec = M.SECTIONS.find((s) => s.fields.some((f) => f.key === 'sessions.enabled'));
  assert.equal(sec.id, 'assistant');
  assert.ok(M.CATEGORIES.find((c) => c.id === 'tools').sections.includes('assistant'), 'AI & tools');
  const f = sec.fields.find((x) => x.key === 'sessions.enabled');
  assert.equal(f.advanced, true);
  assert.equal(f.label, 'Claude Code and Codex sessions');
  for (const k of ['sessions.concurrent', 'sessions.defaultMode', 'sessions.notify', 'sessions.showKeaRuns']) {
    const x = sec.fields.find((y) => y.key === k);
    assert.ok(x.advanced && x.when({}) === false && x.when({ 'sessions.enabled': true }) === true, k);
  }
  // (The default mode never skips permission checks.)
  assert.ok(!sec.fields.find((y) => y.key === 'sessions.defaultMode').options.some((o) => /bypass|dontAsk|auto/.test(o.value)));
});

test('the main process refuses everything while off, and works once on', async () => {
  require('../../electron/sessions/index.cjs').register({ getWindow: () => null });
  for (const op of ['status', 'list', 'search', 'read', 'start', 'runs', 'terminal', 'meta'])
    await assert.rejects(() => call(op, {}), /sessions are off\. Turn them on in Settings → AI & tools → Advanced/, op);
  assert.ok(!fs.existsSync(path.join(profile, 'sessions', 'meta.json')), 'nothing written while off');
  const settings = require('../../electron/core/settings.cjs');
  settings.set({ 'sessions.enabled': true });
  const runs = await call('runs');
  assert.ok(Array.isArray(runs));
  await assert.rejects(async () => handlers.sessions({ senderFrame: { url: 'https://example.com/', parent: null } }, 'runs'), /Not allowed/);
  // (Only Kea's notes are written, and only in its profile.)
  const m = await call('meta', { key: 'claude:11111111-2222-4333-8444-555555555555', patch: { name: 'Test' } });
  assert.equal(m.name, 'Test');
  assert.ok(fs.existsSync(path.join(profile, 'sessions', 'meta.json')));
  settings.set({ 'sessions.enabled': false });
  await assert.rejects(() => call('runs'), /are off/);
});

test.after(() => {
  Module._load = load;
  fs.rmSync(profile, { recursive: true, force: true });
});
