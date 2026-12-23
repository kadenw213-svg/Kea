// Kea 0.152, the art director on real pictures: before (Kea's current prompts) against after (the art-direction loop:
// art-directed prompts, 2 options, the pairwise judge, a note into the next attempt), stills, type over them and short
// videos (stills with a slow push), every comparison judged pairwise both ways round on the owner's Claude plan
// (claude -p, pictures through stream-json). Then the calibration set: about 15 pairs, a page to rate them, and the
// agreement tool.
//
//   node scripts/ai-eval/artDirect.mjs                      the real loop (Gemini pictures; needs the key file below)
//   node scripts/ai-eval/artDirect.mjs --stand-in           the same loop on stand-in pictures, a fake judge (free)
//   node scripts/ai-eval/artDirect.mjs --stand-in --smoke   stand-ins and ONE real comparison (2 plan calls)
//   node scripts/ai-eval/artDirect.mjs --agree <folder>     the judge against the owner's ratings.json; fits weights
//   node scripts/ai-eval/artDirect.mjs --page <folder>      write a calibration folder's rating page again
// Options: --out <folder> (default %LOCALAPPDATA%\KeaBuild\art-direction\run), --model opus|sonnet (judge; opus),
//   --max-judge 110, --max-images 40, --image-model gemini-nano-banana-3, --only 1,2
//
// The Gemini key: read ONLY from %LOCALAPPDATA%\KeaBuild\test-keys\gemini.txt, handed to Kea's own Gemini adapter in
// memory, never printed, logged or copied; every file this writes is checked for it at the end (and removed if it's
// there). Gemini stays in its free tier: requests are counted, and the run stops at the first answer that mentions
// billing, a quota or a rate limit.
import { outPath } from '../harnessOut.cjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : d;
};
const has = (k) => process.argv.includes(`--${k}`);
const LOCAL = process.env.LOCALAPPDATA || os.tmpdir();
const OUT = outPath(arg('out', path.join(LOCAL, 'KeaBuild', 'art-direction', 'run')), '--out');
const KEY_FILE = path.join(LOCAL, 'KeaBuild', 'test-keys', 'gemini.txt');
const STAND_IN = has('stand-in');
const SMOKE = has('smoke');
const MODEL = arg('model', 'opus');
const MAX_JUDGE = Number(arg('max-judge', SMOKE ? 2 : 110));
const MAX_IMAGES = Number(arg('max-images', 40));
const IMAGE_MODEL = arg('image-model', 'gemini-nano-banana-3');
const ONLY = arg('only', '');
const electronExe = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

