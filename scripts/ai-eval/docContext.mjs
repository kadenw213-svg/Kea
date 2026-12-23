// Per-document sidebar context (2026-12-10): what does continuing a document's conversation cost on the person's own
// Claude plan, against starting a new one from a recap? The sidebar's real system prompt and flags (claudeCodeEngine.cjs
// planArgs, no tools: the document is given as text, as read_document would), one conversation built up over six
// messages, then the same three follow-up questions asked three ways:
//   warm      continue the session within minutes (--resume <id> --fork-session, so each question starts from the same
//             conversation)
//   simcold   continue it with the conversation's cache gone: a copy of the session whose first message differs by a
//             few characters, so nothing after the system prompt is cached (what an expired cache costs while the
//             system prompt is still warm from other documents)
//   fresh     a new session given the recap (src/lib/docChatCore.ts recapOf, no AI) and the document
//   realcold  after waiting past the plan's one-hour cache: continue (Q1), then fresh (Q1)
//   node scripts/ai-eval/docContext.mjs [build|warm|simcold|fresh|realcold|all] [--wait-min 62] [--model claude-sonnet-5-5]
// Every call is one JSON line in %LOCALAPPDATA%\KeaBuild\doc-context\usage.jsonl. Stops at the plan's usage limit.
// The owner's Claude plan only (ANTHROPIC_API_KEY is removed from the environment). Scratch folders only.
import { outPath } from '../harnessOut.cjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const PHASE = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'all';
const MODEL = arg('model', 'claude-sonnet-5-5');
const WAIT_MIN = Number(arg('wait-min', 62));
const OUT = outPath(path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'KeaBuild', 'doc-context'));
const CWD = path.join(OUT, 'cwd');
fs.mkdirSync(CWD, { recursive: true });
const USAGE = path.join(OUT, 'usage.jsonl');
const STATE = path.join(OUT, 'state.json');

