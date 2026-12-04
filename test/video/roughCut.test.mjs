// Rough cut planning (src/editors/video/roughCut.ts): from word timings and a loudness envelope, the cuts for long
// silences and filler words. Every cut must sit in a pause (never inside a word), keep a few frames of handle, land on
// whole frames, and leave a crossfade at each join. Also the timeline step that replaces a clip with its pieces.
//   node --test test/video/roughCut.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
let R;
before(async () => {
  const entry = path.join(os.tmpdir(), `kea-roughcut-entry-${process.pid}.ts`);
  const out = path.join(os.tmpdir(), `kea-roughcut-${process.pid}.cjs`);
  const src = path.resolve(here, '../../src/editors/video').replace(/\\/g, '/');
  fs.writeFileSync(entry, [`export * from '${src}/roughCut';`, `export * from '${src}/pauses';`, `export { newProject } from '${src}/model';`, `export { clipsForMedia, overwrite, textClip } from '${src}/ops';`].join('\n'));
  await require('esbuild').build({ entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
  R = require(out);
  fs.rmSync(out, { force: true });
  fs.rmSync(entry, { force: true });
});

const FILLERS = new Set(['um', 'uh', 'umm', 'uhh', 'er', 'erm', 'ah', 'hmm', 'mm', 'mhm']);
const norm = (w) => w.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, '');
/** Words from [raw, t0, t1] triples, as wordsOf gives them. */
const words = (list) => list.map(([raw, t0, t1]) => ({ w: norm(raw), raw, t0, t1, filler: FILLERS.has(norm(raw)) }));
/** An envelope: loud (-20 dB) where a word is said, quiet (-60 dB) elsewhere, plus any extra loud spans. */
function envFor(ws, duration, extra = []) {
  const n = Math.ceil(duration * R.ENV_RATE);
  const db = new Float32Array(n).fill(-60);
  for (const [a, b] of [...ws.map((w) => [w.t0, w.t1]), ...extra]) for (let f = Math.floor(a * R.ENV_RATE); f < Math.min(n, Math.ceil(b * R.ENV_RATE)); f++) db[f] = -20;
  return R.envFromDb(db);
}

/** No cut edge inside a word, no kept word cut into, and edges on whole frames (the range's own ends aren't cuts). */
function assertClean(plan, ws, fps = 30, origin = 0, range = [-Infinity, Infinity]) {
  for (const c of plan.cuts) {
    for (const e of [c.start, c.end]) {
      if (e === range[0] || e === range[1]) continue;
      for (const w of ws) assert.ok(!(e > w.t0 + 1e-6 && e < w.t1 - 1e-6), `cut edge ${e} is inside "${w.raw}" ${w.t0}–${w.t1}`);
      const k = (e - origin) * fps;
      assert.ok(Math.abs(k - Math.round(k)) < 1e-6 || e === origin, `cut edge ${e} isn't on a frame`);
    }
  }
  const removedWords = new Set();
  for (const w of ws) {
    const inCut = plan.cuts.some((c) => w.t0 >= c.start - 1e-6 && w.t1 <= c.end + 1e-6);
    const touched = plan.cuts.some((c) => c.start < w.t1 - 1e-6 && c.end > w.t0 + 1e-6);
    if (touched) assert.ok(inCut, `"${w.raw}" is partly cut`);
    if (inCut) removedWords.add(w.raw);
  }
  return removedWords;
}

test('a long silence is cut down to the handles, on whole frames, never into a word', () => {
  const ws = words([['Hello', 0.5, 0.9], ['there.', 0.95, 1.3], ['Friends', 2.6, 3.0], ['welcome.', 3.05, 3.5]]);
  const plan = R.planRoughCut(ws, envFor(ws, 4), [0, 4], { silence: 0.5, handle: 0.1, fps: 30 });
  assertClean(plan, ws);
  const mid = plan.cuts.find((c) => c.start > 1 && c.end < 2.7);
  assert.ok(mid, 'the 1.3 s pause between sentences is cut');
  assert.equal(mid.kind, 'silence');
  assert.ok(mid.start - 1.3 >= 0.1 - 1 / 30 && mid.start - 1.3 <= 0.1 + 1 / 30, `handle after "there": ${mid.start - 1.3}`);
  assert.ok(2.6 - mid.end >= 0.1 - 1 / 30 && 2.6 - mid.end <= 0.1 + 1 / 30, `handle before "Friends": ${2.6 - mid.end}`);
  // Leading 0.5 s of quiet goes (no word before it to keep a handle for), as does the trailing 0.5 s.
  assert.equal(plan.cuts[0].start, 0);
  assert.equal(plan.cuts[plan.cuts.length - 1].end, 4);
  assert.equal(plan.silences, 3);
  assert.equal(plan.fillers, 0);
  assert.ok(Math.abs(plan.seconds - plan.cuts.reduce((n, c) => n + c.end - c.start, 0)) < 0.002);
  // Every word is kept, whole.
  for (const w of ws) assert.ok(plan.keep.some(([a, b]) => w.t0 >= a - 1e-6 && w.t1 <= b + 1e-6), `"${w.raw}" kept`);
  assert.equal(plan.fades.length, plan.keep.length - 1);
  assert.ok(plan.fades.every((f) => f > 0 && f <= 0.05));
});

test('pauses shorter than the threshold stay', () => {
  const ws = words([['One', 0, 0.3], ['two', 0.6, 0.9], ['three', 1.2, 1.6]]);
  const plan = R.planRoughCut(ws, envFor(ws, 1.6), [0, 1.6], { silence: 0.5 });
  assert.equal(plan.cuts.length, 0);
  assert.deepEqual(plan.keep, [[0, 1.6]]);
  const loose = R.planRoughCut(ws, envFor(ws, 1.6), [0, 1.6], { silence: 0.25, handle: 0.05 });
  assert.equal(loose.cuts.length, 2, 'a lower threshold cuts the 0.3 s pauses');
  assertClean(loose, ws);
});

test('an "um" between pauses is removed with the pause around it, keeping handles', () => {
  const ws = words([['So', 0.0, 0.3], ['um,', 0.7, 1.0], ['we', 1.4, 1.6], ['start.', 1.65, 2.0]]);
  const plan = R.planRoughCut(ws, envFor(ws, 2), [0, 2], { silence: 0.5, handle: 0.1 });
  const removed = assertClean(plan, ws);
  assert.ok(removed.has('um,'), 'the um is gone');
  assert.ok(!removed.has('So') && !removed.has('we'));
  const c = plan.cuts.find((x) => x.kind === 'filler');
  assert.equal(c.said, 'um');
  assert.ok(c.start >= 0.3 + 0.1 - 1 / 30 - 1e-9 && c.start < 0.7, `cut starts in the pause after "So": ${c.start}`);
  assert.ok(c.end <= 1.4 - 0.1 + 1 / 30 + 1e-9 && c.end > 1.0, `cut ends in the pause before "we": ${c.end}`);
  assert.equal(plan.fillers, 1);
  const kept = R.planRoughCut(ws, envFor(ws, 2), [0, 2], { fillers: false });
  assert.ok(!assertClean(kept, ws).has('um,'), 'fillers: false keeps it');
});

test('"like" goes only when it is filler', () => {
  const ws = words([
    ['I', 0.0, 0.1], ['like', 0.15, 0.4], ['it.', 0.45, 0.7],
    ['It’s,', 1.2, 1.5], ['like,', 1.7, 1.95], ['really', 2.2, 2.5], ['good.', 2.55, 2.9],
    ['Looks', 3.4, 3.7], ['like', 3.75, 3.95], ['rain.', 4.0, 4.3]
  ]);
  const flags = ws.map((_, i) => R.isFiller(ws, i));
  assert.deepEqual(flags, [false, false, false, false, true, false, false, false, false, false]);
  const plan = R.planRoughCut(ws, envFor(ws, 4.3), [0, 4.3], { silence: 0.6 });
  const removed = assertClean(plan, ws);
  assert.deepEqual([...removed], ['like,']);
});

test('a filler with no pause around it stays, and is reported', () => {
  const ws = words([['We', 0, 0.3], ['uh', 0.3, 0.5], ['went', 0.5, 0.8]]);
  const plan = R.planRoughCut(ws, envFor(ws, 0.8), [0, 0.8]);
  assert.equal(plan.cuts.length, 0);
  assert.deepEqual(plan.keptFillers, ['uh']);
});

test('sound with no word on it is never treated as a pause, and a word with no sound is never cut', () => {
  // A breath-sized blip (40 ms) in a long pause joins up; a long unexplained sound (0.5 s) splits the pause.
  const ws = words([['First', 0, 0.4], ['second', 3.0, 3.4]]);
  const env = envFor(ws, 3.4, [[1.0, 1.04], [2.0, 2.5]]);
  const plan = R.planRoughCut(ws, env, [0, 3.4], { silence: 0.4 });
  assertClean(plan, ws);
  for (const c of plan.cuts) assert.ok(c.end <= 2.0 + 1e-6 || c.start >= 2.5 - 1e-6, `cut ${c.start}–${c.end} goes through the unexplained sound`);
  // A word the envelope calls quiet (whispered) is still a word.
  const soft = words([['loud', 0, 0.4], ['whisper', 1.0, 1.5], ['loud', 2.5, 2.9]]);
  const env2 = envFor([soft[0], soft[2]], 2.9);
  const p2 = R.planRoughCut(soft, env2, [0, 2.9], { silence: 0.3 });
  assert.ok(!assertClean(p2, soft).has('whisper'));
});

test('random word timings: no cut ever lands inside a word', () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let run = 0; run < 200; run++) {
    const list = [];
    let t = rnd() * 0.8;
    const pool = ['so', 'um', 'uh', 'like', 'we', 'make', 'great', 'bread,', 'every', 'day.', 'like,', 'you'];
    for (let k = 0; k < 25; k++) {
      const len = 0.08 + rnd() * 0.5;
      list.push([pool[Math.floor(rnd() * pool.length)], t, t + len]);
      t += len + (rnd() < 0.3 ? rnd() * 1.5 : rnd() * 0.15);
    }
    const ws = words(list);
    const dur = t + 0.5;
    const lo = rnd() * 0.5;
    const plan = R.planRoughCut(ws, rnd() < 0.8 ? envFor(ws, dur) : null, [lo, dur], { silence: 0.3 + rnd(), handle: rnd() * 0.15, fps: [24, 25, 30, 60][run % 4], origin: lo });
    assertClean(plan, ws.filter((w) => w.t0 >= lo), [24, 25, 30, 60][run % 4], lo, [lo, dur]);
    // keep + cuts tile the range exactly.
    const all = [...plan.keep.map(([a, b]) => [a, b]), ...plan.cuts.map((c) => [c.start, c.end])].sort((a, b) => a[0] - b[0]);
    let at = lo;
    for (const [a, b] of all) {
      assert.ok(Math.abs(a - at) < 1e-6, `gap or overlap at ${at}`);
      at = b;
    }
    assert.ok(Math.abs(at - dur) < 1e-6);
  }
});

