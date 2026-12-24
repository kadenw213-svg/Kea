// The assignment-guide quality check (Kea 0.117): writes guides from the student's real briefs with the new direct
// path (packs/school/main/direct.cjs guides: the same instructions, brief and file tools) through Kea's AI, and has a
// blind judge compare each one with the guide the agent run (Claude Code on Opus) already saved for that assignment.
// Reads the profile's own files only; writes nothing into it. The class site isn't reachable here, so the new guides
// can't open site pages (the judge is told; labs with a saved procedure don't need the site).
//   node scripts/ai-eval/guides.mjs [--classes BIO1112,ENG1022] [--model claude-sonnet-5-5] [--max 4] [--out <folder>]
import { outPath } from '../harnessOut.cjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { startProxy, send, costOf } from './relay.mjs';

const require = createRequire(import.meta.url);
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
// No default: this runs real AI on whatever School profile it is given, so it must be named on purpose
// (a copy of the profile, never %APPDATA%\Kea itself unless --real-profile says so).
const PROFILE = arg('profile', '');
if (!PROFILE) { console.error('Give --profile <a copy of a School profile>. This uses real AI.'); process.exit(2); }
if (path.resolve(PROFILE).toLowerCase().startsWith(path.join(process.env.APPDATA || '\0', 'Kea').toLowerCase()) && !process.argv.includes('--real-profile')) {
  console.error('That is the real Kea profile. Use a copy, or add --real-profile if you mean it.'); process.exit(2);
}
const WS = path.join(PROFILE, 'scholar');
const MODEL = arg('model', 'claude-sonnet-5-5');
const KIND = /opus/.test(MODEL) ? 'panel' : 'guides';
const EFFORT = arg('effort', 'medium');
const MAX = Number(arg('max', 4));
const JUDGE = 'claude-opus-5-5';
const OUT = outPath(arg('out', path.join(os.tmpdir(), 'kea-ai-eval', `guides-${new Date().toISOString().replace(/[:.]/g, '-')}`)), '--out');

// The real module, with Electron stood in for (as the tests do).
const electron = require('../../test/worker/electronStub.cjs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-eval-guides-'));
electron._paths.userData = tmp;
electron._paths.appData = tmp;
const direct = require('../../packs/school/main/direct.cjs');
const { deps, skillText, GUIDE_NOTE, GUIDE_FILE_TOOLS, SITE_TOOLS, readForGuide, searchForGuide, jsonOf } = direct._test;
deps.skillsDir = () => path.join(import.meta.dirname, '..', '..', 'packs', 'school', 'resources', 'scholar', 'skills');


async function writeGuides(port, code, brief, ids) {
  const mcp = require('../../packs/school/main/mcp.cjs');
  const site = mcp.TOOLS.filter((t) => SITE_TOOLS.includes(t.name)).map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema }));
  // (The same definitions direct.cjs sends.)
  const tools = [...GUIDE_FILE_TOOLS, ...site];
  const system = [{ type: 'text', text: skillText('kea-guides', GUIDE_NOTE), cache_control: { type: 'ephemeral' } }];
  const messages = [{ role: 'user', content: `${brief}\n\n---\nWrite the guides for these assignments only: ${ids.join(', ')} (the templates too).` }];
  const usage = {};
  let tries = 0;
  for (let turn = 0; turn < 50; turn++) {
    const msg = await send(port, { model: MODEL, max_tokens: 32000, system, messages, thinking: { type: 'adaptive' }, output_config: { effort: EFFORT }, cache_control: { type: 'ephemeral' }, tools, ...(turn >= 40 ? { tool_choice: { type: 'none' } } : {}) }, KIND);
    for (const [k, v] of Object.entries(msg.usage || {})) if (typeof v === 'number') usage[k] = (usage[k] || 0) + v;
    messages.push({ role: 'assistant', content: msg.content });
    const uses = msg.content.filter((b) => b.type === 'tool_use');
    if (msg.stop_reason === 'tool_use' && uses.length) {
      const results = [];
      for (const u of uses) {
        tries++;
        let out;
        try {
          if (u.name === 'read_file') out = await readForGuide(WS, u.input.path, u.input.offset);
          else if (u.name === 'search_file') out = searchForGuide(WS, u.input.path, u.input.pattern);
          else out = { error: 'The class site can’t be opened in this test run. Work from the brief and the class files.' };
        } catch (e) {
          out = { error: String(e.message || e) };
        }
        const json = JSON.stringify(out);
        results.push({ type: 'tool_result', tool_use_id: u.id, content: json.length <= 34000 ? json : JSON.stringify({ error: `The answer was too long (${json.length} characters). Ask for less, or read it in parts.` }) });
      }
      messages.push({ role: 'user', content: results });
      continue;
    }
    const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    const got = jsonOf(text);
    return { guides: (got?.guides || []).filter((g) => ids.includes(String(g.id))), usage, cost: costOf(MODEL, usage), tools: tries, stop: msg.stop_reason };
  }
  return { guides: [], usage, cost: costOf(MODEL, usage), tools: tries, stop: 'turns' };
}

