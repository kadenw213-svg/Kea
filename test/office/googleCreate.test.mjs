// New Google files and opening a Drive file by id (Kea 0.159): the Drive request that makes a Doc, Sheet, Slides or
// Form; Docs, Sheets and Slides opened through the same export as a Drive for desktop shortcut (so they save back with
// google:save unchanged); Forms routed to Google's editor in the browser; ids and names cleaned. No real Google calls:
// the Drive API, the access check and the browser are stand-ins.
// Run: node --test test/office/googleCreate.test.mjs
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
require('../worker/electronStub.cjs');
const g = require('../../electron/core/connect/google.cjs')._drive;
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

let calls;
let opened;
let meta;
beforeEach(() => {
  calls = [];
  opened = [];
  meta = { id: 'abcDEF_123-xyz', name: 'Lab report', mimeType: 'application/vnd.google-apps.document', modifiedTime: '2026-12-11T10:00:00.000Z', capabilities: { canEdit: true } };
  g.hooks.api = async (p, init = {}, raw = false) => {
    calls.push({ p, init, raw });
    if (raw) return { arrayBuffer: async () => new Uint8Array([80, 75, 3, 4]).buffer };
    if (init.method === 'POST') {
      const body = JSON.parse(init.body);
      return { id: 'newFILE_0123456789', name: body.name, mimeType: body.mimeType, modifiedTime: '2026-12-11T11:00:00.000Z', capabilities: { canEdit: true } };
    }
    return meta;
  };
  g.hooks.withAccess = (_id, fn) => fn();
  g.hooks.openExternal = async (url) => opened.push(url);
});

test('create asks Drive for the Google type, in My Drive or the chosen folder, across shared drives', () => {
  const r = g.createRequest({ kind: 'doc', name: 'Group notes' });
  assert.match(r.path, /^\/files\?supportsAllDrives=true&fields=/);
  assert.equal(r.init.method, 'POST');
  assert.match(r.init.headers['Content-Type'], /^application\/json/);
  assert.deepEqual(JSON.parse(r.init.body), { name: 'Group notes', mimeType: 'application/vnd.google-apps.document' }, 'no parents: My Drive');
  assert.equal(JSON.parse(g.createRequest({ kind: 'sheet', name: 'x' }).init.body).mimeType, 'application/vnd.google-apps.spreadsheet');
  assert.equal(JSON.parse(g.createRequest({ kind: 'slides', name: 'x' }).init.body).mimeType, 'application/vnd.google-apps.presentation');
  assert.equal(JSON.parse(g.createRequest({ kind: 'form', name: 'x' }).init.body).mimeType, 'application/vnd.google-apps.form');
  assert.deepEqual(JSON.parse(g.createRequest({ kind: 'doc', name: 'x', folderId: 'fold_ER-1' }).init.body).parents, ['fold_ER-1']);
  assert.throws(() => g.createRequest({ kind: 'drawing', name: 'x' }), /Doc, Sheet, Slides or Form/);
});

test('ids and names are cleaned before they reach Drive', () => {
  assert.deepEqual(JSON.parse(g.createRequest({ kind: 'doc', name: 'x', folderId: "abc'/../ or 1=1" }).init.body).parents, ['abcor11'], 'a folder id keeps only letters, digits, - and _');
  assert.equal(JSON.parse(g.createRequest({ kind: 'doc', name: 'x', folderId: "'/" }).init.body).parents, undefined, 'nothing left: My Drive');
  assert.equal(g.cleanTitle('  Week\n3\t notes\u0000 ', 'doc'), 'Week 3 notes');
  assert.equal(g.cleanTitle('', 'sheet'), 'Untitled Google Sheet');
  assert.equal(g.cleanTitle('   ', 'form'), 'Untitled Google Form');
  assert.equal(g.cleanTitle('a'.repeat(500), 'doc').length, 200);
  assert.equal(g.cleanId('1AbC-d_e/../f?x=1'), '1AbC-d_efx1');
});

test('a new Doc opens through the same export as a shortcut and comes back in the google:open shape', async () => {
  const f = await g.createFile({ kind: 'doc', name: 'Group notes', folderId: '' });
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[1].p, `/files/newFILE_0123456789/export?mimeType=${encodeURIComponent(g.TYPES.gdoc.mime)}`);
  assert.equal(calls[1].raw, true);
  assert.equal(calls.length, 2, 'made, then exported: nothing else');
  assert.deepEqual(
    { id: f.id, name: f.name, ext: f.ext, kind: f.kind, google: f.google, canEdit: f.canEdit, modifiedTime: f.modifiedTime, created: f.created },
    { id: 'newFILE_0123456789', name: 'Group notes', ext: 'docx', kind: 'doc', google: g.TYPES.gdoc.google, canEdit: true, modifiedTime: '2026-12-11T11:00:00.000Z', created: true }
  );
  assert.ok(f.data instanceof Uint8Array && f.data.length === 4);
  assert.equal(f.url, 'https://docs.google.com/document/d/newFILE_0123456789/edit');
  assert.deepEqual(opened, [], 'no browser for a Doc');

  calls = [];
  const s = await g.createFile({ kind: 'sheet', name: 'Budget' });
  assert.equal(s.ext, 'xlsx');
  assert.match(calls[1].p, new RegExp(encodeURIComponent(g.TYPES.gsheet.mime).replace(/[.]/g, '\\.')));
  const p = await g.createFile({ kind: 'slides', name: 'Talk' });
  assert.equal(p.ext, 'pptx');
});

