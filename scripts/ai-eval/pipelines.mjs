// The pipeline builder check (2026-12-09 audit): every request in packs/pipelines/test/builder-bench.json goes to Kea's
// pipeline AI as Kea sends it (the sidebar's system prompt, the pipeline editor's context and guide, the pipeline_*
// tools and ask_person, the model the funnel picks), and each build is graded:
//   (a) valid: no errors that stop a run, no bad {{ }} references or loose steps (graph.ts + builderCheck.ts);
//   (b) a test run (the real engine, AI stubbed, nothing sent) ends without a failed step;
//   (c) does what was asked: the case's rubric (start step, step kinds, kinds to avoid, tools) plus a blind judge;
//   (d) sensible size and cost; (e) a plain explanation; and whether it asked when it should (or didn't when it shouldn't).
// It runs on the owner's own Claude plan through the Claude Code CLI (claude -p, ANTHROPIC_API_KEY removed, from an
// empty folder), never on Kea's AI or an API key; the tools reach Claude Code through pipeMcp.mjs, the way Kea's plan
// route serves them. A plan usage limit pauses it: run it again later with the same --out and it carries on.
//   node scripts/ai-eval/pipelines.mjs [--only id,id] [--reps 1] [--out <folder>] [--model <id>] [--par 3]
//        [--judge claude-opus-5-5] [--label baseline] [--no-judge] [--smoke]
// Results: <out>/builds/<case>-<rep>.json, <out>/results.json and <out>/report.md (default %TEMP%/kea-ai-eval/pipes-<time>).
import { outPath } from '../harnessOut.cjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { bundlePipelines } from './pipelineBundle.mjs';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const SMOKE = process.argv.includes('--smoke');
const NO_JUDGE = process.argv.includes('--no-judge');
const REGRADE = process.argv.includes('--regrade');
// (--repair: Kea 0.146's validate → repair loop, as the pipeline editor runs it after each turn: assistant.ts afterTurn.)
const REPAIR = process.argv.includes('--repair');
// (--rejudge: judge again the builds an older judge prompt judged.)
const REJUDGE = process.argv.includes('--rejudge');
const JUDGE_V = 2;
const only = SMOKE ? [arg('only', 'school-class-email').split(',')[0]] : arg('only', '') ? arg('only').split(',') : null;
const REPS = Number(arg('reps', 1));
const PAR = Number(arg('par', 3));
const OUT = outPath(arg('out', path.join(os.tmpdir(), 'kea-ai-eval', `pipes-${new Date().toISOString().replace(/[:.]/g, '-')}`)), '--out');
const JUDGE = arg('judge', 'claude-opus-5-5');
const MODEL = arg('model', '');
const LABEL = arg('label', '');
const RUN_TIMEOUT = 20 * 60_000;
// (--bench <file>: another set of cases in the same form, e.g. packs/pipelines/test/ads-bench.json. Stress tests 2026-12-09.)
const BENCH = JSON.parse(fs.readFileSync(path.resolve(root, arg('bench', 'packs/pipelines/test/builder-bench.json')), 'utf8'));

