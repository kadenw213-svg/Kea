// Pipelines audit 2026-12-09 (not a test; run by hand, prints a table): HTTP, Fetch, MCP, AI presets, the AI step and Send email against stand-ins that fail.
import { outPath } from '../../../scripts/harnessOut.cjs';
import fs from 'node:fs';
import path from 'node:path';
import { makeApp, standInServer, ai, gmail } from './appHarness.mjs';

const app = await makeApp();
const { K } = app;
const srv = await standInServer();
app.api.credentials['Team chat'] = { url: `${srv.base}/hook`, host: new URL(srv.base).host };
app.api.credentials['Broken chat'] = { url: `${srv.base}/500`, host: new URL(srv.base).host };
app.api.credentials['Hung chat'] = { url: `${srv.base}/hang`, host: new URL(srv.base).host };
K.registerSpec({ type: 'audit_src', title: 'Audit source', what: 'Test items.', icon: 'Play', category: 'trigger', inputs: [], outputs: [{ id: 'out', label: 'Out' }], fields: [] });
K.registerRun('audit_src', async () => globalThis.__srcItems, { dry: 'self' });
globalThis.__srcItems = [{ json: { name: 'Ann', email: 'ann@example.com' }, text: 'Ann wrote: please call me tomorrow about the $40 refund.' }];

const cases = [];
const add = (name, type, config, setup = () => {}) => cases.push({ name, type, config, setup });
for (const p of ['500', '429', '404', 'hang', 'malformed', 'huge', 'unicode', 'text', 'slow'])
  add(`http ${p}`, 'http', { url: `${srv.base}/${p}`, allowLocal: true, askFirst: false, ...(p === 'hang' ? { timeout: 4 } : {}) });