test('a new Form is made in Drive, then opens in Google’s form editor in the browser (never exported)', async () => {
  const f = await g.createFile({ kind: 'form', name: 'Sign-up' });
  assert.equal(calls.length, 1, 'only made');
  assert.deepEqual(opened, ['https://docs.google.com/forms/d/newFILE_0123456789/edit']);
  assert.deepEqual(f, { id: 'newFILE_0123456789', name: 'Sign-up', kind: 'form', url: 'https://docs.google.com/forms/d/newFILE_0123456789/edit', browser: true });
});

test('“open Google files in the browser” makes the Doc and opens Google’s editor instead', async () => {
  const f = await g.createFile({ kind: 'slides', name: 'Talk', inBrowser: true });
  assert.equal(calls.length, 1);
  assert.deepEqual(opened, ['https://docs.google.com/presentation/d/newFILE_0123456789/edit']);
  assert.equal(f.browser, true);
});

test('Drive not answering with an id is said plainly', async () => {
  g.hooks.api = async () => ({});
  await assert.rejects(g.createFile({ kind: 'doc', name: 'x' }), /didn’t make the file/);
});

test('open by id shares the export path with a shortcut, and the id is cleaned first', async () => {
  const f = await g.openById("abcDEF_123-xyz'?&fields=*");
  assert.equal(calls[0].p, '/files/abcDEF_123-xyzfields?fields=id,name,mimeType,modifiedTime,capabilities(canEdit)&supportsAllDrives=true');
  assert.equal(calls[1].p, `/files/abcDEF_123-xyzfields/export?mimeType=${encodeURIComponent(g.TYPES.gdoc.mime)}`);
  assert.equal(f.ext, 'docx');
  assert.equal(f.kind, 'doc');
  assert.equal(f.canEdit, true);
  assert.equal(f.modifiedTime, meta.modifiedTime);
  await assert.rejects(g.openById("'/"), /isn’t a Google Drive file/);

  // The shortcut path gives the same shape through the same export.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-gcreate-'));
  try {
    const sc = path.join(dir, 'Lab report.gdoc');
    fs.writeFileSync(sc, JSON.stringify({ doc_id: 'abcDEF_123-xyz' }));
    calls = [];
    const s = await g.openFile(sc);
    assert.equal(calls[1].p, `/files/abcDEF_123-xyz/export?mimeType=${encodeURIComponent(g.TYPES.gdoc.mime)}`);
    assert.deepEqual(Object.keys(s).sort(), Object.keys(f).sort(), 'same shape as google:open');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('opening a Form (or another Google type) by id hands back Google’s editor address instead of exporting', async () => {
  meta = { id: 'formID_0123456789', name: 'Sign-up', mimeType: 'application/vnd.google-apps.form', capabilities: { canEdit: true } };
  const f = await g.openById('formID_0123456789');
  assert.deepEqual(f, { id: 'formID_0123456789', name: 'Sign-up', url: 'https://docs.google.com/forms/d/formID_0123456789/edit', browser: true });
  assert.equal(calls.length, 1, 'not exported');
  meta = { id: 'pdfID_0123456789', name: 'scan.pdf', mimeType: 'application/pdf' };
  assert.equal((await g.openById('pdfID_0123456789')).url, 'https://drive.google.com/open?id=pdfID_0123456789');
});

test('the window can reach create and open-by-id, and the New menus offer the four Google kinds', () => {
  const pre = read('electron/preload.cjs');
  assert.match(pre, /openById: \(id\) => ipcRenderer\.invoke\('google:openById', id\)/);
  assert.match(pre, /create: \(a\) => ipcRenderer\.invoke\('google:create', a\)/);
  const main = read('electron/core/connect/google.cjs');
  assert.match(main, /handleApp\(ipcMain, 'google:openById'/);
  assert.match(main, /handleApp\(ipcMain, 'google:create'/);
  const lib = read('src/lib/google.ts');
  for (const k of ['Google Doc', 'Google Sheet', 'Google Slides', 'Google Form']) assert.ok(lib.includes(`'${k}'`), k);
  // (Kea 0.160: the New Google file dialog became the New cloud file dialog, with Google as one of its services.)
  assert.match(read('src/components/home/NewCloudFile.tsx'), /Forms open in Google’s form editor in your browser/);
  for (const f of ['src/components/home/Create.tsx', 'src/components/TitleBar.tsx']) assert.match(read(f), /<CloudNewItems close=\{close\} \/>/, f);
  assert.match(read('src/components/TitleBar.tsx'), /data-testid=\{`tab-\$\{t\.remote\.provider \|\| 'google'\}`\}/, 'a tab that saves to Drive shows it');
});
