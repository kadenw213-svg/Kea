// Ad pipelines under stress (2026-12-09): hand-made ad pipelines (the shapes the AI builder makes) run in the app harness
// with the stand-in media providers behind a fault proxy, and the stand-in AI (deterministic; nothing on the plan):
// provider 429s, 500s, a rejected prompt, a hung job, a run stopped mid-way and continued, Kea killed mid-run (a child
// process) and continued, a checkpoint left waiting (also across a restart), runs at the same time, many versions, long
// scripts, huge inputs, missing keys and spending limits. Each scenario prints what happened; nothing real is reached.
//   node scripts/ai-eval/adsStress.mjs [--only name,name] [--out <file.json>]
import { outPath } from '../harnessOut.cjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { makeAdsApp, fixtures, personFor, runAs, brief } from './adsRun.mjs';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};

// ---------- The pipelines ----------
const N = (id, type, config = {}, title = id) => ({ id, type, title, config });
function adFlow(env, name, { notes = 4, clips = true, voiceText = '{{ $text }}', checkpoint = false, variants = 0, extra = {} } = {}) {
  const { app, K } = env;
  const node = (id, type, config, title) => app.node(id, type, config, title);
  const nodes = [
    node('start', 'manual', {}, 'Start'),
    node('script', 'ai', { prompt: `Write a 30-second ad script with ${notes} [B-roll: …] notes.` }, 'Write the script'),
    ...(checkpoint ? [node('ok', 'checkpoint', { mode: 'approve', message: 'Approve the script before anything is paid for.' }, 'Approve the script')] : []),
    node('voice', 'gen-voice', { provider: 'elevenlabs', text: voiceText, ...(extra.voice || {}) }, 'Voice-over'),
    node('pics', 'gen-image', { provider: 'openai', prompt: '{{ $text }}', split: 'notes', aspect: '9:16', quality: 'low', maxImages: notes, ...(variants ? { variants: { count: variants, vary: ['quality'], rows: Array.from({ length: variants }, (_, k) => ({ label: `V${k + 1}`, set: { quality: k % 2 ? 'medium' : 'low' } })), parallel: 3, cap: Number(extra.cap ?? 2) } } : {}), ...(extra.pics || {}) }, 'Keyframes'),
    ...(clips ? [node('clips', 'gen-video', { provider: 'runway', prompt: '{{ $json.prompt }}, slow push-in', firstFrame: true, each: true, seconds: 5, aspect: '9:16', ...(extra.clips || {}) }, 'Animate them')] : []),
    node('music', 'gen-music', { provider: 'elevenlabs', prompt: 'Upbeat acoustic bed, no vocals', seconds: 30 }, 'Music'),
    node('cut', 'gen-assemble', { aspect: '9:16', export: true }, 'Assemble'),
    node('save', 'save', {}, 'Save')
  ];
  const after = checkpoint ? 'ok' : 'script';
  const edges = [['start', 'script'], ...(checkpoint ? [['script', 'ok']] : []), [after, 'voice', checkpoint ? 'approve' : undefined], [after, 'pics', checkpoint ? 'approve' : undefined], ...(clips ? [['pics', 'clips'], ['clips', 'cut']] : [['pics', 'cut']]), ['start', 'music'], ['voice', 'cut'], ['music', 'cut'], ['cut', 'save']];
  const f = app.flow(name, nodes, edges.map(([a, b, p]) => [a, b, p]));
  return { flow: f, file: app.save(`Stress/${name}`, f) };
}
const posts = (env, fake) => fake.calls.filter((c) => c.method === 'POST' && !/upload|storage|estimate/.test(c.path));

// ---------- Scenarios ----------
const S = {};