function findClaude() {
  if (process.env.CLAUDE_BIN) return process.env.CLAUDE_BIN;
  for (const f of [path.join(os.homedir(), '.local', 'bin', 'claude.exe'), path.join(process.env.APPDATA || '', 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe')]) if (fs.existsSync(f)) return f;
  const w = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['claude.exe'], { encoding: 'utf8' });
  const hit = String(w.stdout || '').split(/\r?\n/).find((l) => l && fs.existsSync(l));
  if (hit) return hit;
  throw new Error('Claude Code (claude) wasn’t found. Set CLAUDE_BIN.');
}
const CLAUDE = findClaude();
const planEnv = () => {
  const env = { ...process.env, ENABLE_CLAUDEAI_MCP_SERVERS: 'false', ENABLE_TOOL_SEARCH: 'false', CLAUDE_CODE_ENTRYPOINT: 'kea' };
  for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDECODE', 'CLAUDE_CODE_SSE_PORT', 'ELECTRON_RUN_AS_NODE']) delete env[k];
  return env;
};

// The sidebar's system prompt, exactly as src/lib/assistant.ts SYSTEM joins it.
const G = (f) => fs.readFileSync(path.join(root, 'src/lib/guidelines', f), 'utf8').trim();
const SYSTEM = ['core', 'writing', 'academic', 'classes', 'documents', 'design', 'memory', 'notes'].map((f) => G(`${f}.md`)).join('\n\n');
const { bundleWith } = await import(pathToFileURL(path.join(root, 'packs/pipelines/test/stubBundle.mjs')).href);
const C = await bundleWith("export * from '../../../src/lib/docChatCore';");

const DOC = `Cool Water, Hot Cities: Why Public Pools Matter

Every summer my town gets hotter, and every summer the line outside the Eastside pool gets longer. I think public pools are one of the most important things a city can pay for, even though most people only think of them as a place to have fun. In this essay I will argue that pools protect health, build community, and teach a life skill that saves lives.

First, pools protect people from heat. Heat waves kill more Americans than any other kind of weather, and the people most at risk are older adults and families without air conditioning. A public pool is a cool place that costs little or nothing to use. When our city closed the Northside pool in 2019, the nearby cooling center reported more visits for heat exhaustion the next July. I also read online that pools lower the temperature of a whole neighborhood, which seems like it would help.

Second, pools build community. At the pool, kids from different schools play together and parents talk while they watch. My neighbor met most of her friends at swim lessons when she moved here. Pools are one of the few places left where people of every age and income share the same space. A survey by our parks department found that 64 percent of pool visitors said they had met someone new there.

Third, pools teach kids to swim. Drowning is a leading cause of death for children between one and four years old. Swim lessons at public pools are cheap, and many cities offer them free. I learned to swim at the Eastside pool when I was six, and I still remember how proud I was to pass the deep-end test. Everyone I know who learned to swim at a city pool is a confident swimmer.

Some people say pools cost too much. Our city spends about 1.2 million dollars a year to run three pools, and the pools only bring in about 300 thousand dollars in fees. But the city spends much more than that on other things, like the new stadium parking garage.

In conclusion, public pools are worth every dollar. They keep us safe, they bring us together, and they teach us to swim. I think the city should reopen the Northside pool and keep the others open longer every summer.`;

const BUILD = [
  `[The open document, “Cool Water, Hot Cities”:]\n${DOC}\n\nRead my essay and give me three possible thesis statements, numbered 1 to 3. Just the three statements.`,
  'I’ll go with number 2. For the record: my teacher is Ms. Okafor and this is due March 14. Rewrite my introduction paragraph so it ends with that thesis.',
  'What are the two weakest pieces of evidence in my essay? Be brief.',
  'Draft a short counterargument paragraph (about 100 words) that I could add before the conclusion.',
  'Ms. Okafor’s rules for this paper: MLA format, and no first person anywhere. Which sentences in my essay break the no-first-person rule? List them.',
  'Rewrite the conclusion so it echoes the thesis I picked. About 80 words.'
];
const QUESTIONS = [
  { q: 'Remind me: who is my teacher and when is this due? One line.', check: (t) => /okafor/i.test(t) && /14/.test(t) },
  { q: 'What two rules did my teacher give for this paper? One line.', check: (t) => /MLA/.test(t) && /first[\s-]person/i.test(t) },
  { q: 'Quote, word for word, the thesis statement I picked earlier. Only the statement.', check: null } // checked against option 2 below
];

const ctxLine = '[Open document: Cool Water, Hot Cities]';
let stop = false;

/** One message on the plan, as claudeCodeEngine.cjs sends it. Resolves with the result event, the answer and the session. */
function send(text, { resume, fork } = {}) {
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--mcp-config', JSON.stringify({ mcpServers: {} }), '--strict-mcp-config', '--tools', '', '--allowedTools', 'mcp__kea', '--permission-mode', 'dontAsk', '--setting-sources', 'project', '--system-prompt', SYSTEM, '--model', MODEL, '--effort', 'medium'];
  if (resume) args.push('--resume', resume);
  if (fork) args.push('--fork-session');
  return new Promise((resolve) => {
    const child = spawn(CLAUDE, args, { cwd: CWD, env: planEnv(), windowsHide: true });
    const t0 = Date.now();
    let buf = '';
    let err = '';
    let result = null;
    let session = '';
    let answer = '';
    let limit = null;
    child.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const l = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (!l.trim().startsWith('{')) continue;
        let ev;
        try {
          ev = JSON.parse(l);
        } catch {
          continue;
        }
        if (ev.session_id) session = ev.session_id;
        if (ev.type === 'rate_limit_event') limit = ev.rate_limit_info;
        if (ev.type === 'assistant' && !ev.parent_tool_use_id) for (const b of ev.message?.content || []) if (b.type === 'text' && b.text) answer = b.text;
        if (ev.type === 'result') result = ev;
      }
    });
    child.stderr.on('data', (d) => (err += d));
    child.on('close', () => {
      if (limit && limit.status && limit.status !== 'allowed' && limit.status !== 'allowed_warning') stop = true;
      if (result?.is_error && /limit/i.test(String(result.result || ''))) stop = true;
      resolve({ result, session, answer, err, ms: Date.now() - t0, limit });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(`${JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } })}\n`);
  });
}

function record(phase, label, r, extra = {}) {
  const u = r.result?.usage || {};
  const row = { at: new Date().toISOString(), phase, label, model: MODEL, ms: r.ms, session: r.session, input: u.input_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0, cacheWrite1h: u.cache_creation?.ephemeral_1h_input_tokens || 0, output: u.output_tokens || 0, cost: r.result?.total_cost_usd || 0, error: r.result?.is_error ? String(r.result.result || '').slice(0, 200) : r.result ? '' : String(r.err).slice(-300), answer: String(r.answer || '').slice(0, 1500), limit: r.limit ? { status: r.limit.status, fiveHour: r.limit.unifiedWindows?.five_hour?.utilization, week: r.limit.unifiedWindows?.seven_day?.utilization } : null, ...extra };
  fs.appendFileSync(USAGE, `${JSON.stringify(row)}\n`);
  console.log(`${phase.padEnd(8)} ${label.padEnd(6)} in ${row.input} read ${row.cacheRead} write ${row.cacheWrite} out ${row.output} $${row.cost.toFixed(4)} ${row.ms}ms ${extra.ok === undefined ? '' : extra.ok ? 'RIGHT' : 'WRONG'} ${row.error}`);
  return row;
}
const state = () => (fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : {});
const saveState = (s) => fs.writeFileSync(STATE, JSON.stringify(s, null, 1));
const words = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w.length > 2);
function thesisCheck(answer, s) {
  const want = new Set(words(s.thesis2));
  const got = words(answer);
  if (!want.size || !got.length) return false;
  const hit = got.filter((w) => want.has(w)).length;
  return hit / want.size >= 0.6;
}
const checkOf = (i, s) => (QUESTIONS[i].check ? QUESTIONS[i].check : (t) => thesisCheck(t, s));

