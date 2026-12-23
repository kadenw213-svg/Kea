// Kea 0.150: a real export of a styled edit in every style preset, through Kea's own exporter in real Electron (the
// 16-bit renderer, and the basic one for two presets), from stand-in clips (fakeMedia.cjs) and a stand-in 120 BPM
// song made here. Each file is decoded with mediabunny: it must play, have picture and sound, be as long as the edit,
// and differ from the plain edit where the style shows (its look, finish, punch-ins, transitions, captions) and on
// its end card. No real media, no AI, no money; a throwaway data folder.
//   node --test test/video/export-styles.test.mjs        (KEA_STYLE_OUT=<folder> keeps the videos there)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const exe = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const skip = !fs.existsSync(exe) ? 'Electron isn’t installed here' : process.env.KEA_SKIP_ELECTRON ? 'KEA_SKIP_ELECTRON is set' : false;
const FM = require('../../packs/pipelines/test/fakeMedia.cjs');

/** A 120 BPM song: a kick on every beat (from 0.25 s), a hat on the off-beats, a soft pad. 16-bit stereo WAV. */
function song(seconds = 14, rate = 44100) {
  const n = seconds * rate;
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = Math.sin((2 * Math.PI * 220 * i) / rate) * 0.04 + Math.sin((2 * Math.PI * 277 * i) / rate) * 0.03;
  let seed = 3;
  for (let b = 0.25; b < seconds; b += 0.5) {
    for (let k = 0; k < rate * 0.15 && b * rate + k < n; k++) x[Math.round(b * rate) + k] += Math.sin((2 * Math.PI * (55 + 60 * Math.exp(-k / (rate * 0.02))) * k) / rate) * Math.exp(-k / (rate * 0.05)) * 0.8;
    const h = b + 0.25;
    for (let k = 0; k < rate * 0.03 && h * rate + k < n; k++) x[Math.round(h * rate) + k] += ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * Math.exp(-k / (rate * 0.008)) * 0.3;
  }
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
  for (let i = 0; i < n; i++) {
    const v = Math.max(-32768, Math.min(32767, Math.round(x[i] * 32767)));
    buf.writeInt16LE(v, 44 + i * 4);
    buf.writeInt16LE(v, 46 + i * 4);
  }
  return buf;
}

async function bundle(dir) {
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
  await require('esbuild').build({ entryPoints: [path.join(here, 'fixtures', 'exportHarness.ts')], bundle: true, platform: 'browser', format: 'iife', outfile: out, external: ['fs', 'path', 'electron', 'os', 'child_process'], plugins: [plugin], logLevel: 'error', define: { 'import.meta.env.DEV': 'false', 'import.meta.env': '{}' }, loader: { '.svg': 'text', '.png': 'dataurl', '.woff2': 'dataurl' } });
  return out;
}

function run(bundleFile, cfgFile) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const p = spawn(exe, [path.join(here, 'fixtures', 'exportElectron.cjs'), bundleFile, cfgFile], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    const t = setTimeout(() => (p.kill(), reject(new Error(`Electron didn’t finish in time.\n${out}\n${err.slice(-3000)}`))), 1_500_000);
    p.on('exit', () => {
      clearTimeout(t);
      const rows = out.split(/\r?\n/).filter((l) => l.startsWith('@@ ')).map((l) => JSON.parse(l.slice(3)));
      const bad = rows.find((r) => r.step === 'error');
      if (bad) return reject(new Error(bad.error));
      if (!rows.some((r) => r.step === 'done')) return reject(new Error(`No result.\n${out}\n${err.slice(-3000)}`));
      resolve(rows);
    });
  });
}