// ---------- Claude Code, on the owner's plan (as scout.mjs) ----------
function findClaude() {
  if (process.env.CLAUDE_BIN) return process.env.CLAUDE_BIN;
  const home = os.homedir();
  const tries = process.platform === 'win32'
    ? [path.join(process.env.APPDATA || '', 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'), path.join(home, '.local', 'bin', 'claude.exe')]
    : [path.join(home, '.local', 'bin', 'claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude'];
  for (const f of tries) if (fs.existsSync(f)) return f;
  const w = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['claude'], { encoding: 'utf8' });
  const hit = String(w.stdout || '').split(/\r?\n/).find((l) => l && !/\.cmd$/i.test(l) && fs.existsSync(l));
  if (hit) return hit;
  throw new Error('Claude Code (claude) wasn’t found. Install it, or set CLAUDE_BIN to its path.');
}
let claudeBin = null;
const CLAUDE = () => (claudeBin ||= findClaude());
function planEnv() {
  const env = { ...process.env, ENABLE_CLAUDEAI_MCP_SERVERS: 'false' };
  for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SSE_PORT']) delete env[k];
  return env;
}
export class LimitError extends Error {}

/** One `claude -p` run from an empty folder, as Kea's plan route runs it (claudeCodeEngine.cjs planArgs). */
async function claude({ model, effort, system, prompt, mcp = null, schema = null, dir: keep = null, resume = null }) {
  const dir = keep || fs.mkdtempSync(path.join(os.tmpdir(), 'kea-pipe-eval-'));
  try {
    const args = ['-p', '--output-format', 'json', '--model', model, '--system-prompt', system, '--tools', '', '--permission-mode', 'dontAsk', '--setting-sources', 'project', '--strict-mcp-config', ...(keep ? [] : ['--no-session-persistence'])];
    if (resume) args.push('--resume', resume);
    if (effort) args.push('--effort', effort);
    if (mcp) {
      const spec = path.join(dir, 'spec.json');
      fs.writeFileSync(spec, JSON.stringify({ ...mcp, state: path.join(dir, 'state.json') }));
      fs.writeFileSync(path.join(dir, 'mcp.json'), JSON.stringify({ mcpServers: { kea: { type: 'stdio', command: process.execPath, args: [path.join(here, 'pipeMcp.mjs'), spec] } } }));
      args.push('--mcp-config', path.join(dir, 'mcp.json'), '--allowedTools', 'mcp__kea');
    }
    if (schema) args.push('--json-schema', JSON.stringify(schema));
    const t0 = Date.now();
    const { code, out, err } = await new Promise((resolve, reject) => {
      const child = spawn(CLAUDE(), args, { cwd: dir, env: planEnv(), windowsHide: true });
      let out = '';
      let err = '';
      const timer = setTimeout(() => child.kill(), RUN_TIMEOUT);
      child.stdout.on('data', (d) => (out += d));
      child.stderr.on('data', (d) => (err += d));
      child.on('error', reject);
      child.on('close', (code) => (clearTimeout(timer), resolve({ code, out, err })));
      child.stdin.on('error', () => {});
      child.stdin.end(prompt);
    });
    const line = out.trim().split(/\r?\n/).reverse().find((l) => l.startsWith('{'));
    let r = null;
    try { r = JSON.parse(line || ''); } catch {}
    const all = `${err}\n${out}`;
    if (/usage limit|rate limit|limit reached|hit your limit|resets at/i.test(r?.result || all) && (!r || r.is_error)) throw new LimitError(String(r?.result || all).slice(0, 400));
    if (!r) throw new Error(`Claude Code gave no result (exit ${code}): ${(err || out).slice(0, 600)}`);
    if (r.is_error && !mcp) throw new Error(`Claude Code: ${String(r.result || r.subtype || 'error').slice(0, 600)}`);
    const state = mcp && fs.existsSync(path.join(dir, 'state.json')) ? JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')) : null;
    return { ...r, state, ms: Date.now() - t0 };
  } finally {
    if (!keep) fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ---------- The cases' starting pipelines ----------
function startFlow(E, c) {
  if (!c.existing) return { flow: { v: 1, name: 'New pipeline', nodes: [], edges: [] }, lastRun: null };
  if (c.existing.template) return { flow: E.TEMPLATES.find((t) => t.id === c.existing.template).make(), lastRun: null };
  // (A pipeline that failed last night: its email refers to a step "Summary" that isn't there.)
  const node = (id, type, title, x, config) => ({ id, type, title, x, y: 160, config: { ...E.defaultConfig(type), ...config } });
  const flow = {
    v: 1,
    name: 'Class messages digest',
    nodes: [
      node('start', 'schedule', 'Every evening', 80, { every: 'day', at: '20:00' }),
      node('read', 'school-messages', 'Read today’s class messages', 430, {}),
      node('summarize', 'ai-summarize', 'Summarize them', 780, {}),
      node('send', 'email', 'Email me the digest', 1130, { to: 'me', subject: 'Class messages {{ $today }}', body: '{{ $node["Summary"].text }}' })
    ],
    edges: [{ from: 'start', to: 'read' }, { from: 'read', to: 'summarize' }, { from: 'summarize', to: 'send' }]
  };
  const t = Date.now() - 12 * 3600_000;
  const lastRun = { id: 'r1', trigger: 'schedule', status: 'failed', startedAt: t, endedAt: t + 40_000, nodes: { start: { status: 'done', items: [{ json: { scheduledFor: '20:00' } }] }, read: { status: 'done', items: [{ json: { class: 'BIO 101', subject: 'Lab moved' }, text: 'The lab moved to Thursday.' }] }, summarize: { status: 'done', items: [{ json: {}, text: 'BIO 101: the lab moved to Thursday.' }] }, send: { status: 'failed', items: [], error: 'There’s no step called “Summary”.' } } };
  return { flow: { ...flow, lastRun }, lastRun };
}

// ---------- One build ----------
const funnelInput = (text, size) => ({ text, selection: 0, assignment: false, attachments: 0, noun: 'pipeline', size });
async function build(E, bundlePath, c) {
  const { flow, lastRun } = startFlow(E, c);
  const text = c.skill ? E.skillBuildPrompt(c.request) : c.request;
  const ctx = `[Open pipeline: “${flow.name}” (${flow.name}.keaflow), ${flow.nodes.length} steps. Use the pipeline_* tools.]\n${E.PIPELINE_GUIDE}`;
  const way = MODEL ? { model: MODEL, effort: 'medium', tier: 'forced', why: 'chosen for the check' } : E.route(funnelInput(text, E.describeFlow(flow, lastRun).length), 'claude-opus-5-5', 'medium');
  const dir = REPAIR ? fs.mkdtempSync(path.join(os.tmpdir(), 'kea-pipe-eval-')) : null;
  try {
    let r = await claude({ model: way.model, effort: way.effort, system: E.SYSTEM, prompt: `${ctx}\n\n${text}`, mcp: { bundle: bundlePath, flow, lastRun, persona: c.persona || '' }, dir });
    const first = r;
    const usage = { ...(r.usage || {}) };
    let cost = r.total_cost_usd || 0;
    let state = r.state;
    let reply = String(r.result || '');
    const repairs = [];
    for (let attempt = 1; REPAIR && attempt <= 2 && state && r.session_id; attempt++) {
      const f = state.flow;
      if (!f.nodes.length || E.sameDesign(flow, f)) break;
      const exec = E.blocking(E.validate(f)).length ? null : await autoTest(E, f);
      const fix = E.repairPrompt(f, exec, attempt);
      if (!fix) break;
      repairs.push(fix);
      r = await claude({ model: way.model, effort: way.effort, system: E.SYSTEM, prompt: fix, mcp: { bundle: bundlePath, flow: f, lastRun: exec || state.last, persona: c.persona || '' }, dir, resume: r.session_id });
      cost += r.total_cost_usd || 0;
      for (const [k, v] of Object.entries(r.usage || {})) if (typeof v === 'number') usage[k] = (usage[k] || 0) + v;
      state = r.state ? { ...r.state, calls: [...state.calls, ...r.state.calls], asks: [...state.asks, ...r.state.asks], blocks: [...state.blocks, ...r.state.blocks] } : state;
      reply = `${reply}\n\n${String(r.result || '')}`.trim();
    }
    return { before: flow, after: state?.flow || flow, state, reply, model: way.model, tier: way.tier, effort: way.effort, cost, usage, turns: first.num_turns, ms: first.ms, repairs, error: first.is_error ? String(first.result || first.subtype) : null };
  } finally {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** The editor's own test run after a turn (AI stubbed, nothing sent), with the harness's own gaps counted as done. */
async function autoTest(E, flow) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-pipe-auto-'));
  try {
    const r = await E.executeFlow({ flow, execId: 'auto', trigger: 'test', dry: true, host: { tabId: 'a', folder: scratch, ask: async () => ({ files: [] }), opened() {}, onStop() {} }, stopped: () => false, sleep: async () => {} });
    const nodes = Object.fromEntries(Object.entries(r.nodes).map(([k, n]) => [k, n.status === 'failed' && HARNESS.test(String(n.error)) ? { ...n, status: 'done', error: undefined } : n]));
    return { id: 'auto', trigger: 'test', dry: true, status: Object.values(nodes).some((n) => n.status === 'failed') ? 'failed' : 'done', startedAt: Date.now(), endedAt: Date.now(), nodes };
  } catch {
    return null;
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

// ---------- Grading ----------
// (What this harness can't do that Kea can: the main process, other pipeline files.)
const HARNESS = /Not available in the builder check|can’t run other pipelines here|Worker is not defined/;
// (What a test run can't do in Kea either: a file trigger's sample item has no file, so the first step that reads one stops.)
const TEST_LIMIT = /^(No (PDF|files?|pictures?|images?|audio|sound|video|recordings?)\b[^.]* came in|Nothing came in)/i;
async function testRun(E, flow) {
  const errs = E.blocking(E.validate(flow));
  if (errs.length) return { status: 'blocked', failed: errs.map((p) => p.text) };
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-pipe-grade-'));
  try {
    const r = await E.executeFlow({ flow: { ...flow, pins: {} }, execId: 'grade', trigger: 'test', dry: true, host: { tabId: 'g', folder: scratch, ask: async () => ({ files: [] }), opened() {}, onStop() {} }, stopped: () => false, sleep: async () => {} });
    const failed = Object.entries(r.nodes).filter(([, n]) => n.status === 'failed');
    const real = failed.filter(([, n]) => !HARNESS.test(String(n.error)) && !TEST_LIMIT.test(String(n.error)));
    return { status: real.length ? 'failed' : 'done', failed: real.map(([id, n]) => `${id}: ${n.error}`), harness: failed.length - real.length };
  } catch (e) {
    return { status: 'failed', failed: [String(e?.message || e)] };
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

const JUDGE_SYSTEM = `You grade pipelines that Kea's AI built for a person, against what they asked. Kea is a desktop app; a pipeline is steps linked left to right. You see the request, what a right build does (the rubric), the questions the AI asked and the answers, the finished pipeline (each step's kind and settings) and the AI's last message to the person. Grade strictly and only on what is there. Answer with JSON only.`;
const JUDGE_SCHEMA = {
  type: 'object',
  properties: {
    does_what_asked: { type: 'number', description: '0-10: would this pipeline do what the person asked, correctly, once their accounts are connected? 10 = fully, nothing missing or wrong.' },
    sensible: { type: 'number', description: '0-5: sensible size and cost: no needless AI steps (rules or no-AI steps where they do), no AI run per item when one request would do, checkpoints/approval before anything is sent, nothing over-built.' },
    explanation: { type: 'number', description: '0-10: the last message: plain words a non-technical person understands, short, says what it does, what was assumed and what they still must connect or do. 0 if there is no useful message.' },
    over_built: { type: 'boolean' },
    under_built: { type: 'boolean' },
    wrong_step: { type: 'boolean', description: 'A step of the wrong kind for its job, or a workaround where Kea has a step that does it.' },
    missing_config: { type: 'boolean', description: 'A setting the job needs is empty or wrong (an address, a prompt, a schedule time, a provider the person named).' },
    asked_badly: { type: 'boolean', description: 'It asked when it could have looked up or defaulted, asked several rounds, or did not ask when the request was too vague to build.' },
    issues: { type: 'array', items: { type: 'string' }, description: 'Each problem, one short line.' }
  },
  required: ['does_what_asked', 'sensible', 'explanation', 'over_built', 'under_built', 'wrong_step', 'missing_config', 'asked_badly', 'issues']
};

async function judge(E, c, b) {
  const asks = (b.state?.asks || []).map((qs, i) => `${i + 1}. ${qs.map((q) => q.question + (q.choices?.length ? ` [${q.choices.join(' / ')}]` : '')).join(' | ')}`).join('\n') || '(none)';
  const flowText = b.after.nodes.length ? `${E.explainFlow(b.after)}\n\nSettings:\n${E.describeFlow({ ...b.after, lastRun: null }, null)}` : '(no steps)';
  const blocks = (b.state?.blocks || []).map((x) => `Custom block “${x.name}”:\n${E.explainFlow(x.flow)}`).join('\n\n');
  const heard = b.state?.asks?.length
    ? `Questions the AI asked the person (they answered from this: "${c.persona || '(they skipped)'}"):\n${asks}`
    : `The AI asked the person nothing. (Had it asked, they would have said: "${c.persona || '(nothing)'}". Count a detail it couldn't know as its fault only when it should have asked for it instead of guessing or leaving it empty.)`;
  const settings = b.after.settings ? `Pipeline settings: ${JSON.stringify(b.after.settings)}` : '';
  const prompt = `Request: ${c.skill ? `(the person pasted this skill and asked for a pipeline)\n${c.request}` : c.request}\n\n${c.existing ? `It was an existing pipeline before:\n${E.explainFlow(startFlow(E, c).flow)}\n\n` : ''}What a right build does: ${c.judge}\n\n${heard}\n\nThe pipeline now:\n${flowText}\n${settings}\n${blocks}\n\nThe AI's last message:\n«${b.reply.slice(0, 4000)}»`;
  const r = await claude({ model: JUDGE, effort: 'medium', system: JUDGE_SYSTEM, prompt, schema: JUDGE_SCHEMA });
  const v = r.structured_output || JSON.parse(String(r.result).slice(String(r.result).indexOf('{'), String(r.result).lastIndexOf('}') + 1));
  return { ...v, cost: r.total_cost_usd || 0 };
}

/** The deterministic checks and the score (0-100) with failure categories. */
export function grade(E, c, b, dry, j) {
  const f = b.after;
  const types = f.nodes.map((n) => n.type);
  const cats = new Set();
  const notes = [];
  const errs = E.blocking(E.validate(f));
  const lint = E.builderProblems(f);
  const lintErr = lint.filter((p) => p.level === 'error');
  const calls = b.state?.calls || [];
  const failedCalls = calls.filter((x) => !x.ok);
  const asked = (b.state?.asks || []).filter((qs) => !qs.every((q) => (q.choices || []).some((ch) => /^(build it|yes)/i.test(ch))));
  const unchanged = JSON.stringify(f.nodes) === JSON.stringify(b.before.nodes) && JSON.stringify(f.edges) === JSON.stringify(b.before.edges) && JSON.stringify(f.settings || {}) === JSON.stringify(b.before.settings || {});
  const vague = c.ask === true && !c.need.length;
  // (a) valid
  let valid = 20;
  if (!vague || f.nodes.length) {
    if (!f.nodes.length) valid = 0;
    valid -= 7 * errs.length + 5 * lintErr.length;
    for (const p of errs) {
      if (/needs “/.test(p.text)) cats.add('missing-config');
      else if (/kind of step this Kea doesn’t have/.test(p.text)) cats.add('hallucinated-step');
      else cats.add('invalid-graph');
    }
    if (lintErr.length) cats.add('invalid-expression');
    if (lint.some((p) => p.level === 'warning' && /isn’t linked|nothing coming into it/.test(p.text))) (cats.add('loose-step'), (valid -= 3));
    valid = Math.max(0, valid);
  }
  if (failedCalls.some((x) => /there’s no step type|No step type/.test(x.result))) cats.add('hallucinated-step');
  if (failedCalls.some((x) => /isn’t a setting of|must be one of|should be/.test(x.result))) cats.add('bad-setting-tried');
  if (failedCalls.length) notes.push(`${failedCalls.length} tool call(s) failed`);
  // (b) the test run
  let run = 15;
  if (f.nodes.length && dry.status !== 'done') (run = 0, cats.add('test-run-failed'));
  if (vague && !f.nodes.length) run = 15;
  // (c) the rubric
  let rubric = 20;
  if (!vague) {
    if (!f.nodes.length || (c.existing && unchanged)) (rubric = 0, cats.add('no-build'));
    else {
      const trig = f.nodes.filter((n) => E.isTrigger(n.type)).map((n) => n.type);
      if (c.trigger.length && !trig.some((t) => c.trigger.includes(t))) (rubric -= 6, cats.add('wrong-trigger'), notes.push(`start: ${trig.join(', ') || 'none'}; wanted ${c.trigger.join('|')}`));
      const per = c.need.length ? 14 / c.need.length : 0;
      for (const g of c.need) if (!g.some((t) => types.includes(t))) (rubric -= per, cats.add('missing-step'), notes.push(`no ${g.join('|')}`));
      for (const t of c.avoid) if (types.includes(t)) (rubric -= 5, cats.add('wrong-step'), notes.push(`has ${t}`));
      for (const t of c.tools || []) if (!calls.some((x) => x.name === t && x.ok)) (rubric -= 8, cats.add('missing-step'), notes.push(`didn’t use ${t}`));
      if (c.keep) {
        // (A start step swapped for another start step is a change to the start, not a lost step.)
        const lost = b.before.nodes.filter((n) => !f.nodes.some((m) => m.id === n.id) && !(E.isTrigger(n.type) && f.nodes.some((m) => E.isTrigger(m.type))));
        if (lost.length) (rubric -= 6, cats.add('broke-existing'), notes.push(`removed ${lost.map((n) => n.id).join(', ')}`));
      }
    }
  } else if (f.nodes.length && !asked.length) (rubric = 0, cats.add('didnt-ask'));
  rubric = Math.max(0, rubric);
  // Asking
  let ask = 0;
  if (c.ask === true && !asked.length && !vague) (ask = -8, cats.add('didnt-ask'));
  if (c.ask === false && asked.length) (ask = -4, cats.add('asked-needlessly'));
  if (asked.length > 1) (ask -= 3, cats.add('asked-twice'));
  // (d) size
  let size = 5;
  if (f.nodes.length > c.maxSteps) (size = 0, cats.add('over-built'), notes.push(`${f.nodes.length} steps > ${c.maxSteps}`));
  // Judge
  let judged = 0;
  if (j) {
    judged = 2.5 * j.does_what_asked + j.sensible + j.explanation;
    if (j.over_built) cats.add('over-built');
    if (j.under_built) cats.add('under-built');
    if (j.wrong_step) cats.add('wrong-step');
    if (j.missing_config) cats.add('missing-config');
    if (j.asked_badly) cats.add(c.ask === true ? 'didnt-ask' : 'asked-badly');
    if (j.explanation < 6) cats.add('unclear-explanation');
  }
  const score = Math.max(0, Math.round(valid + run + rubric + ask + size + judged));
  return { score, max: j ? 100 : 60, parts: { valid, run, rubric, ask, size, judged }, cats: [...cats], notes, errors: errs.map((p) => p.text), lint: lint.map((p) => `${p.level}: ${p.text}`), toolCalls: calls.length, failedCalls: failedCalls.length, asks: asked.length, steps: f.nodes.length, types };
}

// ---------- Run ----------
async function pool(list, n, fn) {
  const out = [];
  let i = 0;
  let stop = null;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => {
    while (i < list.length && !stop) {
      const k = i++;
      try {
        out[k] = await fn(list[k]);
      } catch (e) {
        if (e instanceof LimitError) stop = e;
        else out[k] = { error: String(e?.stack || e) };
      }
    }
  }));
  if (stop) throw stop;
  return out;
}

async function main() {
  fs.mkdirSync(path.join(OUT, 'builds'), { recursive: true });
  const bundlePath = path.join(OUT, 'kea-pipes.cjs');
  // (--keep-bundle: grade again with the code the builds were made with.)
  if (!(process.argv.includes('--keep-bundle') && fs.existsSync(bundlePath))) await bundlePipelines(bundlePath);
  globalThis.window = globalThis;
  const E = require(bundlePath);
  const cases = BENCH.cases.filter((c) => !only || only.includes(c.id));
  const jobs = cases.flatMap((c) => Array.from({ length: REPS }, (_, r) => ({ c, rep: r + 1 })));
  console.log(`${jobs.length} builds → ${OUT}`);
  try {
    await pool(jobs, PAR, async ({ c, rep }) => {
      const file = path.join(OUT, 'builds', `${c.id}-${rep}.json`);
      let rec = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
      if (!rec || rec.buildError) {
        const t0 = Date.now();
        let b;
        try {
          b = await build(E, bundlePath, c);
        } catch (e) {
          if (e instanceof LimitError) throw e;
          rec = { id: c.id, rep, buildError: String(e?.message || e) };
          fs.writeFileSync(file, JSON.stringify(rec, null, 1));
          console.log(`✗ ${c.id}#${rep}: ${rec.buildError.slice(0, 200)}`);
          return rec;
        }
        rec = { id: c.id, rep, label: LABEL, build: b, secs: Math.round((Date.now() - t0) / 1000) };
        fs.writeFileSync(file, JSON.stringify(rec, null, 1));
      }
      if ((!rec.judge || (REJUDGE && rec.judge.v !== JUDGE_V)) && !NO_JUDGE) {
        rec.judge = { ...(await judge(E, c, rec.build)), v: JUDGE_V };
        rec.grade = null;
        fs.writeFileSync(file, JSON.stringify(rec, null, 1));
      }
      if (!rec.grade || REGRADE || (rec.judge && rec.grade.max < 100)) {
        rec.dry = await testRun(E, rec.build.after);
        rec.grade = grade(E, c, rec.build, rec.dry, rec.judge);
        fs.writeFileSync(file, JSON.stringify(rec, null, 1));
      }
      console.log(`${String(rec.grade.score).padStart(3)} ${c.id}#${rep} [${rec.build.model.replace('claude-', '')}] ${rec.grade.steps} steps, ${rec.grade.toolCalls} calls (${rec.grade.failedCalls} failed), asks ${rec.grade.asks}; ${rec.grade.cats.join(', ') || 'clean'}${rec.grade.notes.length ? ` (${rec.grade.notes.join('; ')})` : ''}`);
      return rec;
    });
  } catch (e) {
    if (e instanceof LimitError) console.log(`PAUSED: the plan's usage limit was reached (${e.message.slice(0, 200)}). Run again later with --out "${OUT}" to carry on.`);
    else throw e;
  }
  report(cases);
}

function report(cases) {
  const recs = fs.readdirSync(path.join(OUT, 'builds')).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(OUT, 'builds', f), 'utf8'))).filter((r) => r.grade);
  const byCase = cases.map((c) => {
    const rs = recs.filter((r) => r.id === c.id);
    const avg = rs.length ? rs.reduce((n, r) => n + r.grade.score, 0) / rs.length : null;
    return { id: c.id, group: c.group, n: rs.length, score: avg, cats: [...new Set(rs.flatMap((r) => r.grade.cats))], model: rs[0]?.build.model };
  });
  const cats = {};
  for (const r of recs) for (const k of r.grade.cats) cats[k] = (cats[k] || 0) + 1;
  const done = byCase.filter((x) => x.score !== null);
  const overall = done.length ? done.reduce((n, x) => n + x.score, 0) / done.length : 0;
  const cost = recs.reduce((n, r) => n + (r.build.cost || 0) + (r.judge?.cost || 0), 0);
  const tok = recs.reduce((n, r) => { const u = r.build.usage || {}; return n + (u.input_tokens || 0) + (u.output_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0); }, 0);
  const results = { label: LABEL, overall, builds: recs.length, cost, tokens: tok, cats, byCase, secs: recs.reduce((n, r) => n + (r.secs || 0), 0) };
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 1));
  const md = [`# Pipeline builder check ${LABEL}`, '', `Overall ${overall.toFixed(1)} / 100 over ${done.length} cases, ${recs.length} builds. API-equivalent cost (plan, not billed): $${cost.toFixed(2)}; build tokens ${tok.toLocaleString()}.`, '', '| Case | Group | Model | Score | Failure categories |', '|---|---|---|---|---|', ...byCase.map((x) => `| ${x.id} | ${x.group} | ${(x.model || '').replace('claude-', '')} | ${x.score === null ? '-' : x.score.toFixed(0)} | ${x.cats.join(', ')} |`), '', '## Failure categories', '', ...Object.entries(cats).sort((a, b) => b[1] - a[1]).map(([k, v]) => `- ${k}: ${v}`)];
  fs.writeFileSync(path.join(OUT, 'report.md'), md.join('\n'));
  console.log(`\nOverall ${overall.toFixed(1)} over ${done.length} cases; categories ${JSON.stringify(cats)}; cost-equivalent $${cost.toFixed(2)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((e) => (console.error(e), process.exit(1)));
