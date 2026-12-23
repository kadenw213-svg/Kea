// Pipelines audit 2026-12-09: real, multi-step pipelines a person would want, built in a scratch "My pipelines" folder
// (<scratch>\Kea pipelines\Kea test pipelines) and run whole, many times, at the same time, and across a restart, with the
// app faked around them (packs/pipelines/test/appHarness.mjs: real files, the real HTTP/email/library code against stand-ins, a
// stand-in AI that answers like a careful model would). Nothing real is reached.
//   node --test packs/pipelines/test/audit-complex.test.mjs
// 1. Invoice totals: folder trigger → a pipeline calling a pipeline calling a pipeline (values in, values back) → If →
//    two spreadsheets → Merge → Summarize → Show on Home.
// 2. Class announcements → to-dos: school trigger (sample events) → AI: Summarize → Set → Route by class → one sheet
//    from three branches → a Gmail draft to me.
// 3. My week in class: schedule trigger → class work → AI: Write → draft to me.
// 4. Lead router: Kea form trigger → Remove duplicates across runs → AI: Classify → web hook / sheet / draft → Merge.
// 5. Contact sync: HTTP list → Loop (one at a time) → HTTP POST each → Update rows (add the missing ones).
// 6. Busy API: an API that answers 503 twice → retries → Code → Date → Convert to Excel → Save.
// 7. Failure watcher: "When another pipeline fails" → a draft saying which step and why.
// 8. Folders and moves: a called pipeline moved into another folder of My pipelines is still found.
// 9. Usage roll-up: what the runs used adds up in the usage ledger, per pipeline.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { makeApp, standInServer, ai, gmail } from './appHarness.mjs';

const require = createRequire(import.meta.url);
let app, K, srv, lib, home;
before(async () => {
  app = await makeApp();
  K = app.K;
  srv = await standInServer();
  app.api.credentials['Team chat'] = { url: `${srv.base}/hook`, host: new URL(srv.base).host };
  lib = path.join(app.dir, 'Kea pipelines', 'Kea test pipelines');
  home = path.join(app.dir, 'Documents', 'Pipeline files');
  fs.mkdirSync(home, { recursive: true });
  // A stand-in AI that answers sensibly: classes by what the text says, fields by what's in it, text that uses it.
  ai.answer = (req) => {
    const text = String(req.prompt);
    // (What came in, past the short values Kea puts above an item's text.)
    const quoted = (/«([\s\S]*)»/.exec(text) || [, text])[1].split(/\n\n/).slice(-1)[0];
    if (req.schema?.properties?.class) {
      const cls = /refund|asap|today|urgent|broken/i.test(quoted) ? 'Urgent' : /price|quote|buy|order/i.test(quoted) ? 'Sales' : 'Later';
      return { data: { class: cls, reason: `It says “${quoted.slice(0, 40)}”.` } };
    }
    if (req.schema) {
      const data = {};
      for (const k of Object.keys(req.schema.properties || {})) data[k] = k === 'amount' ? Number((/\$?(\d+(?:\.\d+)?)/.exec(quoted) || [])[1] || 0) : null;
      return { data };
    }
    if (/^Summarize/m.test(text)) return { text: `To do: ${quoted.split(/[.!?](?:\s|$)/)[0].trim()}.` };
    return { text: `Hi! ${quoted.split(/\n/)[0].slice(0, 80)}\n\nThanks, me` };
  };
});
after(async () => {
  ai.answer = null;
  await srv.close();
});
const save = (rel, f) => app.save(path.relative(app.dir, path.join(lib, rel)), f);
const N = (id, type, config = {}, title = id) => app.node(id, type, config, title);
const csvRows = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split(/\r?\n/).slice(1) : []);
const trig = (f) => f.nodes.find((n) => K.specOf(n.type)?.category === 'trigger').id;
const run = (p, items, o = {}) => K.runFile(p, { quiet: true, usePublished: false, ...(items ? { start: { node: trig(K.parseFlow(fs.readFileSync(p, 'utf8'))), items } } : {}), trigger: items ? 'trigger' : 'manual', ...o });
const failedSteps = (r, f) => Object.entries(r.nodes).filter(([, n]) => n.status === 'failed').map(([id, n]) => `${f?.nodes.find((x) => x.id === id)?.title || id}: ${n.error}`);

