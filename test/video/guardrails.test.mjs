// Kea 0.151: the quality floor every video keeps whatever its format (owner, 2026-12-10: "no matter what inputs i do, we
// hit certain quality thresholds"). Each guardrail is measured here in plain Node, on real project timelines and on
// rendered samples through the mixer's own gain function:
// - platform UI: each platform's zones per frame shape; overlays under them found and moved clear, for every shape;
// - design: the type scale, contrast, wrapping, no hard boxes; the end card and supers from the design system;
// - introductions: nothing pops in or out, nothing lands within 0.3 s of a hard cut unless motivated, staggered;
// - audio: clicks and abrupt level steps at edit points (with and without the mixer's edge fades), music in and out
//   over musical lengths, a smooth duck at least 10 dB deep, LUFS and true peak;
// - transitions: lengths, stacking, cheap kinds, one family;
// - scripts: AI tells flagged and fixed, read-aloud timing; picture and music prompts; guidelines read into an edit.
//   node --test test/video/guardrails.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
let V;
before(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-guard-'));
  const entry = path.join(dir, 'entry.ts');
  const out = path.join(dir, 'out.cjs');
  const src = path.resolve(here, '../../src/editors/video').replace(/\\/g, '/');
  fs.writeFileSync(
    entry,
    [
      `export * from '${src}/guardrails';`,
      `export * from '${src}/craft';`,
      `export * from '${src}/proEdit';`,
      `export * from '${src}/stylePresets';`,
      `export * from '${src}/restyle';`,
      `export * from '${src}/model';`,
      `export * from '${src}/ops';`,
      `export { clipGainAt } from '${src}/audio';`,
      `export { measureLoudness } from '${src}/loudness';`,
      `export { synthRoomTone } from '${src}/sfxSynth';`
    ].join('\n')
  );
  // The decoders, the media index, jobs and the Electron bridge aren't needed (the mixer's gain function is real).
  const stub = {
    name: 'stub',
    setup(b) {
      b.onResolve({ filter: /^(mediabunny)$|(\/|^)(media|mediaIndex|segmentMask|lut|audioFx|reframe|scopes|exporter|timelineXml|scriptAlign|roughCut)$|lib\/(api|jobs|faces|transcribe|settings)$/ }, (a) => ({ path: a.path, namespace: 'stub' }));
      const names = ['getIndex', 'buildIndex', 'decodeRange', 'mixdown', 'measureBuffer', 'buildMasks', 'loadLut', 'getLut', 'reduceNoise', 'sizeFor', 'trackFaces', 'applyReframe', 'alignScript', 'alignmentSummary', 'roughCut', 'takeSegments', 'setAlignment', 'getAlignment', 'wordsOf', 'envOf', 'planRoughCut', 'applyRoughCut', 'emphasisTimes', 'startJob', 'measurePicture', 'renderStill', 'timelineXml', 'setting', 'detectFaces', 'audioTrackOf', 'buildChain', 'hasFx', 'AudioBufferSink'];
      b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: `const f = () => undefined; module.exports = { ${names.map((n) => `${n}: f`).join(', ')}, mediaKey: (m) => m.path || 'mem:' + m.id, AUDIO_PRESETS: [], REFRAME_ASPECTS: [], api: {} };`, loader: 'js' }));
    }
  };
  await require('esbuild').build({ entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs', outfile: out, plugins: [stub], logLevel: 'silent' });
  V = require(out);
  fs.rmSync(dir, { recursive: true, force: true });
});

const media = (id, kind, o = {}) => ({ id, path: `C:/m/${id}`, name: id, kind, duration: kind === 'image' ? 0 : 5, width: kind === 'audio' ? 0 : 1920, height: kind === 'audio' ? 0 : 1080, fps: 30, hasAudio: kind === 'audio', hasVideo: kind !== 'audio', ...o });
function project(w = 1080, h = 1920) {
  const p = V.newProject(w, h, 30);
  p.media = [media('v1', 'video'), media('v2', 'video'), media('v3', 'video'), media('v4', 'video'), media('img', 'image', { width: 1080, height: 1080 }), media('song', 'audio', { duration: 30 }), media('vo', 'audio', { duration: 4 }), media('vo2', 'audio', { duration: 3 }), media('logo', 'image', { width: 400, height: 400 })];
  return p;
}
const near = (a, b, e = 1e-3, m = '') => assert.ok(Math.abs(a - b) <= e, `${m} ${a} ≉ ${b}`);
const SHAPES = [[1080, 1920], [1920, 1080], [1080, 1080], [1080, 1350]];

