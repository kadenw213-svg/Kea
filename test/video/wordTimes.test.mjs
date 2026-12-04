// Word times from a real index (src/editors/video/scriptAlign.ts wordsOf), and the rough cut planned from them.
// The fixture is the index Kea built in the app (2026-12-04) for a Windows text-to-speech clip with long pauses, an
// "um" and a filler "like": "Hi everyone, welcome back to the bakery. … Um, … today I want to show you our new
// sourdough bread. … It is, like, really good. … Come and try it this week!" The word-timing Whisper model runs words
// on through the pauses after them ("bakery." 4.62–6.70 s; it ends at 4.04), which used to slide the alignment one
// phrase off: "bakery." covered the 2.6 s pause and the "um", so rough_cut kept both (reproduced in the app).
// Where the speech really is (ffmpeg silencedetect at -40 dB on the same audio): 1.33–2.11, 2.55–3.93, 6.63–6.84 (um),
// 7.98–10.50, 12.91–13.33, 13.79–14.10 (like), 14.54–15.18, 18.10–19.40.
//   node --test test/video/wordTimes.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
let M;
const idx = JSON.parse(fs.readFileSync(path.join(here, 'fixtures', 'tts-bakery-index.json'), 'utf8'));
before(async () => {
  const entry = path.join(os.tmpdir(), `kea-wordtimes-entry-${process.pid}.ts`);
  const out = path.join(os.tmpdir(), `kea-wordtimes-${process.pid}.cjs`);
  const src = path.resolve(here, '../../src/editors/video').replace(/\\/g, '/');
  fs.writeFileSync(entry, [`export { wordsOf, envOf } from '${src}/scriptAlign';`, `export * from '${src}/roughCut';`].join('\n'));
  // The decoder, the speech worker and the Electron bridge aren't needed for word times.
  const stub = {
    name: 'stub',
    setup(b) {
      b.onResolve({ filter: /^(mediabunny|\.\/media|\.\.\/\.\.\/lib\/(api|transcribe))$/ }, (a) => ({ path: a.path, namespace: 'stub' }));
      b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'module.exports = {};', loader: 'js' }));
    }
  };
  await require('esbuild').build({ entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs', outfile: out, plugins: [stub], logLevel: 'silent' });
  M = require(out);
  fs.rmSync(out, { force: true });
  fs.rmSync(entry, { force: true });
});

// Speech by ffmpeg, widened by 0.15 s for the envelope's own threshold.
const SPEECH = [[1.33, 2.11], [2.55, 3.93], [6.63, 6.84], [7.98, 10.5], [12.91, 13.33], [13.79, 14.1], [14.54, 15.18], [18.1, 19.4]];
const inSpeech = (t) => SPEECH.some(([a, b]) => t > a - 0.15 && t < b + 0.15);
const word = (ws, raw) => ws.find((w) => w.raw === raw);

test('every word lands on the speech that is really there, the um and the like included', () => {
  const ws = M.wordsOf(idx);
  assert.equal(ws.length, 29);
  for (const w of ws) assert.ok(inSpeech((w.t0 + w.t1) / 2), `"${w.raw}" ${w.t0.toFixed(2)}–${w.t1.toFixed(2)} isn't on speech`);
  const near = (w, a, b) => assert.ok(w.t0 >= a - 0.2 && w.t1 <= b + 0.2, `"${w.raw}" ${w.t0.toFixed(2)}–${w.t1.toFixed(2)}, expected within ${a}–${b}`);
  near(word(ws, 'bakery.'), 2.55, 3.93);
  near(word(ws, 'Um,'), 6.63, 6.84);
  near(word(ws, 'today'), 7.98, 10.5);
  near(word(ws, 'like,'), 13.79, 14.1);
  near(word(ws, 'really'), 14.54, 15.18);
});

test('the rough cut of the real clip: 4 long pauses and both fillers out, every cut edge in a pause', () => {
  const ws = M.wordsOf(idx);
  const plan = M.planRoughCut(ws, M.envOf(idx), [0, idx.duration], { fps: 30, handle: 0.1, origin: 0 });
  assert.equal(plan.fillers, 2);
  assert.deepEqual(plan.cuts.filter((c) => c.kind === 'filler').map((c) => c.said), ['Um', 'like']);
  assert.equal(plan.keptFillers.length, 0);
  for (const c of plan.cuts)
    for (const e of [c.start, c.end]) {
      if (e === 0 || e === idx.duration) continue;
      assert.ok(!SPEECH.some(([a, b]) => e > a && e < b), `cut edge ${e.toFixed(3)} is in speech`);
      for (const w of ws) assert.ok(!(e > w.t0 + 1e-6 && e < w.t1 - 1e-6), `cut edge ${e} is inside "${w.raw}"`);
    }
  // Every word but the fillers is kept whole.
  for (const w of ws.filter((x) => !['Um,', 'like,'].includes(x.raw))) assert.ok(plan.keep.some(([a, b]) => w.t0 >= a - 1e-6 && w.t1 <= b + 1e-6), `"${w.raw}" kept`);
  assert.ok(plan.seconds > 11 && plan.seconds < 13, `seconds saved ${plan.seconds}`);
});