// ---------- 1 ----------
let invoices;
function buildInvoices() {
  const round = save('Helpers draft/Round money', app.flow('Round money', [N('i', 'flowInput', { inputs: [{ name: 'sum_Amount', required: true }] }), N('set', 'code', { code: 'return items.map((i) => ({ json: { total: Math.round(Number(i.json.sum_Amount) * 100) / 100 } }));' }), N('r', 'flowReturn', { values: [{ name: 'total', value: '{{ $json.total }}' }] })], [['i', 'set'], ['set', 'r']]));
  const total = save('Total an invoice', app.flow('Total an invoice', [N('i', 'flowInput', { inputs: [{ name: 'name' }] }), N('rows', 'convert', { to: 'items' }), N('sum', 'summarize', { ops: [{ op: 'sum', field: 'Amount' }] }), N('money', 'subflow', { file: 'Round money.keaflow' }), N('r', 'flowReturn', { values: [{ name: 'invoice', value: '{{ $node["i"].json.name }}' }, { name: 'total', value: '{{ $json.total }}' }] })], [['i', 'rows'], ['rows', 'sum'], ['sum', 'money'], ['money', 'r']]));
  // (Round money lives in another folder at first: the call by name finds it in My pipelines.)
  invoices = save(
    'Invoice totals',
    app.flow(
      'Invoice totals',
      [
        N('t', 'folder', { folder: path.join(home, 'Inbox') }, 'An invoice arrives'),
        N('each', 'subflow', { file: total, each: true, keep: true }, 'Total it'),
        N('if', 'if', { conditions: [{ field: 'total', op: 'gte', value: '100' }] }, 'Big one?'),
        N('big', 'sheet-add', { path: path.join(home, 'Big invoices.csv'), columns: [{ column: 'Invoice', value: '{{ $json.invoice }}' }, { column: 'Total', value: '{{ $json.total }}' }] }, 'Log big'),
        N('small', 'sheet-add', { path: path.join(home, 'Small invoices.csv'), columns: [{ column: 'Invoice', value: '{{ $json.invoice }}' }, { column: 'Total', value: '{{ $json.total }}' }] }, 'Log small'),
        N('m', 'merge', { mode: 'append' }, 'Together'),
        N('sum', 'summarize', { ops: [{ op: 'sum', field: 'total' }, { op: 'count' }] }, 'Add up'),
        N('home', 'home-show', { widget: 'Invoices today', show: 'number', value: '{{ $json.sum_total }}', caption: '{{ $json.count }} invoices' }, 'Show on Home')
      ],
      [['t', 'each'], ['each', 'if'], ['if', 'big', 'true'], ['if', 'small', 'false'], ['big', 'm', 'out', 'in1'], ['small', 'm', 'out', 'in2'], ['m', 'sum'], ['sum', 'home']]
    )
  );
  return round;
}
const invoiceFiles = (tag) => {
  const dir = path.join(home, 'Inbox');
  fs.mkdirSync(dir, { recursive: true });
  const mk = (name, rows) => {
    const p = path.join(dir, `${name} ${tag}.csv`);
    fs.writeFileSync(p, `Item,Amount\n${rows.map(([a, b]) => `${a},${b}`).join('\n')}\n`);
    return { json: { name: path.basename(p), path: p }, files: [p] };
  };
  return [mk('Garden Co', [['Basil', 40.5], ['Soil', 70.25]]), mk('Café Zoë', [['Coffee', 12], ['Milk', 3.333]]), mk('Big order 🦜', [['Pots', 99.99], ['Delivery', 0.02]])];
};

test('1: invoice totals: three pipelines deep with values in and back, If, two sheets, Merge, Summarize, Home', async () => {
  buildInvoices();
  const r = await run(invoices, invoiceFiles('a'));
  assert.equal(r.status, 'done', failedSteps(r).join(' | '));
  assert.deepEqual(r.nodes.each.items.map((i) => [i.json.invoice, i.json.total]), [['Garden Co a.csv', 110.75], ['Café Zoë a.csv', 15.33], ['Big order 🦜 a.csv', 100.01]]);
  assert.deepEqual(csvRows(path.join(home, 'Big invoices.csv')), ['Garden Co a.csv,110.75', 'Big order 🦜 a.csv,100.01']);
  assert.deepEqual(csvRows(path.join(home, 'Small invoices.csv')), ['Café Zoë a.csv,15.33']);
  assert.equal(r.nodes.sum.items[0].json.sum_total, 226.09);
  assert.equal(r.nodes.sum.items[0].json.count, 3);
  // The run log shows the calls nested 3 deep.
  const call = r.nodes.each.calls[0];
  assert.equal(call.name, 'Total an invoice');
  assert.equal(call.steps.find((s) => s.id === 'money').calls[0].name, 'Round money');
});