S['provider-429-retry'] = async (env) => {
  env.proxy.rules.splice(0, 9, { match: /^POST \/openai\/v1\/images/, status: 429, times: 1, body: { error: { message: 'Rate limit reached for images per minute.' } }, headers: { 'retry-after': '1' } });
  const { flow, file } = adFlow(env, '429 once, retries 1', { clips: false, extra: { pics: { retries: 1 } } });
  const r = await runAs(env, file, personFor('x', env.fx));
  const b = brief(flow, r);
  const b2 = await (async () => {
    env.proxy.rules.splice(0, 9, { match: /^POST \/openai\/v1\/images/, status: 429, times: 1, body: { error: { message: 'Rate limit reached for images per minute.' } } });
    const { flow: g, file: f2 } = adFlow(env, '429 once, no retries', { clips: false });
    return brief(g, await runAs(env, f2, personFor('x', env.fx)));
  })();
  env.proxy.rules.length = 0;
  return { withRetry: { status: b.status, pics: b.steps.pics }, noRetry: { status: b2.status, error: b2.steps.pics.error } };
};

S['provider-500-and-rejected'] = async (env) => {
  const out = {};
  env.proxy.rules.splice(0, 9, { match: /^POST \/runway\/v1\/image_to_video/, status: 500, times: 99, body: { error: 'Internal error' } });
  let { flow, file } = adFlow(env, 'Runway 500');
  out.runway500 = brief(flow, await runAs(env, file, personFor('x', env.fx))).failed;
  env.proxy.rules.splice(0, 9, { match: /^POST \/openai\/v1\/images/, status: 400, times: 99, body: { error: { message: 'Your request was rejected as a result of our safety system. Your prompt may contain text that is not allowed by our safety system.', type: 'image_generation_user_error', code: 'moderation_blocked' } } });
  ({ flow, file } = adFlow(env, 'Rejected prompt', { clips: false }));
  out.rejected = brief(flow, await runAs(env, file, personFor('x', env.fx))).failed;
  env.proxy.rules.length = 0;
  return out;
};