/* ---------- Platform UI ---------- */

test('platform UI: zones per platform and shape, the safe box inside them all, overlaps measured on boxes', () => {
  assert.deepEqual(V.platformsFor(1080, 1920), ['tiktok', 'reels', 'shorts']);
  assert.deepEqual(V.platformsFor(1920, 1080), ['youtube', 'linkedin', 'x']);
  assert.deepEqual(V.platformsFor(1080, 1920, ['Instagram', 'twitter', 'nope']), ['reels', 'x']);
  const z = V.uiZones(['tiktok', 'reels', 'shorts'], 1080, 1920);
  assert.ok(z.some((x) => x.platform === 'tiktok' && /action buttons/.test(x.name) && x.x >= 900));
  for (const p of ['tiktok', 'reels', 'shorts', 'youtube', 'linkedin', 'x']) for (const [W, H] of p === 'shorts' ? [[1080, 1920]] : SHAPES) assert.ok(V.uiZones([p], W, H).length >= 1, `${p} ${W}×${H} has zones`);
  const safe = V.safeBox(['tiktok', 'reels', 'shorts'], 1080, 1920);
  assert.ok(safe.x + safe.w <= 1080 * 0.85 && safe.y >= 1920 * 0.085 && safe.y + safe.h <= 1920 * 0.78, JSON.stringify(safe));
  for (const zz of z) assert.equal(V.uiOverlaps([{ id: 's', what: 'safe', rect: safe }], [zz], 0.001).length, 0, `the safe box is clear of ${zz.platform} ${zz.name}`);
  // A caption at the bottom right sits under TikTok's buttons and caption; clearOfZones finds the nearest clear spot.
  const box = { x: 700, y: 1600, w: 340, h: 120 };
  const ov = V.uiOverlaps([{ id: 'c', what: 'caption', rect: box }], z);
  assert.ok(ov.some((x) => x.platform === 'tiktok') && ov.some((x) => x.platform === 'shorts'));
  const mv = V.clearOfZones(box, z, 1080, 1920);
  const moved = { x: box.x + mv.dx, y: box.y + mv.dy, w: box.w * mv.scale, h: box.h * mv.scale };
  assert.equal(V.uiOverlaps([{ id: 'c', what: 'caption', rect: moved }], z, 0.005).length, 0);
});

test('platform UI on a real timeline: text, the end card and a sticker are moved clear for every export shape', () => {
  for (const [W, H] of SHAPES) {
    const p = project(W, H);
    const r = V.applyPlan(p, {
      main: [{ media_id: 'vo' }],
      broll: [{ media_id: 'v1', at: 0, out: 3 }, { media_id: 'v2', at: 3, out: 3 }],
      // A super deliberately low and right, where every platform draws its own UI.
      titles: [{ text: 'Ready in ten seconds', at: 1, duration: 1.5, preset: 'super', x: Math.round(W * 0.3), y: Math.round(H * 0.42) }],
      stickers: [{ text: '☕', at: 3.6, duration: 1, x: Math.round(W * 0.45), y: Math.round(H * 0.3) }],
      end_card: { brand: 'North Brew', offer: '20% off this week', cta: 'Shop now' },
      style: 'free'
    });
    const q = V.checkQuality(p);
    assert.equal(q.facts.ui_overlaps, 0, `${W}×${H}: ${JSON.stringify(q.ui)}`);
    assert.match(r.summary, /quality floor: .*moved clear/);
    // And for named platforms (the director re-runs the floor for each export shape with them).
    const all = ['tiktok', 'reels', 'shorts', 'youtube', 'linkedin', 'x'];
    V.fixQuality(p, { platforms: all });
    assert.equal(V.checkQuality(p, { platforms: all }).facts.ui_overlaps, 0, `${W}×${H}, every platform`);
  }
});

/* ---------- Design ---------- */

