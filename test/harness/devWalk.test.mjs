// The harness walk (scripts/walk.cjs): the main-process half that saves screenshots the page script asks for
// (electron/core/app/devWalk.cjs), checked with a stand-in window, and the launcher's safety rules, checked in its source.
// The walk itself starts Electron, so it's run by hand: node scripts/walk.cjs --name <stage>.
//   node --test test/harness/devWalk.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { attach } = require('../../electron/core/app/devWalk.cjs');

function fakeWindow() {
  const wc = new EventEmitter();
  wc.ran = [];
  wc.capturePage = async () => ({ getSize: () => ({ width: 1400, height: 900 }), toPNG: () => Buffer.from('png') });
  wc.executeJavaScript = async (js) => void wc.ran.push(js);
  return { webContents: wc };
}
const until = async (fn) => {
  for (let i = 0; i < 200 && !fn(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(fn(), 'timed out');
};

test('a screenshot the page asks for is saved, answered and listed with the page problems before it', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-walk-'));
  const win = fakeWindow();
  const wc = win.webContents;
  attach(win, dir);
  const record = () => JSON.parse(fs.readFileSync(path.join(dir, 'walk.json'), 'utf8'));
  assert.deepEqual(record().shots, []);
  assert.equal(record().finished, false);

  wc.emit('console-message', { message: 'a plain line', level: 'info' });
  wc.emit('console-message', { message: 'Something broke', level: 'error' });
  wc.emit('console-message', { message: '[walk:shot] 01-home', level: 'debug' });
  // (The older Electron form: the parts as arguments.)
  wc.emit('console-message', {}, 2, 'An old-style warning');
  wc.emit('console-message', { message: '[walk:shot] 02 odd/name', level: 'debug' });
  await until(() => record().shots.length === 2);

  const [a, b] = record().shots;
  assert.deepEqual({ name: a.name, file: a.file, width: a.width, problems: a.problems }, { name: '01-home', file: '01-home.png', width: 1400, problems: ['Something broke'] });
  assert.equal(b.file, '02-odd-name.png', 'a name is made safe for a file');
  assert.deepEqual(b.problems, ['An old-style warning']);
  assert.equal(fs.readFileSync(path.join(dir, '01-home.png'), 'utf8'), 'png');
  assert.ok(fs.existsSync(path.join(dir, '02-odd-name.png')));
  assert.ok(wc.ran.some((js) => js.includes('__walkShot("01-home")')), 'the page is told its screenshot is saved');
  assert.ok(wc.ran.some((js) => js.includes('__walkShot("02 odd/name")')), 'with the name it asked by');

  wc.emit('console-message', { message: '[walk:done] {"shots":2,"failed":["x: not found"]}', level: 'debug' });
  await until(() => record().finished);
  assert.deepEqual(record().result.failed, ['x: not found']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a screenshot that fails is listed with its error and the walk goes on', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-walk-'));
  const win = fakeWindow();
  win.webContents.capturePage = async () => {
    throw new Error('no surface');
  };
  attach(win, dir);
  win.webContents.emit('console-message', { message: '[walk:shot] 01-home', level: 'debug' });
  const record = () => JSON.parse(fs.readFileSync(path.join(dir, 'walk.json'), 'utf8'));
  await until(() => record().shots.length === 1);
  assert.equal(record().shots[0].error, 'no surface');
  assert.equal(win.webContents.ran.length, 1, 'the page is still answered');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the launcher writes only outside the repo, turns sync off before the first start and never uses real AI', () => {
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'walk.cjs'), 'utf8');
  assert.match(src, /require\('\.\/harnessOut\.cjs'\)/);
  assert.match(src, /opt\('out'\) \? outPath\(opt\('out'\), '--out'\) : keaBuild\('walk', name\)/, 'the screenshots folder goes through outPath');
  assert.match(src, /const work = keaBuild\(/, 'the profile and scratch files are under KeaBuild');
  for (const need of ["'scholar.cloud': 'off'", "'scholar.pcSync': false", 'KEA_SPACES_HOME: spaces', "KEA_SEARCH_ROOTS: path.join(work, 'files')", 'KEA_SESSIONS_CLAUDE: fake()', "KEA_SESSIONS_CODEX: fake('--as-codex')", 'USERPROFILE: home', 'KEA_HUB_URL:', 'KEA_ENGINE_CODEX: JSON.stringify([']) assert.ok(src.includes(need), `walk.cjs has ${need}`);
  // (Its settings are spread after the stored profile's, so a fixture profile can't turn sync back on.)
  assert.ok(src.indexOf('...stored,') < src.indexOf("'scholar.cloud': 'off'"), 'sync off wins over a stored profile');
  // And the hook exists only in a development copy.
  const dev = fs.readFileSync(path.join(ROOT, 'electron', 'core', 'app', 'dev.cjs'), 'utf8');
  assert.match(dev, /const DEV_HOOKS = app\.isPackaged \? \{\} : \{[^}]*walk: process\.env\.KEA_WALK/);
});