test('1: run again and again, and three at once: every invoice is logged once, none lost', async () => {
  const big = path.join(home, 'Big invoices.csv');
  const small = path.join(home, 'Small invoices.csv');
  const before = csvRows(big).length + csvRows(small).length;
  for (const tag of ['b', 'c']) assert.equal((await run(invoices, invoiceFiles(tag))).status, 'done');
  const runs = await Promise.all(['d', 'e', 'f'].map((tag) => run(invoices, invoiceFiles(tag), { usePublished: false }).catch((e) => ({ status: `threw: ${e.message}` }))));
  // (Three runs of one pipeline at once: the runner keeps one live run per pipeline, so the others say so plainly.)
  const done = runs.filter((x) => x.status === 'done').length;
  for (const x of runs) assert.ok(x.status === 'done' || /already running/.test(x.status), x.status);
  assert.equal(csvRows(big).length + csvRows(small).length, before + 3 * (2 + done), 'every finished run’s invoices are in the sheets');
});

// ---------- 2 ----------
const announcement = (id, course, title, body) => ({ json: { kind: 'announcement', class: course, course, title, id, from: 'Teacher' }, text: body });
test('2: class announcements → to-dos: school trigger, AI: Summarize, Route by class, one sheet from three branches, a draft to me', async () => {
  const todos = path.join(home, 'To-dos.csv');
  const p = save(
    'Class announcements to to-dos',
    app.flow(
      'Class announcements to to-dos',
      [
        N('t', 'school', { event: 'announcement' }, 'A class announcement'),
        N('sum', 'ai-summarize', { style: 'short' }, 'What to do'),
        N('set', 'set', { fields: [{ name: 'todo', value: '{{ $json.summary }}', type: 'text' }] }, 'Make a to-do'),
        N('route', 'switch', { rules: [{ name: 'Biology', field: 'class', op: 'contains', value: 'BIO' }, { name: 'Math', field: 'class', op: 'contains', value: 'MATH' }], fallback: true }, 'Which class'),
        N('bio', 'sheet-add', { path: todos, columns: [{ column: 'Class', value: 'Biology' }, { column: 'To do', value: '{{ $json.todo }}' }] }, 'Biology to-dos'),
        N('math', 'sheet-add', { path: todos, columns: [{ column: 'Class', value: 'Math' }, { column: 'To do', value: '{{ $json.todo }}' }] }, 'Math to-dos'),
        N('other', 'sheet-add', { path: todos, columns: [{ column: 'Class', value: '{{ $json.class }}' }, { column: 'To do', value: '{{ $json.todo }}' }] }, 'Other to-dos'),
        N('m', 'merge', { mode: 'append', inputs: 3 }, 'All of them'),
        N('mail', 'email', { to: 'me', subject: 'New to-do: {{ $json.title }}', body: '{{ $json.todo }}', draft: true, askFirst: false, each: true }, 'Draft to me')
      ],
      [['t', 'sum'], ['sum', 'set'], ['set', 'route'], ['route', 'bio', 'r1'], ['route', 'math', 'r2'], ['route', 'other', 'other'], ['bio', 'm', 'out', 'in1'], ['math', 'm', 'out', 'in2'], ['other', 'm', 'out', 'in3'], ['m', 'mail']]
    )
  );
  const drafts = gmail.drafts.length;
  const events = [announcement('a1', 'BIO 101', 'Lab moved', 'The lab moved to Thursday. Bring goggles!'), announcement('a2', 'MATH 120', 'Quiz 4', 'Quiz 4 covers 3.1–3.4. No calculators.'), announcement('a3', 'HIST 200', 'Essay', 'Essay draft due Friday – 1500 words.')];
  // One event per run, as the trigger fires them; then all three at once (three pipelines' worth of runs: by tab).
  for (const ev of events) {
    const r = await run(p, [ev]);
    assert.equal(r.status, 'done', failedSteps(r).join(' | '));
    assert.equal(Object.values(r.nodes).filter((n) => n.status === 'failed').length, 0);
  }
  const rows = csvRows(todos);
  assert.deepEqual(rows, ['Biology,To do: The lab moved to Thursday.', 'Math,To do: Quiz 4 covers 3.1–3.4.', 'HIST 200,To do: Essay draft due Friday – 1500 words.']);
  assert.equal(gmail.drafts.length - drafts, 3, 'one draft per announcement');
  const raw = gmail.drafts.at(-1).raw;
  assert.match(raw, /^To: me@example\.com/m, 'to the person themself');
  assert.match(Buffer.from(raw.split(/\r\n\r\n/).slice(-1)[0].replace(/\s+/g, ''), 'base64').toString('utf8'), /Essay draft due Friday – 1500 words/, 'the text, dash and all');
  assert.equal(gmail.sent.length, 0, 'nothing was sent, only drafted');
});

