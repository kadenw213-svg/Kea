// New and edited cloud files beyond Google (Kea 0.160): Microsoft 365 (OneDrive through Microsoft Graph) and Dropbox,
// through the person's own Connections (electron/core/account/cloudFiles.cjs), the blank Office files Kea uploads
// (electron/editors/blankOffice.cjs), and the one provider list the menus, dialog, tab mark and save path use
// (src/lib/cloudProviders.ts). No real network and no real Connections: Graph, Dropbox and the store are stand-ins.
// Run: node --test test/office/cloudFiles.test.mjs
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import JSZip from 'jszip';
import ExcelJS from 'exceljs';
import { CLOUD_PROVIDERS, menuGroups, tabMark, remoteKey, providerInfo, kindInfo } from '../../src/lib/cloudProviders.ts';

const require = createRequire(import.meta.url);
require('../worker/electronStub.cjs');
const { blankOffice } = require('../../electron/editors/blankOffice.cjs');
const C = require('../../electron/core/account/cloudFiles.cjs')._test;
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

const TOKEN = 'tok-SECRET-abcdefghijklmnop';
const MS_CONN = { id: 'a1', name: 'Microsoft 365', kind: 'oauth', allowedHosts: ['graph.microsoft.com'], oauth: { preset: 'microsoft', scopes: 'offline_access User.Read Mail.Send Mail.Read Mail.ReadWrite Calendars.ReadWrite Files.ReadWrite' } };
const DBX_CONN = { id: 'b1', name: 'Dropbox', kind: 'oauth', allowedHosts: ['api.dropboxapi.com', 'content.dropboxapi.com'], oauth: { preset: 'dropbox', scopes: 'files.content.read files.content.write' } };

let calls;
let freshAsked;
let respond;
const res = (status, body, headers = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: (k) => headers[k.toLowerCase()] ?? null },
  json: async () => (typeof body === 'string' ? JSON.parse(body) : body),
  arrayBuffer: async () => (body instanceof Uint8Array ? body : new Uint8Array([80, 75, 3, 4])).buffer
});
beforeEach(() => {
  calls = [];
  freshAsked = [];
  C.hooks.list = () => [MS_CONN, DBX_CONN];
  // (Like credentials.fresh: a token only for a host the connection is allowed on.)
  C.hooks.fresh = async (name, host) => {
    freshAsked.push({ name, host });
    const c = [MS_CONN, DBX_CONN].find((x) => x.name === name);
    return c && c.allowedHosts.includes(host) ? { value: TOKEN, kind: 'bearer' } : null;
  };
  C.hooks.fakeConnected = () => [];
  C.hooks.builtInMicrosoft = () => true;
  respond = () => res(200, {});
  C.hooks.fetch = async (url, init = {}) => {
    calls.push({ url, init });
    return respond(url, init);
  };
});
const authOf = (c) => c.init.headers?.Authorization;

// ---------- Blank Office files ----------
test('the blank Word, Excel and PowerPoint files are real Office packages (every part present, CRCs right)', async () => {
  const want = {
    docx: ['[Content_Types].xml', '_rels/.rels', 'word/document.xml'],
    xlsx: ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/worksheets/sheet1.xml', 'xl/styles.xml'],
    pptx: ['[Content_Types].xml', '_rels/.rels', 'ppt/presentation.xml', 'ppt/_rels/presentation.xml.rels', 'ppt/slideMasters/slideMaster1.xml', 'ppt/slideLayouts/slideLayout1.xml', 'ppt/slides/slide1.xml', 'ppt/theme/theme1.xml']
  };
  for (const [ext, parts] of Object.entries(want)) {
    const zip = await JSZip.loadAsync(blankOffice(ext), { checkCRC32: true });
    for (const p of parts) assert.ok(zip.file(p), `${ext}: ${p}`);
    const types = await zip.file('[Content_Types].xml').async('string');
    for (const p of parts.filter((x) => !x.endsWith('.rels') && !x.startsWith('['))) assert.ok(types.includes(`PartName="/${p}"`), `${ext}: ${p} has a content type`);
  }
  // Excel's own reader opens the workbook: one empty sheet.
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(blankOffice('xlsx'));
  assert.equal(wb.worksheets.length, 1);
  assert.equal(wb.worksheets[0].name, 'Sheet1');
  const doc = await (await JSZip.loadAsync(blankOffice('docx'))).file('word/document.xml').async('string');
  assert.match(doc, /<w:body><w:p\/><w:sectPr>/);
  const pres = await (await JSZip.loadAsync(blankOffice('pptx'))).file('ppt/presentation.xml').async('string');
  assert.match(pres, /<p:sldId id="256" r:id="rId2"\/>/, 'one blank slide');
  assert.throws(() => blankOffice('odt'), /Word document, Excel workbook or PowerPoint/);
});