S['job-hangs-then-continue'] = async (env) => {
  // Runway's job never finishes inside the step's time limit; Continue later picks up the same job (not paid twice).
  env.proxy.rules.splice(0, 9, { match: /^GET \/runway\/v1\/tasks\//, hang: true, times: 2 });
  const { flow, file } = adFlow(env, 'Hung job', { notes: 1, extra: { clips: { timeout: 3 } } });
  const before = posts(env, env.fake).length;
  const r1 = await runAs(env, file, personFor('x', env.fx));
  const submitted1 = posts(env, env.fake).filter((c) => c.provider === 'runway').length;
  env.proxy.rules.length = 0;
  const r2 = await runAs(env, file, personFor('x', env.fx), { resume: r1 });
  const runway = posts(env, env.fake).slice(before).filter((c) => c.provider === 'runway').length;
  return { first: brief(flow, r1).failed, continued: brief(flow, r2).status, clipLog: brief(flow, r2).steps.clips?.log, runwaySubmitsBoth: runway, runwaySubmitsFirst: submitted1 };
};

S['stop-mid-run-continue'] = async (env) => {
  env.fake.state.polls = 30; // (slow jobs: each takes ~1 s of polls)
  const { flow, file } = adFlow(env, 'Stopped mid-run', { notes: 3 });
  const key = `bg:${file.toLowerCase()}`;
  const before = posts(env, env.fake).length;
  const off = env.K.usePipelineRuns.subscribe((s) => {
    const e = s.runs[key]?.exec;
    if (e?.nodes?.clips?.status === 'running' && !off.done) {
      off.done = true;
      setTimeout(() => env.K.stopPipeline(key), 300);
    }
  });
  const r1 = await runAs(env, file, personFor('x', env.fx));
  off();
  const mid = posts(env, env.fake).slice(before).length;
  env.fake.state.polls = 1;
  const hist = await env.K.runHistory(file);
  const r2 = await runAs(env, file, personFor('x', env.fx), { resume: hist[0] });
  const all = posts(env, env.fake).slice(before);
  const dup = all.length - new Set(all.map((c) => JSON.stringify([c.provider, c.path, c.json?.promptText || c.json?.prompt || c.json?.text || '']))).size;
  return { first: r1.status, history: hist[0]?.status, continued: r2.status, kept: Object.entries(r2.nodes).filter(([, n]) => /Kept/.test(n.note || '')).map(([k]) => k), submitsBeforeStop: mid, submitsTotal: all.length, duplicateSubmits: dup };
};

S['restart-mid-run'] = async (env) => {
  // Kea "killed" in the middle of the video jobs (a child process with the same profile and provider stand-in), then
  // this process reads the history and continues, as Continue does after a restart.
  const { flow, file } = adFlow(env, 'Killed mid-run', { notes: 3 });
  const before = posts(env, env.fake).length;
  env.fake.state.polls = 40;
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--child', file, '--dir', env.app.dir, '--fake', env.proxy.base], { stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  await new Promise((r) => {
    const t = setInterval(() => {
      if (/CLIPS-RUNNING/.test(log)) {
        clearInterval(t);
        setTimeout(() => (child.kill('SIGKILL'), r()), Number(arg('kill-after', 2500)));
      }
    }, 100);
    setTimeout(() => (clearInterval(t), child.kill('SIGKILL'), r()), 60000);
  });
  await new Promise((r) => setTimeout(r, 300));
  env.fake.state.polls = 1;
  // (As Kea starting again: the job book read fresh from disk, and the jobs still going polled in the background.)
  env.G._useBookFile(path.join(env.app.dir, 'gen-jobs.json'));
  const resumed = env.G.resumeAll({ pollMs: 30 });
  const hist = await env.K.runHistory(file);
  const killed = hist[0];
  // (No run in the history (Kea died within 1.5 s of a step ending): a new run; the job book still stops paying twice.)
  const r2 = await runAs(env, file, personFor('x', env.fx), killed ? { resume: killed } : {});
  const all = posts(env, env.fake).slice(before);
  return { childSaw: /CLIPS-RUNNING/.test(log), jobsPolledOnStart: resumed.length, historyAfterKill: killed ? { status: killed.status, steps: Object.fromEntries(Object.entries(killed.nodes).map(([k, n]) => [k, `${n.status}${n.error ? `: ${n.error}` : ''}`])) } : 'no run in the history', continued: brief(flow, r2).status, failed: brief(flow, r2).failed, picked: Object.values(r2.nodes).flatMap((n) => (n.steps || []).filter((s) => /Picked up/.test(s))).length, submits: all.map((c) => `${c.provider} ${c.path}`), childLog: log.slice(-400) };
};

S['checkpoint-waits-then-resumes'] = async (env) => {
  const { flow, file } = adFlow(env, 'Waiting at a checkpoint', { notes: 2, checkpoint: true });
  const t0 = Date.now();
  const r = await runAs(env, file, personFor('x', env.fx, { delay: 15000 }));
  const waited = Date.now() - t0;
  // Across a restart: the run is stopped while it waits (Kea closed), then continued.
  const key = `bg:${file.toLowerCase()}`;
  const before = posts(env, env.fake).length;
  let asked = 0;
  const off = env.K.usePipelineRuns.subscribe((s) => {
    if (s.runs[key]?.ask && !asked++) setTimeout(() => env.K.stopPipeline(key), 200);
  });
  const r1 = await env.K.runFile(file, { quiet: true, usePublished: false });
  off();
  const hist = await env.K.runHistory(file);
  const r2 = await runAs(env, file, personFor('x', env.fx), { resume: hist[0] });
  return { waitedMs: waited, status: r.status, stoppedWhileWaiting: { status: r1.status, history: hist[0]?.status, checkpoint: hist[0]?.nodes?.ok?.status, error: hist[0]?.nodes?.ok?.error }, continued: r2.status, paidBeforeApproval: posts(env, env.fake).slice(before).length, kept: Object.entries(r2.nodes).filter(([, n]) => /Kept/.test(n.note || '')).map(([k]) => k) };
};

