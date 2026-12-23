// Kea 0.151: real exports of free-format cuts, measured against the quality floor (test/video/fixtures/freeHarness.ts).
// Shared by test/video/export-free.test.mjs (fixed storyboards) and scripts/ai-eval/freeFormat.mjs (storyboards the AI
// wrote from guidelines). From a storyboard it makes stand-in media (clips, a speech-like voice per line that starts
// and stops mid-sound on purpose, a song at the storyboard's tempo), builds the director's cut plan (directorCore
// cutPlan, the storyboard's own style), and runs Kea's real editor and exporter in Electron.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { bundleWith, src } from '../../packs/pipelines/test/stubBundle.mjs';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
export const electronExe = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const FM = require('../../packs/pipelines/test/fakeMedia.cjs');

let D = null;
export async function director() {
  return (D ||= await bundleWith(`export * from '${src('packs/pipelines/lib/directorCore.ts')}';`));
}

function wav(ch, rate) {
  const n = ch[0].length;
  const buf = Buffer.alloc(44 + n * 4);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n * 4, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++)
    for (let k = 0; k < 2; k++) buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(ch[k][i] * 32767))), 44 + i * 4 + k * 2);
  return buf;
}
/** A speech-like stand-in: a voiced buzz with syllables, pauses at commas and full stops, starting and stopping mid-sound. */
export function speech(text, seconds, seed = 1, rate = 48000) {
  const n = Math.round(seconds * rate);
  const x = new Float32Array(n);
  let s = seed * 7919 + 13;
  const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const words = text.split(/\s+/).filter(Boolean);
  const per = seconds / Math.max(1, words.length);
  let t = 0;
  let ph = 0;
  const env = new Float32Array(n);
  for (const w of words) {
    const syl = Math.max(1, Math.round(w.replace(/[^a-z]/gi, '').length / 3));
    const len = per * (/[,.!?]$/.test(w) ? 0.75 : 1);
    for (let k = 0; k < syl; k++) {
      const a = Math.round((t + (k * len) / syl) * rate);
      const b = Math.round((t + ((k + 1) * len) / syl) * rate);
      for (let i = a; i < Math.min(n, b); i++) env[i] = 0.25 + 0.75 * Math.sin((Math.PI * (i - a)) / Math.max(1, b - a)) ** 0.6;
    }
    t += per;
  }
  // (Sound from the first sample to the last: the worst case for clicks at the edits.)
  env[0] = Math.max(env[0], 0.8);
  for (let i = 0; i < n; i++) {
    const f0 = 135 + 25 * Math.sin(i / rate * 2.1) + 6 * r();
    ph += (2 * Math.PI * f0) / rate;
    const v = Math.sin(ph) * 0.5 + Math.sin(2 * ph) * 0.3 + Math.sin(3 * ph) * 0.18 + Math.sin(5 * ph) * 0.08;
    x[i] = v * 0.32 * Math.max(env[i], i < 50 || i > n - 50 ? 0.8 : 0);
  }
  return wav([x, x], rate);
}
/** A stand-in song at a tempo: a sustained pad (chords changing every bar), a soft kick on every beat, a hat between. */
export function song(seconds, bpm = 100, rate = 48000) {
  const n = Math.round(seconds * rate);
  const L = new Float32Array(n);
  const beat = 60 / bpm;
  const chords = [[220, 277.2, 329.6], [196, 246.9, 293.7], [174.6, 220, 261.6], [196, 246.9, 329.6]];
  let seed = 5;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const c = chords[Math.floor(t / (beat * 4)) % chords.length];
    L[i] = c.reduce((a, f) => a + Math.sin(2 * Math.PI * f * t) * 0.06, 0);
  }
  for (let b = 0; b < seconds; b += beat) {
    const a = Math.round(b * rate);
    for (let k = 0; k < rate * 0.18 && a + k < n; k++) L[a + k] += Math.sin((2 * Math.PI * (50 + 70 * Math.exp(-k / (rate * 0.02))) * k) / rate) * Math.exp(-k / (rate * 0.06)) * 0.45;
    const h = Math.round((b + beat / 2) * rate);
    for (let k = 0; k < rate * 0.03 && h + k < n; k++) L[h + k] += ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * Math.exp(-k / (rate * 0.008)) * 0.15;
  }
  return wav([L, L], rate);
}

const FRAME = { '9:16': [1080, 1920], '16:9': [1920, 1080], '1:1': [1080, 1080], '4:5': [1080, 1350] };
const EXPORT = { '9:16': [540, 960], '16:9': [960, 540], '1:1': [720, 720], '4:5': [720, 900] };
const ALT = { '9:16': '1:1', '16:9': '9:16', '1:1': '9:16', '4:5': '9:16' };

/**
 * A harness case from a storyboard: stand-in files in `dir`, the director's cut plan in the storyboard's own style
 * (free unless a preset was picked), captions cut from the lines at the style's words a caption.
 */
