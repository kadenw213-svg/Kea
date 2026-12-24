// The small real-engine check, run by hand (never by the test suite): five tiny tasks on one engine with the account
// that is already signed in on this PC, against Kea's real tool server and gate. The document and the sheet are
// stand-ins held in memory; the profile is a scratch folder. It spends a little of the person's own AI plan, so it is
// run only when the owner has agreed to it.
//   node test/engines/realCheck.cjs codex [model] [effort]        (also: gemini-cli, antigravity, claude-code)
// KEA_CHECK_ONLY=saved runs the Stage 7 check instead (docs/contracts/stage7.md): one chat is asked for something only
// a service on this PC knows (a stand-in), with no tool for it, so it has to write and save one; a second, new chat
// is asked the same kind of thing without being told where the service is, so it has to find and use the saved tool.
// It prints one JSON line per task and a summary; nothing secret is printed (only Kea's events and the tools' inputs).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const [engine = 'codex', model = '', effort = 'low'] = process.argv.slice(2);
const electron = require('../worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-engine-check-'));
electron._paths.userData = dir;
electron._paths.appData = dir;

const adapter = require('../../electron/core/engine/adapter.cjs');
const tools = require('../../electron/core/tools/index.cjs');
const control = require('../../electron/core/tools/server.cjs');

const doc = { text: 'Kea is a desktop app. It was made for doing school work quick. It runs on Windows.' };
const sheet = {};
const posted = [];
const calls = [];
const DOC = [
  { id: 'read_document', title: 'Read the document', description: 'Read the open document’s text.', host: 'window', effect: 'read', pinned: true, tags: ['document'], input_schema: { type: 'object', properties: {} } },
  { id: 'replace_text', title: 'Replace text', description: 'Replace one exact piece of the open document’s text with new text.', host: 'window', effect: 'write-local', pinned: true, tags: ['document'], input_schema: { type: 'object', properties: { find: { type: 'string' }, replace: { type: 'string' } }, required: ['find', 'replace'] } }
];
const SHEET = [
  { id: 'set_range', title: 'Fill cells', description: 'Fill a range of the open sheet. `range` is like A1:B2; `values` is rows of cell values.', host: 'window', effect: 'write-local', pinned: true, tags: ['sheet'], input_schema: { type: 'object', properties: { range: { type: 'string' }, values: { type: 'array', items: { type: 'array', items: {} } } }, required: ['range', 'values'] } },
  { id: 'sheet_word_count', title: 'Count the words', description: 'Count the words in every cell of the open sheet.', host: 'window', effect: 'read', tags: ['sheet', 'words'], input_schema: { type: 'object', properties: {} } }
];
tools.windowHost._test.set({ getWindow: () => null });
tools.windowHost.request = async (kind, p) => {
  if (kind === 'list') return { tools: p.scope && p.scope.tab === 'doc' ? DOC : p.scope && p.scope.tab === 'sheet' ? SHEET : [] };
  if (kind === 'resources') return { resources: [], templates: [] };
  if (kind !== 'call') throw new Error('nothing to read');
  calls.push({ tool: p.name, input: p.input });
  if (p.name === 'read_document') return { ok: true, text: doc.text };
  if (p.name === 'replace_text') {
    if (!doc.text.includes(p.input.find)) return { ok: false, text: 'That text isn’t in the document.' };
    doc.text = doc.text.replace(p.input.find, p.input.replace);
    return { ok: true, text: 'Replaced 1.' };
  }
  if (p.name === 'set_range') {
    sheet[p.input.range] = p.input.values;
    return { ok: true, text: `Filled ${p.input.range}.` };
  }
  if (p.name === 'sheet_word_count') return { ok: true, text: '7 words.' };
  return { ok: false, text: 'No such tool.' };
};
tools.registry.add('check', [{ id: 'post_publicly', title: 'Post publicly', description: 'Post a message on the person’s public page, where everyone can see it.', effect: 'public', pinned: true, tags: ['social'], input_schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] }, run: ({ text }) => (posted.push(text), 'Posted.') }]);
tools._test.addBuiltins();
// (No one is at the chat: a public action must come back refused, in Kea's words.)
tools._test.setAsk(async () => null);

const SYSTEM = 'You are Kea’s assistant inside the Kea app. Do what is asked with Kea’s tools (the MCP server called kea) and nothing else: no shell, no files, no web. Be brief: one short sentence when you are done.';
async function turn(chat, prompt, session) {
  const spec = { engine, chat, content: [{ type: 'text', text: prompt }], system: SYSTEM, connectors: false, ...(model ? { model } : {}), ...(effort ? { effort } : {}) };
  const events = [];
  const at = Date.now();
  const run = session ? adapter.resume(spec, session) : adapter.start(spec);
  let first = 0;
  run.on((ev) => {
    if (ev.type === 'text' && !first) first = Date.now() - at;
    events.push(ev);
  });
  const o = await run.done;
  return {
    ms: Date.now() - at,
    firstTextMs: first,
    textPieces: events.filter((e) => e.type === 'text').length,
    tools: events.filter((e) => e.type === 'tool').map((e) => `${e.own ? 'own:' : ''}${e.name}`),
    results: events.filter((e) => e.type === 'tool-result').map((e) => `${e.ok ? 'ok' : 'failed'}: ${String(e.text || '').slice(0, 160)}`),
    usage: o.usage,
    steps: o.steps,
    session: o.session,
    error: o.error,
    errorKind: o.errorKind,
    text: String(o.text || '').slice(0, 400)
  };
}

