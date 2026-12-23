// Pipelines audit 2026-12-09 (not a test; run by hand, prints a table): every registered step, a minimal pipeline, then bad input. Prints a JSON table.
import { outPath } from '../../../scripts/harnessOut.cjs';
import fs from 'node:fs';
import path from 'node:path';
import { makeApp, standInServer, ai, gmail } from './appHarness.mjs';

const app = await makeApp();
const { K } = app;
const srv = await standInServer();
app.api.credentials['Team chat'] = { url: `${srv.base}/hook`, host: new URL(srv.base).host };
K.registerSpec({ type: 'audit_src', title: 'Audit source', what: 'Test items.', icon: 'Play', category: 'trigger', inputs: [], outputs: [{ id: 'out', label: 'Out' }], fields: [{ key: 'rows', type: 'json', label: 'Rows', default: {} }] });
K.registerRun('audit_src', async (ctx) => globalThis.__srcItems, { dry: 'self' });
const docs = path.join(app.dir, 'Documents');
const real = path.join(docs, 'note.txt');
fs.writeFileSync(real, 'A real note. Café 🦜');
const csv = path.join(docs, 'people.csv');
fs.writeFileSync(csv, 'Name,Email,Amount\nAnn,ann@example.com,12\nBo,bo@example.com,7\n');
const sub = app.save('Documents/Sub', app.flow('Sub', [app.node('i', 'flowInput'), app.node('r', 'flowReturn', { values: [] })], [['i', 'r']]));

// Settings that make each step do its job (the rest: the step's defaults).
const O = {
  ai: { prompt: 'Summarize {{ $text }}' },
  module: { module: 'doc', tool: 'insert_text', input: { text: 'hi' } },
  notify: { title: 'Hi', message: 'Hello {{ $json.name }}' },
  if: { conditions: [{ field: 'name', op: 'equals', value: 'Ann' }] },
  switch: { rules: [{ name: 'A', field: 'name', op: 'contains', value: 'A' }] },
  filter: { conditions: [{ field: 'amount', op: 'gt', value: '5' }] },
  merge: { mode: 'append' },
  wait: { amount: 1, unit: 'seconds' },
  set: { fields: [{ name: 'greeting', value: 'Hi {{ $json.name }}', type: 'text' }, { name: 'n', value: '{{ $json.amount }}', type: 'number' }] },
  sort: { keys: [{ field: 'amount', order: 'desc' }] },
  dedupe: { field: 'email' },
  splitOut: { field: 'tags' },
  aggregate: { fields: 'name' },
  summarize: { ops: [{ op: 'sum', field: 'amount' }, { op: 'count', field: '' }], groupBy: 'name' },
  datetime: { op: 'format', field: 'date', format: 'YYYY-MM-DD', into: 'day' },
  text: { op: 'replace', field: 'name', find: 'A', replace: 'B' },
  code: { code: 'return items.map(i => ({ json: { ...i.json, doubled: Number(i.json.amount) * 2 } }));' },
  subflow: { file: sub },
  http: { url: `${srv.base}/ok`, allowLocal: true, askFirst: false },
  fetch: { urls: `${srv.base}/html`, allowLocal: true },
  search: { query: 'basil' },
  webagent: { goal: 'Find prices', sites: 'example.com' },
  'ideas-reddit': { subreddits: 'videography' },
  'ideas-rss': { feeds: `${srv.base}/rss`, allowLocal: true },
  form: {},
  folder: { folder: docs },
  gform: { formId: 'f1' },
  gsheet: { sheetId: 's1' },
  'ai-local': { prompt: 'Summarize' },
  'gen-voice': { connection: 'ElevenLabs key' },
  'gen-music': { prompt: 'calm music', connection: 'ElevenLabs key' },
  'gen-sfx': { prompt: 'a door', connection: 'ElevenLabs key' },
  'gen-image': { prompt: 'a basil plant', connection: 'OpenAI key' },
  'gen-video': { prompt: 'a basil plant', connection: 'Runway key' },
  'gen-avatar': { connection: 'HeyGen key', consent: true },
  'ai-write': { instructions: 'Write a thank-you note to {{ $json.name }}' },
  'ai-extract': { fields: [{ name: 'amount', what: 'the amount', kind: 'number' }, { name: 'name', what: 'who', kind: 'text' }] },
  'ai-classify': { classes: [{ label: 'Urgent', what: 'needs action today' }, { label: 'Later', what: 'can wait' }] },
  'sheet-add': { path: path.join(docs, 'Log.csv'), columns: [{ column: 'Name', value: '{{ $json.name }}' }, { column: 'Amount', value: '{{ $json.amount }}' }] },
  'sheet-read': { path: csv },
  'sheet-find': { path: csv, column: 'Name', op: 'equals', value: '{{ $json.name }}' },
  'sheet-update': { path: csv, column: 'Name', value: '{{ $json.name }}', columns: [{ column: 'Amount', value: '99' }] },
  'gsheet-add': { sheetId: 's1' },
  'gsheet-read': { sheetId: 's1' },
  'gsheet-update': { sheetId: 's1', column: 'Name' },
  'cal-add': { title: 'Meet {{ $json.name }}' },
  email: { to: 'ann@example.com', subject: 'Hi {{ $json.name }}', body: 'Hello {{ $json.name }}', askFirst: false },
  slack: { connection: 'Team chat', askFirst: false },
  discord: { connection: 'Team chat', askFirst: false },
  teams: { connection: 'Team chat', askFirst: false },
  hookout: { connection: 'Team chat', askFirst: false },
  doctemplate: { template: path.join(docs, 'missing-template.docx') },
  'ms-mail-send': { connection: 'Outlook', to: 'ann@example.com', askFirst: false },
  'ms-mail-read': { connection: 'Outlook' },
  'ms-cal-add': { connection: 'Outlook', title: 'x', start: 'tomorrow 9:00', askFirst: false },
  'ms-cal-read': { connection: 'Outlook' },
  'ms-excel-add': { connection: 'Outlook', file: 'Book.xlsx', askFirst: false },
  stripe: { connection: 'Stripe key' },
  shopify: { shop: 'shop', connection: 'Shopify key' },
  notion: { connection: 'Notion key', database: 'db', askFirst: false },
  airtable: { connection: 'Airtable key', base: 'b', table: 't', askFirst: false },
  'email-reply': { askFirst: false },
  mcp: { url: `${srv.base}/mcp`, tool: 'add', args: { a: 1, b: 2 }, askFirst: false, allowLocal: true },
  convert: { to: 'xlsx' },
  'org-notify': { to: 'role:all', title: 'Hi' },
  'home-show': { widget: 'Audit', show: 'count' },
  'ai-guidelines': { task: 'Write a note', guidelines: 'Be short.' },
  'open-in-kea': { wait: false }
};