test('design: a modular type scale, WCAG contrast, balanced wrapping, soft treatments (never a hard box)', () => {
  const ds = V.designSystem(1080, 1920);
  const s = ds.size;
  assert.ok(s.label < s.body && s.body < s.caption && s.caption < s.title && s.title < s.display, JSON.stringify(s));
  near(s.title / s.caption, 1.25, 0.02, 'a major-third scale');
  assert.equal(V.contrastRatio('#FFFFFF', '#000000'), 21);
  assert.ok(V.contrastRatio('#FFFFFF', '#777777') < 4.5);
  for (const role of ['display', 'title', 'body', 'caption', 'label', 'cta']) {
    const st = V.roleStyle(role, ds);
    assert.notEqual(st.animIn, 'none', `${role} eases in`);
    if (st.box) assert.ok(st.boxRadius >= (st.size * st.lineHeight + st.boxPadding * 2) * 0.28 - 1, `${role}: a rounded plate`);
    else assert.ok(st.shadowBlur > 0 || st.outlineWidth > 0, `${role}: a contrast aid`);
  }
  const w = V.wrapBalanced('Your mornings, finally quiet enough to hear yourself think', 22).split('\n');
  assert.equal(w.length, 3);
  assert.ok(w.every((l) => l.length <= 22) && w[2].split(' ').length > 1, `balanced, no widow: ${w}`);
  assert.ok(V.wrapBalanced('Short one', 22) === 'Short one');
  assert.deepEqual(V.paletteFrom('amber, cream and deep green; accent #3366FF'), ['#FFB000', '#F3E9D2', '#1E4D3A', '#3366FF'], 'in the order written');
  // The checker on a timeline: three typefaces, a hard opaque box, text with no contrast aid, a 60-character line.
  const p = project();
  const t = (text, at, st) => p.clips.push(Object.assign(V.textClip(p, at, 2, { text, ...st }, V.laneTrack(p, 'titles').id), {}));
  V.laneTrack(p, 'main');
  t('A', 0.5, { font: 'Georgia' });
  t('B', 3, { font: 'Impact', box: '#000000', boxOpacity: 100, boxRadius: 0, boxPadding: 10 });
  t('C one two three four five six seven eight nine ten eleven twelve', 6, { font: 'Inter', shadow: '', shadowBlur: 0 });
  const probs = V.designProblems(p).map((x) => x.problem).join('\n');
  assert.match(probs, /3 typefaces/);
  assert.match(probs, /hard-cornered box/);
  assert.match(probs, /no outline, shadow or plate/);
  assert.match(probs, /a line of \d+ characters/);
  V.fixQuality(p);
  const after = V.designProblems(p).map((x) => x.problem).join('\n');
  assert.doesNotMatch(after, /hard-cornered|no outline, shadow or plate|a line of/);
});

test('design: supers and the end card are set from the design system, cased, wrapped and staggered', () => {
  const p = project();
  const r = V.applyPlan(p, { style: { id: 'free', text: { font: 'Segoe Print', case: 'lower', treatment: 'shadow' } }, main: [{ media_id: 'vo' }], broll: [{ media_id: 'v1', at: 0, out: 4 }], titles: [{ text: 'Mornings Are Loud', at: 0, duration: 2, preset: 'callout' }], end_card: { brand: 'North Brew', offer: '20% off this week', cta: 'Shop now' } });
  const texts = p.clips.filter((c) => c.kind === 'text');
  const hook = texts.find((c) => /mornings/.test(c.text.text));
  assert.equal(hook.text.text.replace(/\n/g, ' '), 'mornings are loud', 'lower case from the treatment (wrapped to the display measure)');
  assert.equal(hook.text.font, 'Segoe Print');
  assert.equal(hook.text.role, 'display');
  const card = texts.filter((c) => c.start >= r.endCard.at - 1e-6).sort((a, b) => a.start - b.start);
  assert.deepEqual(card.map((c) => c.text.role), ['display', 'title', 'cta']);
  assert.ok(card[0].text.size > card[1].text.size && card[0].text.weight > card[1].text.weight, 'a clear hierarchy');
  assert.ok(card[1].start - card[0].start >= 0.1 && card[2].start - card[1].start >= 0.1, 'staggered');
  const cta = card[2].text;
  assert.ok(cta.box && cta.boxRadius >= (cta.size * cta.lineHeight + cta.boxPadding * 2) / 2 - 1, 'the call to action on a pill');
  assert.ok(V.contrastRatio(cta.color, cta.box) >= 4.5, 'readable on its pill');
});

/* ---------- Introductions ---------- */

