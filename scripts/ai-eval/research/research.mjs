// Research and scraping stress test (2026-12-09): Kea's pipeline AI builds each research job in
// packs/pipelines/test/research-bench.json (scripts/ai-eval/pipelines.mjs, the owner's plan), then every build runs against
// the stand-in sites in Electron (harness.cjs) and is checked against their known truth (checks.mjs):
//   dry   a test run (Kea's Test button)
//   r1    a real run, day 1                 r2  day 1 again (nothing new: no repeats, no alerts)
//   r3    day 2, all pipelines at once (prices dropped, new jobs, the stories site redesigned)
//   r4    day 2 again, in a new Electron process (a restart): the steps' memory must hold
// Usage per build and per run is logged (input, cache read and write, output, turns, tool calls, tool text, time).
//   node scripts/ai-eval/research/research.mjs --label baseline [--reps 2] [--run-reps 1] [--only id,id] [--skip-build]
//        [--skip-runs] [--par 3]
// Output: %LOCALAPPDATA%\KeaBuild\research-stress\<label>\ (build\, runs-a.json, runs-b.json, results.json, report.md).
import { outPath } from '../../harnessOut.cjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { check } from './checks.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..', '..');
const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const flag = (k) => process.argv.includes(`--${k}`);
const LABEL = arg('label', 'baseline');
const REPS = Number(arg('reps', 2));
const RUN_REPS = Number(arg('run-reps', 1));
const ONLY = arg('only', '') ? arg('only').split(',') : null;
const OUT = outPath(path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'KeaBuild', 'research-stress', LABEL));
const BENCH_FILE = path.join(root, 'packs/pipelines/test/research-bench.json');
const BENCH = JSON.parse(fs.readFileSync(BENCH_FILE, 'utf8'));
const SITES = { shop: 47311, news: 47312, jobs: 47313, api: 47314, slow: 47315, messy: 47316, shifting: 47317, robots: 47318, members: 47319, directory: 47320, research: 47321 };
const siteBase = Object.fromEntries(Object.entries(SITES).map(([k, p]) => [k, `http://127.0.0.1:${p}`]));
fs.mkdirSync(OUT, { recursive: true });

const get = (url) => new Promise((resolve) => http.get(url, (res) => (res.resume(), res.on('end', () => resolve(res.statusCode)))).on('error', () => resolve(0)));
async function sitesUp() {
  if ((await get(`${siteBase.shop}/robots.txt`)) === 200) return;
  const p = spawn(process.execPath, [path.join(root, 'packs/pipelines/test/research/mockSites.cjs')], { detached: true, stdio: 'ignore', windowsHide: true });
  p.unref();
  for (let i = 0; i < 50 && (await get(`${siteBase.shop}/robots.txt`)) !== 200; i++) await new Promise((r) => setTimeout(r, 200));
}
function run(cmd, args, { onLine } = {}) {
  return new Promise((resolve) => {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const p = spawn(cmd, args, { cwd: root, env, windowsHide: true });
    let out = '';
    const line = (d) => {
      out += d;
      for (const l of String(d).split(/\r?\n/)) if (l.trim()) onLine?.(l);
    };
    p.stdout.on('data', line);
    p.stderr.on('data', (d) => (out += d));
    p.on('close', (code) => resolve({ code, out }));
  });
}