S['concurrent-runs'] = async (env) => {
  const files = ['A', 'B', 'C', 'D'].map((n) => adFlow(env, `Concurrent ${n}`, { notes: 3 }).file);
  const t0 = Date.now();
  const rs = await Promise.all(files.map((f) => runAs(env, f, personFor('x', env.fx)).catch((e) => ({ status: `threw: ${e.message}` }))));
  const same = await Promise.allSettled([runAs(env, files[0], personFor('x', env.fx)), runAs(env, files[0], personFor('x', env.fx))]);
  const out = rs.map((r) => r.status);
  const dirs = files.map((f) => {
    const d = path.join(path.dirname(f), 'Generated');
    return fs.existsSync(d) ? fs.readdirSync(d).length : 0;
  });
  return { four: out, ms: Date.now() - t0, sameTwice: same.map((s) => (s.status === 'fulfilled' ? s.value.status : `refused: ${s.reason?.message}`)), generatedFiles: dirs };
};

S['many-versions-cap'] = async (env) => {
  // 6 versions × 6 pictures at medium/low quality, the versions' cap $0.10: they stop at the cap, and the estimate says so.
  const { flow, file } = adFlow(env, 'Six versions', { notes: 6, clips: false, variants: 6, extra: { cap: 0.1 } });
  const est = env.K.estimateRun(flow, null).paid.find((p) => p.id === 'pics');
  const before = posts(env, env.fake).filter((c) => c.provider === 'openai').length;
  const r = await runAs(env, file, personFor('x', env.fx));
  const made = posts(env, env.fake).filter((c) => c.provider === 'openai').length - before;
  return { estimate: est, status: r.status, picturesMade: made, versions: r.nodes.pics?.variants, error: r.nodes.pics?.error };
};

S['long-script-notes'] = async (env) => {
  // A 60-second script with 12 [B-roll] notes into a picture step with the default "at most 6".
  const notes = Array.from({ length: 12 }, (_, k) => `Line ${k + 1} of the ad.\n[B-roll: shot ${k + 1}]`).join('\n');
  const { flow, file } = adFlow(env, 'Twelve notes', { notes: 12, clips: false, extra: { pics: { maxImages: 6 } } });
  flow.pins = { script: { items: [{ json: {}, text: notes }] } };
  env.app.save('Stress/Twelve notes', flow);
  const r = await runAs(env, file, personFor('x', env.fx));
  return { status: r.status, pictures: r.nodes.pics?.items?.length, log: r.nodes.pics?.steps, plan: env.plans.slice(-1)[0]?.summary };
};

S['huge-inputs'] = async (env) => {
  const out = {};
  // A 6,000-word script to one voice-over.
  const words = Array.from({ length: 6000 }, (_, k) => ['fresh', 'coffee', 'every', 'morning', 'delivered'][k % 5]).join(' ');
  const { flow, file } = adFlow(env, 'Huge script', { notes: 1, clips: false });
  flow.pins = { script: { items: [{ json: {}, text: `${words}\n[B-roll: a cup]` }] } };
  env.app.save('Stress/Huge script', flow);
  const before = env.fake.calls.length;
  const r = await runAs(env, file, personFor('x', env.fx));
  const el = env.fake.calls.slice(before).filter((c) => c.provider === 'elevenlabs' && /text-to-speech/.test(c.path));
  out.voice = { status: r.nodes.voice?.status, error: r.nodes.voice?.error, requests: el.length, longestChars: Math.max(0, ...el.map((c) => String(c.json?.text || '').length)), log: r.nodes.voice?.steps };
  // A 120,000-character brand guide into Follow my guidelines.
  const guide = `Brand rules.\n${'Use warm daylight and wood textures. '.repeat(3300)}\nFINAL RULE: never use exclamation marks.`;
  const g = env.app.flow('Huge guide', [env.app.node('start', 'manual'), env.app.node('copy', 'ai-guidelines', { task: 'Write an ad.', from: 'text', guidelines: guide })], [['start', 'copy']]);
  const gf = env.app.save('Stress/Huge guide', g);
  const { ai } = await import('../../packs/pipelines/test/appHarness.mjs');
  const seen = [];
  const prev = ai.answer;
  ai.answer = (req) => (seen.push(req), { text: 'An ad.' });
  const rg = await runAs(env, gf, personFor('x', env.fx));
  ai.answer = prev;
  out.guide = { chars: guide.length, status: rg.status, sentChars: seen[0]?.system?.length, finalRuleReachedAI: /FINAL RULE/.test(seen[0]?.system || ''), log: rg.nodes.copy?.steps, note: rg.nodes.copy?.note };
  return out;
};

