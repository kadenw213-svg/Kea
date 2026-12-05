// Pipelines, Kea's own apps as steps (Kea biz2), without the app:
//   - spreadsheet rows (src/lib/pipelines/sheetRows.ts) on real .xlsx and .csv bytes through the sheet editor's own
//     reader and writer: headers made, columns added, text never turned into numbers or formulas, a CSV's untouched
//     lines byte for byte the same; finding and updating rows; the open-tab path's typed values;
//   - item → row mapping (bizSpecs.ts recordsOf), calendar ids, transcripts;
//   - Google Sheets and Drive (electron/pipelines/biz.cjs) with Google stood in at the fetch layer (no network): RAW
//     values, header made, new columns, updates by match, the API switched off in plain words, uploads into Kea's
//     folder;
//   - named places (Kea cloud, shared work folders);
//   - the AI presets (aiPresets.ts) with a stand-in AI: Write, Summarize, Extract (typed fields from structured output
//     or from text), Classify (one output per class);
//   - the approval question (approval.ts): every change listed; a test run never approves.
//   node --test test/pipelines/biz.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
let P, IO;
const B = require('../../electron/pipelines/biz.cjs');
before(async () => {
  const build = async (contents, name) => {
    const out = path.join(os.tmpdir(), `kea-biz-${name}-${process.pid}.cjs`);
    await require('esbuild').build({ stdin: { contents, resolveDir: path.resolve(here, '../../src/lib/pipelines'), loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent', loader: { '.md': 'text' } });
    const mod = require(out);
    fs.rmSync(out, { force: true });
    return mod;
  };
  P = await build("export * from './pure'; export * from './sheetRows'; export * from './bizSpecs'; export * from './aiPresets'; export * from './approval'; export * from './workSpecs'; export { AUTO_TRIGGERS } from './triggerSpecs';", 'pure');
  IO = await build("export { readWorkbook, writeXlsx, writeCsv } from '../../editors/sheet/io';", 'io');
});

// ---------- Spreadsheet rows ----------
test('add rows: an empty sheet gets a header from the items; later rows go under it; new columns at the right', () => {
  let t = P.tableOf([]);
  assert.equal(t.headerRow, -1);
  let plan = P.planAdd(t, [{ Name: 'Ana', Email: 'ana@x.org' }, { Name: 'Ben', Phone: '555' }]);
  assert.deepEqual(plan.header, ['Name', 'Email', 'Phone']);
  assert.deepEqual(plan.rows, [1, 2]);
  assert.deepEqual(plan.writes.filter((w) => w.r === 0).map((w) => w.v), ['Name', 'Email', 'Phone']);
  t = P.tableOf([['Name', 'email'], ['Cy', 'cy@x.org'], [null, null]]);
  plan = P.planAdd(t, [{ EMAIL: 'di@x.org', Name: 'Di', Notes: 'new' }]);
  assert.deepEqual(plan.rows, [2], 'right under the last row (an empty row at the end is not part of the table)');
  assert.deepEqual(plan.added, ['Notes']);
  assert.deepEqual(plan.writes.find((w) => w.v === 'di@x.org'), { r: 2, c: 1, v: 'di@x.org' }, 'columns matched without case');
  const strict = P.planAdd(t, [{ Name: 'Ed', Notes: 'x' }], { addColumns: false });
  assert.deepEqual([strict.added, strict.skipped], [[], ['Notes']]);
});

test('find and update rows: numbers match as numbers; several updates see each other', () => {
  let t = P.tableOf([['Id', 'Name', 'Status'], [7, 'Ana', 'new'], ['8', 'Ben', 'new'], [9, 'Cy', 'done']]);
  assert.deepEqual(P.findRows(t, 'id', 'equals', '7'), [0]);
  assert.deepEqual(P.findRows(t, 'Status', 'equals', 'NEW'), [0, 1]);
  assert.deepEqual(P.findRows(t, 'Name', 'contains', 'y'), [2]);
  assert.throws(() => P.findRows(t, 'Phone', 'equals', 'x'), /The sheet has no column “Phone”\. Its columns: Id, Name, Status\./);
  const u = P.planUpdate(t, 1, { Status: 'called', Called: true });
  assert.deepEqual(u.writes, [{ r: 2, c: 2, v: 'called' }, { r: 0, c: 3, v: 'Called' }, { r: 2, c: 3, v: true }]);
  t = P.applyToTable(t, u.writes, u.header);
  assert.equal(P.rowItem(t, 1).Called, true);
  assert.equal(P.rowItem(t, 1).row, 3, 'row is the sheet row number');
});

test('values: text stays text (never a number or a formula); numbers and yes/no stay themselves', () => {
  assert.deepEqual(P.toCell('007'), { v: '007' });
  assert.deepEqual(P.toCell('=HYPERLINK("evil")'), { v: '=HYPERLINK("evil")' });
  assert.deepEqual(P.toCell('=1+1', true), { v: '=1+1' }, 'not even when reading values like typing them');
  assert.equal(P.toCell('12.50', true).v, 12.5);
  assert.deepEqual(P.toCell(12.5), { v: 12.5 });
  assert.equal(P.toCell(''), null);
  // The open-tab path types the same values into set_cells.
  assert.deepEqual(['007', '=SUM(A1)', 42, false, ''].map((v) => P.typedFor(v)), ["'007", "'=SUM(A1)", '42', 'FALSE', '']);
  assert.equal(P.typedFor('=SUM(A1)', true), "'=SUM(A1)");
  assert.deepEqual(P.rowRuns([{ r: 3, c: 0, v: 'a' }, { r: 3, c: 1, v: 'b' }, { r: 3, c: 3, v: 'd' }, { r: 0, c: 2, v: 'H' }]), [{ r: 0, c: 2, values: ['H'] }, { r: 3, c: 0, values: ['a', 'b'] }, { r: 3, c: 3, values: ['d'] }]);
  assert.deepEqual(P.gridOfText('Sheet "Log"\nName\tEmail\nAna\tana@x.org\n\n'), [['Name', 'Email'], ['Ana', 'ana@x.org']]);
});

test('xlsx: rows added through the sheet editor’s own reader and writer read back exactly', async () => {
  const wb = { sheets: [] };
  P.applyToSheet(wb, 0, P.planAdd(P.tableOf([]), [{ Name: 'Ana', Code: '007', Total: 12.5, Paid: true, Note: '=SUM(1,2)' }]).writes);
  const bytes = await IO.writeXlsx(wb);
  const back = await IO.readWorkbook('Log.xlsx', bytes);
  const t = P.tableOf(P.gridOfSheet(back, 0));
  assert.deepEqual(t.header, ['Name', 'Code', 'Total', 'Paid', 'Note']);
  assert.deepEqual(t.rows[0], ['Ana', '007', 12.5, true, '=SUM(1,2)']);
  // A second run adds under it.
  const plan = P.planAdd(t, [{ Name: 'Ben', Total: 3 }]);
  P.applyToSheet(back, 0, plan.writes);
  const again = P.tableOf(P.gridOfSheet(await IO.readWorkbook('Log.xlsx', await IO.writeXlsx(back)), 0));
  assert.deepEqual(P.allRows(again).map((r) => [r.Name, r.Total, r.row]), [['Ana', 12.5, 2], ['Ben', 3, 3]]);
});

test('csv: added rows keep the file’s separator and quoting; untouched lines are byte for byte the same', async () => {
  const src = 'Name;Code;Note\r\n"Ana";007;"Hello; there"\r\n';
  const wb = await IO.readWorkbook('people.csv', new TextEncoder().encode(src));
  const t = P.tableOf(P.gridOfSheet(wb, 0));
  assert.deepEqual(t.rows[0], ['Ana', '007', 'Hello; there']);
  P.applyToSheet(wb, 0, P.planAdd(t, [{ Name: 'Ben', Code: '010', Note: 'a "quote"' }]).writes);
  const out = new TextDecoder().decode(IO.writeCsv(wb, 0));
  assert.ok(out.startsWith(src), JSON.stringify(out));
  assert.match(out, /Ben;010;"a ""quote"""/);
  const back = P.tableOf(P.gridOfSheet(await IO.readWorkbook('people.csv', new TextEncoder().encode(out)), 0));
  assert.deepEqual(back.rows[1], ['Ben', '010', 'a "quote"'], '"010" is still text');
});

test('item → row mapping: every value by default, or the mapped columns (a single reference keeps its type)', () => {
  const items = [{ json: { Name: 'Ana', Total: 12.5, answers: { q: 1 } } }, { json: {}, text: 'Just text', files: ['C:\\x\\a.pdf'] }];
  assert.deepEqual(P.recordsOf(items, [], undefined), [{ Name: 'Ana', Total: 12.5, answers: { q: 1 } }, { text: 'Just text', file: 'a.pdf' }]);
  const expr = { items, outputs: {}, titles: {}, now: new Date(2026, 11, 5, 9, 30) };
  const problems = [];
  const recs = P.recordsOf(items.slice(0, 1), [{ column: 'Who', value: 'Mr {{ $json.Name }}' }, { column: 'Amount', value: '{{ $json.Total }}' }, { column: 'When', value: '{{ $today }}' }, { column: '', value: 'skipped' }], expr, problems);
  assert.deepEqual(recs, [{ Who: 'Mr Ana', Amount: 12.5, When: '2026-12-05' }]);
  assert.deepEqual(problems, []);
  assert.equal(P.fillFor('{{ $json.Name }}', items[0], 0, expr), 'Ana');
  // (The cell value of an object is its JSON.)
  assert.equal(P.cellValue({ q: 1 }), '{"q":1}');
});

test('calendar ids and transcripts', () => {
  assert.equal(P.eventId('Call Ana', '2026-12-05', '09:00'), P.eventId('call ana', '2026-12-05', '09:00'), 'the same event');
  assert.notEqual(P.eventId('Call Ana', '2026-12-05', '09:00'), P.eventId('Call Ana', '2026-12-06', '09:00'));
  assert.equal(P.srtToText('1\n00:00:01,000 --> 00:00:02,000\nHello there\n\n2\n00:00:03,000 --> 00:00:04,000\nGeneral\nKenobi\n'), 'Hello there\nGeneral Kenobi');
  assert.equal(P.calendarGroup({ courseId: 'work:o1', type: 'work_shift' }), 'work');
  assert.equal(P.calendarGroup({ courseId: 'personal', type: 'personal' }), 'personal');
  assert.equal(P.dayOf('+3', new Date(2026, 11, 30)), '2027-01-02');
  assert.throws(() => P.dayOf('soonish'), /isn’t a date Kea can read/);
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

test('AI presets: Classify sends each item down its class’s output (structured answer, or text); Other when none fits', async () => {
  const asked = [];
  P.setPresetAsk(async (req) => {
    asked.push(req);
    if (/refund/.test(req.prompt)) return { text: '', data: { class: 'Urgent', reason: 'A complaint about a refund.' } };
    if (/party/.test(req.prompt)) return { text: 'Normal\nIt is a question.' };
    return { text: '{"class": "Billing??", "reason": "?"}' };
  });
  const f = flowOf(
    [['in', 'flowInput'], ['sort', 'ai-classify'], ['u', 'set', { fields: [{ name: 'went', value: 'urgent', type: 'text' }] }], ['n', 'set', { fields: [{ name: 'went', value: 'normal', type: 'text' }] }], ['o', 'set', { fields: [{ name: 'went', value: 'other', type: 'text' }] }]],
    [['in', 'sort'], ['sort', 'u', 'c1'], ['sort', 'n', 'c2'], ['sort', 'o', 'other']]
  );
  assert.deepEqual(P.portsOf('ai-classify', f.nodes[1].config).outputs.map((p) => p.label), ['Urgent', 'Normal', 'Other']);
  const seed = [{ json: { msg: 'Where is my refund?!' } }, { json: { msg: 'Do you do party bookings?' } }, { json: { msg: 'Hello' } }];
  const r = await run(f, { seed });
  assert.equal(r.status, 'done', JSON.stringify(r.nodes));
  assert.deepEqual([r.nodes.u.items.map((i) => i.json.msg), r.nodes.n.items.map((i) => i.json.msg), r.nodes.o.items.map((i) => i.json.msg)], [['Where is my refund?!'], ['Do you do party bookings?'], ['Hello']]);
  assert.equal(r.nodes.u.items[0].json.reason, 'A complaint about a refund.');
  assert.deepEqual(asked[0].schema.properties.class.enum, ['Urgent', 'Normal', 'Other'], 'structured output: one of the classes');
  // A test run doesn't ask the AI.
  asked.length = 0;
  const d = await run(f, { dry: true, seed });
  assert.equal(d.status, 'done');
  assert.equal(asked.length, 0);
});

test('AI presets: Extract fields gives typed values (no Code step); Write and Summarize give text', async () => {
  P.setPresetAsk(async (req) => {
    if (req.schema) return { text: 'Here you go: ```json\n{"vendor": "Acme", "total": "$1,250.00", "date": "December 3, 2026", "paid": "yes", "items": "pump, hose"}\n```' };
    if (/Summarize/.test(req.prompt)) return { text: 'They want a party for 20 kids.' };
    return { text: '  Thanks for writing, Ana!  ' };
  });
  const rows = [
    { name: 'vendor', what: 'who sent it', kind: 'text' },
    { name: 'total', what: 'amount due', kind: 'number' },
    { name: 'date', what: 'invoice date', kind: 'date' },
    { name: 'paid', what: 'already paid?', kind: 'yesno' },
    { name: 'items', what: 'what was bought', kind: 'list' },
    { name: 'po number', what: 'purchase order', kind: 'text' }
  ];
  const f = flowOf([['in', 'flowInput'], ['x', 'ai-extract', { fields: rows }], ['w', 'ai-write', { instructions: 'A thank-you to Ana' }], ['s', 'ai-summarize']], [['in', 'x'], ['in', 'w'], ['in', 's']]);
  const r = await run(f, { seed: [{ json: { name: 'inv.pdf' }, text: 'Invoice from Acme…' }] });
  assert.equal(r.status, 'done', JSON.stringify(r.nodes));
  assert.deepEqual(r.nodes.x.items[0].json, { name: 'inv.pdf', vendor: 'Acme', total: 1250, date: '2026-12-03', paid: true, items: ['pump', 'hose'], 'po number': null });
  assert.equal(r.nodes.w.items[0].text, 'Thanks for writing, Ana!');
  assert.equal(r.nodes.s.items[0].json.summary, 'They want a party for 20 kids.');
  assert.deepEqual(P.extractSchema(rows).required, ['vendor', 'total', 'date', 'paid', 'items', 'po_number']);
  assert.equal(P.jsonIn('no json here'), null);
  assert.deepEqual(P.pickClass([{ label: 'Spam' }], null, 'spam.'), { label: 'Spam', index: 0 });
  // An answer Kea can't read fails plainly.
  P.setPresetAsk(async () => ({ text: 'I could not find anything.' }));
  const bad = await run(flowOf([['in', 'flowInput'], ['x', 'ai-extract', { fields: rows }]], [['in', 'x']]), { seed: [{ json: {}, text: 'x' }] });
  assert.match(bad.nodes.x.error, /didn’t give the fields back in a form Kea could read/);
});

// ---------- Approval ----------
test('approval: every change is listed; only an explicit yes approves; a test run never does', async () => {
  const msg = P.approvalMessage({ title: 'Approve 2 time-off requests in Westside Pool?', lines: ['Ana: Jan 4', 'Ben: Feb 1'] });
  assert.match(msg, /^Approve 2 time-off requests in Westside Pool\?\n\n• Ana: Jan 4\n• Ben: Feb 1\n\nNothing changes until you choose “Yes, do it”\.$/);
  const many = P.approvalMessage({ title: 'T', lines: Array.from({ length: 45 }, (_, i) => `L${i}`) });
  assert.match(many, /…and 5 more/);
  let asked = 0;
  const ask = (answer) => async (r) => (asked++, assert.deepEqual(r.form[0].options, ['Yes, do it', 'No, skip it']), { files: [], values: { Decision: answer } });
  assert.equal(await P.askApproval({ ask: ask('Yes, do it') }, { title: 't', lines: [] }), true);
  assert.equal(await P.askApproval({ ask: ask('No, skip it') }, { title: 't', lines: [] }), false);
  assert.equal(await P.askApproval({ ask: async () => ({ files: [] }) }, { title: 't', lines: [] }), false, 'no answer is a no');
  asked = 0;
  assert.equal(await P.askApproval({ dry: true, ask: ask('Yes, do it') }, { title: 't', lines: [] }), false);
  assert.equal(asked, 0, 'a test run never asks');
  // Work changes always go through it: a test run skips the step (it changes things outside Kea).
  const f = flowOf([['in', 'flowInput'], ['do', 'work-do', { action: 'decide' }]], [['in', 'do']]);
  const r = await run(f, { dry: true, seed: [{ json: { kind: 'timeoff', id: 'r1' } }], ask: async () => assert.fail('asked in a test run') });
  assert.equal(r.status, 'done');
  assert.match(r.nodes.do.note, /not run/);
});

test('the new steps are in the registry with defaults, plain words and nothing about KeaC or Claude', () => {
  const types = ['sheet-add', 'sheet-read', 'sheet-find', 'sheet-update', 'gsheet-add', 'gsheet-read', 'gsheet-update', 'cal-add', 'cal-read', 'people', 'pdf-text', 'export-pdf', 'drive-upload', 'transcribe', 'ai-write', 'ai-summarize', 'ai-extract', 'ai-classify', 'work', 'work-do', 'work-trigger'];
  for (const t of types) {
    const s = P.specOf(t);
    assert.ok(s, t);
    const words = JSON.stringify(s);
    assert.ok(!/KeaC|KeaS|Claude/.test(words), `${t} shows no internal names`);
    for (const f of P.fieldsOf(s)) assert.ok('default' in f, `${t}.${f.key} has a default`);
  }
  assert.ok(P.CATEGORIES.some((c) => c.id === 'apps' && c.label === 'Kea apps'));
  assert.ok(P.CATEGORIES.some((c) => c.id === 'work' && c.label === 'Work'));
  assert.ok(P.AUTO_TRIGGERS.has('work-trigger'));
});