async function main() {
  const cases = BENCH.cases.filter((c) => !ONLY || ONLY.includes(c.id));
  // 1. The builds.
  if (!flag('skip-build')) {
    console.log(`Building ${cases.length} cases × ${REPS} → ${OUT}\\build`);
    const r = await run(process.execPath, [path.join(root, 'scripts/ai-eval/pipelines.mjs'), '--bench', BENCH_FILE, '--reps', String(REPS), '--out', path.join(OUT, 'build'), '--label', LABEL, '--par', arg('par', '3'), ...(ONLY ? ['--only', ONLY.join(',')] : [])], { onLine: (l) => console.log(`  ${l}`) });
    if (/PAUSED/.test(r.out)) return console.log('Paused at the plan’s usage limit: run again later with the same --label.');
  }
  const recs = {};
  const dir = path.join(OUT, 'build', 'builds');
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    const rec = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    if (!cases.some((c) => c.id === rec.id) || rec.buildError || !rec.build?.after?.nodes?.length) continue;
    recs[`${rec.id}__${rec.rep}`] = rec;
  }
  // 2. The runs.
  if (!flag('skip-runs') && Object.keys(recs).length) {
    await sitesUp();
    await get(`${siteBase.shop}/__admin/clear`);
    const scratch = path.join(OUT, 'scratch');
    const storage = path.join(OUT, 'storage.json');
    fs.rmSync(scratch, { recursive: true, force: true });
    fs.rmSync(storage, { force: true });
    const ids = Object.keys(recs);
    const full = ids.filter((id) => recs[id].rep <= RUN_REPS);
    const flows = Object.fromEntries(ids.map((id) => [id, recs[id].build.after]));
    const seeds = Object.fromEntries(ids.map((id) => [id, BENCH.cases.find((c) => c.id === recs[id].id)?.seed || {}]));
    const exe = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
    const job = (name, steps) => {
      const p = path.join(OUT, `job-${name}.json`);
      fs.writeFileSync(p, JSON.stringify({ scratch, storage, out: path.join(OUT, `runs-${name}.json`), ai: arg('ai', 'plan'), sites: siteBase, flows, seeds, steps }, null, 1));
      return p;
    };
    const show = (l) => l.startsWith('@@ ') && console.log(`  ${l.slice(3)}`);
    console.log(`Running ${ids.length} pipelines (${full.length} fully)…`);
    await run(exe, [path.join(here, 'harness.cjs'), job('a', [{ day: 1 }, { layout: 'A' }, { run: ids, mode: 'dry', label: 'dry' }, { run: ids, mode: 'real', label: 'r1' }, { run: full, mode: 'real', label: 'r2' }, { day: 2 }, { layout: 'B' }, { run: full, mode: 'real', together: true, label: 'r3' }])], { onLine: show });
    console.log('Restarting (a new Electron process, the same folders and memory)…');
    await run(exe, [path.join(here, 'harness.cjs'), job('b', [{ day: 2 }, { layout: 'B' }, { run: full, mode: 'real', label: 'r4' }])], { onLine: show });
    await get(`${siteBase.shop}/__admin/day?d=1`);
    await get(`${siteBase.shop}/__admin/layout?v=A`);
  }
  report(cases, recs);
}

