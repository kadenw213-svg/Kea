// Pipelines audit 2026-12-09 (not a test; run by hand, prints a table): the complex pipelines (built by audit-complex.test.mjs into KEA_AUDIT_DIR) many times, at once, and
// "restarted" mid-run (the history read back while it runs, then continued).
import fs from 'node:fs'; import path from 'node:path';
import { makeApp, standInServer, ai, gmail } from './appHarness.mjs';
const app = await makeApp(); const { K } = app;
const srv = await standInServer();
app.api.credentials['Team chat'] = { url: `${srv.base}/hook`, host: new URL(srv.base).host };
const lib = path.join(app.dir, 'Kea pipelines', 'Kea test pipelines');
const home = path.join(app.dir, 'Documents', 'Pipeline files');
// The pipelines were built against another stand-in server: point their addresses at this one.
for (const f of fs.readdirSync(lib)) if (f.endsWith('.keaflow')) { const p = path.join(lib, f); fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace(/http:\/\/127\.0\.0\.1:\d+/g, srv.base)); }
ai.answer = (req) => { const q = (/«([\s\S]*)»/.exec(req.prompt) || [, req.prompt])[1].split(/\n\n/).slice(-1)[0]; if (req.schema?.properties?.class) return { data: { class: /refund|broken|today/i.test(q) ? 'Urgent' : /price|buy/i.test(q) ? 'Sales' : 'Later', reason: 'r' } }; return { text: `Done: ${q.slice(0, 60)}` }; };
let n = 0;
const inv = () => { const dir = path.join(home, 'Inbox'); fs.mkdirSync(dir, { recursive: true }); const p = path.join(dir, `stress ${++n}.csv`); fs.writeFileSync(p, `Item,Amount\nA,${n}\nB,50\n`); return [{ json: { name: path.basename(p), path: p }, files: [p] }]; };
const P = {
  'Invoice totals': inv,
  'Class announcements to to-dos': () => [{ json: { class: 'BIO 101', title: `Note ${++n}`, id: `x${n}` }, text: `Bring goggles ${n}.` }],
  'My week in class': () => [{ json: {} }],
  'Lead router': () => [{ json: { Name: `P${++n}`, Email: `p${n}@example.com`, Message: n % 3 ? 'price please' : 'broken, refund today' } }],
  'Contact sync': null,
  'Daily sales report': null,
  'Tell me when something breaks': () => [{ json: { pipeline: 'X', step: 'Y', error: 'Z' } }]
};
const trig = (p) => K.parseFlow(fs.readFileSync(p, 'utf8')).nodes.find((x) => K.specOf(x.type)?.category === 'trigger').id;
const runOne = (name, key) => { const p = path.join(lib, `${name}.keaflow`); const mk = P[name]; return K.runPipeline(key || `bg:${p.toLowerCase()}`, K.parseFlow(fs.readFileSync(p, 'utf8'), name), { path: p, quiet: true, ...(mk ? { start: { node: trig(p), items: mk() } } : {}) }); };
const res = {};
const note = (name, r) => { const x = (res[name] ||= { done: 0, failed: 0, errors: new Set(), ms: [] }); if (r.status === 'done') x.done++; else { x.failed++; x.errors.add(Object.values(r.nodes).find((v) => v.status === 'failed')?.error || r.status); } x.ms.push((r.endedAt || Date.now()) - r.startedAt); };
// 1. Each 10 times in a row.
for (const name of Object.keys(P)) for (let i = 0; i < 10; i++) note(name, await runOne(name));
// 2. All of them at once, 5 rounds (each pipeline once per round: one live run per pipeline, as the dispatcher does).
for (let round = 0; round < 5; round++) { const rs = await Promise.all(Object.keys(P).map((name) => runOne(name).catch((e) => ({ status: 'threw ' + e.message, nodes: {}, startedAt: Date.now() })))); rs.forEach((r, i) => note(Object.keys(P)[i], r)); }
// 3. "Restart" mid-run: read the history while it runs (what Kea finds after closing), then Continue from it.
const restart = {};
for (const name of ['Contact sync', 'Daily sales report']) {
  const p = path.join(lib, `${name}.keaflow`);
  const before = { hooks: srv.hits.length, posts: srv.hits.filter((h) => h.method === 'POST').length };
  const live = runOne(name);
  let seen = null;
  for (let t = 0; t < 100 && !seen; t++) { await new Promise((r) => setTimeout(r, 100)); const h = await K.runHistory(p); seen = h.find((e) => e.status === 'stopped' && Object.values(e.nodes).some((x) => x.status === 'done')) || null; }
  await live;
  if (!seen) { restart[name] = 'finished before a mid-run copy was kept'; continue; }
  const doneSteps = Object.entries(seen.nodes).filter(([, x]) => x.status === 'done').map(([id]) => id);
  const postsAtCut = srv.hits.filter((h) => h.method === 'POST').length;
  const r = await K.runPipeline(`bg:restart:${name}`, K.parseFlow(fs.readFileSync(p, 'utf8'), name), { path: p, resume: seen, quiet: true });
  restart[name] = { kept: doneSteps.join(','), resumed: r.status, error: Object.values(r.nodes).find((x) => x.status === 'failed')?.error || '' };
}
// Checks on what the runs left.
const rows = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split(/\r?\n/).slice(1) : []);
const leads = rows(path.join(home, 'Leads.csv'));
const contacts = rows(path.join(home, 'Contacts.csv'));
console.log(JSON.stringify({ res: Object.fromEntries(Object.entries(res).map(([k, v]) => [k, { done: v.done, failed: v.failed, errors: [...v.errors].slice(0, 3), avgMs: Math.round(v.ms.reduce((a, b) => a + b, 0) / v.ms.length), maxMs: Math.max(...v.ms) }])), restart, leadsRows: leads.length, leadsUnique: new Set(leads).size, contacts, invoiceRows: rows(path.join(home, 'Big invoices.csv')).length + rows(path.join(home, 'Small invoices.csv')).length, drafts: gmail.drafts.length, tmpLeft: fs.readdirSync(home, { recursive: true }).filter((f) => /kea-tmp|kea-copy/.test(f)) }, null, 1));
await srv.close();
process.exit(0);