async function build() {
  const s = { built: [], items: [] };
  let session = '';
  for (let i = 0; i < BUILD.length && !stop; i++) {
    const text = i === 0 ? BUILD[0] : `${ctxLine}\n\n${BUILD[i]}`;
    const r = await send(text, { resume: session || undefined });
    session = r.session || session;
    const row = record('build', `T${i + 1}`, r);
    s.built.push(row);
    s.items.push({ kind: 'user', text: BUILD[i].replace(/^\[The open document[\s\S]*?\n\n(?=Read my essay)/, '') }, { kind: 'assistant', text: r.answer });
    if (i === 0) s.thesis2 = (/(?:^|\n)\s*(?:\*\*)?2[.)]\s*(?:\*\*)?\s*(.+)/.exec(r.answer) || [])[1] || '';
  }
  s.session = session;
  s.lastAt = Date.now();
  saveState(s);
  console.log('session', session, 'thesis 2:', s.thesis2);
}

async function warm() {
  const s = state();
  for (let i = 0; i < QUESTIONS.length && !stop; i++) {
    const r = await send(`${ctxLine}\n\n${QUESTIONS[i].q}`, { resume: s.session, fork: true });
    record('warm', `Q${i + 1}`, r, { ok: checkOf(i, s)(r.answer), sinceLast: Date.now() - s.lastAt });
  }
}

/** A copy of the session whose first message differs slightly: its conversation has no cache. */
function coldCopy(s, tag) {
  const dir = path.join(os.homedir(), '.claude', 'projects', CWD.replace(/[^a-zA-Z0-9]/g, '-'));
  const src = path.join(dir, `${s.session}.jsonl`);
  const id = crypto.randomUUID();
  let first = true;
  const lines = fs
    .readFileSync(src, 'utf8')
    .split('\n')
    .map((l) => {
      if (!first || !l.includes('"type":"user"') || !l.includes('"parentUuid":null')) return l;
      first = false;
      // (The essay's title, as the first message gives it: a few characters, enough to change everything after it.)
      return l.replace('Cool Water, Hot Cities:', `Cool Water, Hot Cities (${tag}):`);
    })
    .join('\n')
    .split(s.session)
    .join(id);
  if (first) throw new Error('The first message wasn’t found in the transcript.');
  fs.writeFileSync(path.join(dir, `${id}.jsonl`), lines);
  return id;
}

async function simcold() {
  const s = state();
  for (let i = 0; i < QUESTIONS.length && !stop; i++) {
    const id = coldCopy(s, crypto.randomBytes(3).toString('hex'));
    const r = await send(`${ctxLine}\n\n${QUESTIONS[i].q}`, { resume: id });
    record('simcold', `Q${i + 1}`, r, { ok: checkOf(i, s)(r.answer) });
  }
}

function freshText(s, q) {
  const recap = C.recapOf(s.items);
  return `[The open document, “Cool Water, Hot Cities”:]\n${DOC}\n\n${C.recapBlock(recap)}\n\n${ctxLine}\n\n${q}`;
}
async function fresh(phase = 'fresh', which = [0, 1, 2]) {
  const s = state();
  for (const i of which) {
    if (stop) break;
    const r = await send(freshText(s, QUESTIONS[i].q));
    record(phase, `Q${i + 1}`, r, { ok: checkOf(i, s)(r.answer), recapChars: C.recapOf(s.items).length });
  }
}

async function realcold() {
  const s = state();
  // (From the last call that touched the conversation or the system prompt: each read keeps a cache entry alive.)
  const wait = (s.lastTouch || s.lastAt) + WAIT_MIN * 60000 - Date.now();
  if (wait > 0) {
    console.log(`waiting ${Math.round(wait / 60000)} min for the cache to expire…`);
    await new Promise((r) => setTimeout(r, wait));
  }
  const r = await send(`${ctxLine}\n\n${QUESTIONS[0].q}`, { resume: s.session, fork: true });
  record('realcold', 'Q1', r, { ok: checkOf(0, s)(r.answer), sinceLast: Date.now() - s.lastAt });
  if (!stop) await fresh('realfresh', [0]);
}