test('introductions: pop-ins, elements on a hard cut and simultaneous arrivals are found, then fixed', () => {
  const p = project();
  V.applyPlan(p, { main: [{ media_id: 'vo' }], broll: [{ media_id: 'v1', at: 0, out: 2 }, { media_id: 'v2', at: 2, out: 2 }, { media_id: 'v3', at: 4, out: 2 }], replace: true });
  const T = V.laneTrack(p, 'titles').id;
  const add = (text, at, st = {}) => {
    const c = V.textClip(p, at, 1.6, { text, animIn: 'none', animOut: 'none', ...st }, T);
    p.clips.push(c);
    return c;
  };
  add('Lands on the cut', 2.1);
  const s2 = V.addTrack(p, 'video');
  s2.name = 'Card 2';
  add('Twin A', 4.5);
  p.clips.push(V.textClip(p, 4.5, 1.2, { text: 'Twin B', animIn: 'fade', animOut: 'fade', animDuration: 0.03 }, s2.id));
  const before = V.introProblems(p).map((x) => x.problem).join('\n');
  assert.match(before, /pops in with no animation/);
  assert.match(before, /vanishes with no animation/);
  assert.match(before, /0.1 s after the cut at 2 s/);
  assert.match(before, /arrives with/);
  assert.match(before, /too abrupt/);
  const rep = V.fixQuality(p);
  assert.ok(rep.animated >= 2 && rep.retimed >= 1 && rep.staggered >= 1, JSON.stringify(rep));
  assert.deepEqual(V.introProblems(p).map((x) => x.problem), []);
  const moved = p.clips.find((c) => c.text?.text.replace(/\n/g, ' ') === 'Lands on the cut');
  near(moved.start, 2.3, 1e-6, '0.3 s after the cut');
  near(V.clipEnd(moved), 3.7, 1e-6, 'its end kept');
  // Captions follow speech (motivated), but still fade; chunks that run on hand over with a short fade.
  const capT = V.laneTrack(p, 'captions').id;
  p.clips.push(V.textClip(p, 2.0, 0.8, { text: 'one two', animIn: 'none', animOut: 'none' }, capT), V.textClip(p, 2.8, 0.8, { text: 'three four', animIn: 'none', animOut: 'none' }, capT));
  assert.ok(V.introProblems(p).every((x) => !/the cut at/.test(x.problem)), 'speech-timed captions are motivated');
  V.fixQuality(p);
  const caps = p.clips.filter((c) => c.trackId === capT).sort((a, b) => a.start - b.start);
  assert.deepEqual(caps.map((c) => [c.text.animIn, c.text.animOut]), [['fade', 'fade'], ['fade', 'fade']]);
  assert.ok(caps[1].text.animDuration <= 0.12, 'a short hand-over between chunks');
});

/* ---------- Transitions ---------- */

test('transitions: wrong lengths, too long for the shot, stacked, cheap, two families; the fix', () => {
  const probs = V.transitionProblems([
    { t: 2, type: 'dissolve', duration: 2, before: 3, after: 3 },
    { t: 2.6, type: 'whip', duration: 0.05, before: 3, after: 3 },
    { t: 6, type: 'wipe', duration: 0.4, before: 3, after: 3 },
    { t: 9, type: 'dissolve', duration: 0.9, before: 3, after: 1.5 }
  ]).map((x) => x.problem);
  const all = probs.join('\n');
  assert.match(all, /kinds of transition/);
  assert.match(all, /dissolve of 2 s .* drags/);
  assert.match(all, /whip of 0.05 s .* too short/);
  assert.match(all, /stacked at 2 s and 2.6 s/);
  assert.match(all, /A wipe .* dated/);
  assert.match(all, /takes over a third of a 1.5 s shot/);
  assert.equal(V.transitionProblems([{ t: 3, type: 'dissolve', duration: 0.6, before: 3, after: 3 }, { t: 9, type: 'dissolve', duration: 0.6, before: 3, after: 3 }]).length, 0, 'clean ones pass');
  // On a timeline: a 2 s dissolve on a 2 s shot, a wipe, and a whip right after a dissolve.
  const p = project();
  V.applyPlan(p, { broll: [{ media_id: 'v1', at: 0, out: 3 }, { media_id: 'v2', at: 3, out: 2, transition_in: { type: 'dissolve', duration: 2 } }, { media_id: 'v3', at: 5, out: 3, transition_in: { type: 'wipe', duration: 0.4 } }, { media_id: 'v4', at: 8, out: 3, transition_in: { type: 'dissolve', duration: 0.5 } }] });
  const q = V.checkQuality(p);
  assert.equal(q.facts.transition_problems, 0, `edit_plan cleans them: ${q.transitions.map((x) => x.problem)}`);
  const tr = p.clips.filter((c) => c.trIn && c.kind === 'media').map((c) => [c.mediaId, c.trIn.type, c.trIn.duration]);
  assert.ok(!tr.some(([, t]) => t === 'wipe'), 'no wipe');
  assert.ok(tr.every(([, , d]) => d <= 0.6 + 1e-6), JSON.stringify(tr));
});