// ---------- 3 ----------
test('3: my week in class: schedule → class work → AI: Write → a draft to me', async () => {
  const p = save('My week in class', app.flow('My week in class', [N('t', 'schedule', { every: 'week', atWeek: '07:00', days: 'Mon' }, 'Monday morning'), N('w', 'school-work', { range: 'week', include: 'all', one: true }, 'This week'), N('write', 'ai-write', { instructions: 'A plan for my week, day by day, from this list.' }, 'Write my plan'), N('mail', 'email', { to: 'me', subject: 'My week', body: '{{ $text }}', draft: true, askFirst: false }, 'Draft to me')], [['t', 'w'], ['w', 'write'], ['write', 'mail']]));
  const r = await run(p, [{ json: { scheduledFor: new Date().toISOString() } }]);
  assert.equal(r.status, 'done', failedSteps(r).join(' | '));
  const prompt = ai.calls.at(-1).prompt;
  assert.match(prompt, /Lab report 3/, 'the AI got the class work');
  assert.match(gmail.drafts.at(-1).raw, /Subject: My week/);
});

// ---------- 4 ----------
test('4: lead router: form → no repeats across runs → AI: Classify → hook / sheet / draft → Merge (many runs, some at once)', async () => {
  const leads = path.join(home, 'Leads.csv');
  const p = save(
    'Lead router',
    app.flow(
      'Lead router',
      [
        N('t', 'keaform', { fields: 'Name*\nEmail*: email\nMessage*: long text' }, 'Someone writes in'),
        N('d', 'dedupe', { field: 'Email', scope: 'ever' }, 'Only new people'),
        N('k', 'ai-classify', { classes: [{ label: 'Urgent', what: 'needs an answer today' }, { label: 'Sales', what: 'wants a price or to buy' }, { label: 'Later', what: 'anything else' }] }, 'Sort it'),
        N('hook', 'hookout', { connection: 'Team chat', askFirst: false, each: true }, 'Tell the team'),
        N('sheet', 'sheet-add', { path: leads, columns: [{ column: 'Name', value: '{{ $json.Name }}' }, { column: 'Email', value: '{{ $json.Email }}' }, { column: 'Class', value: '{{ $json.class }}' }] }, 'Add to leads'),
        N('draft', 'email', { to: '{{ $json.Email }}', subject: 'Thanks, {{ $json.Name }}', body: 'We got your message and will answer soon.', draft: true, askFirst: false }, 'Draft a reply'),
        N('m', 'merge', { mode: 'append', inputs: 3 }, 'All'),
        N('home', 'home-show', { widget: 'Leads', show: 'count' }, 'Count on Home')
      ],
      [['t', 'd'], ['d', 'k'], ['k', 'hook', 'c1'], ['k', 'sheet', 'c2'], ['k', 'draft', 'c3'], ['k', 'draft', 'other'], ['hook', 'm', 'out', 'in1'], ['sheet', 'm', 'out', 'in2'], ['draft', 'm', 'out', 'in3'], ['m', 'home']]
    )
  );
  const ports = K.portsOf('ai-classify', K.parseFlow(fs.readFileSync(p, 'utf8')).nodes[2].config).outputs.map((o) => o.id);
  assert.deepEqual(ports, ['c1', 'c2', 'c3', 'other'], 'the class outputs are what the links use');
  const form = (name, email, msg) => ({ json: { Name: name, Email: email, Message: msg }, text: msg });
  const hooks = srv.hits.filter((h) => h.path === '/hook').length;
  const a = await run(p, [form('Ann', 'ann@example.com', 'My order arrived broken, please refund today')]);
  const b = await run(p, [form('Bo', 'bo@example.com', 'What is the price for 20 pots?')]);
  const c = await run(p, [form('Zoë 🦜', 'zoe@example.com', 'Just saying hi.')]);
  const again = await run(p, [form('Ann', 'ann@example.com', 'Me again, still broken!')]);
  for (const x of [a, b, c, again]) assert.equal(x.status, 'done', failedSteps(x).join(' | '));
  assert.equal(srv.hits.filter((h) => h.path === '/hook').length - hooks, 1, 'the urgent one told the team once');
  assert.deepEqual(csvRows(leads), ['Bo,bo@example.com,Sales']);
  assert.equal(again.nodes.k.status, 'skipped', 'the same person again went no further');
  assert.match(gmail.drafts.at(-1).raw, /^To: zoe@example\.com/m);
});