/**
 * A longer conversation, as the sidebar's really get: the document (four times the essay, about 4k tokens) is read
 * again at every message, as read_document does after edits, so the history grows by the document each time. Then Q1
 * three ways: warm, simulated expired, and fresh from the recap.
 */
async function long() {
  const big = [1, 2, 3, 4].map((n) => DOC.replace('Cool Water, Hot Cities:', `Part ${n} of Cool Water, Hot Cities:`)).join('\n\n');
  const s = { items: [] };
  let session = '';
  for (let i = 0; i < BUILD.length && !stop; i++) {
    const r = await send(`[read_document: the open document, “Cool Water, Hot Cities”, as it is now:]\n${big}\n\n${ctxLine}\n\n${BUILD[i].replace(/^\[The open document[\s\S]*?\n\n(?=Read my essay)/, '')}`, { resume: session || undefined });
    session = r.session || session;
    record('long', `T${i + 1}`, r);
    s.items.push({ kind: 'user', text: BUILD[i].replace(/^\[The open document[\s\S]*?\n\n(?=Read my essay)/, '') }, { kind: 'assistant', text: r.answer });
    if (i === 0) s.thesis2 = (/(?:^|\n)\s*(?:\*\*)?2[.)]\s*(?:\*\*)?\s*(.+)/.exec(r.answer) || [])[1] || '';
  }
  s.session = session;
  if (stop) return;
  for (const q of [0, 2]) {
    const w = await send(`${ctxLine}\n\n${QUESTIONS[q].q}`, { resume: session, fork: true });
    record('long-warm', `Q${q + 1}`, w, { ok: checkOf(q, s)(w.answer) });
    const id = coldCopy(s, crypto.randomBytes(3).toString('hex'));
    const c = await send(`${ctxLine}\n\n${QUESTIONS[q].q}`, { resume: id });
    record('long-simcold', `Q${q + 1}`, c, { ok: checkOf(q, s)(c.answer) });
    const f = await send(`[read_document: the open document, “Cool Water, Hot Cities”, as it is now:]\n${big}\n\n${C.recapBlock(C.recapOf(s.items))}\n\n${ctxLine}\n\n${QUESTIONS[q].q}`);
    record('long-fresh', `Q${q + 1}`, f, { ok: checkOf(q, s)(f.answer) });
  }
}

/** The long conversation's fresh start again, from the last long run's answers (as kept in usage.jsonl): Q3 only. */
async function recapcheck() {
  const rows = fs.readFileSync(USAGE, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((r) => r.phase === 'long');
  // (One conversation's six messages: two long runs once overlapped.)
  const last = rows.at(-1)?.session;
  rows.splice(0, rows.length, ...rows.filter((r) => r.session === last).slice(-6));
  const items = rows.flatMap((r, i) => [{ kind: 'user', text: BUILD[i].replace(/^\[The open document[\s\S]*?\n\n(?=Read my essay)/, '') }, { kind: 'assistant', text: r.answer }]);
  const big = [1, 2, 3, 4].map((n) => DOC.replace('Cool Water, Hot Cities:', `Part ${n} of Cool Water, Hot Cities:`)).join('\n\n');
  const recap = C.recapOf(items);
  const f = await send(`[read_document: the open document, “Cool Water, Hot Cities”, as it is now:]\n${big}\n\n${C.recapBlock(recap)}\n\n${ctxLine}\n\n${QUESTIONS[2].q}`);
  const t1 = rows[0].answer;
  const want = (/2\.[\s|]*(?:```suggestion)?\s*([^`]+)/.exec(t1) || [])[1] || '';
  record('long-fresh2', 'Q3', f, { ok: thesisCheck(f.answer, { thesis2: want }), recapChars: recap.length });
}

const touched = () => saveState({ ...state(), lastTouch: Date.now() });
if (PHASE === 'long') await long();
if (PHASE === 'recapcheck') await recapcheck();
if (PHASE === 'build' || PHASE === 'all') await build();
if (!stop && (PHASE === 'warm' || PHASE === 'all')) (await warm(), touched());
if (!stop && (PHASE === 'simcold' || PHASE === 'all')) await simcold();
if (!stop && (PHASE === 'fresh' || PHASE === 'all')) (await fresh(), touched());
if (!stop && (PHASE === 'realcold' || PHASE === 'all')) await realcold();
if (stop) console.log('STOPPED: the plan’s usage limit.');
