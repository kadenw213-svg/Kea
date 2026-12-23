// Make your own class on any of the person's own AI (Kea 0.155, audit 2026-12-11 M4): research → outline (no chapter notes since 2026-12-11) →
// Chapter 1's questions for a small class, on each route, against local stand-in servers. No real AI call, no key, no
// AI credit, no real website.
//   - an Anthropic connection: Claude's own web search tool in the research, cache breakpoints kept;
//   - OpenAI: research through the Responses API's web search tool, then Chat Completions;
//   - Google Gemini: research grounded with Google Search, then generateContent;
//   - OpenRouter (OpenAI-compatible, no web search): Kea reads open-textbook sources itself (a stand-in OpenStax book
//     list, LibreTexts and MIT OpenCourseWare search pages and their pages) and the AI picks and summarises;
//   - a provider's search that fails falls back to the open sources; a connection that isn't on this PC, or Kea Plus
//     off, stops the build with a plain sentence and nothing sent.
// Every route writes the questions with kea-practice's rules in the system prompt.
//   node --test test/scholar/ownClassAnyAi.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electron = require('../worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-ownclass-anyai-'));
electron._paths.userData = dir;
electron._paths.appData = dir;

const own = require('../../packs/school/main/ownClass.cjs');
const classAi = require('../../packs/school/main/classAi.cjs');
const direct = require('../../packs/school/main/direct.cjs');
const mastery = require('../../packs/school/main/mastery.cjs');
const profiles = require('../../packs/school/main/profiles.cjs');
const O = require('../../electron/core/engine/ownAi.cjs');
const P = require('../../electron/core/engine/ownAiProviders.cjs');
const { deps, create, normalizeRequest } = own._test;
// (A class just made has its first part's concept questions fetched in the background, Kea 0.174: noted here, never run.)
const prefetched = [];
deps.prefetch = (courseId) => prefetched.push(courseId);

// A build saved before Kea 0.164 (weeks, pacing, a chapter count, no class map): it still finishes exactly as asked.
function legacyRequest(input) {
  const r = { ...normalizeRequest(input), selfPaced: input.selfPaced === true, weeks: input.weeks ?? 8, pacing: input.pacing || 'moderate', start: input.start || '2027-01-04', chapters: input.advanced?.chapters ?? 8 };
  delete r.hours;
  return r;
}
function legacy(input) {
  const b = create(input);
  b.request = legacyRequest(input);
  delete b.mapFirst;
  return own._test.save(b);
}
direct.core.deps.skillsDir = () => path.join(import.meta.dirname, '..', '..', 'packs', 'school', 'resources', 'scholar', 'skills');
O._test.setGate(() => true);

// ---------- A small class ----------
const kws = (n) => Array.from({ length: 4 }, (_, i) => ({ term: `concept ${n}.${i + 1}`, types: ['define', 'apply'], teach: `Concept ${n}.${i + 1} explained in plain words, with a short example and the mistake people make most often with it.` }));
const objectives = (n) => Array.from({ length: 7 }, (_, i) => (i === 0 && n > 1 ? `Use what Chapter ${n - 1} built to start chapter ${n}` : `Objective ${n}.${i + 1}: explain something specific`));
const OUTLINE = {
  title: 'Intro Astronomy',
  level: 'Introductory college',
  chapters: [1, 2, 3].map((n) => ({ title: ['The Sky', 'Light and Telescopes', 'Stars'][n - 1], summary: 'A chapter.', sections: [`${n}.1 Part`], objectives: objectives(n), keyTerms: [], hours: 5, readings: [], keywords: kws(n), ...(n > 1 ? { builds_on: [n - 1] } : {}) })),
};
const RESEARCH = '# Research\n\nGood astronomy courses start with the sky, then light, then stars (OpenStax Astronomy 2e).';
/** What the AI is asked, as one string (any API shape). */
const asked = (body) => JSON.stringify(body);
/** The reply the stand-in AI writes for a request (the same on every route). */
let notesAsked = 0;
function answer(body) {
  const s = asked(body);
  if (s.includes('Pick the ones (at most 6)')) return JSON.stringify({ read: [1, 2] });
  if (s.includes('Kea read these open sources')) return `${RESEARCH}\n\nRead from the open sources.`;
  if (s.includes('Do the research now')) return RESEARCH;
  if (s.includes('Write the outline now') || s.includes('check of the outline found')) return JSON.stringify(OUTLINE);
  if (/Write the notes for/.test(s)) notesAsked++;
  if (s.includes('Write these items now')) {
    const items = [...s.matchAll(/item \\"([^"\\]+)\\": concept “([^”]+)”, kind \S+ \([^)]*\): write (\d+) variant/g)].map(([, item, term, n]) => ({ item, variants: Array.from({ length: Number(n) }, (_, v) => ({ type: 'mc', q: `${term} (${item}) v${v} ${Math.random().toString(36).slice(2, 6)}?`, choices: ['right', 'wrong a', 'wrong b', 'wrong c'], answer: 0, explain: 'Because.' })) }));
    return JSON.stringify({ items });
  }
  return 'OK';
}