/* ---------- Audio ---------- */

const RATE = 48000;
const sine = (secs, f = 440, a = 0.5, rate = RATE) => Float32Array.from({ length: Math.round(secs * rate) }, (_, i) => a * Math.sin((2 * Math.PI * f * i) / rate));
/** Render a project's audio the way the mixer does: each clip's samples × clipGainAt with its edge fades, summed. */
function render(p, sources, total, o = { edges: true }) {
  const out = new Float32Array(Math.ceil(total * RATE));
  for (const c of p.clips) {
    const tr = p.tracks.find((t) => t.id === c.trackId);
    if (tr?.kind !== 'audio') continue;
    const src = sources[c.mediaId];
    if (!src) continue;
    const edge = o.edges ? V.edgeFades(p, c) : { in: c.props.fadeIn, out: c.props.fadeOut };
    const a = Math.round(c.start * RATE);
    const n = Math.round(V.clipDuration(c) * RATE);
    // (As the mixer does: the gain sampled at 200 points a second spread evenly over the clip, first and last on its
    // edges, interpolated linearly between them, as setValueCurveAtTime does.)
    const len = V.clipDuration(c);
    const steps = Math.max(2, Math.ceil(len * 200));
    const curve = Array.from({ length: steps }, (_, j) => V.clipGainAt(p, c, c.start + (j / (steps - 1)) * len, tr, edge));
    for (let i = 0; i < n && a + i < out.length; i++) {
      const pos = (i / Math.max(1, n - 1)) * (steps - 1);
      const k = Math.min(steps - 2, Math.floor(pos));
      const gi = curve[k] + (curve[k + 1] - curve[k]) * (pos - k);
      out[a + i] += (src[Math.round(c.in * RATE) + i] || 0) * gi;
    }
  }
  return out;
}

test('audio edits: a cut mid-sound clicks without fades and is clean with the mixer’s edge fades', () => {
  // The detector itself: a 0.5 sine cut off mid-cycle clicks; the same with a 15 ms fade doesn't.
  const x = sine(1);
  const cut = x.slice();
  cut.fill(0, Math.round(0.5013 * RATE));
  assert.deepEqual(V.clickTimes(cut, RATE), [0.501]);
  const faded = x.slice();
  const at = Math.round(0.5013 * RATE);
  const fl = Math.round(0.015 * RATE);
  for (let i = 0; i < fl; i++) faded[at - fl + i] *= 1 - i / fl;
  faded.fill(0, at);
  assert.deepEqual(V.clickTimes(faded, RATE), []);
  assert.deepEqual(V.clickTimes(Float32Array.from({ length: RATE }, (_, i) => Math.sin(i * 12.9898) * 0.4), RATE).length <= 3, true, 'loud noise is not a click');
  // On a timeline: two lines cut back to back from the middle of a sustained sound.
  const p = project();
  const S = V.laneTrack(p, 'dialogue');
  const a1 = V.clipsForMedia(p, p.media.find((m) => m.id === 'vo'), 0, { aTrack: S.id, in: 0.3, out: 2.3013, findFree: false }).filter((c) => c.trackId === S.id);
  V.overwrite(p, a1);
  const a2 = V.clipsForMedia(p, p.media.find((m) => m.id === 'vo2'), 2.0013, { aTrack: S.id, in: 0.77, out: 2.5, findFree: false }).filter((c) => c.trackId === S.id);
  V.overwrite(p, a2);
  const sources = { vo: sine(4, 220, 0.5), vo2: sine(3, 330, 0.5) };
  const edits = V.audioEdits(p);
  assert.deepEqual(edits, [0, 2.001, 3.731], 'every start and end of a sound');
  const raw = render(p, sources, 4, { edges: false });
  const rawPts = V.editPointProblems(raw, RATE, edits);
  assert.ok(rawPts.some((e) => e.abrupt), `without fades the edits jump: ${JSON.stringify(rawPts)}`);
  const mixed = render(p, sources, 4);
  for (const e of V.editPointProblems(mixed, RATE, edits)) assert.ok(!e.abrupt && (e.rampMs === null || e.rampMs >= 5), `with the mixer’s edge fades the edit at ${e.at} s is smooth: ${JSON.stringify(e)}`);
  assert.deepEqual(V.audioEdgeProblems(p), []);
  const f = V.edgeFades(p, p.clips.find((c) => c.mediaId === 'vo'));
  assert.ok(f.in >= 0.01 && f.in <= 0.03 && f.out >= 0.01 && f.out <= 0.03, '10–30 ms at every edit');
  // A through-edit (the same recording continuing) gets no dip.
  const q = project();
  const D = V.laneTrack(q, 'dialogue');
  const m = q.media.find((x) => x.id === 'vo');
  const [c1] = V.clipsForMedia(q, m, 0, { aTrack: D.id, in: 0, out: 1, findFree: false }).filter((c) => c.trackId === D.id);
  const [c2] = V.clipsForMedia(q, m, 1, { aTrack: D.id, in: 1, out: 2, findFree: false }).filter((c) => c.trackId === D.id);
  V.overwrite(q, [c1]);
  V.overwrite(q, [c2]);
  assert.equal(V.edgeFades(q, c1).out, 0);
  assert.equal(V.edgeFades(q, c2).in, 0);
});

