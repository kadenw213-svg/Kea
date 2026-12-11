// The sidebar model quality check: runs real sidebar requests (Kea's own system prompt, tools and request settings)
// on test documents with each candidate model, through Kea's AI as the account signed in on this PC, then has a blind
// judge compare the answers side by side, plus exact checks per task. Costs real AI credits: a full run is about
// 70 sidebar runs and 35 judgments.
//   node scripts/ai-eval/sidebar.mjs [--only q-concise,d-review] [--reps 2] [--out <folder>]
// Results go to <out>/results.json and <out>/report.md (default: %TEMP%/kea-ai-eval/<time>).
import { outPath } from '../harnessOut.cjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { bundle } from './bundle.mjs';
import { createDoc } from './simDoc.mjs';
import { CASES } from './cases/sidebar.mjs';
import { startProxy, send, costOf } from './relay.mjs';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const only = arg('only', '') ? arg('only').split(',') : null;
const REPS = Number(arg('reps', 2));
const OUT = outPath(arg('out', path.join(os.tmpdir(), 'kea-ai-eval', new Date().toISOString().replace(/[:.]/g, '-'))), '--out');
const JUDGE = arg('judge', 'claude-opus-5-5');
const MAX_STEPS = 25; // as src/lib/assistant.ts
/** One sidebar conversation turn on a fresh copy of the case's document, as Kea runs it. */
async function runCase(E, port, c, model, effort) {
  const sim = createDoc(c.doc, { name: c.name, selection: c.selection || null });
  const tools = E.docToolList(sim.hooks);
  const byName = new Map();
  for (const t of tools) {
    const sims = sim.own[t.name];
    const generic = ['read_document', 'replace_text', 'insert_text', 'replace_selection', 'show_in_document'].includes(t.name);
    byName.set(t.name, sims ? (i) => sims(i || {}) : generic ? (i) => t.run(i || {}) : (i) => {
      if (/^(window_|class_|find_|verify_|look$|design_guide|find_assignment)/.test(t.name)) throw new Error('Not available here.');
      sim.log.push({ op: t.name, ok: true, input: i });
      return 'Done.';
    });
  }
  byName.set('apply_edits', async ({ edits } = {}) => {
    const lines = [];
    for (const [i, e] of (edits || []).entries()) {
      const f = byName.get(e?.tool);
      try { lines.push(`${i + 1}. ${e.tool}: ${await f(e.input || {})}`); } catch (err) { lines.push(`${i + 1}. ${e?.tool} FAILED: ${err.message}`); }
    }
    return lines.join('\n');
  });
  const defs = tools.map(({ name, description, input_schema }) => ({ name, description, input_schema, eager_input_streaming: true }));
  const sel = c.selection ? `\n[Selected: «${c.selection.slice(0, 2000)}»]` : '';
  const content = [...(c.assignment ? [{ type: 'text', text: c.assignment }] : []), { type: 'text', text: `${sim.hooks.context()}${sel}\n\n${c.text}` }];
  const messages = [{ role: 'user', content }];
  const usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  let reply = '', failedTools = 0, toolCalls = 0, stop = null, servedBy = model;
  const t0 = Date.now();
  for (let step = 0; step < MAX_STEPS; step++) {
    const params = { model, max_tokens: 32000, thinking: { type: 'adaptive', display: 'summarized' }, output_config: { effort }, cache_control: { type: 'ephemeral' }, system: E.SYSTEM, tools: defs, messages, ...(/opus|sonnet/.test(model) ? { fallbacks: 'default' } : {}) };
    const msg = await send(port, params);
    servedBy = msg.model;
    for (const k of Object.keys(usage)) usage[k] += msg.usage[k] || 0;
    messages.push({ role: 'assistant', content: msg.content });
    const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    if (text.trim()) reply += (reply ? '\n\n' : '') + text.trim();
    stop = msg.stop_reason;
    const uses = msg.content.filter((b) => b.type === 'tool_use');
    if (stop !== 'tool_use' || !uses.length) break;
    const results = [];
    for (const u of uses) {
      toolCalls++;
      let out, isError = false;
      try { const f = byName.get(u.name); if (!f) throw new Error(`No tool named ${u.name}.`); out = String(await f(u.input)); } catch (err) { out = String(err.message || err); isError = true; failedTools++; }
      if (/FAILED/.test(out)) failedTools++;
      results.push({ type: 'tool_result', tool_use_id: u.id, content: out, ...(isError ? { is_error: true } : {}) });
    }
    messages.push({ role: 'user', content: results });
  }
  const result = { reply, text: sim.text(), comments: sim.comments, log: sim.log };
  const checks = c.checks(result);
  return { ...result, model, servedBy, effort, stop, toolCalls, failedTools, ms: Date.now() - t0, usage, cost: costOf(model, usage), checks, passed: Object.values(checks).filter(Boolean).length, of: Object.keys(checks).length };
}