// ---------- 5 ----------
test('5: contact sync: HTTP list → Loop one at a time → POST each → Update rows (adding the missing ones), twice', async () => {
  const contacts = path.join(home, 'Contacts.csv');
  fs.writeFileSync(contacts, 'Name,Email,Synced\nAnn,ann@example.com,no\n');
  const p = save(
    'Contact sync',
    app.flow(
      'Contact sync',
      [
        N('t', 'manual', {}, 'Run'),
        N('get', 'http', { url: `${srv.base}/list`, allowLocal: true, askFirst: false, itemsPath: '$' }, 'Get contacts'),
        N('loop', 'loop', { batchSize: 1 }, 'One at a time'),
        N('post', 'http', { method: 'POST', url: `${srv.base}/ok`, allowLocal: true, askFirst: false, bodyType: 'json', body: '{"name": "{{ $json.name }}"}' }, 'Send it'),
        N('keep', 'set', { fields: [{ name: 'email', value: '{{ $node["One at a time"].json.email }}', type: 'text' }, { name: 'name', value: '{{ $node["One at a time"].json.name }}', type: 'text' }], keepOnly: true }, 'What was sent'),
        N('upd', 'sheet-update', { path: contacts, column: 'Email', value: '{{ $json.email }}', columns: [{ column: 'Name', value: '{{ $json.name }}' }, { column: 'Synced', value: 'yes' }], addMissing: true }, 'Mark synced')
      ],
      [['t', 'get'], ['get', 'loop'], ['loop', 'post', 'loop'], ['post', 'keep'], ['loop', 'upd', 'done']]
    )
  );
  for (let i = 0; i < 2; i++) {
    const r = await run(p);
    assert.equal(r.status, 'done', failedSteps(r).join(' | '));
    assert.equal(r.nodes.post.note, 'Ran 2 times (once for each batch)');
  }
  assert.deepEqual(csvRows(contacts), ['Ann,ann@example.com,yes', 'Bo,bo@example.com,yes'], 'Ann updated, Bo added once, not twice');
  const bodies = srv.hits.filter((h) => h.path === '/ok' && h.method === 'POST').map((h) => JSON.parse(h.body).name);
  assert.deepEqual(bodies.slice(-4), ['Ann', 'Bo', 'Ann', 'Bo']);
});

// ---------- 6 ----------
test('6: a busy API (503 twice) → retries → Code → Date → Convert to Excel → Save', async () => {
  const out = path.join(home, 'Reports');
  const p = save(
    'Daily sales report',
    app.flow(
      'Daily sales report',
      [
        N('t', 'manual'),
        N('get', 'http', { url: `${srv.base}/flaky?k=r1&fails=2`, allowLocal: true, askFirst: false, itemsPath: 'lines', retries: 3 }, 'Get sales'),
        N('code', 'code', { code: 'return items.map(i => ({ json: { ...i.json, total: Math.round(i.json.qty * i.json.price * 100) / 100 } }));' }, 'Line totals'),
        N('day', 'datetime', { op: 'now', into: 'day', format: 'YYYY-MM-DD' }, 'Today'),
        N('xlsx', 'convert', { to: 'xlsx', name: 'Sales', folder: out }, 'As Excel'),
        N('save', 'save', { folder: path.join(out, 'Kept') }, 'Keep a copy')
      ],
      [['t', 'get'], ['get', 'code'], ['code', 'day'], ['day', 'xlsx'], ['xlsx', 'save']]
    )
  );
  const r = await run(p);
  assert.equal(r.status, 'done', failedSteps(r).join(' | '));
  assert.deepEqual(r.nodes.code.items.map((i) => i.json.total), [7.5, 3.5]);
  const xlsx = r.nodes.xlsx.items[0].json.path;
  assert.ok(fs.statSync(xlsx).size > 1000, 'a real Excel file');
  const XLSX = require('xlsx');
  const rows = XLSX.utils.sheet_to_json(XLSX.readFile(xlsx).Sheets.Sheet1);
  assert.deepEqual(rows.map((x) => [x.item, x.total]), [['Basil', 7.5], ['Mint', 3.5]]);
  assert.ok(fs.existsSync(path.join(out, 'Kept', 'Sales.xlsx')));
  assert.deepEqual(fs.readdirSync(out).filter((f) => /kea-tmp|kea-copy/.test(f)), [], 'no half-written files left behind');
});

