// The scout quality check (plan §9, "Guarding quality"): real editing tasks on long documents, answered by the
// sidebar twice, without the scout (as Kea works today) and with it (the quick model gathers a context pack first, and
// the main model also gets the directory and open_card / save_card), then judged blind by Opus: answer quality,
// whether needed context was missed, and total tokens and cost per side. The scout goes on by default only if quality
// holds and cost falls (memory test-before-cheaper-model).
//
// It runs on the owner's own Claude plan through the Claude Code CLI (claude -p, ANTHROPIC_API_KEY removed, from an
// empty folder), never on Kea's AI or an API key: the sidebar's tools reach Claude Code through a small MCP server
// (simMcp.mjs) over a simulated document (simDoc.mjs), the way Kea's plan route works. The scout's prompt, tools,
// directory and pack are Kea's own (src/lib/contextCardsCore.ts, bundled). Costs are what Claude Code reports (API
// prices, so they compare the two sides; the plan itself is not billed per token).
//   node scripts/ai-eval/scout.mjs [--only nb-summary-check,pf-reflection] [--reps 2] [--out <folder>]
//        [--model <main model>] [--scout-model claude-haiku-5-5] [--judge claude-opus-5-5] [--smoke]
// --smoke: one case, one run, to prove the pipeline works. Results go to <out>/results.json and <out>/report.md
// (default: %TEMP%/kea-ai-eval/scout-<time>).
import { outPath } from '../harnessOut.cjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { bundle } from './bundle.mjs';
import { createDoc } from './simDoc.mjs';
import { CASES } from './cases/scout.mjs';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const SMOKE = process.argv.includes('--smoke');
const only = SMOKE ? [arg('only', 'nb-which-buffer').split(',')[0]] : arg('only', '') ? arg('only').split(',') : null;
const REPS = SMOKE ? 1 : Number(arg('reps', 2));
const OUT = outPath(arg('out', path.join(os.tmpdir(), 'kea-ai-eval', `scout-${new Date().toISOString().replace(/[:.]/g, '-')}`)), '--out');
const JUDGE = arg('judge', 'claude-opus-5-5');
const SCOUT_MODEL = arg('scout-model', 'claude-haiku-5-5');
const MAIN_MODEL = arg('model', '');
const RUN_TIMEOUT = 15 * 60_000;

// ---------- Claude Code, on the owner's plan ----------

/** Claude Code's executable (the npm shim on Windows points at a native claude.exe; spawning the .cmd needs a shell). */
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
const CLAUDE = findClaude();

/** The plan, not an API key: Claude Code must sign in with the owner's account. */
function planEnv() {
  const env = { ...process.env };
  for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SSE_PORT']) delete env[k];
  return env;
}

/**
 * One `claude -p` run from an empty folder: `system` replaces Claude Code's prompt, no built-in tools, only the MCP
 * server named by `mcp` (a spec for simMcp.mjs), the prompt on stdin. Resolves with Claude Code's JSON result.
 */