add('http POST 429', 'http', { method: 'POST', url: `${srv.base}/429`, allowLocal: true, askFirst: false, bodyType: 'json', body: '{"a":1}' });
add('http no allowLocal', 'http', { url: `${srv.base}/ok`, askFirst: false });
add('http bad url', 'http', { url: 'not a url', askFirst: false });
add('http empty url from expr', 'http', { url: '{{ $json.missing }}', askFirst: false });
for (const p of ['500', '404', 'hang', 'malformed', 'html', 'huge']) add(`fetch ${p}`, 'fetch', { urls: `${srv.base}/${p}`, allowLocal: true, ...(p === 'hang' ? { timeout: 4 } : {}) });
add('mcp ok', 'mcp', { url: `${srv.base}/mcp`, tool: 'add', args: { a: 1, b: 2 }, askFirst: false, allowLocal: true });
add('mcp tool fails', 'mcp', { url: `${srv.base}/mcp`, tool: 'fail', args: {}, askFirst: false, allowLocal: true });
add('mcp unknown tool', 'mcp', { url: `${srv.base}/mcp`, tool: 'nope', args: {}, askFirst: false, allowLocal: true });
add('mcp broken json', 'mcp', { url: `${srv.base}/mcp-broken`, tool: 'add', args: {}, askFirst: false, allowLocal: true });
add('mcp 500', 'mcp', { url: `${srv.base}/mcp-500`, tool: 'add', args: {}, askFirst: false, allowLocal: true });
add('mcp hang', 'mcp', { url: `${srv.base}/hang`, tool: 'add', args: {}, askFirst: false, allowLocal: true, timeout: 4 });
add('mcp no local', 'mcp', { url: `${srv.base}/mcp`, tool: 'add', args: {}, askFirst: false });
for (const m of ['error', 'overloaded', 'empty', 'malformed', 'hang']) {
  add(`ai-extract ${m}`, 'ai-extract', { fields: [{ name: 'amount', what: 'the amount', kind: 'number' }], ...(m === 'hang' ? { timeout: 3 } : {}) }, () => (ai.mode = m));
  add(`ai-classify ${m}`, 'ai-classify', { classes: [{ label: 'Urgent', what: 'today' }, { label: 'Later', what: 'can wait' }], ...(m === 'hang' ? { timeout: 3 } : {}) }, () => (ai.mode = m));
  add(`ai-write ${m}`, 'ai-write', { instructions: 'Reply to {{ $json.name }}', ...(m === 'hang' ? { timeout: 3 } : {}) }, () => (ai.mode = m));
  add(`ai-summarize ${m}`, 'ai-summarize', { ...(m === 'hang' ? { timeout: 3 } : {}) }, () => (ai.mode = m));
  add(`ai step ${m}`, 'ai', { prompt: 'Do it', ...(m === 'hang' ? { timeout: 3 } : {}) }, () => (ai.mode = m));
}
add('ai-classify invented label', 'ai-classify', { classes: [{ label: 'Urgent', what: 'today' }, { label: 'Later', what: 'can wait' }] }, () => (ai.answer = (r) => ({ data: { label: 'Spam', class: 'Spam', category: 'Spam', reason: 'x' } })));
add('ai-extract wrong types', 'ai-extract', { fields: [{ name: 'amount', what: 'the amount', kind: 'number' }, { name: 'when', what: 'date', kind: 'date' }] }, () => (ai.answer = () => ({ data: { amount: 'forty dollars', when: 'tomorrow-ish' } })));
add('ai-extract json in prose', 'ai-extract', { fields: [{ name: 'amount', what: 'the amount', kind: 'number' }] }, () => (ai.answer = () => ({ text: 'Sure! Here it is:\n```json\n{"amount": 40}\n```', noTool: true })));
for (const m of ['500', '429', 'auth']) add(`email gmail ${m}`, 'email', { to: 'ann@example.com', subject: 'Hi', body: 'x', askFirst: false }, () => (gmail.mode = m));
add('email bad address', 'email', { to: '{{ $json.name }}', subject: 'Hi', body: 'x', askFirst: false });
add('email draft to me', 'email', { to: 'me', subject: 'Hi', body: 'x', askFirst: false, draft: true });
add('email attach vanished', 'email', { to: 'ann@example.com', subject: 'Hi', body: 'x', askFirst: false, attach: true }, () => (globalThis.__srcItems = [{ json: {}, files: [path.join(app.dir, 'gone.pdf')], text: 'x' }]));
add('slack 500', 'slack', { connection: 'Broken chat', askFirst: false });
add('slack hang', 'slack', { connection: 'Hung chat', askFirst: false, timeout: 4 });
add('slack missing connection', 'slack', { connection: 'Nope', askFirst: false });
add('hookout ok', 'hookout', { connection: 'Team chat', askFirst: false });

const out = [];
for (const c of cases) {
  ai.mode = 'echo';
  ai.answer = null;
  gmail.mode = 'ok';
  globalThis.__srcItems = [{ json: { name: 'Ann', email: 'ann@example.com' }, text: 'Ann wrote: please call me tomorrow about the $40 refund.' }];
  c.setup();
  const f = app.flow(c.name, [app.node('s', 'audit_src'), app.node('x', c.type, c.config, c.name)], [['s', 'x']]);
  const t0 = Date.now();
  let stop = false;
  const run = app.exec(f, { stopped: () => stop });
  const r = await Promise.race([run, new Promise((ok) => setTimeout(() => ok(null), 45000))]);
  const x = r?.nodes?.x || {};
  const row = { case: c.name, s: r ? x.status : 'HANG', ms: Date.now() - t0, err: (x.error || '').slice(0, 260), out: x.items?.length, sample: x.items?.[0] ? JSON.stringify({ json: x.items[0].json, text: x.items[0].text?.slice(0, 100) }).slice(0, 260) : '' };
  if (!r) stop = true;
  out.push(row);
  console.log(JSON.stringify(row));
}
fs.writeFileSync(outPath(process.env.OUT || path.join(app.dir, 'providers.json'), 'OUT'), JSON.stringify(out, null, 1));
await srv.close();
process.exit(0);