test('every style preset exports a real, playable video that shows the style', { skip, timeout: 1_600_000 }, async () => {
  const keep = process.env.KEA_STYLE_OUT;
  const dir = keep || fs.mkdtempSync(path.join(os.tmpdir(), 'kea-style-export-'));
  fs.mkdirSync(dir, { recursive: true });
  try {
    // Four landscape stand-in clips (the tall edit has to fill its frame from them) and the song.
    const clips = ['kitchen', 'pour', 'sip', 'calm'].map((s, i) => {
      const f = path.join(dir, `clip ${i + 1} ${s}.mp4`);
      fs.writeFileSync(f, FM.h264Mp4({ width: 320, height: 180, seconds: 3, fps: 24, seedText: s }));
      return f;
    });
    const music = path.join(dir, 'song 120bpm.wav');
    fs.writeFileSync(music, song());
    const presets = (process.env.KEA_STYLE_PRESETS || 'punchy_ad,ugc,cinematic,product_demo,podcast,explainer,music_video').split(',');
    const cfg = { dir, clips, music, width: 360, height: 640, fps: 15, presets, basic: ['cinematic', 'punchy_ad'] };
    const cfgFile = path.join(dir, 'config.json');
    fs.writeFileSync(cfgFile, JSON.stringify(cfg));
    const rows = await run(await bundle(dir), cfgFile);
    fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify(rows, null, 1));
    const bin = rows.find((r) => r.step === 'bin');
    assert.equal(bin.media.filter((m) => m.kind === 'video').length, 4);
    assert.ok(Math.abs(bin.bpm - 120) < 3, `the song’s tempo found (${bin.bpm})`);
    assert.deepEqual(Object.keys(bin.sfx).sort(), ['hit', 'pop', 'whoosh'], 'stand-in sound effects made and imported');
    const ex = rows.filter((r) => r.step === 'export');
    const plain = ex.find((r) => r.name === 'plain');
    assert.ok(plain.video && plain.audio);
    for (const r of ex) {
      // Decodes, with picture and sound, the edit's length (to a frame or two), H.264.
      assert.ok(r.video, `${r.name}: picture`);
      assert.ok(r.audio, `${r.name}: sound`);
      assert.match(r.codec, /avc/);
      assert.ok(Math.abs(r.duration - r.total) < 0.15, `${r.name}: ${r.duration} s for a ${r.total} s edit`);
      assert.ok(r.packets >= Math.floor(r.total * 15) - 2, `${r.name}: every frame (${r.packets})`);
      if (r.name === 'plain') continue;
      // Shows the style: frames differ from the plain edit where the look / finish / motion / captions apply, and
      // the end card differs from the last shot.
      const moved = r.vsPlain.filter((d) => d > 3).length;
      assert.ok(moved >= 3, `${r.name}: ${moved} of 4 frames differ from the plain edit (${r.vsPlain})`);
      assert.ok(r.card > 3, `${r.name}: the end card shows (${r.card})`);
      assert.ok(r.report.endCard && r.report.endCard.seconds >= 1.5, `${r.name}: an end card`);
      assert.ok(r.total > plain.total, `${r.name}: the card adds to the length`);
    }
    // The two renderers agree closely on the same style (the basic one runs the same finishing shader).
    for (const name of cfg.basic) {
      const a = ex.find((r) => r.name === name);
      const b = ex.find((r) => r.name === `${name}-basic`);
      if (!a) continue;
      assert.ok(Math.abs(a.duration - b.duration) < 0.1);
      for (let i = 0; i < 4; i++) assert.ok(Math.abs(a.vsPlain[i] - b.vsPlain[i]) < 25, `${name}: renderers similar at frame ${i} (${a.vsPlain[i]} vs ${b.vsPlain[i]})`);
    }
    // Some style machinery actually ran.
    const punchy = ex.find((r) => r.name === 'punchy_ad');
    if (punchy) assert.ok(punchy.report.sfx >= 1 && punchy.report.captions >= 2, JSON.stringify(punchy.report));
    const film = ex.find((r) => r.name === 'cinematic');
    if (film) assert.equal(film.report.finish, true, 'grain, vignette and glow layer');
  } finally {
    if (!keep) fs.rmSync(dir, { recursive: true, force: true });
  }
});