export async function caseFrom(name, sb, dir, o = {}) {
  const Dc = await director();
  fs.mkdirSync(dir, { recursive: true });
  const st = Dc.storyStyle(sb, o.overrides || {});
  const files = [];
  const shots = sb.shots.map((s) => {
    const f = path.join(dir, `${name} shot ${s.n}.mp4`);
    const secs = Math.max(1.6, s.seconds + 0.8);
    if (!fs.existsSync(f)) fs.writeFileSync(f, FM.h264Mp4({ width: 320, height: 180, seconds: secs, fps: 24, seedText: `${name} ${s.n} ${s.visual}` }));
    files.push({ id: `clip${s.n}`, path: f });
    return { n: s.n, parts: [{ id: `clip${s.n}`, seconds: secs }], transition: s.transition, planned: s.seconds, ...(s.onscreen ? { onscreen: s.onscreen } : {}), ...(s.line ? { line: s.line.text } : {}) };
  });
  const voices = {};
  for (const s of sb.shots.filter((x) => x.line)) {
    const secs = Math.max(0.8, Dc.readAloudSeconds(s.line.text));
    const f = path.join(dir, `${name} line ${s.n}.wav`);
    fs.writeFileSync(f, speech(s.line.text, secs, s.n));
    files.push({ id: `vo${s.n}`, path: f });
    voices[s.n] = { id: `vo${s.n}`, seconds: secs };
  }
  const bpm = sb.edit?.bpm || Dc.bpmIn(sb.music?.prompt || '') || (st.preset.music.bpm[0] ? (st.preset.music.bpm[0] + st.preset.music.bpm[1]) / 2 : 96);
  const total = sb.shots.reduce((a, s) => a + s.seconds, 0) + 6;
  let music = null;
  if (o.music !== false && st.preset.music.energy !== 'none') {
    const f = path.join(dir, `${name} music.wav`);
    fs.writeFileSync(f, song(total + 8, bpm));
    files.push({ id: 'music', path: f });
    music = { id: 'music', seconds: total + 8 };
  }
  const input = { aspect: sb.aspect, shots, voices, music, mix: Dc.mixOf('social'), fadeOut: 0.6, style: st.id, overrides: st.overrides, endCard: sb.endCard || null, leadTrim: 0.4, seed: 1, bpm, ...(sb.platforms?.length ? { platforms: sb.platforms } : {}) };
  const cut = Dc.cutPlan(input);
  // Captions: each line's words spread over its voice, at the style's words a caption.
  const words = st.preset.captions.maxWords || 5;
  const cues = [];
  for (const s of sb.shots.filter((x) => x.line)) {
    const at = cut.voiceAt[s.n];
    if (at === undefined) continue;
    const ws = s.line.text.split(/\s+/).filter(Boolean);
    const per = voices[s.n].seconds / ws.length;
    for (let i = 0; i < ws.length; i += words) cues.push({ start: Math.round((at + i * per) * 1000) / 1000, end: Math.round((at + Math.min(ws.length, i + words) * per) * 1000) / 1000, text: ws.slice(i, i + words).join(' ') });
  }
  const [W, H] = FRAME[sb.aspect] || FRAME['9:16'];
  const [ew, eh] = EXPORT[sb.aspect] || EXPORT['9:16'];
  const alt = FRAME[ALT[sb.aspect] || '1:1'];
  const cap = st.preset.captions;
  return {
    name,
    files,
    plan: cut.plan,
    cues,
    captions: cap.look === 'none' ? null : { look: cap.look, maxWords: cap.maxWords, accent: cap.accent, size: cap.size, y: cap.y, outline: cap.outline, upper: cap.upper, text: st.preset.text },
    platforms: sb.platforms || [],
    alt: { width: alt[0], height: alt[1] },
    export: { width: ew, height: eh, fps: 24 },
    lufs: -14,
    style: { id: st.id, read: st.read, text: st.preset.text, pace: st.preset.shot, transitions: st.preset.transitions.allowed, captions: cap.look, push: st.preset.push, look: st.preset.look },
    frame: [W, H]
  };
}