test('music: in over two beats, out over a bar on a beat (or its own ending), ducked smoothly under the voice', () => {
  // The shape from the tempo.
  assert.deepEqual(V.musicShape({ musicSeconds: 60, total: 20, bpm: 120 }), { fadeIn: 1, fadeOut: 2, duration: 20, natural: false });
  assert.deepEqual(V.musicShape({ musicSeconds: 60, total: 20, bpm: 90 }), { fadeIn: 1.33, fadeOut: 2.67, duration: 20, natural: false });
  assert.equal(V.musicShape({ musicSeconds: 12, total: 20, bpm: 120 }).natural, true, 'a shorter piece keeps its own ending');
  assert.ok(V.musicShape({ musicSeconds: 60, total: 20, bpm: 120, cardSeconds: 3 }).fadeOut >= 3, 'ends with the card');
  // On a timeline: a voice line, music under it, ducked; the music envelope rendered through the mixer's gain.
  const p = project();
  V.applyPlan(p, { main: [{ gap: 2 }, { media_id: 'vo' }], broll: [{ media_id: 'v1', at: 0, out: 5 }, { media_id: 'v2', at: 5, out: 4 }], music: [{ media_id: 'song', at: 0, volume_db: -16 }], duck: { depth_db: 12, attack: 0.25, release: 0.6 }, beats: { beats: Array.from({ length: 40 }, (_, i) => i * 0.5), bpm: 120 } });
  const mus = p.clips.find((c) => c.mediaId === 'song');
  assert.deepEqual([mus.props.fadeIn, mus.props.fadeOut], [1, 2]);
  const total = V.projectDuration(p);
  const tone = Float32Array.from({ length: Math.ceil(31 * RATE) }, () => 0.25);
  const env = render({ ...p, clips: [mus] }, { song: tone }, total);
  const lvl = (a, b) => V.levelDb(env, RATE, a, b);
  const open = lvl(1.3, 1.6);
  const under = lvl(3, 5);
  assert.ok(open - under >= 10, `ducked ${open - under} dB under the voice`);
  assert.ok(Math.abs(lvl(6.65, 6.95) - open) < 1, 'back up after the release');
  assert.ok(lvl(0, 0.1) < open - 15, 'it fades in, not on');
  const slope = V.maxSlopeDb(env, RATE, { win: 0.05, from: 0.2, to: total - 0.3 });
  assert.ok(slope.db <= 6.5, `no step over 6.5 dB in 50 ms (no pumping or chop): ${JSON.stringify(slope)}`);
  assert.ok(lvl(total - 0.05, total) < open - 30, 'it ends faded, not chopped');
  // Loudness and true peak, measured.
  const s = sine(3, 997, 1 / Math.SQRT2);
  near(V.measureLoudness([s, s], RATE).lufs, -3.01, 0.2, 'a 997 Hz sine at −3 dBFS in both channels reads −3.01 LUFS (BS.1770)');
  const ip = Float32Array.from({ length: RATE }, (_, i) => 0.7 * Math.sin((2 * Math.PI * 12000 * i) / RATE + Math.PI / 4));
  assert.ok(V.truePeakDb([ip]) > 20 * Math.log10(Math.max(...ip.map(Math.abs))) + 0.5, 'true peak sees between the samples');
  // Room tone: quiet, even, starts and ends on zero.
  const rt = V.synthRoomTone(4);
  near(V.levelDb(rt, RATE, 0.5, 3.5), -52, 1.5);
  assert.ok(Math.abs(rt[0]) < 1e-9);
  assert.ok(Math.abs(rt[rt.length - 1]) < 1e-6);
});