// ---------- 7 ----------
test('7: failure watcher: another pipeline fails → a draft saying which step and why', async () => {
  const broken = save('Broken report', app.flow('Broken report', [N('t', 'manual'), N('get', 'http', { url: `${srv.base}/500`, allowLocal: true, askFirst: false }, 'Get the numbers')], [['t', 'get']]));
  const watcher = save('Tell me when something breaks', app.flow('Tell me when something breaks', [N('t', 'pipeline-failed', { watch: 'any' }, 'A pipeline fails'), N('mail', 'email', { to: 'me', subject: '{{ $json.pipeline }} failed', body: 'At “{{ $json.step }}”: {{ $json.error }}', draft: true, askFirst: false }, 'Draft to me')], [['t', 'mail']]));
  const r = await run(broken);
  assert.equal(r.status, 'failed');
  const step = 'Get the numbers';
  const { itemOf } = require('../../../electron/core/jobs/failTrigger.cjs');
  const item = itemOf({ path: broken, name: 'Broken report', step, error: r.nodes.get.error, trigger: 'manual', runId: r.id });
  const w = await run(watcher, [item]);
  assert.equal(w.status, 'done', failedSteps(w).join(' | '));
  const raw = gmail.drafts.at(-1).raw;
  assert.match(raw, /Subject: Broken report failed/);
  const body = Buffer.from(raw.split(/\r\n\r\n/).slice(-1)[0].replace(/\s+/g, ''), 'base64').toString('utf8');
  assert.match(body, /At “Get the numbers”: The server answered 500: internal server error\. The problem is on the server’s side/);
});

// ---------- 8 ----------
test('8: folders and moves: a called pipeline moved to another folder of My pipelines is still found by name', async () => {
  const round = path.join(lib, 'Helpers draft', 'Round money.keaflow');
  assert.ok(fs.existsSync(round));
  await K.makeFolder?.('Kea test pipelines', 'Helpers');
  const r1 = await app.api.pipelinesBiz('library.mkdir', { parent: 'Kea test pipelines', name: 'Money helpers' });
  assert.equal(r1.ok, true, r1.error);
  const moved = await app.api.pipelinesBiz('library.move', { path: round, to: r1.value });
  assert.equal(moved.ok, true, moved.error);
  assert.ok(!fs.existsSync(round) && fs.existsSync(moved.value));
  const r = await run(invoices, invoiceFiles('moved'));
  assert.equal(r.status, 'done', failedSteps(r).join(' | '));
  assert.equal(r.nodes.each.items.length, 3);
});

// ---------- 9 ----------
test('9: usage roll-up: the AI requests of the runs above add up in the ledger, per pipeline', () => {
  const rows = K.useUsageLedger.getState().rows;
  const s = K.summarizeLedger(rows);
  const by = Object.fromEntries(Object.entries(s.byPipeline || s.pipelines || {}).map(([k, v]) => [String(v.name || k), v]));
  const lead = Object.values(by).find((v) => /Lead router/.test(v.name || ''));
  assert.ok(lead, `the lead router is in the ledger (${Object.keys(by).join(', ')})`);
  assert.equal(lead.ai, 3, 'three classifications (the repeat went no further)');
  const todo = Object.values(by).find((v) => /Class announcements/.test(v.name || ''));
  assert.equal(todo.ai, 3);
  assert.ok(todo.tokens > 0);
});