async function bundleHarness(dir) {
  const out = path.join(dir, 'harness.js');
  const plugin = {
    name: 'vite-bits',
    setup(b) {
      b.onResolve({ filter: /\?(url|worker|worker&url)$/ }, (a) => ({ path: a.path, namespace: 'url-stub' }));
      b.onLoad({ filter: /.*/, namespace: 'url-stub' }, () => ({ contents: 'export default "";', loader: 'js' }));
      b.onResolve({ filter: /\?raw$/ }, (a) => ({ path: path.resolve(a.resolveDir, a.path.replace(/\?raw$/, '')), namespace: 'raw-stub' }));
      b.onLoad({ filter: /.*/, namespace: 'raw-stub' }, (a) => ({ contents: `export default ${JSON.stringify(fs.existsSync(a.path) ? fs.readFileSync(a.path, 'utf8') : '')};`, loader: 'js' }));
    }
  };
  await require('esbuild').build({ entryPoints: [path.join(here, 'fixtures', 'freeHarness.ts')], bundle: true, platform: 'browser', format: 'iife', outfile: out, external: ['fs', 'path', 'electron', 'os', 'child_process'], plugins: [plugin], logLevel: 'error', define: { 'import.meta.env.DEV': 'false', 'import.meta.env': '{}' }, loader: { '.svg': 'text', '.png': 'dataurl', '.woff2': 'dataurl' } });
  return out;
}

/** Build, export and measure the cases in Kea's real editor (Electron). Resolves one result row per case. */
export async function runCases(dir, cases, o = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const cfgFile = path.join(dir, 'config.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ dir, cases }));
  const bundle = await bundleHarness(dir);
  return new Promise((resolve, reject) => {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const p = spawn(electronExe, [path.join(here, 'fixtures', 'exportElectron.cjs'), bundle, cfgFile], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => {
      out += d;
      if (o.onLine) for (const l of String(d).split(/\r?\n/)) if (l.startsWith('@@ ')) o.onLine(JSON.parse(l.slice(3)));
    });
    p.stderr.on('data', (d) => (err += d));
    const t = setTimeout(() => (p.kill(), reject(new Error(`Electron didn’t finish in time.\n${err.slice(-3000)}`))), o.timeout || 1_500_000);
    p.on('exit', () => {
      clearTimeout(t);
      const rows = out.split(/\r?\n/).filter((l) => l.startsWith('@@ ')).map((l) => JSON.parse(l.slice(3)));
      const bad = rows.find((r) => r.step === 'error');
      if (bad) return reject(new Error(bad.error));
      if (!rows.some((r) => r.step === 'done')) return reject(new Error(`No result.\n${out.slice(-2000)}\n${err.slice(-3000)}`));
      resolve(rows.filter((r) => r.step === 'case'));
    });
  });
}

/** The floor's checks on a case's result: [name, ok, detail]. */
export function floorChecks(r) {
  const m = r.music;
  const q = r.quality || {};
  const a = r.audio || {};
  const rows = [
    ['overlays clear of the platforms’ UI', q.ui_overlaps === 0, `${q.ui_overlaps} under the UI (${(r.platforms || []).join(', ')})`],
    ['no pop-ins', q.pop_ins === 0, `${q.pop_ins}`],
    ['nothing within 0.3 s of a hard cut', q.on_cut === 0, `${q.on_cut}`],
    ['staggered entrances', q.unstaggered === 0, `${q.unstaggered}`],
    ['animation lengths sensible', q.anim_too_fast_or_slow === 0, `${q.anim_too_fast_or_slow}`],
    ['type: at most two typefaces, no design problems', q.typefaces <= 2 && q.design_problems === 0, `${q.typefaces} typefaces, ${q.design_problems} problems`],
    ['clean transitions', q.transition_problems === 0, `${q.transition_problems}`],
    ['no clicks at audio edits', a.clicks === 0, `${a.clicks} of ${a.edits}`],
    ['no abrupt starts or stops at edits (fades of 5 ms or more)', a.abrupt === 0, `${a.abrupt} abrupt; shortest ramp ${a.minRampMs} ms`],
    ['loudness within ±1 LU', a.lufs !== null && Math.abs(a.lufs - a.target) <= 1, `${a.lufs} LUFS (target ${a.target})`],
    ['true peak ≤ −0.5 dBTP', a.truePeak !== null && a.truePeak <= -0.5, `${a.truePeak} dBTP`]
  ];
  if (m) {
    rows.push(['music fades in (not on)', m.startDb < m.openDb - 15, `start ${m.startDb} dB vs ${m.openDb} dB open, over ${m.fadeIn} s`]);
    rows.push(['music ends faded (not chopped)', m.endDb < m.openDb - 25, `end ${m.endDb} dB, over ${m.fadeOut} s`]);
    if (m.duckDb !== null) rows.push(['music ducked ≥ 10 dB under the voice', m.duckDb >= 10, `${m.duckDb} dB`]);
    rows.push(['music envelope smooth (≤ 6.5 dB per 50 ms)', m.maxSlope50ms.db <= 6.5, `${m.maxSlope50ms.db} dB at ${m.maxSlope50ms.at} s`]);
  }
  if (r.alt) rows.push([`second shape ${r.alt.width}×${r.alt.height} clear of its UI`, r.alt.quality.ui_overlaps === 0, `${r.alt.overlapsBeforeFix} before the floor, ${r.alt.quality.ui_overlaps} after (${r.alt.platforms.join(', ')})`]);
  return rows;
}