// ---------- Kea's own code ----------
async function bundle() {
  const out = path.join(os.tmpdir(), `kea-artdirect-${process.pid}.cjs`);
  await require('esbuild').build({ stdin: { contents: `export * from './packs/pipelines/lib/artDirector'; export * from './scripts/ai-eval/artCalibrate'; export { craftVisualPrompt } from './src/editors/video/craft';`, resolveDir: root, loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
  const m = require(out);
  fs.rmSync(out, { force: true });
  return m;
}

// ---------- The judge: the owner's Claude plan, pictures through stream-json ----------
function findClaude() {
  if (process.env.CLAUDE_BIN) return process.env.CLAUDE_BIN;
  const tries = [path.join(process.env.APPDATA || '', 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'), path.join(os.homedir(), '.local', 'bin', 'claude.exe'), path.join(os.homedir(), '.local', 'bin', 'claude')];
  for (const f of tries) if (fs.existsSync(f)) return f;
  const w = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['claude'], { encoding: 'utf8' });
  const hit = String(w.stdout || '').split(/\r?\n/).find((l) => l && !/\.cmd$/i.test(l) && fs.existsSync(l));
  if (hit) return hit;
  throw new Error('Claude Code (claude) wasn’t found.');
}
const planEnv = () => {
  const env = { ...process.env, ENABLE_CLAUDEAI_MCP_SERVERS: 'false' };
  for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SSE_PORT']) delete env[k];
  return env;
};
class StopError extends Error {}
const usage = [];
let judgeCalls = 0;
const modelOf = (m) => (/opus/i.test(m) ? 'claude-opus-5-5' : /haiku/i.test(m) ? 'claude-haiku-5-5' : 'claude-sonnet-5-5');
/** One request with pictures on the plan. Resolves { text, usage }. */
async function claudeVision({ system, content, stage, id }) {
  if (judgeCalls >= MAX_JUDGE) throw new StopError(`the judge limit (${MAX_JUDGE} calls) was reached`);
  judgeCalls++;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-art-ai-'));
  const t0 = Date.now();
  try {
    const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--model', modelOf(MODEL), '--system-prompt', system, '--tools', '', '--permission-mode', 'dontAsk', '--setting-sources', 'project', '--strict-mcp-config', '--no-session-persistence', '--effort', 'low'];
    const { out, err } = await new Promise((resolve, reject) => {
      const child = spawn(findClaude(), args, { cwd: dir, env: planEnv(), windowsHide: true });
      let out = '';
      let err = '';
      const timer = setTimeout(() => child.kill(), 8 * 60_000);
      child.stdout.on('data', (d) => (out += d));
      child.stderr.on('data', (d) => (err += d));
      child.on('error', reject);
      child.on('close', () => (clearTimeout(timer), resolve({ out, err })));
      child.stdin.on('error', () => {});
      child.stdin.end(JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n');
    });
    let r = null;
    for (const l of out.split(/\r?\n/)) {
      try {
        const j = JSON.parse(l);
        if (j.type === 'result') r = j;
      } catch {}
    }
    if (/usage limit|limit reached|hit your limit|resets at/i.test(r?.result || `${err}${out}`) && (!r || r.is_error)) throw new StopError(`the plan’s usage limit: ${String(r?.result || err).slice(0, 200)}`);
    if (!r || r.is_error) throw new Error(`Claude Code: ${String(r?.result || err || out).slice(0, 300)}`);
    const u = r.usage || {};
    const row = { stage, id, model: modelOf(MODEL), input: u.input_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0, output: u.output_tokens || 0, images: content.filter((b) => b.type === 'image').length, ms: Date.now() - t0 };
    usage.push(row);
    console.log(`  judge ${stage} ${id}: in ${row.input} + cache ${row.cacheRead}/${row.cacheWrite}, out ${row.output} tokens, ${row.images} pictures, ${Math.round(row.ms / 1000)} s`);
    return { text: String(r.result || '') };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ---------- Pictures: Kea's Gemini adapter, or stand-ins ----------
const tools = [];
/** Run picture jobs in Electron (artTools.cjs). */
function runTools(jobs) {
  if (!jobs.length) return [];
  const f = path.join(OUT, `tools-${Date.now()}.json`);
  fs.writeFileSync(f, JSON.stringify(jobs));
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const r = spawnSync(electronExe, [path.join(here, 'artTools.cjs'), f], { env, encoding: 'utf8', timeout: 15 * 60_000, maxBuffer: 64 * 1024 * 1024 });
  fs.rmSync(f, { force: true });
  const rows = String(r.stdout || '').split(/\r?\n/).filter((l) => l.startsWith('@@ ')).map((l) => JSON.parse(l.slice(3)));
  const bad = rows.find((x) => !x.ok);
  if (bad) throw new Error(`artTools: ${bad.error} (${bad.out})`);
  if (rows.length < jobs.length) throw new Error(`artTools stopped early: ${String(r.stderr || '').slice(-800)}`);
  tools.push(...rows);
  return rows;
}
let geminiRequests = 0;
let gen = null;
async function geminiSetup() {
  if (STAND_IN) return;
  if (!fs.existsSync(KEY_FILE)) {
    console.log(`No Gemini key at ${KEY_FILE}. Put the key there and run this again, or use --stand-in.`);
    process.exit(2);
  }
  const key = fs.readFileSync(KEY_FILE, 'utf8').trim();
  const cred = require(path.join(root, 'electron/core/connect/credAdapter.cjs'));
  cred._setStoreForTests({ 'Google Gemini key': { value: key, hosts: ['generativelanguage.googleapis.com'] } });
  gen = require(path.join(root, 'electron/core/tools/builtin/generate/index.cjs'));
  gen._useBookFile(path.join(OUT, 'gemini-jobs.json'));
  secrets.push(key);
}
const secrets = [];
let n = 0;
/** One picture: Kea's Gemini adapter (as a Generate step would ask), or a stand-in. Returns its path. */
async function picture(prompt, aspect, file, standinLook, seed) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (STAND_IN) {
    const [w, h] = aspect === '9:16' ? [576, 1024] : aspect === '16:9' ? [1024, 576] : [1024, 1024];
    runTools([{ op: 'standin', out: file, look: standinLook, seed, w, h }]);
    return file;
  }
  if (geminiRequests >= MAX_IMAGES) throw new StopError(`the picture limit (${MAX_IMAGES}) was reached`);
  geminiRequests++;
  try {
    const s = await gen.submit({ provider: 'gemini', kind: 'image', params: { prompt, aspect, size: '1K', model: IMAGE_MODEL }, credential: 'Google Gemini key', folder: path.dirname(file), base: path.basename(file).replace(/\.\w+$/, ''), key: `art|${++n}|${prompt.slice(0, 40)}` });
    const w = await gen.wait({ id: s.id, timeoutMs: 300000 });
    return w.files[0].path;
  } catch (e) {
    const m = String(e.message || e);
    if (/billing|quota|rate limit|429|402|busy/i.test(m)) throw new StopError(`Gemini said: ${m.slice(0, 200)} (stopped to stay in the free tier)`);
    throw e;
  }
}

// ---------- The comparisons ----------
let A;
const verdicts = [];
async function judgePair(kind, id, brief, platform, aFrames, bFrames, fake) {
  const medium = kind === 'type' ? 'type' : kind === 'video' ? 'video' : 'still';
  const req = A.pairwiseRequest({ brief, medium, platform });
  const block = (file) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: fs.readFileSync(file).toString('base64') } });
  const content = (x, y) => [...x.flatMap((f, k) => [{ type: 'text', text: `A frame ${k + 1}` }, block(f)]), ...y.flatMap((f, k) => [{ type: 'text', text: `B frame ${k + 1}` }, block(f)]), { type: 'text', text: req.prompt }];
  let combined;
  if (fake) {
    // The stand-in judge: prefers the side the test says is better, both ways round (no plan usage).
    const v = (side) => ({ criteria: Object.fromEntries(req.criteria.map((c) => [c, { winner: side, why: 'stand-in' }])), tells: { A: [], B: [] }, overall: side, confidence: 3, winnerReady: true, direction: 'Stand-in note: light from the left, subject on a third.' });
    combined = A.combine(v(fake), A.unswap(v(fake === 'A' ? 'B' : 'A')));
  } else {
    const ask = async (x, y, order) => {
      const r = await claudeVision({ system: req.system, content: content(x, y), stage: `${kind} ${order}`, id });
      const v = A.parsePairwise(r.text, req.criteria);
      if (!v) throw new Error(`${id}: the judge’s answer didn’t parse: ${r.text.slice(0, 200)}`);
      return v;
    };
    const first = await ask(aFrames, bFrames, 'AB');
    const second = await ask(bFrames, aFrames, 'BA');
    combined = A.combine(first, A.unswap(second));
  }
  const d = A.decide(combined);
  verdicts.push({ id, kind, pick: d.pick, margin: d.margin, by: d.by, combined });
  return { combined, pick: d.pick };
}
const small = (file, max = 768) => {
  const out = path.join(OUT, 'judge', `${path.basename(file).replace(/\.\w+$/, '')} ${max}.jpg`);
  if (!fs.existsSync(out)) runTools([{ op: 'resize', in: file, out, max }]);
  return out;
};

const BRIEFS = [
  { id: 1, name: 'Hearth & Hum pour-over set', aspect: '9:16', platform: 'TikTok and Reels', brief: 'A 20-second vertical video for Hearth & Hum, a ceramic pour-over coffee set, for people who work from home. Calm, tactile, real homes.', headline: 'Slow mornings, better coffee', sub: 'Hearth & Hum pour-over set', mood: 'calm, unhurried, early morning', shots: [['hero', 'A ceramic pour-over coffee set on a kitchen counter in the morning'], ['product', 'The Hearth & Hum ceramic pour-over dripper in a matte sand glaze'], ['keyframe', 'Hot water spiralling from a gooseneck kettle into a ceramic pour-over dripper']] },
  { id: 2, name: 'Stride Lite running shoes', aspect: '9:16', platform: 'TikTok', brief: 'A 15-second TikTok ad for Stride Lite running shoes: light, springy, 30% off launch week. Fast and punchy.', headline: 'Light enough to forget', sub: 'Stride Lite · 30% off launch week', mood: 'energetic, crisp dawn air', shots: [['hero', 'A runner in light grey running shoes mid-stride on a city street at dawn'], ['product', 'A light grey running shoe with a white foam sole'], ['keyframe', 'Close-up of a running shoe’s foam sole compressing as it lands on wet pavement']] },
  { id: 3, name: 'Crumb & Co dark rye', aspect: '1:1', platform: 'the Instagram feed', brief: 'A 20-second square mood piece for Crumb & Co bakery’s new dark rye loaf. Quiet, warm early light, film grain.', headline: 'Dark rye, baked at dawn', sub: 'Crumb & Co', mood: 'quiet, warm, artisanal', shots: [['hero', 'A loaf of dark rye bread on a flour-dusted wooden board in a small bakery'], ['product', 'A sliced dark rye loaf showing its dense crumb'], ['keyframe', 'A baker’s hands scoring the top of a rye loaf before it goes into the oven']] }
];

async function main() {
  if (has('agree')) return agree(path.resolve(arg('agree', OUT)));
  // (--page <calibration folder>: write the rating page again from its index.json.)
  if (has('page')) {
    const dir = path.resolve(arg('page', path.join(OUT, 'calibration')));
    fs.writeFileSync(path.join(dir, 'calibration.html'), page(JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'))));
    return console.log(path.join(dir, 'calibration.html'));
  }
  fs.mkdirSync(OUT, { recursive: true });
  A = await bundle();
  await geminiSetup();
  const results = [];
  const pairs = []; // the calibration set
  const realJudge = !STAND_IN || SMOKE;
  let smokeLeft = SMOKE ? 1 : Infinity;
  // (--smoke: the first before-against-after comparison goes to the real judge; the rest stand in.)
  const fakeFor = (better, real = false) => (STAND_IN && !(SMOKE && real && smokeLeft-- > 0) ? better : null);
  let stopped = '';
  try {
    for (const b of BRIEFS.filter((x) => !ONLY || ONLY.split(',').includes(String(x.id)))) {
      console.log(`Brief ${b.id}: ${b.name}`);
      const res = { brief: b.id, name: b.name, shots: [] };
      results.push(res);
      for (const [k, [shot, subject]] of b.shots.entries()) {
        const id = `${b.id}.${k + 1}`;
        const dir = path.join(OUT, 'pictures', `brief ${b.id}`);
        // Before: Kea's current prompt (the craft floor on the subject).
        const before = await picture(A.craftVisualPrompt(subject, 'image').prompt, b.aspect, path.join(dir, `${id} before.png`), 'ai', k + 1);
        // After: two art-directed options, the pairwise pick, then one more with the note when the winner isn't ready.
        const promptOf = (v) => A.artDirectedPrompt(subject, { shot, mood: b.mood, variant: v });
        const opts = [{ prompt: promptOf(0), file: await picture(promptOf(0), b.aspect, path.join(dir, `${id} after option 1.png`), 'crafted', 10 + k) }, { prompt: promptOf(1), file: await picture(promptOf(1), b.aspect, path.join(dir, `${id} after option 2.png`), 'crafted', 20 + k) }];
        const r1 = await judgePair('still', `${id} options`, `${b.brief} This shot: ${subject}.`, b.platform, [small(opts[0].file)], [small(opts[1].file)], fakeFor('A'));
        let win = r1.pick === 'B' ? opts[1] : opts[0];
        const loop = { options: 2, round1: r1.pick, consistency: r1.combined.consistency, note: r1.combined.direction, ready: r1.combined.winnerReady };
        if (!r1.combined.winnerReady && r1.combined.direction) {
          const p3 = A.withDirection(win.prompt, [r1.combined.direction]);
          const third = { prompt: p3, file: await picture(p3, b.aspect, path.join(dir, `${id} after option 3.png`), 'crafted', 30 + k) };
          const r2 = await judgePair('still', `${id} retry`, `${b.brief} This shot: ${subject}.`, b.platform, [small(win.file)], [small(third.file)], fakeFor('B'));
          if (r2.pick === 'B') win = third;
          Object.assign(loop, { options: 3, round2: r2.pick });
        }
        // Before against after, blind and both ways round.
        const ba = await judgePair('still', `${id} before-after`, `${b.brief} This shot: ${subject}.`, b.platform, [small(before)], [small(win.file)], fakeFor('B', true));
        res.shots.push({ id, shot, subject, before, after: win.file, afterPrompt: win.prompt, loop, beforeAfter: ba.pick, consistency: ba.combined.consistency });
        pairs.push({ id: `S${id}`, kind: 'still', brief: b.brief, description: `${shot} shot: ${subject}`, before, after: win.file, judge: ba });
        console.log(`  ${id} ${shot}: after-loop ${loop.options} options; before vs after → ${ba.pick === 'B' ? 'AFTER' : ba.pick === 'A' ? 'before' : ba.pick}`);
      }
      // Typography over the hero: the machine look on the before picture against the directed setting on the after.
      const hero = res.shots[0];
      const tdir = path.join(OUT, 'type');
      const tb = path.join(tdir, `${b.id} before type.jpg`);
      const ta = path.join(tdir, `${b.id} after type.jpg`);
      const tIso = path.join(tdir, `${b.id} after plate.jpg`);
      runTools([{ op: 'type', in: hero.before, out: tb, treatment: 'plate', headline: b.headline, sub: b.sub, max: 1024 }, { op: 'type', in: hero.after, out: ta, treatment: 'directed', headline: b.headline, sub: b.sub, max: 1024 }, { op: 'type', in: hero.after, out: tIso, treatment: 'plate', headline: b.headline, sub: b.sub, max: 1024 }]);
      const tIsoR = await judgePair('type', `${b.id} type plate-directed`, `${b.brief} Headline: “${b.headline}”.`, b.platform, [small(tIso)], [small(ta)], fakeFor('B'));
      const tR = await judgePair('type', `${b.id} type before-after`, `${b.brief} Headline: “${b.headline}”.`, b.platform, [small(tb)], [small(ta)], fakeFor('B'));
      res.type = { isolated: tIsoR.pick, beforeAfter: tR.pick };
      pairs.push({ id: `T${b.id}`, kind: 'type', brief: b.brief, description: `Typography over the hero picture: “${b.headline}”`, before: tb, after: ta, judge: tR });
      // A short video: the three pictures with a slow push, type in, recorded; frames for the judge.
      const vdir = path.join(OUT, 'video');
      const [W, H] = b.aspect === '9:16' ? [540, 960] : [720, 720];
      const times = [0.3, 0.9, 1.6, 2.4, 4.5, 7.5];
      const vb = runTools([{ op: 'video', ins: res.shots.map((s) => s.before), out: path.join(vdir, `${b.id} before.webm`), w: W, h: H, fps: 24, seconds: 3, treatment: 'plate', headline: b.headline, sub: b.sub, frameTimes: times, max: 640 }])[0];
      const va = runTools([{ op: 'video', ins: res.shots.map((s) => s.after), out: path.join(vdir, `${b.id} after.webm`), w: W, h: H, fps: 24, seconds: 3, treatment: 'directed', headline: b.headline, sub: b.sub, frameTimes: times, max: 640 }])[0];
      const vR = await judgePair('video', `${b.id} video before-after`, `${b.brief} Headline: “${b.headline}”; end line: “${b.sub}”.`, b.platform, vb.files, va.files, fakeFor('B'));
      res.video = { beforeAfter: vR.pick, before: vb.out, after: va.out };
      pairs.push({ id: `V${b.id}`, kind: 'video', brief: b.brief, description: `A 9-second cut of the three pictures with a slow push and the type: “${b.headline}”`, before: vb.out, after: va.out, frames: { before: vb.files, after: va.files }, judge: vR });
    }
  } catch (e) {
    if (e instanceof StopError) {
      stopped = e.message;
      console.log(`STOPPED: ${stopped}`);
    } else throw e;
  } finally {
    report(results, pairs, stopped, realJudge);
  }
}

/** The calibration set (blind: before and after on random sides), the rating page, the judge's verdicts, the report. */
function report(results, pairs, stopped, realJudge) {
  const cal = path.join(OUT, 'calibration');
  fs.mkdirSync(path.join(cal, 'pairs'), { recursive: true });
  const index = { created: new Date().toISOString(), what: 'Pairs to rate: for each, which would you take to the client (A, B or the same), and optionally which is better on each criterion. The page saves ratings.json.', criteria: A.CHECKLIST.map((c) => ({ id: c.id, label: c.label, look: c.look })), pairs: [] };
  const key = {};
  const judged = [];
  let seed = 7;
  const coin = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) < 0.5;
  for (const p of pairs) {
    const flip = coin();
    const [a, b] = flip ? [p.after, p.before] : [p.before, p.after];
    const copy = (src, side) => {
      const ext = path.extname(src);
      const to = path.join(cal, 'pairs', `${p.id} ${side}${ext}`);
      fs.copyFileSync(src, to);
      return path.relative(cal, to).replace(/\\/g, '/');
    };
    const frames = p.frames ? { a: (flip ? p.frames.after : p.frames.before).map((f, k) => copyAs(f, path.join(cal, 'pairs', `${p.id} A frame ${k + 1}.jpg`), cal)), b: (flip ? p.frames.before : p.frames.after).map((f, k) => copyAs(f, path.join(cal, 'pairs', `${p.id} B frame ${k + 1}.jpg`), cal)) } : null;
    index.pairs.push({ id: p.id, kind: p.kind, brief: p.brief, description: p.description, a: { path: copy(a, 'A') }, b: { path: copy(b, 'B') }, ...(frames ? { frames } : {}) });
    key[p.id] = { after: flip ? 'A' : 'B', judgedOn: realJudge ? 'plan' : 'stand-in' };
    // The judge compared before (A) with after (B); in the page's labels:
    judged.push({ id: p.id, combined: flip ? swapCombined(p.judge.combined) : p.judge.combined });
  }
  fs.writeFileSync(path.join(cal, 'index.json'), JSON.stringify(index, null, 1));
  fs.writeFileSync(path.join(cal, 'answer-key.json'), JSON.stringify(key, null, 1));
  fs.writeFileSync(path.join(cal, 'judged.json'), JSON.stringify(judged, null, 1));
  fs.writeFileSync(path.join(cal, 'calibration.html'), page(index));
  // Before against after.
  const ba = verdicts.filter((v) => /before-after/.test(v.id));
  const after = ba.filter((v) => v.pick === 'B').length;
  const beforeWins = ba.filter((v) => v.pick === 'A').length;
  const t = usage.reduce((a, r) => ({ input: a.input + r.input, cacheRead: a.cacheRead + r.cacheRead, cacheWrite: a.cacheWrite + r.cacheWrite, output: a.output + r.output, images: a.images + r.images }), { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, images: 0 });
  const L = [`# Art direction: before against after (${STAND_IN ? (SMOKE ? 'stand-in pictures, one real judge comparison' : 'stand-in pictures and judge') : 'real Gemini pictures'})`, '', `Judge: ${realJudge ? `${modelOf(MODEL)} on the owner’s Claude plan, each comparison both ways round` : 'stand-in (no plan usage)'}. Pictures: ${STAND_IN ? 'stand-ins drawn locally' : `${IMAGE_MODEL} through Kea’s Gemini adapter`}.${stopped ? ` **Stopped early: ${stopped}.**` : ''}`, ''];
  L.push(`**Before vs after:** after won ${after} of ${ba.length}, before ${beforeWins}, unsure or even ${ba.length - after - beforeWins}. Mean order-swap consistency ${ba.length ? (ba.reduce((a, v) => a + v.combined.consistency, 0) / ba.length).toFixed(2) : '—'}.`, '');
  L.push('| Pair | Kind | Pick | Margin | Consistency | Tells (before) | Tells (after) |', '|---|---|---|---|---|---|---|');
  for (const v of verdicts) L.push(`| ${v.id} | ${v.kind} | ${v.pick === 'B' ? 'B (after / 2nd)' : v.pick === 'A' ? 'A (before / 1st)' : v.pick} | ${v.margin} | ${v.combined.consistency} | ${v.combined.tells.A.join('; ').slice(0, 120)} | ${v.combined.tells.B.join('; ').slice(0, 120)} |`);
  L.push('', '## The loop per shot', '', '| Shot | Options | Round 1 | Note into the next attempt | Before vs after |', '|---|---|---|---|---|');
  for (const r of results) for (const s of r.shots) L.push(`| ${s.id} ${s.shot} | ${s.loop.options} | ${s.loop.round1}${s.loop.round2 ? ` → ${s.loop.round2}` : ''} | ${String(s.loop.note || '').replace(/\|/g, '/').slice(0, 160)} | ${s.beforeAfter} |`);
  L.push('', '## Usage', '', `Gemini requests: ${geminiRequests} (limit ${MAX_IMAGES}). Judge calls: ${judgeCalls} (limit ${MAX_JUDGE}).`, '', '| Stage | Pair | Input | Cache read | Cache write | Output | Pictures |', '|---|---|---|---|---|---|---|', ...usage.map((u) => `| ${u.stage} | ${u.id} | ${u.input} | ${u.cacheRead} | ${u.cacheWrite} | ${u.output} | ${u.images} |`), `| all | ${usage.length} calls | ${t.input} | ${t.cacheRead} | ${t.cacheWrite} | ${t.output} | ${t.images} |`, '', `Calibration set: ${cal} (${index.pairs.length} pairs; open calibration.html, rate, save ratings.json there, then run \`node scripts/ai-eval/artDirect.mjs --agree "${cal}"\`).`);
  fs.writeFileSync(path.join(OUT, 'report.md'), L.join('\n'));
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ results, verdicts, usage, geminiRequests, judgeCalls, stopped }, null, 1));
  fs.writeFileSync(path.join(OUT, 'usage.json'), JSON.stringify({ calls: usage, total: t, geminiRequests }, null, 1));
  scrubKey();
  console.log(`Report: ${path.join(OUT, 'report.md')}\nCalibration page: ${path.join(cal, 'calibration.html')}`);
}
const copyAs = (src, to, base) => (fs.copyFileSync(src, to), path.relative(base, to).replace(/\\/g, '/'));
/** A combined verdict with A and B swapped (for the page's blind labels). */
function swapCombined(c) {
  const f = (v) => (v === 'A' ? 'B' : v === 'B' ? 'A' : v);
  return { ...c, overall: f(c.overall), criteria: Object.fromEntries(Object.entries(c.criteria).map(([k, x]) => [k, { ...x, verdict: f(x.verdict) }])), tells: { A: c.tells.B, B: c.tells.A } };
}
/** Every file this run wrote, checked for the key; one that has it is removed and the run fails loudly. */
function scrubKey() {
  if (!secrets.length) return;
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  const bad = [];
  for (const f of walk(OUT)) {
    if (!/\.(json|md|html|txt|log)$/i.test(f)) continue;
    const t = fs.readFileSync(f, 'utf8');
    if (secrets.some((s) => s && t.includes(s))) (bad.push(f), fs.rmSync(f, { force: true }));
  }
  if (bad.length) {
    console.error(`A file had the key in it and was removed: ${bad.join(', ')}`);
    process.exitCode = 3;
  } else console.log('Checked: no file this run wrote contains the key.');
}

/** The rating page: one pair at a time, A and B side by side, a pick, optional criteria, a note; saves ratings.json. */
function page(index) {
  const data = JSON.stringify(index).replace(/</g, '\\u003c');
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Kea art direction: rate the pairs</title>
<style>
:root{--bg:#f6f4f0;--card:#fff;--ink:#1d1b18;--dim:#6b665e;--line:#e2ddd4;--accent:#2f6f5e}
*{box-sizing:border-box}body{margin:0;font:15px/1.45 "Segoe UI",system-ui,sans-serif;background:var(--bg);color:var(--ink)}
header{position:sticky;top:0;z-index:2;background:var(--bg);border-bottom:1px solid var(--line);padding:12px 20px;display:flex;gap:16px;align-items:center;flex-wrap:wrap}
header h1{font-size:17px;margin:0;font-weight:600}header .dim{color:var(--dim);font-size:13px}header .grow{flex:1}
button{font:inherit;border:1px solid var(--line);background:var(--card);border-radius:8px;padding:7px 14px;cursor:pointer;color:var(--ink)}
button.on{background:var(--accent);border-color:var(--accent);color:#fff}button.primary{background:var(--ink);color:#fff;border-color:var(--ink)}
main{max-width:1180px;margin:0 auto;padding:18px 20px 60px}
.pair{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px;margin-bottom:18px}
.pair h2{font-size:15px;margin:0 0 4px}.pair .brief{color:var(--dim);font-size:13px;margin-bottom:12px}
.sides{display:grid;grid-template-columns:1fr 1fr;gap:14px}.side{display:flex;flex-direction:column;gap:8px;min-width:0}
.side .lab{font-weight:600}.side img,.side video{width:100%;max-height:62vh;object-fit:contain;background:#ece8e1;border-radius:8px}
.strip{display:grid;grid-template-columns:repeat(6,1fr);gap:4px}.strip img{width:100%;border-radius:4px}
.pick{display:flex;gap:8px;margin:12px 0 6px;flex-wrap:wrap;align-items:center}
details{margin-top:6px}details summary{cursor:pointer;color:var(--dim);font-size:13px}
.crit{display:grid;grid-template-columns:minmax(140px,220px) auto;gap:6px 12px;align-items:center;margin-top:8px;font-size:13px}
.crit .opts button{padding:3px 10px;font-size:12.5px}
textarea{width:100%;font:inherit;font-size:13px;border:1px solid var(--line);border-radius:8px;padding:8px;margin-top:8px;min-height:48px}
@media (max-width:820px){.crit{grid-template-columns:1fr}.strip{grid-template-columns:repeat(3,1fr)}.side img,.side video{max-height:48vh}}@media (max-width:560px){.sides{grid-template-columns:1fr}}
</style>
<header><h1>Rate the pairs</h1><span class="dim" id="count"></span><span class="grow"></span><span class="dim">Which would you take to the client? A and B are in a random order.</span><button class="primary" id="save">Save ratings.json</button></header>
<main id="list"></main>
<script>
const INDEX=${data};
const KEY='kea-art-ratings-'+INDEX.created;
const R=JSON.parse(localStorage.getItem(KEY)||'{}');
const SHOW=['composition','light','typography','motion','appeal','tells'];
const keep=()=>{localStorage.setItem(KEY,JSON.stringify(R));count();};
const count=()=>{document.getElementById('count').textContent=Object.values(R).filter(r=>r.pick).length+' of '+INDEX.pairs.length+' rated';};
const media=(p,s)=>/\\.(webm|mp4)$/i.test(s.path)?'<video src="'+s.path+'" controls loop muted playsinline></video>':'<img src="'+s.path+'" alt="">';
const list=document.getElementById('list');
for(const p of INDEX.pairs){
  const r=R[p.id]=R[p.id]||{id:p.id,criteria:{},notes:{}};
  const el=document.createElement('section');el.className='pair';el.dataset.pair=p.id;
  const crit=INDEX.criteria.filter(c=>SHOW.includes(c.id)&&(p.kind!=='still'||!['typography','motion'].includes(c.id))&&(p.kind==='video'||c.id!=='motion'));
  el.innerHTML='<h2>'+p.id+' · '+p.description+'</h2><div class="brief">'+p.brief+'</div><div class="sides">'+['a','b'].map(s=>'<div class="side"><span class="lab">'+s.toUpperCase()+'</span>'+media(p,p[s])+(p.frames?'<div class="strip">'+p.frames[s].map(f=>'<img src="'+f+'" alt="">').join('')+'</div>':'')+'</div>').join('')+'</div>'
   +'<div class="pick"><b>I’d take:</b> '+['A','B','same'].map(v=>'<button data-v="'+v+'">'+(v==='same'?'No difference':v)+'</button>').join('')+'</div>'
   +'<details><summary>Optional: which is better on…</summary><div class="crit">'+crit.map(c=>'<span title="'+c.look.join('; ')+'">'+c.label+'</span><span class="opts" data-c="'+c.id+'">'+['A','B','same'].map(v=>'<button data-v="'+v+'">'+(v==='same'?'same':v)+'</button>').join(' ')+'</span>').join('')+'</div><textarea placeholder="Why (optional): what an art director would say">'+(r.note||'')+'</textarea></details>';
  const mark=()=>{el.querySelectorAll('.pick button').forEach(b=>b.classList.toggle('on',b.dataset.v===r.pick));el.querySelectorAll('.opts').forEach(o=>o.querySelectorAll('button').forEach(b=>b.classList.toggle('on',r.criteria[o.dataset.c]===b.dataset.v)));};
  el.querySelectorAll('.pick button').forEach(b=>b.onclick=()=>{r.pick=b.dataset.v;mark();keep();});
  el.querySelectorAll('.opts').forEach(o=>o.querySelectorAll('button').forEach(b=>b.onclick=()=>{r.criteria[o.dataset.c]=b.dataset.v;mark();keep();}));
  el.querySelector('textarea').oninput=(e)=>{r.note=e.target.value;keep();};
  mark();list.appendChild(el);
}
count();
document.getElementById('save').onclick=()=>{const out={created:INDEX.created,saved:new Date().toISOString(),pairs:Object.values(R).filter(r=>r.pick)};const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(out,null,1)],{type:'application/json'}));a.download='ratings.json';a.click();};
</script></html>`;
}

/** The judge against the owner's ratings: agreement, kappa, per criterion; weights fitted (leave-one-out too). */
async function agree(dir) {
  A = await bundle();
  const judged = JSON.parse(fs.readFileSync(path.join(dir, 'judged.json'), 'utf8'));
  const ratings = JSON.parse(fs.readFileSync(path.join(dir, 'ratings.json'), 'utf8'));
  const owner = (ratings.pairs || []).map((r) => ({ id: r.id, pick: r.pick, criteria: r.criteria || {} }));
  const t = A.tuneWeights(judged, owner);
  const L = ['# The art-director judge against the owner', '', `Pairs rated: ${owner.length} (${t.before.preferences} with a preference).`, '', `- Agreement, as the judge decides now (its overall verdict when both orders agree, else the weighted criteria): **${t.before.pct}%** (${t.before.agree} of ${t.before.preferences}); when it was sure: ${t.before.decisive.pct}% of ${t.before.decisive.n}; kappa ${t.before.kappa}; mean order-swap consistency ${t.before.consistency}.`, `- By the criteria alone, default weights: ${t.beforeCriteria.pct}%. With fitted weights: **${t.after.pct}%**; leave-one-out (fitted without each pair, tested on it): **${t.leaveOneOut}%**.`, '', '| Criterion | Owner rated | Judge agreed | Default weight | Fitted weight |', '|---|---|---|---|---|'];
  for (const c of A.CHECKLIST) {
    const b = t.before.byCriterion[c.id];
    L.push(`| ${c.label} | ${b?.n || 0} | ${b ? `${b.pct}%` : '—'} | ${c.weight} | ${t.weights[c.id]} |`);
  }
  L.push('', '| Pair | Owner | Judge |', '|---|---|---|', ...t.before.picks.map((p) => `| ${p.id} | ${p.owner} | ${p.judge} |`));
  fs.writeFileSync(path.join(dir, 'agreement.md'), L.join('\n'));
  fs.writeFileSync(path.join(dir, 'weights.json'), JSON.stringify({ weights: t.weights, agreement: { now: t.before.pct, fitted: t.after.pct, leaveOneOut: t.leaveOneOut } }, null, 1));
  console.log(`Agreement ${t.before.pct}% now, ${t.after.pct}% with fitted weights (leave-one-out ${t.leaveOneOut}%). ${path.join(dir, 'agreement.md')}`);
}

main().then(
  () => process.exit(process.exitCode || 0),
  (e) => (console.error(e), process.exit(1))
);