test('edit_plan lays room tone under lines with no music, crossfaded pieces', () => {
  const p = project();
  p.media.push(media('room', 'audio', { duration: 8 }));
  const r = V.applyPlan(p, { main: [{ media_id: 'vo' }, { gap: 1 }, { media_id: 'vo2' }, { media_id: 'vo' }], room_tone: 'room' });
  const amb = p.clips.filter((c) => /Ambience/.test(p.tracks.find((t) => t.id === c.trackId)?.name || ''));
  assert.ok(amb.length >= 2, 'looped');
  assert.ok(amb.every((c) => c.props.fadeIn > 0 && c.props.fadeOut > 0));
  near(Math.max(...amb.map(V.clipEnd)), V.projectDuration(p), 0.05);
  assert.match(r.summary, /room tone/);
});

/* ---------- Scripts, prompts and guidelines ---------- */

test('scripts: AI tells are flagged and the sure ones fixed; read-aloud timing; the AI pass made safe', () => {
  const ai = 'Elevate your mornings with our game-changing cold brew — it is seamless, effortless, and delicious! Unlock calm. Say goodbye to chaos. In today’s fast-paced world, you deserve it!';
  const kinds = new Set(V.scriptTells(ai).map((t) => t.kind));
  for (const k of ['hype', 'cliche', 'contractions', 'exclaim']) assert.ok(kinds.has(k), `finds ${k}`);
  assert.ok(V.scriptTells('Fast. Simple. Powerful.').some((t) => t.kind === 'tricolon'));
  assert.ok(V.scriptTells('Sleep is great — truly — and naps too — always.').some((t) => t.kind === 'dashes'));
  assert.ok(V.scriptTells('We made this for you. We tested it for months. We think you will love it. We ship it free.').some((t) => t.kind === 'rhythm'));
  const human = "Mornings here are loud. Then I pour this, and for five minutes nobody needs me. That's the whole trick.";
  assert.deepEqual(V.scriptTells(human), [], 'a natural script passes');
  assert.equal(V.fixTells('It is not hard — you do not need to utilize anything — just pour!!'), "It isn't hard, you don't need to use anything. Just pour!");
  assert.equal(V.fixTells('Do not wait. You will love it!'), "Don't wait. You'll love it!");
  near(V.readAloudSeconds('Mornings are loud.'), 3 / 2.5 + 0.2, 1e-6);
  assert.ok(V.readAloudSeconds('Wait, what? Okay… fine.') > V.readAloudSeconds('Wait what okay fine'), 'pauses count');
  assert.deepEqual(V.timingProblems([{ n: 1, text: 'Ten words that will never fit in a one second shot at all', seconds: 1 }, { n: 2, text: 'Hi.', seconds: 2 }]).map((x) => x.n), [1]);
  const req = V.scriptCheckRequest([{ n: 2, speaker: 'VO', text: 'Unlock calm.', seconds: 2, tells: V.scriptTells('Unlock calm.') }], { brief: 'cold brew', guidelines: 'warm' });
  assert.match(req.prompt, /2\. \(VO, 2\.0 s\) "Unlock calm\." — tells: hype “Unlock”/);
  assert.deepEqual(V.readScriptFixes({ lines: [{ n: 2, text: 'This buys you a quiet minute.' }, { n: 9, text: 'not asked' }, { n: 2.5, text: 'x' }] }, [{ n: 2, text: 'Unlock calm.', seconds: 3 }]), { 2: 'This buys you a quiet minute.' });
  assert.deepEqual(V.readScriptFixes({ lines: [{ n: 2, text: 'A very long rewrite that goes on and on far past the two seconds the shot actually has for it to be said' }] }, [{ n: 2, text: 'Unlock calm.', seconds: 2 }]), {}, 'a rewrite that no longer fits is refused');
  assert.equal(V.ttsText('WOW — this is HUGE!!! #coffee ☕'), 'Wow, this is huge! Coffee');
  assert.equal(V.naturalVoice('elevenlabs').stability, 0.42);
  assert.match(V.naturalVoice('gemini').instructions, /real person talking to one friend/);
});