const JUDGE_SYSTEM = `You grade answers from an AI writing assistant that works inside a student's document editor. You see the student's request, the document before, and two answers (A and B) from different assistants, each with its reply, its margin comments, and the document after its edits. Grade each answer on its own merits for this student: correct (no factual, arithmetic or language errors of its own), complete (catches what matters for the request), faithful (changes only what was asked, keeps the student's voice and facts, never garbles text), and useful (clear, specific, actionable). The reference notes describe what a good answer does and the problems planted in the document; an answer may also earn credit for valid points the notes don't list. Penalize invented facts, wrong corrections, missed planted problems the request covers, unrequested rewrites, and edits that damage the text. Length is not merit. Score 1-10 (10: an expert tutor could not do better; 7: good with minor gaps; 5: usable but misses important things; 3: misleading or damaging). Then say which is better for the student, or tie when they are about equally good.`;
const JUDGE_FORMAT = { type: 'json_schema', schema: { type: 'object', properties: { a_score: { type: 'integer' }, a_errors: { type: 'array', items: { type: 'string' } }, b_score: { type: 'integer' }, b_errors: { type: 'array', items: { type: 'string' } }, better: { type: 'string', enum: ['A', 'B', 'tie'] }, why: { type: 'string' } }, required: ['a_score', 'a_errors', 'b_score', 'b_errors', 'better', 'why'], additionalProperties: false } };

function shown(r, before) {
  const comments = r.comments.length ? r.comments.map((c, i) => `${i + 1}. on “${c.quote}”: ${c.comment}${c.rewrite ? ` (suggested: ${c.rewrite})` : ''}`).join('\n') : '(none)';
  return `Reply:\n${r.reply || '(no text)'}\n\nMargin comments:\n${comments}\n\nDocument after its edits:\n${r.text === before ? '(unchanged)' : r.text}${r.failedTools ? `\n\n(${r.failedTools} of its edits failed and had to be retried or were lost.)` : ''}`;
}

async function judge(port, c, x, y) {
  const flip = Math.random() < 0.5;
  const [A, B] = flip ? [y, x] : [x, y];
  const before = createDoc(c.doc).text();
  const prompt = `Student's request: ${c.text}${c.selection ? `\nHighlighted passage: «${c.selection}»` : ''}${c.assignment ? `\n\n${c.assignment}` : ''}\n\nReference notes (what a good answer does): ${c.good}\n\nDocument before:\n${before}\n\n===== Answer A =====\n${shown(A, before)}\n\n===== Answer B =====\n${shown(B, before)}`;
  const msg = await send(port, { model: JUDGE, max_tokens: 16000, thinking: { type: 'adaptive' }, output_config: { effort: 'high', format: JUDGE_FORMAT }, system: JUDGE_SYSTEM, messages: [{ role: 'user', content: prompt }] });
  const v = JSON.parse(msg.content.filter((b) => b.type === 'text').map((b) => b.text).join(''));
  const un = (s) => (s === 'tie' ? 'tie' : (s === 'A') !== flip ? x.model : y.model);
  return { [x.model]: { score: flip ? v.b_score : v.a_score, errors: flip ? v.b_errors : v.a_errors }, [y.model]: { score: flip ? v.a_score : v.b_score, errors: flip ? v.a_errors : v.b_errors }, better: un(v.better), why: v.why, cost: costOf(JUDGE, msg.usage) };
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const E = require(await bundle(path.join(OUT, 'bundle.cjs')));
  const cases = CASES.filter((c) => !only || only.includes(c.id));
  const proxy = await startProxy();
  const results = [];
  try {
    for (const c of cases) {
      const way = E.route({ text: c.text, selection: (c.selection || '').length, assignment: !!c.assignment, attachments: 0, noun: 'document' }, 'claude-opus-5-5', 'medium');
      const effort = way.effort;
      for (let rep = 0; rep < REPS; rep++) {
        const runs = [];
        for (const m of c.compare) {
          try { runs.push(await runCase(E, proxy.port, c, m, effort)); } catch (e) { runs.push({ model: m, error: String(e.message || e) }); }
          const r = runs[runs.length - 1];
          console.log(`${c.id} #${rep + 1} ${m}: ${r.error ? `ERROR ${r.error}` : `${r.passed}/${r.of} checks, ${r.toolCalls} tools (${r.failedTools} failed), $${r.cost.toFixed(4)}, ${(r.ms / 1000).toFixed(0)} s${r.servedBy !== m ? `, served by ${r.servedBy}` : ''}`}`);
        }
        let verdict = null;
        if (runs.length === 2 && !runs.some((r) => r.error)) {
          try { verdict = await judge(proxy.port, c, runs[0], runs[1]); console.log(`   judge: ${runs.map((r) => `${r.model.replace('claude-', '')} ${verdict[r.model].score}`).join(', ')}; better: ${verdict.better}`); } catch (e) { console.log(`   judge ERROR ${e.message}`); }
        }
        results.push({ id: c.id, rep, routed: way.tier, expect: c.expect, runs, verdict });
        fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 1));
      }
    }
  } finally {
    proxy.stop();
  }
  fs.writeFileSync(path.join(OUT, 'report.md'), report(results));
  console.log(`\nReport: ${path.join(OUT, 'report.md')}`);
}