// ---------- The stand-in servers: three API shapes, and open-textbook sites ----------
const hits = [];
let server;
let base = '';
let geminiSearchFails = false;
const sendJson = (res, status, body) => (res.writeHead(status, { 'content-type': 'application/json' }), res.end(JSON.stringify(body)));
const sendHtml = (res, html) => (res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }), res.end(html));
const filler = (topic) => `<p>${`${topic} is taught here in order, chapter by chapter, with worked examples, exercises and summaries. `.repeat(12)}</p>`;
before(async () => {
  server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : null;
      const url = req.url;
      hits.push({ method: req.method, url, body, headers: req.headers });
      // (Keys only ever in the provider's own header.)
      if (url.startsWith('/anthropic/v1/messages')) return sendJson(res, 200, { id: 'm', type: 'message', role: 'assistant', content: [{ type: 'text', text: answer(body) }], stop_reason: 'end_turn', usage: { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 10 } });
      if (url === '/openai/v1/responses') return sendJson(res, 200, { id: 'r', output: [{ type: 'web_search_call', id: 'ws', status: 'completed', action: { type: 'search', query: 'astronomy course outline' } }, { type: 'message', content: [{ type: 'output_text', text: answer(body), annotations: [{ type: 'url_citation', url: 'https://openstax.org/books/astronomy-2e/pages/1-introduction', title: 'Astronomy 2e' }] }] }], usage: { input_tokens: 200, output_tokens: 80, input_tokens_details: { cached_tokens: 0 } } });
      if (url.endsWith('/chat/completions')) return sendJson(res, 200, { choices: [{ message: { role: 'assistant', content: answer(body) }, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 50 } });
      if (/^\/gemini\/v1beta\/models\/[^/]+:generateContent$/.test(url)) {
        if (geminiSearchFails && body.tools?.some((t) => t.google_search)) return sendJson(res, 400, { error: { code: 400, message: 'Search Grounding is not supported for this model.', status: 'INVALID_ARGUMENT' } });
        return sendJson(res, 200, { candidates: [{ content: { role: 'model', parts: [{ text: answer(body) }] }, finishReason: 'STOP', ...(body.tools?.some((t) => t.google_search) ? { groundingMetadata: { webSearchQueries: ['intro astronomy syllabus'], groundingChunks: [{ web: { uri: 'https://ocw.mit.edu/courses/8-282j/', title: 'MIT 8.282J' } }] } } : {}) }], usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 50 } });
      }
      // Open-textbook stand-ins.
      if (url === '/robots.txt') return res.writeHead(404).end();
      if (url === '/openstax/books.json') return sendJson(res, 200, { books: [{ title: 'Astronomy 2e', book_state: 'live', slug: 'books/astronomy-2e', webview_rex_link: `${base}/pages/astronomy-2e`, subjects: ['Science'] }, { title: 'Principles of Accounting', book_state: 'live', webview_rex_link: `${base}/pages/accounting`, subjects: ['Business'] }, { title: 'Astronomy (retired)', book_state: 'retired', webview_rex_link: `${base}/pages/old` }] });
      if (url.startsWith('/libretexts/search')) return sendHtml(res, `<html><head><title>Search</title></head><body><main><h1>Results</h1>${filler('Astronomy')}<a href="${base}/pages/lt-astronomy">Astronomy (LibreTexts)</a> <a href="${base}/elsewhere/ad">An ad</a></main></body></html>`);
      if (url.startsWith('/ocw/search')) return sendHtml(res, `<html><head><title>Search</title></head><body><main><h1>Courses</h1>${filler('Astronomy')}<a href="${base}/pages/ocw-8-282">8.282J Introduction to Astronomy</a></main></body></html>`);
      if (url.startsWith('/pages/')) return sendHtml(res, `<html><head><title>${url.slice(7)}</title></head><body><main><h1>${url.slice(7)}</h1>${filler('Astronomy: the sky, light and telescopes, stars')}</main></body></html>`);
      res.writeHead(404).end('no');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server?.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---------- The person's connections on this PC (a stand-in encrypted store) ----------
const safe = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(`enc:${Buffer.from(s).toString('base64')}`), decryptString: (b) => Buffer.from(String(b).slice(4), 'base64').toString() };
const store = O._test.makeStore({ file: () => path.join(dir, 'ai-connections.bin'), safe });
const KEY = 'sk-test-STANDIN-0123456789abcdef';
const cd = classAi._test.deps;
cd.connFor = (brain) => {
  const r = O.parseModelId(brain);
  return r ? store.resolve(r.conn, r.model) : null;
};
cd.chat = (req, o) => O._test.chatTurn(req, { ...o, store });
let plusOn = true;
cd.gate = () => (plusOn ? '' : 'Connecting your own AI is part of Kea Plus.');
cd.render = false;
cd.allowLocal = true;
cd.allowed = (u) => u.startsWith(base);
cd.sources = classAi.SOURCES.map((s) => ({ ...s, url: (q) => ({ openstax: `${base}/openstax/books.json`, libretexts: `${base}/libretexts/search?query=${encodeURIComponent(q)}`, ocw: `${base}/ocw/search?q=${encodeURIComponent(q)}` })[s.id], keep: s.id === 'openstax' ? undefined : (u) => u.startsWith(`${base}/pages/`) }));

// ---------- The build around it (Kea's engine and the study list are stand-ins) ----------
deps.route = () => 'kea'; // (Kea's own AI is the usual route: only the person's own connection may make the class.)
deps.client = async () => assert.fail('the Claude path is never used for a class on an own connection');
deps.send = () => {};
deps.fetch = async () => new Response('no', { status: 404 });
let course = 0;
deps.engine = async (args) => (args[0] === 'own-class-save' ? { ok: true, course_id: `c-any-${++course}`, code: `MYIA${100 + course}` } : { ok: true });
deps.study = () => ({ list: () => [], catalog: () => [], request: async () => assert.fail('no banks for a mastery class') });
deps.runner = () => ({ run: async () => ({ ok: true }) });

async function build(model, extra = {}) {
  const b = legacy({ topic: 'Intro astronomy', weeks: 3, start: '2027-01-04', advanced: { chapters: 3, readings: false, model, ...extra } });
  const from = hits.length;
  const r = await own.pre({ arg: b.id, direct: {}, why: 'manual' }, (m) => process.env.KEA_DEBUG && console.log('step', m));
  const made = hits.slice(from);
  // (The build writes no questions since Kea 0.174. An older Kea on another of the person's computers can still ask
  // for the old mastery questions: that top-up, on the class's questions AI, is run here so it stays covered.)
  if (r.ok) {
    own._test.save({ ...own.load(b.id), itemJobs: ['Chapter 1'] });
    const up = await own.pre({ arg: b.id, direct: {}, why: 'manual' }, () => {});
    assert.equal(up.ok, true, up.skip);
  }
  return { b: own.load(b.id), r, made, mine: hits.slice(from) };
}
const aiHits = (list) => list.filter((h) => h.method === 'POST');
function checkMade(b, r) {
  assert.equal(r.ok, true, r.skip);
  assert.match(r.skip, /3 chapters saved, over 3 weeks\. Its questions are written as you reach each part\./);
  assert.equal(b.status, 'done');
  // (The build writes no questions since Kea 0.174: the first part's are fetched in the background, by concept.)
  assert.ok(prefetched.includes(b.courseId));
  // (The older Kea's top-up that build() ran afterwards.)
  const pool = mastery.loadPool(b.courseId);
  const c1 = mastery.itemsOf(pool.curriculum, 'Chapter 1');
  assert.equal(c1.length, 8);
  assert.ok(c1.every((i) => pool.variants[i.id].length === 3), 'each Chapter 1 item has 1 + 2 spare variants');
  assert.match(fs.readFileSync(path.join(own._test.workDir(b.id), 'research.md'), 'utf8'), /# Research/);
  // (No chapter notes: none asked for, none written.)
  assert.equal(notesAsked, 0);
  assert.ok(!fs.existsSync(path.join(own._test.workDir(b.id), 'notes')));
}
/** The system prompt of the questions' request carries kea-practice's rules. */
const practiceRulesIn = (s) => /How to write every question \(the practice banks' rules: \/kea-practice\)/.test(s) && /2\. Exam-style questions/.test(s);

test('OpenAI: research with its web search (Responses API), then outline and questions on Chat Completions', async () => {
  const c = store.save({ provider: 'openai', baseUrl: `${base}/openai/v1`, key: KEY, model: 'gpt-6.2-sol' });
  assert.equal(c.name, 'OpenAI');
  const { b, r, mine } = await build('own:openai:gpt-6.2-sol');
  checkMade(b, r);
  const ai = aiHits(mine);
  // 1. Research: one Responses call with the web_search tool and the model chosen.
  assert.equal(ai[0].url, '/openai/v1/responses');
  assert.deepEqual(ai[0].body.tools, [{ type: 'web_search' }]);
  assert.equal(ai[0].body.model, 'gpt-6.2-sol');
  assert.match(ai[0].body.input, /Do the research now/);
  assert.match(fs.readFileSync(path.join(own._test.workDir(b.id), 'research.md'), 'utf8'), /## Sources\n\n- Astronomy 2e: https:\/\/openstax\.org\/books\/astronomy-2e/);
  // 2. The outline and Chapter 1's questions (no notes) on Chat Completions, the research in the brief.
  const chat = ai.slice(1);
  assert.ok(chat.every((h) => h.url === '/openai/v1/chat/completions' && h.body.model === 'gpt-6.2-sol'));
  // (The outline and Chapter 1's 24 questions in two parts: at most 20 per reply on an own connection.)
  assert.equal(chat.length, 1 + 2);
  assert.match(asked(chat[0].body), /## Research \(done first: build the outline on it\)/);
  // (Kea's longest answer for an own connection: within what providers take.)
  assert.ok(chat.every((h) => h.body.max_completion_tokens <= classAi.OWN_MAX_TOKENS));
  const items = chat.at(-1).body;
  assert.ok(practiceRulesIn(items.messages[0].content), 'kea-practice rules in the system prompt');
  // The key only in its header, never in a body or address.
  assert.ok(ai.every((h) => h.headers.authorization === `Bearer ${KEY}` && !JSON.stringify(h.body).includes(KEY) && !h.url.includes(KEY)));
  store.remove(c.id);
});

test('Google Gemini: research grounded with Google Search, then generateContent; its sources listed', async () => {
  const c = store.save({ provider: 'gemini', baseUrl: `${base}/gemini/v1beta`, key: KEY, model: 'gemini-3.8-flash' });
  const { b, r, mine } = await build('own:gemini:gemini-3.8-flash');
  checkMade(b, r);
  const ai = aiHits(mine);
  assert.ok(ai.every((h) => h.url === '/gemini/v1beta/models/gemini-3.8-flash:generateContent' && h.headers['x-goog-api-key'] === KEY));
  assert.deepEqual(ai[0].body.tools, [{ google_search: {} }]);
  assert.ok(!ai.slice(1).some((h) => h.body.tools?.some((t) => t.google_search)), 'search only in the research');
  assert.match(fs.readFileSync(path.join(own._test.workDir(b.id), 'research.md'), 'utf8'), /MIT 8\.282J: https:\/\/ocw\.mit\.edu\/courses\/8-282j/);
  assert.ok(practiceRulesIn(ai.at(-1).body.systemInstruction.parts[0].text));
  store.remove(c.id);
});

test('an Anthropic connection: Claude’s own web search in the research, cache breakpoints kept', async () => {
  const c = store.save({ provider: 'anthropic', baseUrl: `${base}/anthropic`, key: KEY, model: 'claude-sonnet-5-5' });
  const { b, r, mine } = await build('own:anthropic:claude-sonnet-5-5');
  checkMade(b, r);
  const ai = aiHits(mine);
  assert.ok(ai.every((h) => h.url === '/anthropic/v1/messages' && h.headers['x-api-key'] === KEY && h.body.model === 'claude-sonnet-5-5'));
  assert.deepEqual(ai[0].body.tools, [{ type: 'web_search_20260209', name: 'web_search', max_uses: 8 }]);
  // Prompt caching where the provider has it: the system prompt and the shared brief carry cache breakpoints.
  const items = ai.at(-1).body;
  assert.equal(items.system[0].cache_control.type, 'ephemeral');
  assert.ok(practiceRulesIn(items.system[0].text));
  assert.equal(items.messages[0].content[0].cache_control.type, 'ephemeral');
  store.remove(c.id);
});

test('OpenRouter (no web search): Kea reads open textbooks itself, the AI picks and summarises', async () => {
  const c = store.save({ provider: 'openrouter', name: 'My router', baseUrl: `${base}/router/v1`, key: KEY, model: 'openai/gpt-6.2-sol' });
  const { b, r, mine } = await build('own:openrouter@My%20router:openai/gpt-6.2-sol');
  checkMade(b, r);
  const gets = mine.filter((h) => h.method === 'GET').map((h) => h.url.replace(/\?.*$/, ''));
  // The book list and both search pages were read, then the two pages the AI picked (Astronomy 2e first: it names the topic).
  assert.ok(gets.includes('/openstax/books.json') && gets.includes('/libretexts/search') && gets.includes('/ocw/search'), gets.join(' '));
  assert.ok(!gets.includes('/pages/accounting') && !gets.includes('/pages/old'), 'books that don’t name the topic, and retired ones, never read');
  const ai = aiHits(mine);
  const pickAsk = asked(ai[0].body);
  assert.ok(/Pick the ones \(at most 6\)/.test(pickAsk), 'the AI picks first');
  // (All three found, best match first: OCW's course names both topic words.)
  assert.ok(/1\. 8\.282J Introduction to Astronomy \(MIT OpenCourseWare\)/.test(pickAsk) && /\d\. Astronomy 2e \(OpenStax\)/.test(pickAsk) && /\d\. Astronomy \(LibreTexts\)/.test(pickAsk), 'the candidates listed');
  assert.ok(!/Accounting|An ad|retired/.test(pickAsk), 'nothing off the topic or off the open sites');
  assert.ok(gets.includes('/pages/ocw-8-282') && gets.includes('/pages/lt-astronomy'), 'the two pages the AI picked were read');
  assert.ok(/Kea read these open sources/.test(asked(ai[1].body)), 'then it writes the research from them');
  const research = fs.readFileSync(path.join(own._test.workDir(b.id), 'research.md'), 'utf8');
  assert.match(research, /## Open sources Kea read\n\n- /);
  assert.equal((research.match(/^- /gm) || []).length, 2);
  assert.ok(ai.every((h) => h.url === '/router/v1/chat/completions'));
  store.remove(c.id);
});

test('a provider’s search that fails falls back to the open textbooks', async () => {
  geminiSearchFails = true;
  const c = store.save({ provider: 'gemini', baseUrl: `${base}/gemini/v1beta`, key: KEY, model: 'gemini-2.5-pro' });
  const { b, r, mine } = await build('own:gemini:gemini-2.5-pro');
  checkMade(b, r);
  assert.match(fs.readFileSync(path.join(own._test.workDir(b.id), 'research.md'), 'utf8'), /## Open sources Kea read/);
  geminiSearchFails = false;
  store.remove(c.id);
});

test('the questions on another AI than the course; Claude stays the default and is never switched away from', async () => {
  const c = store.save({ provider: 'openai', baseUrl: `${base}/openai/v1`, key: KEY, model: 'gpt-6.2-sol' });
  // (Nothing chosen: Kea's choice is Claude, Opus for the course and Sonnet for the questions, exactly as before.)
  const plain = create({ topic: 'x y' });
  assert.equal(own._test.modelFor(plain), 'claude-opus-5-5');
  assert.equal(own._test.itemsModelFor(plain), 'claude-sonnet-5-5');
  // (An own course with the questions left to Kea: the same AI as the course, not Claude.)
  const same = create({ topic: 'x y', advanced: { model: 'own:openai:gpt-6.2-sol' } });
  assert.equal(own._test.itemsModelFor(same), 'own:openai:gpt-6.2-sol');
  // (Only Claude models or own connections: never Kea's AI or a model on this PC.)
  assert.equal(create({ topic: 'x y', advanced: { model: 'kea', itemsModel: 'local:llm/light' } }).request.advanced.model, '');
  const { b, r, mine } = await build('own:openai:gpt-6.2-sol', { itemsModel: 'own:openai:gpt-6-luna' });
  checkMade(b, r);
  assert.equal(aiHits(mine).at(-1).body.model, 'gpt-6-luna');
  store.remove(c.id);
});

test('not connected here, or Kea Plus off: the build stops with a plain sentence and nothing is sent', async () => {
  const from = hits.length;
  const gone = await build('own:gemini:gemini-3.8-flash');
  assert.equal(gone.r.ok, false);
  assert.equal(gone.b.status, 'needs-ai');
  assert.match(gone.b.error, /gemini-3\.8-flash on Google Gemini, which isn’t connected on this PC\. Connect Google Gemini in Settings → Connections/);
  const c = store.save({ provider: 'gemini', baseUrl: `${base}/gemini/v1beta`, key: KEY });
  plusOn = false;
  const off = await build('own:gemini:gemini-3.8-flash');
  assert.equal(off.r.ok, false);
  assert.match(off.b.error, /Kea Plus/);
  plusOn = true;
  assert.equal(hits.length, from);
  // (Kea's own AI as the usual route and Claude chosen: still refused, naming every way that works.)
  const claude = create({ topic: 'Organic chemistry' });
  const r = await own.pre({ arg: claude.id, direct: {} }, () => {});
  assert.equal(r.ok, false);
  assert.match(r.skip, /your own Claude plan, your own Anthropic \(Claude\) API key, or with Kea Plus any AI you connect/);
  store.remove(c.id);
});

test('the runner runs a class on own connections as plain calls, whatever the usual route', () => {
  const b = create({ topic: 'x y', advanced: { model: 'own:openai:gpt-6.2-sol' } });
  assert.equal(own.runsOnOwnAi(b.id), true);
  assert.equal(own.runsOnOwnAi(create({ topic: 'x y' }).id), false);
  assert.equal(own.runsOnOwnAi(create({ topic: 'x y', advanced: { model: 'own:openai:gpt-6.2-sol', itemsModel: 'claude-sonnet-5-5' } }).id), false);
});

test('provider search requests and answers (pure): Gemini and OpenAI shapes, others have none', () => {
  const g = P.searchRequest({ provider: 'gemini', key: KEY }, { model: 'gemini-3.8-flash', system: 'S', prompt: 'Q' });
  assert.equal(g.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent');
  assert.deepEqual(g.body.tools, [{ google_search: {} }]);
  const o = P.searchRequest({ provider: 'openai', key: KEY }, { model: 'gpt-6.2-sol', system: 'S', prompt: 'Q' });
  assert.equal(o.url, 'https://api.openai.com/v1/responses');
  assert.deepEqual(o.body.tools, [{ type: 'web_search' }]);
  assert.throws(() => P.searchRequest({ provider: 'mistral', key: KEY }, { model: 'm', prompt: 'Q' }), /can’t search the web/);
  assert.equal(P.searchKind({ provider: 'ollama' }), '');
  assert.equal(P.searchKind({ provider: 'anthropic' }), 'anthropic');
  const parsed = P.parseSearch('openai', { output_text: 'Hi', output: [{ type: 'message', content: [{ type: 'output_text', text: 'Hi', annotations: [{ type: 'url_citation', url: 'https://a.example/x', title: 'A' }, { type: 'url_citation', url: 'https://a.example/x', title: 'A' }] }] }], usage: { input_tokens: 10, output_tokens: 3, input_tokens_details: { cached_tokens: 4 } } });
  assert.deepEqual(parsed.sources, [{ url: 'https://a.example/x', title: 'A' }]);
  assert.deepEqual(parsed.usage, { input_tokens: 6, output_tokens: 3, cache_read_input_tokens: 4, cache_creation_input_tokens: 0 });
});