test('prompts: natural picture cues, never text in the frame, natural motion; music with an intro and ending', () => {
  const a = V.craftVisualPrompt('A barista hands over a cup, with a headline that says "WAKE UP"', 'image');
  assert.doesNotMatch(a.prompt, /WAKE UP/);
  assert.deepEqual(a.removed, [', with a headline that says "WAKE UP"']);
  assert.match(a.prompt, /^A barista hands over a cup\. Photographed with a real camera[\s\S]*Not CGI[\s\S]*No captions, titles/);
  assert.equal(V.craftVisualPrompt(a.prompt, 'image').prompt, a.prompt, 'idempotent');
  assert.match(V.craftVisualPrompt('A bottle with a cream label reading "NORTH BREW"', 'product').prompt, /NORTH BREW/, 'a product keeps its own label');
  const m = V.craftVisualPrompt('Slow push-in. Steam rises.', 'motion').prompt;
  assert.match(m, /Natural, physically plausible motion/);
  assert.doesNotMatch(m, /Photographed/, 'image-to-video doesn’t describe the picture again');
  const cut = V.craftVisualPrompt('x'.repeat(900), 'image', { max: 1000 });
  assert.ok(cut.prompt.length <= 1000 && cut.prompt.startsWith('x'.repeat(900)), 'the person’s words come first within the limit');
  const mu = V.craftMusicPrompt('Lo-fi hip hop, dusty drums', { seconds: 25, instrumental: true, bpm: 80, underVoice: true });
  assert.match(mu, /^Lo-fi hip hop, dusty drums\. Arrangement: a short intro that eases in[\s\S]*resolves on a final chord/);
  assert.match(mu, /About 80 BPM\. About 25 seconds long/);
  assert.match(mu, /no vocals/);
  assert.equal(V.craftMusicPrompt(mu, { seconds: 25, bpm: 80, underVoice: true }), mu, 'idempotent');
});

test('guidelines in plain words become edit choices (no AI), later words winning', () => {
  const r = V.editFromNotes('trending: lo-fi POV morning routine, slow push-ins, handwritten captions');
  assert.deepEqual(r.matched, ['a slow, calm pace', 'lo-fi music', 'slow push-ins', 'handwritten text', 'captions', 'a POV structure']);
  assert.equal(r.overrides.shot.median, 3.4);
  assert.equal(r.overrides.push, 107);
  assert.equal(r.overrides.text.font, 'Segoe Print');
  assert.match(r.overrides.music.energy, /lo-fi/);
  const f = V.editFromNotes('Fast, punchy, karaoke captions, whip transitions, 124 bpm');
  assert.deepEqual([f.overrides.shot.median, f.overrides.captions.look, f.overrides.transitions.allowed, f.overrides.music.bpm], [1.8, 'karaoke', ['whip', 'zoom'], [120, 128]]);
  assert.deepEqual(V.editFromNotes('').matched, []);
  // What NOT to do isn't read as what to do (sample run 2026-12-10: research guidelines are full of "no …").
  const neg = V.editFromNotes('Use slow push-ins and long, steady shots; no fast cuts.\nHandwritten-style captions, lowercase-friendly; never shouty or all-caps.\nWeak performers: fast cuts, stock smiles.');
  assert.deepEqual(neg.matched.filter((m) => /fast|upper/.test(m)), [], neg.matched.join(', '));
  assert.ok(neg.matched.includes('a slow, calm pace') && neg.matched.includes('lower-case text'));
  assert.deepEqual(V.editFromNotes('A quiet mood piece: no voice-over, no captions, no call to action').matched, ['no captions', 'no end card']);
  assert.equal(V.editFromNotes('bold sans type in capitals').overrides.text.case, 'upper');
  // Through edit_plan: the free style shaped by the notes.
  const p = project();
  V.applyPlan(p, { style: 'free', format_notes: 'handwritten captions, soft dissolves', main: [{ media_id: 'vo' }], broll: [{ media_id: 'v1', at: 0, out: 2 }, { media_id: 'v2', at: 2, out: 2 }, { media_id: 'v3', at: 4, out: 2 }], titles: [{ text: 'A calmer morning', at: 0.4, duration: 1.6, preset: 'super' }] });
  assert.equal(p.clips.find((c) => c.text?.text === 'a calmer morning')?.text.font, 'Segoe Print');
});