function report(results) {
  const lines = ['# Sidebar model check', '', `${new Date().toISOString()}, ${REPS} runs per task, judge ${JUDGE} (blind, order shuffled).`, '', '| Task | Funnel | Model | Checks | Judge (mean) | Wins | Cost/run | Time |', '|---|---|---|---|---|---|---|---|'];
  const ids = [...new Set(results.map((r) => r.id))];
  let total = 0;
  for (const id of ids) {
    const rs = results.filter((r) => r.id === id);
    const models = [...new Set(rs.flatMap((r) => r.runs.map((x) => x.model)))];
    for (const m of models) {
      const runs = rs.map((r) => r.runs.find((x) => x.model === m)).filter((x) => x && !x.error);
      const scores = rs.map((r) => r.verdict?.[m]?.score).filter((x) => x != null);
      const wins = rs.filter((r) => r.verdict?.better === m).length, ties = rs.filter((r) => r.verdict?.better === 'tie').length;
      const cost = runs.reduce((a, x) => a + x.cost, 0);
      total += cost;
      lines.push(`| ${id} | ${rs[0].routed}${rs[0].routed !== rs[0].expect ? ` (expected ${rs[0].expect})` : ''} | ${m.replace('claude-', '')} | ${runs.reduce((a, x) => a + x.passed, 0)}/${runs.reduce((a, x) => a + x.of, 0)} | ${scores.length ? (scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1) : '-'} | ${wins} (${ties} ties) | $${runs.length ? (cost / runs.length).toFixed(4) : '-'} | ${runs.length ? (runs.reduce((a, x) => a + x.ms, 0) / runs.length / 1000).toFixed(0) : '-'} s |`);
    }
  }
  total += results.reduce((a, r) => a + (r.verdict?.cost || 0), 0);
  lines.push('', `Total spent (runs and judging): about $${total.toFixed(2)}.`, '', '## Judge notes', '');
  for (const r of results) if (r.verdict) lines.push(`- **${r.id} #${r.rep + 1}**: better ${r.verdict.better === 'tie' ? 'tie' : r.verdict.better.replace('claude-', '')}. ${r.verdict.why}${Object.entries(r.verdict).filter(([k]) => k.startsWith('claude')).map(([k, v]) => v.errors?.length ? ` ${k.replace('claude-', '')} errors: ${v.errors.join('; ')}.` : '').join('')}`);
  lines.push('', '## Failed checks', '');
  for (const r of results) for (const x of r.runs) if (x.checks) { const f = Object.entries(x.checks).filter(([, v]) => !v).map(([k]) => k); if (f.length) lines.push(`- ${r.id} #${r.rep + 1} ${x.model.replace('claude-', '')}: ${f.join(', ')}`); }
  return lines.join('\n') + '\n';
}

main().catch((e) => { console.error(e); process.exit(1); });
