// Google Sheets, Drive and named places in the main process (electron/core/tools/builtin/biz.cjs), without the app:
//   - Google Sheets and Drive with Google stood in at the fetch layer (no network): RAW values, header made, new
//     columns, updates by match, the API switched off in plain words, uploads into Kea's folder;
//   - named places (Kea cloud, shared work folders).
//   node --test packs/pipelines/test/biz.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
let IO;
const B = require('../../../electron/core/tools/builtin/biz.cjs');
before(async () => {
  const build = async (contents, name) => {
    const out = path.join(os.tmpdir(), `kea-biz-${name}-${process.pid}.cjs`);
    await require('esbuild').build({ stdin: { contents, resolveDir: here, loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent', loader: { '.md': 'text' } });
    const mod = require(out);
    fs.rmSync(out, { force: true });
    return mod;
  };
  IO = await build("export { readWorkbook, writeXlsx, writeCsv } from '../../../src/editors/sheet/io';", 'io');
});

// ---------- Google Sheets and Drive, stood in at the fetch layer ----------
/** A fake Google: one spreadsheet with tabs, answering the Sheets and Drive calls biz.cjs makes, and logging them. */
function fakeGoogle({ values = [], off = false } = {}) {
  const calls = [];
  const sheet = { title: 'Leads', tabs: { Sheet1: values.map((r) => [...r]) } };
  const fetchJson = async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET', body: init.body });
    if (off) throw Object.assign(new Error('Google Sheets API has not been used in project 123 before or it is disabled.'), { status: 403 });
    const u = new URL(url);
    if (u.pathname.match(/\/v4\/spreadsheets\/[^/]+$/)) return { properties: { title: sheet.title }, sheets: Object.keys(sheet.tabs).map((title) => ({ properties: { title } })) };
    const m = u.pathname.match(/\/values\/(.+)$/);
    if (m && (init.method || 'GET') === 'GET') return { values: sheet.tabs.Sheet1 };
    if (m && init.method === 'PUT') {
      const range = decodeURIComponent(m[1]);
      const row = Number(/!A(\d+)$/.exec(range)[1]);
      const body = JSON.parse(init.body);
      body.values.forEach((r, i) => (sheet.tabs.Sheet1[row - 1 + i] = r));
      return { updatedRange: range };
    }
    if (u.pathname.endsWith('values:batchUpdate')) {
      for (const d of JSON.parse(init.body).data) {
        const [, col, row] = /!([A-Z]+)(\d+)$/.exec(d.range);
        const c = col.charCodeAt(0) - 65;
        (sheet.tabs.Sheet1[row - 1] ||= [])[c] = d.values[0][0];
      }
      return {};
    }
    if (u.pathname === '/drive/v3/files' && (init.method || 'GET') === 'GET') return { files: [] };
    if (u.pathname === '/drive/v3/files' && init.method === 'POST') return { id: 'folder1' };
    if (u.pathname === '/upload/drive/v3/files') return { id: 'file1', name: 'Report.pdf', webViewLink: 'https://drive.google.com/file/d/file1/view' };
    throw Object.assign(new Error(`unexpected ${url}`), { status: 404 });
  };
  return { calls, sheet, fetchJson };
}

test('Google Sheets: add rows to an empty tab makes the header; values go in RAW, never as formulas', async () => {
  const g = fakeGoogle();
  const r = await B.sheetAppend(g.fetchJson, { sheetId: 'sheet-1234567890', records: [{ Name: 'Ana', Note: '=IMPORTXML("x")', Total: 3 }] });
  assert.deepEqual(g.sheet.tabs.Sheet1, [['Name', 'Note', 'Total'], ['Ana', '=IMPORTXML("x")', 3]]);
  assert.ok(g.calls.filter((c) => c.method === 'PUT').every((c) => /valueInputOption=RAW/.test(c.url)), 'RAW: text is never run as a formula');
  assert.deepEqual(r.rows.map((x) => x.row), [2]);
  // Reading values like typing them: USER_ENTERED, but text starting with = is kept as text.
  const g2 = fakeGoogle({ values: [['Name', 'Note']] });
  await B.sheetAppend(g2.fetchJson, { sheetId: 'sheet-1234567890', records: [{ Name: 'Ben', Note: '=1+1', Email: 'b@x.org' }], interpret: true });
  assert.deepEqual(g2.sheet.tabs.Sheet1, [['Name', 'Note', 'Email'], ['Ben', "'=1+1", 'b@x.org']]);
  assert.ok(g2.calls.some((c) => /valueInputOption=USER_ENTERED/.test(c.url)));
});

test('Google Sheets: read with a filter, update by match, add when missing', async () => {
  const g = fakeGoogle({ values: [['Email', 'Status'], ['ana@x.org', 'new'], ['ben@x.org', 'new']] });
  const read = await B.sheetRead(g.fetchJson, { sheetId: 'sheet-1234567890', match: { column: 'email', op: 'contains', value: 'BEN' } });
  assert.deepEqual(read.rows, [{ Email: 'ben@x.org', Status: 'new', row: 3 }]);
  const u = await B.sheetUpdate(g.fetchJson, { sheetId: 'sheet-1234567890', column: 'Email', updates: [{ match: 'ANA@x.org', set: { Status: 'called', Called: 'yes' } }, { match: 'cy@x.org', set: { Status: 'new' } }], addMissing: true });
  assert.deepEqual(u.results.map((x) => [x.matched, x.row ?? null, !!x.added]), [[true, 2, false], [false, null, true]]);
  assert.deepEqual(g.sheet.tabs.Sheet1, [['Email', 'Status', 'Called'], ['ana@x.org', 'called', 'yes'], ['ben@x.org', 'new'], ['cy@x.org', 'new', '']]);
  await assert.rejects(B.sheetRead(g.fetchJson, { sheetId: 'sheet-1234567890', tab: 'Nope' }), /no tab called “Nope”/);
  await assert.rejects(B.sheetRead(g.fetchJson, { sheetId: '' }), /Choose the Google Sheet/);
});

test('Google Sheets: the API switched off, or access lost, in plain words', async () => {
  const g = fakeGoogle({ off: true });
  await assert.rejects(B.handle('gsheet.append', { sheetId: 'sheet-1234567890', records: [{ a: 1 }] }, g.fetchJson), /Google Sheets isn’t switched on for Kea yet, so this step can’t run/);
  assert.match(B.googleStepError({ status: 404, message: 'Requested entity was not found.' }).message, /can’t reach this sheet any more/);
  assert.match(B.googleStepError({ status: 401 }).message, /Connect Google again/);
  assert.match(B.googleStepError({ status: 429 }).message, /slow down/);
});

test('Google Drive: uploads into the “Kea” folder (made the first time), as a Google Doc when asked', async () => {
  const g = fakeGoogle();
  const r = await B.driveUpload(g.fetchJson, { name: 'Report.docx', data: Buffer.from('x'), folder: 'Kea', convert: true });
  assert.deepEqual(r, { id: 'file1', name: 'Report.pdf', link: 'https://drive.google.com/file/d/file1/view' });
  assert.match(decodeURIComponent(g.calls[0].url), /name = 'Kea' and mimeType = 'application\/vnd\.google-apps\.folder'/);
  assert.equal(g.calls[1].method, 'POST', 'the folder is made');
  const body = g.calls[2].body.toString();
  assert.match(body, /"parents":\["folder1"\]/);
  assert.match(body, /"mimeType":"application\/vnd\.google-apps\.document"/);
  assert.match(body, /"name":"Report"/);
});

// ---------- Named places ----------
test('named places: Kea cloud and shared work folders resolve on this PC; view-only and missing ones say why', () => {
  const where = { cloudRoot: 'C:\\Kea cloud', shared: [{ orgId: 'o1', folderId: 'f1', orgName: 'Westside Pool', name: 'Schedules', root: 'D:\\Shared\\Schedules', access: 'edit' }, { orgId: 'o1', folderId: 'f2', name: 'Policies', root: 'D:\\Shared\\Policies', access: 'view' }] };
  assert.equal(B.resolvePlace('kea-cloud:Reports\\2026', where).path, path.join('C:\\Kea cloud', 'Reports', '2026'));
  assert.deepEqual(B.resolvePlace('shared:o1/f1:Logs', where), { path: path.join('D:\\Shared\\Schedules', 'Logs'), kind: 'shared', orgId: 'o1', folderId: 'f1' });
  assert.equal(B.resolvePlace('shared:o1/f1:..\\..\\Windows', where).path, path.join('D:\\Shared\\Schedules', 'Windows'), 'never climbs out');
  assert.throws(() => B.resolvePlace('shared:o1/f2:', where), /only view “Policies”/);
  assert.throws(() => B.resolvePlace('shared:o9/f9:', where), /isn’t kept on this PC/);
  assert.throws(() => B.resolvePlace('kea-cloud:', { shared: [] }), /Kea cloud, which isn’t on for this PC/);
  assert.deepEqual(B.resolvePlace('C:\\Plain', where), { path: 'C:\\Plain', kind: 'local' });
  assert.deepEqual(B.placesFrom(where).map((p) => [p.value, p.label, !!p.readOnly]), [['kea-cloud:', 'Kea cloud', false], ['shared:o1/f1:', 'Schedules (Westside Pool)', false], ['shared:o1/f2:', 'Policies (shared)', true]]);
});

// ---------- AI presets ----------
const flowOf = (nodes, edges) => ({ v: 1, name: 'T', nodes: nodes.map(([id, type, config = {}]) => ({ id, type, title: id, x: 0, y: 0, config: { ...P.defaultConfig(type), ...config } })), edges: edges.map(([from, to, fromPort]) => ({ from, to, ...(fromPort ? { fromPort } : {}) })) });
const run = (flow, o = {}) => P.executeFlow({ flow, execId: 'x', trigger: 'test', host: { tabId: 't', folder: os.tmpdir(), ask: o.ask || (async () => ({ files: [] })), opened() {}, onStop() {} }, stopped: () => false, dry: o.dry, sleep: async () => {}, seed: o.seed });