const sum = (list, f) => list.reduce((n, x) => n + (Number(f(x)) || 0), 0);
function report(cases, recs) {
  const runs = [];
  const usageAll = [];
  let limit = '';
  for (const name of ['a', 'b']) {
    const p = path.join(OUT, `runs-${name}.json`);
    if (!fs.existsSync(p)) continue;
    const r = JSON.parse(fs.readFileSync(p, 'utf8'));
    runs.push(...(r.results || []));
    usageAll.push(...(r.usage || []));
    limit ||= r.limit || '';
    if (r.fatal) console.log(`harness ${name} failed: ${r.fatal.slice(0, 400)}`);
  }
  const rows = [];
  for (const [id, rec] of Object.entries(recs)) {
    const c = cases.find((x) => x.id === rec.id);
    const mine = runs.filter((x) => x.id === id);
    const by = Object.fromEntries(mine.map((x) => [x.label || x.mode, x]));
    const ch = mine.length ? check(c, by, rec.build.after, siteBase) : null;
    const calls = rec.build.state?.calls || [];
    const u = rec.build.usage || {};
    const runUsage = mine.flatMap((x) => x.usage || []);
    rows.push({
      id,
      case: rec.id,
      rep: rec.rep,
      build: { score: rec.grade?.score, cats: rec.grade?.cats, steps: rec.grade?.steps, types: rec.grade?.types, model: rec.build.model, turns: rec.build.turns, toolCalls: calls.length, toolChars: sum(calls, (x) => x.len), toolCharsBy: calls.reduce((m, x) => ((m[x.name] = (m[x.name] || 0) + (x.len || 0)), m), {}), input: u.input_tokens, cacheRead: u.cache_read_input_tokens, cacheWrite: u.cache_creation_input_tokens, output: u.output_tokens, cost: rec.build.cost, judgeCost: rec.judge?.cost, ms: rec.build.ms, asks: rec.grade?.asks, allowLocal: (rec.build.after.nodes || []).filter((n) => ['http', 'fetch', 'webagent', 'ideas-rss'].includes(n.type)).every((n) => n.config?.allowLocal === true) },
      runs: Object.fromEntries(mine.map((x) => [x.label || x.mode, { status: x.status, ms: x.ms, failed: Object.values(x.nodes).filter((n) => n.status === 'failed').map((n) => `${n.title}: ${String(n.error).slice(0, 200)}`), ai: x.usage?.length || 0, tokens: sum(x.usage || [], (q) => q.input + q.cacheRead + q.cacheWrite + q.output) }])),
      check: ch,
      runUsage: { calls: runUsage.length, input: sum(runUsage, (q) => q.input), cacheRead: sum(runUsage, (q) => q.cacheRead), cacheWrite: sum(runUsage, (q) => q.cacheWrite), output: sum(runUsage, (q) => q.output), turns: sum(runUsage, (q) => q.turns), toolCalls: sum(runUsage, (q) => q.toolCalls), toolChars: sum(runUsage, (q) => q.toolChars), cost: sum(runUsage, (q) => q.cost), ms: sum(runUsage, (q) => q.ms), byFeature: runUsage.reduce((m, q) => ((m[q.feature] = (m[q.feature] || 0) + q.input + q.cacheRead + q.cacheWrite + q.output), m), {}) }
    });
  }
  rows.sort((a, b) => a.id.localeCompare(b.id));
  const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const buildAvg = avg(rows.map((r) => r.build.score).filter((x) => typeof x === 'number'));
  const runAvg = avg(rows.map((r) => r.check?.score).filter((x) => typeof x === 'number'));
  const totals = {
    builds: rows.length,
    buildTokens: sum(rows, (r) => (r.build.input || 0) + (r.build.cacheRead || 0) + (r.build.cacheWrite || 0) + (r.build.output || 0)),
    buildCost: sum(rows, (r) => r.build.cost) + sum(rows, (r) => r.build.judgeCost),
    runAiCalls: usageAll.length,
    runTokens: sum(usageAll, (q) => q.input + q.cacheRead + q.cacheWrite + q.output),
    runCost: sum(usageAll, (q) => q.cost),
    runs: runs.length
  };
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ label: LABEL, buildAvg, runAvg, totals, limit, rows, usage: usageAll }, null, 1));
  const md = [
    `# Research stress ${LABEL}`,
    '',
    `Builds ${buildAvg?.toFixed(1)} / 100 (builder grade), runs ${runAvg?.toFixed(1)} / 100 (truth checks), ${rows.length} builds, ${runs.length} runs.${limit ? ` PAUSED at the usage limit: ${limit}` : ''}`,
    `Build tokens ${totals.buildTokens.toLocaleString()} (API-equivalent $${totals.buildCost.toFixed(2)}); run AI calls ${totals.runAiCalls}, tokens ${totals.runTokens.toLocaleString()} ($${totals.runCost.toFixed(2)}).`,
    '',
    '| Build | Model | Build score | Steps | Run check | dry | r1 | r2 | r3 | r4 | Notes |',
    '|---|---|---|---|---|---|---|---|---|---|---|',
    ...rows.map((r) => `| ${r.id} | ${String(r.build.model || '').replace('claude-', '')} | ${r.build.score ?? '-'} | ${(r.build.types || []).join(' → ')} | ${r.check?.score ?? '-'} | ${['dry', 'r1', 'r2', 'r3', 'r4'].map((k) => r.runs[k]?.status || '').join(' | ')} | ${(r.check?.notes || []).join('; ').replace(/\|/g, '/')} ${(r.check?.errors || []).slice(0, 2).join('; ').replace(/\|/g, '/')} |`)
  ];
  fs.writeFileSync(path.join(OUT, 'report.md'), md.join('\n'));
  console.log(md.slice(0, 4).join('\n'));
}

main().catch((e) => (console.error(e), process.exit(1)));