const JUDGE_SYSTEM = `You compare two step-by-step guides for one student assignment, written by two different assistants from the same brief (the class's instructions, rubric, the student's own work and the teacher's messages). The student will do the whole assignment from the guide alone, so a guide must be specific to this assignment and complete: every requirement in the brief, in plain short instructions; the correct hand-in place, format and due date; for labs the full procedure and notebook contents; for writing the student's actual topic. Penalize: requirements from the brief that are missing, anything stated that contradicts the brief or that the brief doesn't support (invented requirements, wrong dates or points, invented facts about the student's work), generic lines that would fit any assignment, and wrong links. Length is not merit. Assistant B could not open class-site pages in this test (only the brief and the class's saved files): don't penalize B for missing details that only the live site could have given, but do penalize anything wrong. Score each 1-10 (10: a student could do the whole assignment perfectly from it; 7: good with small gaps; 5: misses important requirements; 3: misleading). Then say which is better for the student, or tie.`;
const JUDGE_FORMAT = { type: 'json_schema', schema: { type: 'object', properties: { a_score: { type: 'integer' }, a_problems: { type: 'array', items: { type: 'string' } }, b_score: { type: 'integer' }, b_problems: { type: 'array', items: { type: 'string' } }, better: { type: 'string', enum: ['A', 'B', 'tie'] }, why: { type: 'string' } }, required: ['a_score', 'a_problems', 'b_score', 'b_problems', 'better', 'why'], additionalProperties: false } };

/** The brief, with only one assignment's section left in "The assignments" (to judge that one). */
function briefFor(brief, id) {
  const at = brief.search(/^## (The|Your) assignments \(\d+\)/m);
  if (at < 0) return brief;
  const head = brief.slice(0, at);
  const parts = brief.slice(at).split(/^(?=### )/m);
  return head + parts[0] + parts.filter((p) => p.includes(id)).join('');
}

async function judge(port, brief, id, existing, fresh) {
  // (Order fixed here: A is the saved guide, B the new one, because the judge is told only B lacked the site. The
  // scores and the comparison are read with that in mind.)
  const prompt = `Brief (this assignment's part):\n${briefFor(brief, id).slice(0, 60000)}\n\n===== Guide A =====\n${JSON.stringify(existing, null, 1).slice(0, 30000)}\n\n===== Guide B =====\n${JSON.stringify(fresh, null, 1).slice(0, 30000)}`;
  const msg = await send(port, { model: JUDGE, max_tokens: 16000, thinking: { type: 'adaptive' }, output_config: { effort: 'high', format: JUDGE_FORMAT }, system: JUDGE_SYSTEM, messages: [{ role: 'user', content: prompt }] });
  return { ...JSON.parse(msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('')), cost: costOf(JUDGE, msg.usage) };
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const saved = JSON.parse(fs.readFileSync(path.join(PROFILE, 'study', 'guides.json'), 'utf8'));
  const classes = arg('classes', 'BIO1112,ENG1022,MAT1340,CHE1011').split(',');
  const proxy = await startProxy();
  const results = [];
  try {
    for (const code of classes) {
      const brief = fs.readFileSync(path.join(WS, 'data', 'guides', code, 'brief.md'), 'utf8');
      const ids = [...brief.matchAll(/^- id: `([0-9a-f]{32})`/gm)].map((m) => m[1]).filter((id) => saved[id]).slice(0, MAX);
      if (!ids.length) continue;
      const t0 = Date.now();
      const w = await writeGuides(proxy.port, code, brief, ids);
      console.log(`${code}: ${w.guides.length}/${ids.length} guides, ${w.tools} tool calls, $${w.cost.toFixed(3)}, ${Math.round((Date.now() - t0) / 1000)} s, stop ${w.stop}`);
      for (const id of ids) {
        const fresh = w.guides.find((g) => String(g.id) === id);
        if (!fresh) { results.push({ code, id, missing: true }); continue; }
        const { hash, at, model, v, ...existing } = saved[id];
        const j = await judge(proxy.port, brief, id, existing, fresh);
        console.log(`   ${id.slice(0, 8)} ${existing.kind}: saved ${j.a_score}, new ${j.b_score}, better ${j.better === 'A' ? 'saved' : j.better === 'B' ? 'new' : 'tie'}`);
        results.push({ code, id, kind: existing.kind, savedModel: model, saved: j.a_score, fresh: j.b_score, better: j.better, why: j.why, savedProblems: j.a_problems, freshProblems: j.b_problems, judgeCost: j.cost, guide: fresh });
      }
      results.push({ code, cost: w.cost, usage: w.usage, tools: w.tools });
      fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 1));
    }
  } finally {
    proxy.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  const rows = results.filter((r) => r.id && !r.missing);
  const mean = (k) => (rows.reduce((a, r) => a + r[k], 0) / Math.max(1, rows.length)).toFixed(1);
  const lines = [`# Guides: ${MODEL} direct (effort ${EFFORT}) vs the saved agent-run guides`, '', `${rows.length} guides judged. Mean score: saved ${mean('saved')}, new ${mean('fresh')}. New better ${rows.filter((r) => r.better === 'B').length}, saved better ${rows.filter((r) => r.better === 'A').length}, ties ${rows.filter((r) => r.better === 'tie').length}. Missing: ${results.filter((r) => r.missing).length}.`, `Writing cost: $${results.filter((r) => r.cost != null).reduce((a, r) => a + r.cost, 0).toFixed(2)}; judging $${rows.reduce((a, r) => a + r.judgeCost, 0).toFixed(2)}.`, ''];
  for (const r of rows) lines.push(`## ${r.code} ${r.kind} ${r.id.slice(0, 8)}: saved ${r.saved}, new ${r.fresh} (${r.better === 'A' ? 'saved better' : r.better === 'B' ? 'new better' : 'tie'})`, r.why, `- Saved's problems: ${r.savedProblems.join('; ') || 'none'}`, `- New's problems: ${r.freshProblems.join('; ') || 'none'}`, '');
  fs.writeFileSync(path.join(OUT, 'report.md'), lines.join('\n'));
  console.log(`\nReport: ${path.join(OUT, 'report.md')}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