// ---------- Microsoft 365 ----------
test('Microsoft: a new file is a PUT of a blank Office file to the OneDrive path, renamed rather than replacing', async () => {
  const r = C.microsoft.createRequest({ kind: 'doc', name: 'Group notes' });
  assert.equal(r.url, 'https://graph.microsoft.com/v1.0/me/drive/root:/Group%20notes.docx:/content?@microsoft.graph.conflictBehavior=rename');
  assert.equal(r.init.method, 'PUT');
  assert.equal(r.init.headers['Content-Type'], 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  assert.deepEqual(Buffer.from(r.init.body), blankOffice('docx'), 'the body is the blank Word document');
  const s = C.microsoft.createRequest({ kind: 'sheet', name: 'Budget', folderId: 'D4648F06C91D9D3D!54927' });
  assert.equal(s.url, 'https://graph.microsoft.com/v1.0/me/drive/items/D4648F06C91D9D3D!54927:/Budget.xlsx:/content?@microsoft.graph.conflictBehavior=rename', 'a chosen folder');
  assert.deepEqual(Buffer.from(s.init.body), blankOffice('xlsx'));
  assert.match(C.microsoft.createRequest({ kind: 'slides', name: '' }).url, /root:\/Untitled%20presentation\.pptx:\/content/);
  assert.throws(() => C.microsoft.createRequest({ kind: 'form', name: 'x' }), /Word document, Excel workbook or PowerPoint/, 'no Microsoft Forms');
});

test('names and ids are cleaned before they reach OneDrive or Dropbox', () => {
  assert.equal(C.cleanName('  Week 3: notes?/draft*  ', 'doc'), 'Week 3 notes draft.docx');
  assert.equal(C.cleanName('Report.docx', 'doc'), 'Report.docx', 'no doubled extension');
  assert.equal(C.cleanName('trailing dots...', 'sheet'), 'trailing dots.xlsx');
  assert.equal(C.cleanName('', 'sheet'), 'Untitled workbook.xlsx');
  assert.equal(C.cleanName('a'.repeat(500), 'doc').length, 205);
  assert.equal(C.msId("abc!12/../x?y=1 '"), 'abc!12..xy1');
  assert.equal(C.dbxId('id:a4ayc_80_OEAAAAAAAAAXw'), 'id:a4ayc_80_OEAAAAAAAAAXw');
  assert.equal(C.dbxId('/Some/path.docx'), '');
  assert.throws(() => C.dbxFolder('/a/../b'), /isn’t a Dropbox folder/);
  assert.throws(() => C.dbxFolder('relative'), /isn’t a Dropbox folder/);
  assert.equal(C.dbxFolder('/Work/'), '/Work');
  assert.equal(C.headerJson({ path: '/Café ☕.docx' }), '{"path":"/Caf\\u00e9 \\u2615.docx"}', 'Dropbox-API-Arg stays ASCII');
});

test('Microsoft: making a file sends the token only to graph.microsoft.com, never across a redirect, and opens the blank file', async () => {
  respond = () => res(201, { id: '01BYE5RZ6QN3ZWBTUFOFD3GSPGOHDJD36K', name: 'Group notes.docx', eTag: '"{ABC},1"', webUrl: 'https://contoso-my.sharepoint.com/x' });
  const f = await C.create({ provider: 'microsoft', kind: 'doc', name: 'Group notes' });
  assert.equal(calls.length, 1, 'one upload, nothing else');
  assert.equal(new URL(calls[0].url).hostname, 'graph.microsoft.com');
  assert.equal(authOf(calls[0]), `Bearer ${TOKEN}`);
  assert.equal(calls[0].init.redirect, 'error', 'a redirect can’t carry the token elsewhere');
  assert.deepEqual(freshAsked, [{ name: 'Microsoft 365', host: 'graph.microsoft.com' }]);
  assert.deepEqual(
    { provider: f.provider, account: f.account, id: f.id, name: f.name, ext: f.ext, kind: f.kind, canEdit: f.canEdit, rev: f.rev, created: f.created },
    { provider: 'microsoft', account: 'Microsoft 365', id: '01BYE5RZ6QN3ZWBTUFOFD3GSPGOHDJD36K', name: 'Group notes', ext: 'docx', kind: 'doc', canEdit: true, rev: '"{ABC},1"', created: true }
  );
  assert.deepEqual(Buffer.from(f.data), blankOffice('docx'), 'the tab opens the file that was uploaded');
});

test('Microsoft: a save goes over the version Kea opened (If-Match), and a newer one there is CHANGED (412)', async () => {
  respond = () => res(200, { id: 'ITEM1', eTag: '"{ABC},2"' });
  const data = new Uint8Array([1, 2, 3]);
  const r = await C.save({ provider: 'microsoft', id: 'ITEM1', ext: 'docx', data, base: '"{ABC},1"' });
  assert.equal(calls[0].url, 'https://graph.microsoft.com/v1.0/me/drive/items/ITEM1/content');
  assert.equal(calls[0].init.method, 'PUT');
  assert.equal(calls[0].init.headers['If-Match'], '"{ABC},1"');
  assert.equal(calls[0].init.headers['Content-Type'], 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  assert.deepEqual([...calls[0].init.body], [1, 2, 3]);
  assert.deepEqual(r, { id: 'ITEM1', rev: '"{ABC},2"' }, 'the new eTag is the next save’s base');

  respond = () => res(412, { error: { code: 'resourceModified', message: 'ETag does not match' } });
  await assert.rejects(C.save({ provider: 'microsoft', id: 'ITEM1', ext: 'docx', data, base: '"{ABC},1"' }), (e) => e.code === 'CHANGED' && /changed in OneDrive after Kea opened it/.test(e.message));

  // “Replace with mine”: no base, no If-Match.
  calls = [];
  respond = () => res(200, { id: 'ITEM1', eTag: '"{ABC},3"' });
  await C.save({ provider: 'microsoft', id: 'ITEM1', ext: 'xlsx', data });
  assert.equal(calls[0].init.headers['If-Match'], undefined);
  assert.match(calls[0].init.headers['Content-Type'], /spreadsheetml/);
});

test('Microsoft: opening downloads through the pre-signed address without the token', async () => {
  respond = (url) =>
    url.startsWith('https://graph.microsoft.com/')
      ? res(200, { id: 'ITEM1', name: 'Budget.xlsx', eTag: '"{X},4"', webUrl: 'https://onedrive.live.com/x', '@microsoft.graph.downloadUrl': 'https://public.dm.files.1drv.com/y?tempauth=z' })
      : res(200, new Uint8Array([9, 9]));
  const f = await C.open({ provider: 'microsoft', id: 'ITEM1' });
  assert.equal(calls.length, 2);
  assert.equal(authOf(calls[0]), `Bearer ${TOKEN}`);
  assert.equal(calls[1].url, 'https://public.dm.files.1drv.com/y?tempauth=z');
  assert.equal(authOf(calls[1]), undefined, 'the download address gets no token');
  assert.deepEqual({ name: f.name, ext: f.ext, kind: f.kind, rev: f.rev, data: [...f.data] }, { name: 'Budget', ext: 'xlsx', kind: 'sheet', rev: '"{X},4"', data: [9, 9] });
});

test('Microsoft: plain words for a sign-in that’s gone, a full OneDrive, and a file that isn’t there', async () => {
  respond = () => res(401, { error: { message: 'InvalidAuthenticationToken' } });
  await assert.rejects(C.create({ provider: 'microsoft', kind: 'doc', name: 'x' }), (e) => e.code === 'NO_ACCOUNT' && /Sign in again/.test(e.message) && !e.message.includes(TOKEN));
  respond = () => res(507, { error: { message: 'quota' } });
  await assert.rejects(C.create({ provider: 'microsoft', kind: 'doc', name: 'x' }), /OneDrive is full/);
  respond = () => res(404, { error: { message: 'itemNotFound' } });
  await assert.rejects(C.open({ provider: 'microsoft', id: 'GONE1' }), (e) => e.code === 'GONE');
});

// ---------- Dropbox ----------
test('Dropbox: a new file is an "add" upload (renamed, never replacing) of a blank Office file', async () => {
  const r = C.dropbox.createRequest({ kind: 'slides', name: 'Talk', folderId: '/Class/Week 3' });
  assert.equal(r.url, 'https://content.dropboxapi.com/2/files/upload');
  assert.equal(r.init.method, 'POST');
  assert.equal(r.init.headers['Content-Type'], 'application/octet-stream');
  assert.deepEqual(JSON.parse(r.init.headers['Dropbox-API-Arg']), { path: '/Class/Week 3/Talk.pptx', mode: 'add', autorename: true, mute: false });
  assert.deepEqual(Buffer.from(r.init.body), blankOffice('pptx'));
  assert.equal(JSON.parse(C.dropbox.createRequest({ kind: 'doc', name: 'x' }).init.headers['Dropbox-API-Arg']).path, '/x.docx', 'the top of the Dropbox');

  respond = () => res(200, { id: 'id:abcDEF123', name: 'Talk.pptx', rev: '015f9b3c1a2b', path_display: '/Talk.pptx' });
  const f = await C.create({ provider: 'dropbox', kind: 'slides', name: 'Talk' });
  assert.deepEqual({ provider: f.provider, id: f.id, name: f.name, ext: f.ext, rev: f.rev }, { provider: 'dropbox', id: 'id:abcDEF123', name: 'Talk', ext: 'pptx', rev: '015f9b3c1a2b' });
  assert.equal(new URL(calls[0].url).hostname, 'content.dropboxapi.com');
  assert.equal(calls[0].init.redirect, 'error');
});

test('Dropbox: a save updates the rev Kea opened; a newer one there is CHANGED (409 conflict); replace overwrites', async () => {
  respond = () => res(200, { id: 'id:abcDEF123', rev: '0160000000002' });
  const data = new Uint8Array([7]);
  const r = await C.save({ provider: 'dropbox', id: 'id:abcDEF123', ext: 'docx', data, base: '015f9b3c1a2b' });
  assert.deepEqual(JSON.parse(calls[0].init.headers['Dropbox-API-Arg']), { path: 'id:abcDEF123', mode: { '.tag': 'update', update: '015f9b3c1a2b' }, autorename: false, mute: false });
  assert.equal(r.rev, '0160000000002');

  respond = () => res(409, { error_summary: 'path/conflict/file/..', error: {} });
  await assert.rejects(C.save({ provider: 'dropbox', id: 'id:abcDEF123', ext: 'docx', data, base: '015f9b3c1a2b' }), (e) => e.code === 'CHANGED' && /changed in Dropbox/.test(e.message));

  calls = [];
  respond = () => res(200, { id: 'id:abcDEF123', rev: '0170000000003' });
  await C.save({ provider: 'dropbox', id: 'id:abcDEF123', ext: 'docx', data });
  assert.equal(JSON.parse(calls[0].init.headers['Dropbox-API-Arg']).mode, 'overwrite');
});

test('Dropbox: a connection without write permission is told plainly (missing_scope)', async () => {
  respond = () => res(401, { error_summary: 'missing_scope/..' });
  await assert.rejects(C.create({ provider: 'dropbox', kind: 'doc', name: 'x' }), /can only read files.*files\.content\.write/);
});

// ---------- Tokens stay with their own service ----------
test('a token only goes to its provider’s own hosts, over https', async () => {
  await assert.rejects(C.send('microsoft', 'Microsoft 365', 'https://evil.example.com/v1.0/me'), /only sends your Microsoft 365 sign-in to graph\.microsoft\.com/);
  await assert.rejects(C.send('microsoft', 'Microsoft 365', 'http://graph.microsoft.com/v1.0/me'), /only sends/);
  await assert.rejects(C.send('dropbox', 'Dropbox', 'https://graph.microsoft.com/v1.0/me'), /only sends your Dropbox sign-in/);
  assert.equal(calls.length, 0, 'nothing was sent');
  assert.equal(freshAsked.length, 0, 'no token was even fetched');
  // The Connections store refuses a host the connection isn't for: said plainly, no token.
  C.hooks.fresh = async () => null;
  await assert.rejects(C.send('microsoft', 'Microsoft 365', 'https://graph.microsoft.com/v1.0/me'), (e) => e.code === 'NO_ACCOUNT');
  assert.equal(calls.length, 0);
});

// ---------- Which services are connected ----------
test('status: only sign-ins that can write files count, and never a secret', () => {
  let s = C.status();
  assert.deepEqual(s.microsoft, { connected: true, accounts: ['Microsoft 365'], builtIn: true });
  assert.deepEqual(s.dropbox, { connected: true, accounts: ['Dropbox'] });
  assert.ok(!JSON.stringify(s).includes(TOKEN));

  // A Microsoft sign-in without Files.ReadWrite, a Dropbox one that can only read: not connected, and why.
  C.hooks.list = () => [
    { ...MS_CONN, oauth: { preset: 'microsoft', scopes: 'offline_access User.Read Mail.Read' } },
    { ...DBX_CONN, oauth: { preset: 'dropbox', scopes: 'files.content.read' } },
    { id: 'k', name: 'Shopify key', kind: 'bearer', allowedHosts: ['shop.example.com'] }
  ];
  s = C.status();
  assert.equal(s.microsoft.connected, false);
  assert.match(s.microsoft.problem, /can’t change files/);
  assert.equal(s.dropbox.connected, false);
  assert.match(s.dropbox.problem, /can only read files/);

  // A Dropbox sign-in not allowed on content.dropboxapi.com can't upload: it doesn't count.
  C.hooks.list = () => [{ ...DBX_CONN, allowedHosts: ['api.dropboxapi.com'] }];
  assert.equal(C.status().dropbox.connected, false);
  // Nothing saved: nothing connected, and no problem to report.
  C.hooks.list = () => [];
  assert.deepEqual(C.status().dropbox, { connected: false, accounts: [] });
  assert.throws(() => C.pickAccount('microsoft', ''), (e) => e.code === 'NO_ACCOUNT');
  // Two Microsoft sign-ins: the one named is used, else the first.
  C.hooks.list = () => [MS_CONN, { ...MS_CONN, id: 'a2', name: 'School' }];
  assert.equal(C.pickAccount('microsoft', 'school'), 'School');
  assert.equal(C.pickAccount('microsoft', ''), 'Microsoft 365');
});

test('the New menus show a group per connected service and the rest behind “Connect another…”', () => {
  const ids = (l) => l.map((p) => p.id);
  // Nothing connected (or not asked yet): Google's group, exactly as in Kea 0.159.
  let g = menuGroups({});
  assert.deepEqual(ids(g.shown), ['google']);
  assert.deepEqual(ids(g.others), ['microsoft', 'dropbox']);
  g = menuGroups({ google: { configured: true, connected: false }, microsoft: { configured: true, connected: false }, dropbox: { configured: true, connected: false } });
  assert.deepEqual(ids(g.shown), ['google']);
  // Only Microsoft connected: only its group; Google and Dropbox wait behind Connect another….
  g = menuGroups({ google: { configured: true, connected: false }, microsoft: { configured: true, connected: true }, dropbox: { configured: true, connected: false } });
  assert.deepEqual(ids(g.shown), ['microsoft']);
  assert.deepEqual(ids(g.others), ['google', 'dropbox']);
  // All three.
  g = menuGroups({ google: { configured: true, connected: true }, microsoft: { configured: true, connected: true }, dropbox: { configured: true, connected: true } });
  assert.deepEqual(ids(g.shown), ['google', 'microsoft', 'dropbox']);
  assert.deepEqual(g.others, []);
  // A copy of Kea without Google's sign-in built in doesn't offer to connect it.
  g = menuGroups({ google: { configured: false, connected: false }, microsoft: { configured: true, connected: true } });
  assert.deepEqual(ids(g.others), ['dropbox']);
});

test('the provider list: Google keeps its four kinds, Microsoft 365 and Dropbox make Word, Excel and PowerPoint (no Forms)', () => {
  assert.deepEqual(CLOUD_PROVIDERS.map((p) => p.id), ['google', 'microsoft', 'dropbox']);
  assert.deepEqual(providerInfo('google').kinds.map((k) => k.label), ['Google Doc', 'Google Sheet', 'Google Slides', 'Google Form']);
  assert.equal(kindInfo('google', 'form').browser, true);
  for (const id of ['microsoft', 'dropbox']) {
    assert.deepEqual(providerInfo(id).kinds.map((k) => k.label), ['Word document', 'Excel workbook', 'PowerPoint presentation'], id);
    assert.equal(kindInfo(id, 'form'), undefined, `${id}: no form`);
  }
  // The tab's mark says where it saves.
  assert.deepEqual(tabMark({ provider: 'google', canEdit: true }), { mark: 'gdrive', label: 'Saves to Google Drive' });
  assert.deepEqual(tabMark({ provider: 'google', canEdit: false }), { mark: 'gdrive', label: 'View only in Google Drive' });
  assert.deepEqual(tabMark({ provider: 'microsoft', canEdit: true }), { mark: 'onedrive', label: 'Saves to OneDrive' });
  assert.deepEqual(tabMark({ provider: 'dropbox', canEdit: true }), { mark: 'dropbox', label: 'Saves to Dropbox' });
  assert.equal(tabMark(null), null);
  // A tab's chat and assignment key: Google's as before, the others by service.
  assert.equal(remoteKey({ provider: 'google', id: 'abc' }), 'google:abc');
  assert.equal(remoteKey({ id: 'abc' }), 'google:abc');
  assert.equal(remoteKey({ provider: 'microsoft', id: 'ITEM1' }), 'microsoft:ITEM1');
});

test('the window reaches the cloud calls, and the menus, tab and save path go through the one provider list', () => {
  const pre = read('electron/preload.cjs');
  for (const ch of ['status', 'create', 'open', 'save', 'folders']) assert.match(pre, new RegExp(`ipcRenderer\\.invoke\\('cloud:${ch}'`), ch);
  const main = read('electron/core/account/cloudFiles.cjs');
  for (const ch of ['status', 'create', 'open', 'save', 'folders']) assert.match(main, new RegExp(`handleApp\\(ipcMain, 'cloud:${ch}'`), ch);
  assert.match(read('electron/main.cjs'), /require\('\.\/core\/account\/cloudFiles\.cjs'\)\.register\(\{ log \}\)/);
  assert.doesNotMatch(main, /console\.(log|error)\([^)]*(token|value)/i, 'no token is logged');
  // (New files in a connected drive are in the bar, Ctrl+K; an open file says where it saves on hover.)
  assert.match(read('src/core/vault/AddBar.tsx'), /menuGroups\(useCloudStatus\.getState\(\)\.states\)\.shown\.flatMap\(/);
  assert.match(read('src/App.tsx'), /<NewCloudDialog \/>/);
  assert.match(read('src/core/shell/LeftSide.tsx'), /tabMark\(t\.remote\)/);
  assert.match(read('src/lib/save.ts'), /await saveToCloud\(tabId, bytes\)/);
  // Microsoft's sign-in is the existing one (Settings → Connections), never a second.
  const lib = read('src/lib/cloudFiles.ts');
  assert.match(lib, /credentials\.oauthConnect\(\{ preset: 'microsoft', name: 'Microsoft 365' \}\)/);
  assert.doesNotMatch(main, /login\.microsoftonline\.com/);
});