S['missing-key'] = async (env) => {
  const saved = { ...env.store };
  delete env.store['Runway key'];
  env.cred._setStoreForTests(env.store);
  const { flow, file } = adFlow(env, 'No Runway key', { notes: 2 });
  const before = posts(env, env.fake).length;
  const r = await runAs(env, file, personFor('x', env.fx));
  Object.assign(env.store, saved);
  env.cred._setStoreForTests(env.store);
  return { status: r.status, failed: brief(flow, r).failed, paidBeforeFailing: posts(env, env.fake).slice(before).map((c) => c.provider) };
};

S['spending-limits'] = async (env) => {
  // A 60-second film: 12 clips at 1080p on Seedance 2.5 under the default $5 limit, and a schedule's daily limit.
  const { flow, file } = adFlow(env, 'Over the limit', { notes: 12, extra: { pics: { maxImages: 12 }, clips: { rwModel: 'seedance2_5', resolution: '1080p', seconds: 5 } } });
  const est = env.K.estimateRun(flow, null);
  const before = posts(env, env.fake).length;
  const r = await runAs(env, file, personFor('x', env.fx));
  const sent = posts(env, env.fake).slice(before).filter((c) => c.provider === 'runway').length;
  const daily = adFlow(env, 'Daily limit', { notes: 2, extra: {} });
  daily.flow.settings = { dailySpend: 0.05 };
  env.app.save('Stress/Daily limit', daily.flow);
  const rd = await runAs(env, daily.file, personFor('x', env.fx));
  return { estimate: est.text, status: r.status, clipsError: r.nodes.clips?.error, clipsSentToRunway: sent, clipsDone: r.nodes.clips?.items?.length, daily: brief(daily.flow, rd).failed };
};

// ---------- The child for restart-mid-run ----------
async function child() {
  const file = arg('child');
  const env = await makeAdsApp({ realAi: false, scratch: arg('dir'), fakeBase: arg('fake') });
  env.fx = fixtures(env.app.dir);
  const key = `bg:${file.toLowerCase()}`;
  env.K.usePipelineRuns.subscribe((s) => {
    if (s.runs[key]?.exec?.nodes?.clips?.status === 'running') console.log('CLIPS-RUNNING');
  });
  await runAs(env, file, personFor('x', env.fx));
  console.log('CHILD-DONE');
  process.exit(0);
}

async function main() {
  const only = arg('only', '') ? arg('only').split(',') : Object.keys(S);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-ads-stress-'));
  const fakeP = require(path.join(root, 'packs/pipelines/test/fakeProviders.cjs'));
  const env = await makeAdsApp({ realAi: false, scratch });
  env.fx = fixtures(env.app.dir);
  const results = {};
  for (const name of only) {
    const t0 = Date.now();
    try {
      results[name] = { ...(await S[name](env)), ms: Date.now() - t0 };
    } catch (e) {
      results[name] = { threw: String(e?.stack || e).slice(0, 800) };
    }
    console.log(`\n=== ${name}\n${JSON.stringify(results[name], null, 1).slice(0, 3000)}`);
  }
  fs.writeFileSync(outPath(arg('out', path.join(scratch, 'stress.json')), '--out'), JSON.stringify(results, null, 1));
  await env.close();
  process.exit(0);
}

process.on('unhandledRejection', (e) => console.log(`(unhandled: ${String(e?.message || e).slice(0, 200)})`));
if (process.argv.includes('--child')) child();
else main();