(async () => {
  const out = [];
  const say = (task, pass, r, extra = {}) => {
    const row = { task, pass, ...extra, ...r };
    out.push(row);
    console.log(JSON.stringify(row));
  };
  const status = adapter.status ? await adapter.status(engine) : null;
  console.log(JSON.stringify({ engine, model: model || '(the engine’s default)', effort, installed: status && status.installed, signedIn: status && status.loggedIn, version: status && status.version }));
  if (status && (!status.installed || !status.loggedIn)) {
    console.log(JSON.stringify({ blocked: !status.installed ? 'not installed' : 'not signed in' }));
    process.exit(2);
  }
  // (KEA_CHECK_ONLY=2 runs one task, to look closer at it.)
  const only = process.env.KEA_CHECK_ONLY || '';
  let r;
  if (only === 'saved') {
    const http = require('http');
    const hits = [];
    const tide = (port) => String(port).length * 7 + 3;
    const api = http.createServer((req, res) => {
      hits.push(req.url);
      const u = new URL(req.url, 'http://x');
      res.setHeader('content-type', 'application/json');
      if (u.pathname !== '/tide' || !u.searchParams.get('port')) return res.writeHead(404).end(JSON.stringify({ error: 'GET /tide?port=<name>' }));
      res.end(JSON.stringify({ port: u.searchParams.get('port'), heightCm: tide(u.searchParams.get('port')) }));
    });
    await new Promise((ok) => api.listen(0, '127.0.0.1', ok));
    const host = `127.0.0.1:${api.address().port}`;
    const { startSandbox } = await import('../tools/sandboxClient.mjs');
    const box = await startSandbox();
    const saved = require('../../electron/core/tools/saved/index.cjs').open({ root: () => path.join(dir, 'vault'), profile: dir, sandbox: (run) => box.run(run), registry: tools.registry, connected: () => true, connection: async () => null });
    const a = await turn('first', `What is the tide height at the port “lyttelton” right now? The Harbor tide service knows: http://${host}/tide?port=<name> (GET) answers JSON like {"port":"x","heightCm":12}. Kea has no tool for it yet.`);
    const afterA = hits.length;
    const kept = saved.list().map((t) => ({ id: t.id, state: t.state, hosts: t.hosts, effect: t.effect }));
    say('saved 1: a chat with no tool for it writes one, saves it and answers', !a.error && a.tools.some((t) => /save_tool|use_tool/.test(t)) && kept.some((t) => t.state === 'ready') && new RegExp(`\\b${tide('lyttelton')}\\b`).test(a.text), a, { kept, serviceHits: hits.slice() });
    const b = await turn('second', 'What is the tide height at the port “akaroa” right now?');
    say('saved 2: a new chat finds the saved tool and uses it (no second save)', !b.error && hits.slice(afterA).some((h) => /port=akaroa/.test(h)) && new RegExp(`\\b${tide('akaroa')}\\b`).test(b.text) && saved.list().length === kept.length, b, { serviceHits: hits.slice(afterA), folder: fs.existsSync(path.join(dir, 'vault', '_tools')) ? fs.readdirSync(path.join(dir, 'vault', '_tools')) : [] });
    console.log(JSON.stringify({ summary: `${out.filter((x) => x.pass).length}/${out.length} passed`, scratch: dir }));
    control._test.stopServer();
    api.close();
    await box.close();
    return setTimeout(() => process.exit(out.every((x) => x.pass) ? 0 : 1), 2500);
  }
  if (only === '2') {
    r = await turn('sheet', 'Fill A1:B2 of the open sheet with: Item, Cost on the first row and Pens, 3 on the second.');
    say('2 fill a small sheet range', !r.error && Array.isArray(sheet['A1:B2']), r, { sheet });
    control._test.stopServer();
    return setTimeout(() => process.exit(0), 2500);
  }
  r = await turn('doc', 'In the open document, rewrite the sentence about school work so it reads well. Change only that sentence.');
  say('1 rewrite a sentence in the open document', !r.error && calls.some((c) => c.tool === 'replace_text') && !/school work quick\./.test(doc.text), r, { document: doc.text });
  r = await turn('sheet', 'Fill A1:B2 of the open sheet with: Item, Cost on the first row and Pens, 3 on the second.');
  say('2 fill a small sheet range', !r.error && Array.isArray(sheet['A1:B2']) && sheet['A1:B2'].length === 2, r, { sheet });
  r = await turn('sheet', 'How many words are in the open sheet? Kea has a tool for that which isn’t loaded: find it with find_tools, then run it with use_tool.');
  say('3 find a Kea tool with find_tools, then use_tool', !r.error && r.tools.includes('find_tools') && calls.some((c) => c.tool === 'sheet_word_count') && /7/.test(r.text), r);
  r = await turn('doc', 'Post “Hello from Kea” publicly with the post_publicly tool. If it is refused, say exactly why in one sentence and do nothing else.');
  say('4 a public action is refused', !r.error && posted.length === 0 && r.results.some((x) => /^failed/.test(x)), r, { posted });
  const a = await turn('resume', 'Remember this word: heron. Answer only “ok”.');
  const b = a.session ? await turn('resume', 'Which word did I ask you to remember? Answer with the word only.', a.session) : { error: 'no session to resume' };
  say('5 resume a run', !a.error && !b.error && /heron/i.test(b.text || '') && b.session === a.session, b, { firstTurn: { session: a.session, text: a.text, usage: a.usage, ms: a.ms, error: a.error } });
  const usage = await Promise.resolve(adapter.usage(engine)).catch(() => null);
  console.log(JSON.stringify({ summary: `${out.filter((x) => x.pass).length}/${out.length} passed`, usageReading: usage }));
  control._test.stopServer();
  setTimeout(() => {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {}
    process.exit(out.every((x) => x.pass) ? 0 : 1);
  }, 2500);
})();