const sets = {
  normal: () => [{ json: { name: 'Ann', email: 'ann@example.com', amount: 12, date: '2026-12-09', tags: ['a', 'b'] }, text: 'Ann paid 12 dollars.', files: [real] }, { json: { name: 'Bo', email: 'bo@example.com', amount: 7, date: '2026-12-10', tags: ['c'] }, text: 'Bo paid 7.' }],
  empty: () => [{ json: {} }],
  wrong: () => [{ json: { name: 42, email: ['x'], amount: 'twelve', date: 'not a date', tags: 'notalist' }, text: '' }, { json: { name: null, email: { a: 1 }, amount: null, tags: null } }],
  unicode: () => [{ json: { name: 'Zoë 名前 🦜 ‮evil', email: 'zoë@exämple.com', amount: '١٢', date: '2026-12-09', tags: ['🦜'] }, text: 'naïve 🦜 עברית \u0000 end' }],
  huge: () => [...Array.from({ length: 3000 }, (_, i) => ({ json: { name: `P${i}`, email: `p${i}@example.com`, amount: i, tags: [i] } })), { json: { name: 'Big' }, text: 'x'.repeat(2_000_000) }],
  vanished: () => [{ json: { name: 'Gone', path: path.join(docs, 'gone.txt') }, files: [path.join(docs, 'gone.txt')], text: 'gone' }]
};

const BAD = /\bundefined\b|\[object |TypeError|ReferenceError|Cannot read prop|is not a function|is not defined|ENOENT|EPERM|EACCES|\bat [\w.]+ \(|harness:|NaN|^$/;
const only = process.argv[2] ? new Set(process.argv[2].split(',')) : null;
const skipSets = process.argv[3] ? new Set(process.argv[3].split(',')) : new Set();
const rows = [];
for (const spec of K.allSpecs()) {
  if (spec.type === 'audit_src') continue;
  if (only && !only.has(spec.type)) continue;
  const trig = spec.category === 'trigger';
  const n = app.node('x', spec.type, O[spec.type] || {});
  const f = trig ? app.flow(`M ${spec.type}`, [n]) : app.flow(`M ${spec.type}`, [app.node('s', 'audit_src'), n], [['s', 'x']]);
  const fp = app.save(`Documents/matrix/${spec.type.replace(/[^a-z0-9-]/gi, '_')}`, f);
  const res = { type: spec.type };
  for (const [name, mk] of [['dry', sets.normal], ...Object.entries(sets).filter(([k]) => !skipSets.has(k))]) {
    globalThis.__srcItems = mk();
    ai.mode = 'echo';
    gmail.mode = 'ok';
    let asked = 0;
    const t0 = Date.now();
    let stop = false;
    const run = app.exec(f, { dry: name === 'dry', stopped: () => stop, host: { tabId: `bg:${fp.toLowerCase()}`, folder: path.join(docs, 'out'), ask: async () => (asked++, { files: [], approval: { rows: [] } }), opened() {}, onStop() {} } }).catch((e) => ({ status: 'threw', error: String(e?.message || e) }));
    const r = await Promise.race([run, new Promise((ok) => setTimeout(() => ok(null), 20000))]);
    const ms = Date.now() - t0;
    if (!r) {
      stop = true;
      res[name] = { s: 'HANG', ms };
      await Promise.race([run, new Promise((ok) => setTimeout(ok, 3000))]);
      continue;
    }
    const x = r.nodes?.x || {};
    const err = r.error || x.error || '';
    res[name] = { s: r.status === 'threw' ? 'THREW' : x.status === 'done' ? 'ok' : x.status, ms, out: x.items?.length, ...(err ? { err: err.slice(0, 220), bad: BAD.test(err) } : {}), ...(asked ? { asked } : {}), ...(x.note && x.status !== 'done' ? { note: x.note.slice(0, 120) } : {}) };
  }
  rows.push(res);
  process.stderr.write(`${spec.type} `);
}
const OUT = outPath(process.env.MATRIX_OUT || path.join(app.dir, 'matrix.json'), 'MATRIX_OUT');
fs.writeFileSync(OUT, JSON.stringify(rows, null, 1));
console.log('\nwritten', OUT);
await srv.close();
process.exit(0);