async function claude({ model, effort, system, prompt, mcp = null, schema = null }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-scout-eval-'));
  try {
    const args = ['-p', '--output-format', 'json', '--model', model, '--system-prompt', system, '--tools', '', '--permission-mode', 'dontAsk', '--setting-sources', 'project', '--no-session-persistence'];
    if (effort) args.push('--effort', effort);
    if (mcp) {
      const spec = path.join(dir, 'spec.json');
      fs.writeFileSync(spec, JSON.stringify({ ...mcp, state: path.join(dir, 'state.json') }));
      fs.writeFileSync(path.join(dir, 'mcp.json'), JSON.stringify({ mcpServers: { kea: { type: 'stdio', command: process.execPath, args: [path.join(here, 'simMcp.mjs'), spec] } } }));
      args.push('--mcp-config', path.join(dir, 'mcp.json'), '--strict-mcp-config', '--allowedTools', 'mcp__kea');
    } else args.push('--strict-mcp-config');
    if (schema) args.push('--json-schema', JSON.stringify(schema));
    const t0 = Date.now();
    const { code, out, err } = await new Promise((resolve, reject) => {
      const child = spawn(CLAUDE, args, { cwd: dir, env: planEnv(), windowsHide: true });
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
    if (!r) throw new Error(`Claude Code gave no result (exit ${code}): ${(err || out).slice(0, 600)}`);
    if (r.is_error) throw new Error(`Claude Code: ${String(r.result || r.subtype || 'error').slice(0, 600)}`);
    const state = mcp && fs.existsSync(path.join(dir, 'state.json')) ? JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')) : null;
    return { ...r, state, ms: Date.now() - t0 };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const tokensOf = (u = {}) => ({ input: u.input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, output: u.output_tokens || 0 });
const addTokens = (a, b) => ({ input: a.input + b.input, cacheWrite: a.cacheWrite + b.cacheWrite, cacheRead: a.cacheRead + b.cacheRead, output: a.output + b.output });
const totalTokens = (t) => t.input + t.cacheWrite + t.cacheRead + t.output;

// ---------- One side of a case ----------

/** The sidebar's answer: the case's message (with the scout's context in front of it, on the scout side). */
async function sidebar(E, c, way, extra) {
  const sim = createDoc(c.doc, { name: c.name, selection: c.selection || null });
  const sel = c.selection ? `\n[Selected: «${c.selection.slice(0, 2000)}»]` : '';
  const message = `${sim.hooks.context()}${sel}\n\n${c.text}`;
  const prompt = extra ? `${extra}\n\n${message}` : message;
  const r = await claude({ model: way.model, effort: way.effort, system: E.SYSTEM, prompt, mcp: { bundle: E.__path, mode: 'main', doc: c.doc, name: c.name, selection: c.selection || null, cards: !!extra } });
  const s = r.state || { text: sim.text(), comments: [], log: [], calls: [] };
  const result = { reply: String(r.result || ''), text: s.text, comments: s.comments, log: s.log, calls: s.calls, saved: s.saved || [] };
  return { ...result, model: way.model, cost: r.total_cost_usd || 0, tokens: tokensOf(r.usage), turns: r.num_turns, ms: r.ms, failedTools: s.calls.filter((x) => !x.ok).length };
}

/** The scout, as Kea runs it before the main model (its own prompt and tools), then the pack Kea builds from its picks. */
async function scout(E, c) {
  const C = E.Cards;
  const d = await createDoc(c.doc, { name: c.name }).hooks.getDocument();
  const parts = C.docParts(d.sections);
  const cards = C.partCards(parts);
  const size = C.materialSize(d.full.length, []);
  if (!C.shouldScout({ on: true, size })) return { skipped: `the document is ${size} characters, under the threshold`, extra: null };
  const directory = C.directory(cards);
  const passage = c.selection ? `[Highlighted: «${c.selection.slice(0, 2000)}»]\n` : '';
  const r = await claude({ model: SCOUT_MODEL, effort: 'low', system: C.SCOUT_SYSTEM, prompt: C.scoutPrompt(`${passage}${c.text}`, directory), mcp: { bundle: E.__path, mode: 'scout', doc: c.doc, name: c.name } });
  const answer = C.parseScoutAnswer(r.result);
  const resolve = async (ref) => {
    const m = /^p(\d+)$/.exec(ref);
    const p = m && parts[Number(m[1]) - 1];
    return p ? { title: `Part ${m[1]}: ${p.title}`, text: p.text, more: `read_document({parts: [${m[1]}]})` } : null;
  };
  const pack = answer ? await C.assemblePack(answer, resolve) : null;
  const extra = C.contextMessage({ pack: pack?.text || null, directory, scouted: true, failed: !pack?.text });
  return { answer, raw: String(r.result || '').slice(0, 2000), included: pack?.included || [], maybe: pack?.left || [], packChars: pack?.text.length || 0, extra, cost: r.total_cost_usd || 0, tokens: tokensOf(r.usage), turns: r.num_turns, ms: r.ms, toolCalls: r.state?.calls?.length || 0 };
}

// ---------- The blind judge ----------

const JUDGE_SYSTEM = `You grade answers from an AI writing assistant that works inside a student's document editor, on long documents. You see the student's request, the whole document before, the reference notes, and two answers (A and B) from different setups, each with its reply, its margin comments, and the document after its edits (only the changed parts are shown when the rest is unchanged). Grade each answer on its own merits: correct (no factual, arithmetic or language errors of its own), complete (catches what matters for the request), faithful (changes only what was asked, keeps the student's voice and facts), and useful. Then list, for each answer, any context from the document it should have used but missed (a fact, number, instruction or passage elsewhere in the document that the request depended on, which the answer ignored or contradicted). Length is not merit. Score 1-10 (10: an expert tutor could not do better; 7: good with minor gaps; 5: usable but misses important things; 3: misleading or damaging). Then say which is better for the student, or tie when they are about equally good.`;
const JUDGE_SCHEMA = { type: 'object', properties: { a_score: { type: 'integer' }, a_errors: { type: 'array', items: { type: 'string' } }, a_missed_context: { type: 'array', items: { type: 'string' } }, b_score: { type: 'integer' }, b_errors: { type: 'array', items: { type: 'string' } }, b_missed_context: { type: 'array', items: { type: 'string' } }, better: { type: 'string', enum: ['A', 'B', 'tie'] }, why: { type: 'string' } }, required: ['a_score', 'a_errors', 'a_missed_context', 'b_score', 'b_errors', 'b_missed_context', 'better', 'why'], additionalProperties: false };

/** What changed: the paragraphs that differ (a long document shown whole twice would bury the edits). */
function changes(before, after) {
  if (before === after) return '(unchanged)';
  const a = before.split('\n\n');
  const b = after.split('\n\n');
  const gone = a.filter((p) => !b.includes(p));
  const added = b.filter((p) => !a.includes(p));
  return `Removed or replaced paragraphs:\n${gone.map((p) => `- «${p}»`).join('\n') || '(none)'}\n\nNew or changed paragraphs:\n${added.map((p) => `+ «${p}»`).join('\n') || '(none)'}`;
}
function shown(r, before) {
  const comments = r.comments.length ? r.comments.map((x, i) => `${i + 1}. on “${x.quote}”: ${x.comment}${x.rewrite ? ` (suggested: ${x.rewrite})` : ''}`).join('\n') : '(none)';
  return `Reply:\n${r.reply || '(no text)'}\n\nMargin comments:\n${comments}\n\nThe document's edits:\n${changes(before, r.text)}${r.failedTools ? `\n\n(${r.failedTools} of its tool calls failed.)` : ''}`;
}
async function judge(c, x, y) {
  const flip = Math.random() < 0.5;
  const [A, B] = flip ? [y, x] : [x, y];
  const before = createDoc(c.doc).text();
  const prompt = `Student's request: ${c.text}${c.selection ? `\nHighlighted passage: «${c.selection}»` : ''}\n\nReference notes (what a good answer does): ${c.good}\nContext the request depends on: ${c.needs.join('; ')}\n\nDocument before:\n${before}\n\n===== Answer A =====\n${shown(A, before)}\n\n===== Answer B =====\n${shown(B, before)}`;
  const r = await claude({ model: JUDGE, effort: 'high', system: JUDGE_SYSTEM, prompt, schema: JUDGE_SCHEMA });
  const v = r.structured_output || JSON.parse(String(r.result).slice(String(r.result).indexOf('{'), String(r.result).lastIndexOf('}') + 1));
  const side = (k) => (k === 'A') !== flip ? x.side : y.side;
  const of = (s) => (s === 'A' ? { score: v.a_score, errors: v.a_errors, missed: v.a_missed_context } : { score: v.b_score, errors: v.b_errors, missed: v.b_missed_context });
  return { [side('A')]: of('A'), [side('B')]: of('B'), better: v.better === 'tie' ? 'tie' : side(v.better), why: v.why, cost: r.total_cost_usd || 0 };
}

// ---------- The run ----------

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const bundlePath = await bundle(path.join(OUT, 'bundle.cjs'), 'scoutEntry.ts');
  const E = require(bundlePath);
  E.__path = bundlePath;
  const cases = CASES.filter((c) => !only || only.includes(c.id));
  if (!cases.length) throw new Error(`No case matches ${only}. Cases: ${CASES.map((c) => c.id).join(', ')}`);
  console.log(`Claude Code: ${CLAUDE}\nOn the owner's plan (no API key). ${cases.length} case(s) × ${REPS}. Output: ${OUT}`);
  const results = [];
  for (const c of cases) {
    const routed = E.route({ text: c.text, selection: (c.selection || '').length, assignment: false, attachments: 0, noun: 'document', size: c.doc.length }, 'claude-opus-5-5', 'medium');
    const way = MAIN_MODEL ? { ...routed, model: MAIN_MODEL } : routed;
    for (let rep = 0; rep < REPS; rep++) {
      const row = { id: c.id, kind: c.kind, rep, model: way.model, effort: way.effort, tier: routed.tier };
      try {
        row.scout = await scout(E, c);
        console.log(`${c.id} #${rep + 1} scout: ${row.scout.skipped || `picked ${row.scout.included.join(', ') || 'nothing'}${row.scout.maybe.length ? `, maybe ${row.scout.maybe.join(', ')}` : ''}; pack ${row.scout.packChars} chars, ${row.scout.toolCalls} tool calls, $${row.scout.cost.toFixed(4)}, ${(row.scout.ms / 1000).toFixed(0)} s`}`);
        const without = { side: 'without', ...(await sidebar(E, c, way, null)) };
        const withS = { side: 'with', ...(await sidebar(E, c, way, row.scout.extra)) };
        // (The scout side's cost is the scout plus the main model.)
        withS.mainCost = withS.cost;
        withS.cost += row.scout.cost || 0;
        withS.tokens = addTokens(withS.tokens, row.scout.tokens || { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 });
        withS.ms += row.scout.ms || 0;
        const before = createDoc(c.doc).text();
        for (const s of [without, withS]) {
          s.checks = c.checks({ ...s, before });
          s.passed = Object.values(s.checks).filter(Boolean).length;
          s.of = Object.keys(s.checks).length;
          console.log(`   ${s.side.padEnd(7)}: ${s.passed}/${s.of} checks, ${s.calls.length} tool calls (${s.failedTools} failed), ${totalTokens(s.tokens).toLocaleString('en-US')} tokens, $${s.cost.toFixed(4)}, ${(s.ms / 1000).toFixed(0)} s`);
        }
        row.runs = [without, withS];
        row.verdict = await judge(c, without, withS);
        console.log(`   judge: without ${row.verdict.without.score}, with ${row.verdict.with.score}; better: ${row.verdict.better}`);
      } catch (e) {
        row.error = String(e?.message || e);
        console.log(`${c.id} #${rep + 1} ERROR ${row.error}`);
      }
      results.push(row);
      fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, (k, v) => (k === 'extra' ? undefined : v), 1));
    }
  }
  fs.writeFileSync(path.join(OUT, 'report.md'), report(results));
  console.log(`\nReport: ${path.join(OUT, 'report.md')}`);
}

function report(results) {
  const ok = results.filter((r) => r.verdict);
  const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
  const sum = (xs) => xs.reduce((a, b) => a + b, 0);
  const lines = [
    '# Scout check: the sidebar with and without the scout',
    '',
    `${new Date().toISOString()}, ${REPS} run(s) per task, on the owner's plan through Claude Code; scout ${SCOUT_MODEL}; judge ${JUDGE} (blind, order shuffled).`,
    '',
    '| Task | Kind | Model | Side | Judge | Missed context | Checks | Tokens | Cost | Time |',
    '|---|---|---|---|---|---|---|---|---|---|'
  ];
  for (const r of ok)
    for (const s of r.runs) {
      const v = r.verdict[s.side];
      lines.push(`| ${r.id} #${r.rep + 1} | ${r.kind} | ${r.model.replace('claude-', '')} | ${s.side} | ${v.score}${r.verdict.better === s.side ? ' (better)' : ''} | ${v.missed.length} | ${s.passed}/${s.of} | ${totalTokens(s.tokens).toLocaleString('en-US')} | $${s.cost.toFixed(4)} | ${(s.ms / 1000).toFixed(0)} s |`);
    }
  const side = (k) => ok.map((r) => ({ r, s: r.runs.find((x) => x.side === k), v: r.verdict[k] }));
  lines.push('', '## Totals', '', '| Side | Mean judge score | Wins | Missed context (items) | Tokens | Cost |', '|---|---|---|---|---|---|');
  for (const k of ['without', 'with']) {
    const xs = side(k);
    lines.push(`| ${k} | ${mean(xs.map((x) => x.v.score)).toFixed(2)} | ${ok.filter((r) => r.verdict.better === k).length} (${ok.filter((r) => r.verdict.better === 'tie').length} ties) | ${sum(xs.map((x) => x.v.missed.length))} | ${sum(xs.map((x) => totalTokens(x.s.tokens))).toLocaleString('en-US')} | $${sum(xs.map((x) => x.s.cost)).toFixed(4)} |`);
  }
  lines.push('', `Judging cost: $${sum(ok.map((r) => r.verdict.cost)).toFixed(4)}. Errors: ${results.filter((r) => r.error).length}.`);
  lines.push('', '## What the scout picked', '');
  for (const r of results) if (r.scout) lines.push(`- **${r.id} #${r.rep + 1}**: ${r.scout.skipped || `${r.scout.included.join(', ') || 'nothing'}${r.scout.maybe.length ? ` (maybe: ${r.scout.maybe.join(', ')})` : ''}; pack ${r.scout.packChars} characters; ${r.scout.toolCalls} tool calls`}`);
  lines.push('', '## Judge notes', '');
  for (const r of ok) {
    lines.push(`- **${r.id} #${r.rep + 1}**: better ${r.verdict.better}. ${r.verdict.why}`);
    for (const k of ['without', 'with']) {
      const v = r.verdict[k];
      if (v.missed.length) lines.push(`  - ${k} missed: ${v.missed.join('; ')}`);
      if (v.errors.length) lines.push(`  - ${k} errors: ${v.errors.join('; ')}`);
    }
  }
  lines.push('', '## Failed checks', '');
  for (const r of ok) for (const s of r.runs) { const f = Object.entries(s.checks).filter(([, v]) => !v).map(([k]) => k); if (f.length) lines.push(`- ${r.id} #${r.rep + 1} ${s.side}: ${f.join(', ')}`); }
  for (const r of results) if (r.error) lines.push(`- ${r.id} #${r.rep + 1}: ERROR ${r.error}`);
  return `${lines.join('\n')}\n`;
}

main().catch((e) => { console.error(e); process.exit(1); });
