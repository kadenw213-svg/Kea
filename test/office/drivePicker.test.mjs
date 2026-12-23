// Drive through Google's file picker (Kea 0.115): drive.file once Kea has a Picker key, the whole Drive without one;
// what the picker page is told and what comes back; picked files sorted into live links and copies; the key coming
// from the build or the Kea account server; and the picker page only ever answering Kea's own website.
// Run: node --test test/office/drivePicker.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
require('../worker/electronStub.cjs');
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const g = require('../../electron/core/connect/google.cjs')._drive;
const P = require('../../electron/core/connect/drivePicker.cjs');
const oc = require('../../electron/core/account/oauthClients.cjs');

test('the Drive scope: drive.file with a Picker key, the whole Drive without (as before)', () => {
  const was = { ...process.env };
  try {
    process.env.KEA_GOOGLE_CLIENT_ID = '1081543013838-abc.apps.googleusercontent.com';
    delete process.env.KEA_GOOGLE_PICKER_KEY;
    const scope = () => new URL(g.driveAuthorizeUrl({ clientId: 'x', port: 1, challenge: 'c', state: 's' })).searchParams.get('scope');
    if (!oc.clients().google.pickerKey) assert.equal(scope(), g.FULL, 'no key: the whole Drive, so nothing breaks');
    process.env.KEA_GOOGLE_PICKER_KEY = 'AIzaSyTestTestTestTestTestTestTestTest';
    assert.equal(oc.clients().google.pickerKey, 'AIzaSyTestTestTestTestTestTestTestTest');
    assert.equal(scope(), g.FILE_ONLY, 'with a key: only the files the person picks');
  } finally {
    for (const k of ['KEA_GOOGLE_CLIENT_ID', 'KEA_GOOGLE_PICKER_KEY']) (k in was ? (process.env[k] = was[k]) : delete process.env[k]);
  }
});

test('a connection made with the whole Drive keeps it; drive.file alone is not the whole Drive', () => {
  assert.equal(g.hasFullDrive(null), false, 'not connected');
  assert.equal(g.hasFullDrive({ refresh_token: 'r' }), true, 'an old connection with no scope noted was the whole Drive');
  assert.equal(g.hasFullDrive({ refresh_token: 'r', scope: 'openid https://www.googleapis.com/auth/drive email' }), true);
  assert.equal(g.hasFullDrive({ refresh_token: 'r', scope: 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/gmail.send' }), false);
});

test('what Google says when Kea can’t reach a file it wasn’t given', () => {
  assert.equal(g.noAccess({ status: 404, message: 'File not found: x.' }), true);
  assert.equal(g.noAccess({ status: 403, message: 'The user has not granted the app access' }), true);
  assert.equal(g.noAccess({ status: 403, message: 'Drive API has not been used in project 1 before or it is disabled' }), false, 'Drive switched off is its own message');
  assert.equal(g.noAccess({ status: 500, message: 'x' }), false);
});

test('picked files: Docs, Sheets and Slides linked live, the rest copied; a shared folder copies everything', () => {
  const files = [
    { id: 'd1', name: 'Essay', mimeType: 'application/vnd.google-apps.document' },
    { id: 's1', name: 'Grades', mimeType: 'application/vnd.google-apps.spreadsheet' },
    { id: 'p1', name: 'Lab.pdf', mimeType: 'application/pdf' }
  ];
  assert.deepEqual(g.sortPicked(files), { links: [{ id: 'd1', name: 'Essay', kind: 'doc' }, { id: 's1', name: 'Grades', kind: 'sheet' }], copies: ['p1'] });
  assert.deepEqual(g.sortPicked(files, false), { links: [], copies: ['d1', 's1', 'p1'] });
});

test('the picker is told only what it needs, and what comes back is cleaned', () => {
  const { appIdOf, cleanOptions, cleanPicked } = P._test;
  assert.equal(appIdOf('1081543013838-abc123.apps.googleusercontent.com'), '1081543013838', 'the project number is the app id');
  assert.equal(appIdOf('not-a-client'), '');
  const o = cleanOptions({ multi: true, fileIds: ["abc'<x>", 'def'], mimeTypes: ['application/pdf', 'bad mime'], query: 'Essay', extra: 'no' });
  assert.deepEqual(o, { multi: true, fileIds: ['abcx', 'def'], query: 'Essay', mimeTypes: ['application/pdf'], title: 'Choose from Google Drive' });
  assert.deepEqual(cleanPicked([{ id: 'a"b', name: 'A', mimeType: 'application/pdf', sizeBytes: 12 }, { name: 'no id' }, null]), [{ id: 'ab', name: 'A', mimeType: 'application/pdf', size: 12 }]);
  assert.equal(P.PAGE, 'https://kadenw213-svg.github.io/Kea/picker/');
});

test('the Picker key comes from the build or the Kea account server, cleaned', () => {
  const { cleanServerAnswer, effectiveBuild } = oc._test;
  assert.deepEqual(cleanServerAnswer({ google: { desktopClientId: 'c', pickerKey: 'AIzaSyTestTestTestTestTestTestTest' } }).google, { desktopClientId: 'c', pickerKey: 'AIzaSyTestTestTestTestTestTestTest' });
  assert.equal(cleanServerAnswer({ google: { desktopClientId: 'c', pickerKey: 'bad key <script>' } }).google.pickerKey, undefined);
  const b = effectiveBuild({ google: { desktopClientId: 'built' } }, { google: { desktopClientId: 'server', pickerKey: 'AIzaSyFromServerFromServerFromServer' } });
  assert.equal(b.google.desktopClientId, 'built', 'the built-in client still wins');
  assert.equal(b.google.pickerKey, 'AIzaSyFromServerFromServerFromServer', 'the server fills in the key');
  assert.equal(oc.resolveClients({ build: { google: { desktopClientId: 'x', pickerKey: 'K'.repeat(39) } }, env: {} }).google.pickerKey, 'K'.repeat(39));
});

test('the picker window answers only Kea’s website page, through its own small preload', () => {
  const src = read('electron/core/connect/drivePicker.cjs');
  assert.match(src, /fromPage\(e\)/);
  assert.match(src, /sandbox: true/);
  assert.match(src, /contextIsolation: true/);
  assert.match(read('electron/core/connect/pickerPreload.cjs'), /exposeInMainWorld\('keaPicker'/);
  assert.ok(!/token=|access_token=/.test(src), 'no token in an address');
  const page = read('site/picker/index.html');
  assert.match(page, /setOAuthToken\(cfg\.token\)/);
  assert.match(page, /setAppId\(cfg\.appId\)/);
  assert.match(page, /This page is part of the Kea app/, 'opened anywhere else, it just says so');
});

test('a context folder adds from Google’s picker when Kea has it, otherwise from its own Drive browser', () => {
  const cf = read('src/components/home/ContextFolder.tsx');
  assert.match(cf, /pickForFolder\(\{ canLink: !p\.shared \}\)/);
  assert.match(cf, /if \(!s\?\.picker \|\| !api\.google\.pickForFolder\) return setDrive\(true\)/);
  assert.match(read('electron/preload.cjs'), /pickForFolder: \(a\) => ipcRenderer\.invoke\('google:pickForFolder', a\)/);
});