test('emphasis: the loud words, spaced apart', () => {
  const ws = words([['This', 0, 0.3], ['is', 0.35, 0.5], ['AMAZING!', 0.6, 1.2], ['and', 1.3, 1.5], ['so', 1.6, 1.8], ['good', 4.0, 4.4], ['for', 4.5, 4.7], ['you.', 4.8, 5.1]]);
  const n = Math.ceil(5.2 * R.ENV_RATE);
  const db = new Float32Array(n).fill(-60);
  for (const w of ws) for (let f = Math.floor(w.t0 * 100); f < Math.ceil(w.t1 * 100); f++) db[f] = w.raw === 'good' ? -10 : -22;
  const env = R.envFromDb(db);
  assert.deepEqual(R.emphasisTimes(ws, env), [0.6, 4.0]);
});

test('on the timeline: a clip becomes linked pieces with sound crossfades, and later clips move up', () => {
  const p = R.newProject(1920, 1080, 30);
  const m = { id: 'm1', path: 'C:/x.mp4', name: 'x.mp4', kind: 'video', duration: 4, width: 1920, height: 1080, fps: 30, hasAudio: true, hasVideo: true };
  p.media.push(m);
  const clips = R.clipsForMedia(p, m, 0, {});
  R.overwrite(p, clips);
  const after = R.textClip(p, 4.5, 1, { text: 'End' });
  R.overwrite(p, [after]);
  p.markers.push({ id: 'k', t: 4.5, name: '', color: '#fff' });
  const ws = words([['Hello', 0.5, 0.9], ['um,', 1.5, 1.8], ['there.', 2.6, 3.0]]);
  const env = envFor(ws, 4);
  const res = R.applyRoughCut(p, (media, range, fps) => R.planRoughCut(ws, env, range, { fps, origin: range[0] }));
  assert.equal(res.clipsCut, 1);
  assert.equal(res.fillers, 1);
  const video = p.clips.filter((c) => c.mediaId === 'm1' && p.tracks.find((t) => t.id === c.trackId).kind === 'video').sort((a, b) => a.start - b.start);
  const audio = p.clips.filter((c) => c.mediaId === 'm1' && p.tracks.find((t) => t.id === c.trackId).kind === 'audio').sort((a, b) => a.start - b.start);
  assert.equal(video.length, res.pieces);
  assert.equal(audio.length, res.pieces);
  assert.equal(res.pieces, 2, 'Hello | there');
  for (let k = 0; k < video.length; k++) {
    assert.equal(video[k].linkId, audio[k].linkId, 'each piece keeps picture and sound linked');
    assert.notEqual(video[k].linkId, video[(k + 1) % video.length].linkId);
    assert.equal(video[k].start, audio[k].start);
    if (k) assert.ok(Math.abs(video[k].start - (video[k - 1].start + video[k - 1].out - video[k - 1].in)) < 1e-9, 'pieces touch');
    if (k) assert.equal(audio[k].trIn?.type, 'dissolve', 'sound crossfades at the cut');
    assert.equal(video[k].trIn, undefined, 'picture is a straight cut');
  }
  const end = video[video.length - 1].start + video[video.length - 1].out - video[video.length - 1].in;
  assert.ok(Math.abs(end - (4 - res.seconds)) < 1e-6, `timeline shortened by the seconds removed (${res.seconds})`);
  assert.ok(Math.abs(after.start - (4.5 - res.seconds)) < 1e-6, 'the title after it moved up');
  assert.ok(Math.abs(p.markers[0].t - (4.5 - res.seconds)) < 1e-6, 'markers too');
  assert.equal(res.removed.find((r) => r.kind === 'filler').said, 'um');
});
