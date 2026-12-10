// Kea 0.150: the video editor's pro-edit machinery, in plain Node (no renderer needed):
// - edit_plan's new parts as they land on the timeline (style, end_card, finish, adjust, layouts, stickers,
//   progress_bar, beats, framing, motion_blur), track order (effects under the text);
// - style presets applied by restyle.ts, with the variety rules (one family, no repeats back to back, a limit per
//   30 s, never in the first 1.5 s), punch-ins, pushes, Ken Burns, the finish, captions and sound effects;
// - beat detection on a click track and cut snapping; reframe / layout maths; caption looks and their timing;
//   shake and motion-blur amounts; the stand-in sound effects.
//   node --test test/video/styles.test.mjs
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-styles-'));
  const entry = path.join(dir, 'entry.ts');
  const out = path.join(dir, 'out.cjs');
  const src = path.resolve(here, '../../src/editors/video').replace(/\\/g, '/');
  fs.writeFileSync(
    entry,
    [
      `export * from '${src}/proEdit';`,
      `export * from '${src}/stylePresets';`,
      `export * from '${src}/restyle';`,
      `export * from '${src}/layouts';`,
      `export * from '${src}/beats';`,
      `export * from '${src}/sfxSynth';`,
      `export * from '${src}/colourMatch';`,
      `export { shakeAt, motionBlurAt, adjustUniforms, adjustActive, ADJUST_PRESETS } from '${src}/finish';`,
      `export * from '${src}/model';`,
      `export * from '${src}/ops';`,
      `export { layerMod } from '${src}/transitions';`
    ].join('\n')
  );
  // The decoders, the media index, jobs and the Electron bridge aren't needed for planning.
  const stub = {
    name: 'stub',
    setup(b) {
      b.onResolve({ filter: /^(mediabunny)$|(\/|^)(media|mediaIndex|audio|segmentMask|lut|audioFx|reframe|scopes|exporter|timelineXml|scriptAlign|roughCut)$|lib\/(api|jobs|faces|transcribe|settings)$/ }, (a) => ({ path: a.path, namespace: 'stub' }));
      // (Every name those modules export, as a do-nothing function; mediaKey as the real one.)
      const names = ['getIndex', 'buildIndex', 'decodeRange', 'mixdown', 'measureBuffer', 'buildMasks', 'loadLut', 'getLut', 'reduceNoise', 'sizeFor', 'trackFaces', 'applyReframe', 'alignScript', 'alignmentSummary', 'roughCut', 'takeSegments', 'setAlignment', 'getAlignment', 'wordsOf', 'envOf', 'planRoughCut', 'applyRoughCut', 'emphasisTimes', 'startJob', 'measurePicture', 'renderStill', 'timelineXml', 'setting', 'detectFaces'];
      b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: `const f = () => undefined; module.exports = { ${names.map((n) => `${n}: f`).join(', ')}, mediaKey: (m) => m.path || 'mem:' + m.id, AUDIO_PRESETS: [], REFRAME_ASPECTS: [], api: {} };`, loader: 'js' }));
    }
  };
  await require('esbuild').build({ entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs', outfile: out, plugins: [stub], logLevel: 'silent' });
  V = require(out);
  fs.rmSync(dir, { recursive: true, force: true });
});

const media = (id, kind, o = {}) => ({ id, path: `C:/m/${id}`, name: id, kind, duration: kind === 'image' ? 0 : 5, width: kind === 'audio' ? 0 : 1920, height: kind === 'audio' ? 0 : 1080, fps: 30, hasAudio: kind === 'audio', hasVideo: kind !== 'audio', ...o });
/** A tall project with four landscape clips, a still, a 30 s song, a voice line, a talking clip and three SFX. */
function project() {
  const p = V.newProject(1080, 1920, 30);
  p.media = [media('v1', 'video'), media('v2', 'video'), media('v3', 'video'), media('v4', 'video'), media('img', 'image', { width: 1080, height: 1080 }), media('song', 'audio', { duration: 30 }), media('vo', 'audio', { duration: 9 }), media('talk', 'video', { duration: 12, hasAudio: true }), media('wh', 'audio', { duration: 0.6 }), media('pop', 'audio', { duration: 0.12 }), media('hit', 'audio', { duration: 0.9 })];
  return p;
}
const track = (p, c) => p.tracks.find((t) => t.id === c.trackId);
const onTrack = (p, name) => p.clips.filter((c) => track(p, c)?.name === name).sort((a, b) => a.start - b.start);
const videoOrder = (p) => p.tracks.filter((t) => t.kind === 'video').map((t) => t.name);
const near = (a, b, e = 1e-3, m = '') => assert.ok(Math.abs(a - b) <= e, `${m} ${a} ≉ ${b}`);
const broll = (ids, len = 2) => ids.map((id, i) => ({ media_id: id, at: i * len, out: len }));

test('edit_plan: finish, adjustment layers, layouts, stickers, progress bar and the end card land on their lanes, effects under the text', () => {
  const p = project();
  const r = V.applyPlan(p, {
    main: [{ media_id: 'vo' }],
    broll: broll(['v1', 'v2', 'v3', 'v4']),
    titles: [{ text: 'Mornings are loud', at: 0, duration: 2, preset: 'callout' }],
    finish: 'film',
    adjust: [{ at: 3.5, duration: 0.3, preset: 'impact' }, { at: 5, duration: 1, grain: 50, leak: 30 }],
    layouts: [{ type: 'split2', media_ids: ['v1', 'v2'], at: 8, duration: 2 }],
    stickers: [{ text: '🔥', at: 1, duration: 1 }],
    progress_bar: { color: '#ff0000' },
    end_card: { brand: 'North Brew', offer: '20% off this week', cta: 'Shop now', seconds: 2.5 }
  });
  // Finish: one adjustment layer, the whole length, with the film preset.
  const fin = onTrack(p, 'Finish');
  assert.equal(fin.length, 1);
  assert.equal(fin[0].kind, 'adjust');
  assert.deepEqual(fin[0].adjust, V.ADJUST_PRESETS.find((x) => x.id === 'film').fx);
  near(V.clipEnd(fin[0]), V.projectDuration(p), 1e-6, 'covers the whole edit');
  // Moments on the FX lane.
  const fx = onTrack(p, 'FX');
  assert.deepEqual(fx.map((c) => [c.start, c.adjust.shake ?? 0, c.adjust.grain ?? 0]), [[3.5, 90, 0], [5, 0, 50]]);
  // The end card: a matte on Overlay, brand / offer / CTA on Titles, after the pictures; no fade to black.
  assert.ok(r.endCard);
  near(r.endCard.at, 10, 1e-6, 'after the voice (9 s) and the pictures (the split screen ends at 10 s)');
  const card = p.clips.filter((c) => c.kind === 'text' && c.start >= r.endCard.at - 1e-6).sort((a, b) => a.props.y - b.props.y);
  assert.deepEqual(card.map((c) => c.text.text), ['North Brew', '20% off this week', 'Shop now'], 'all three show together, top to bottom');
  assert.equal(new Set(card.map((c) => c.trackId)).size, 3);
  const sa = V.safeArea(1080, 1920);
  assert.ok(card.every((c) => c.props.y + 960 > sa.y && c.props.y + 960 < sa.y + sa.h), 'inside the safe box');
  assert.ok(onTrack(p, 'Overlay').some((c) => c.kind === 'shape' && c.name === 'End card'));
  // Text above effects, effects above pictures.
  const order = videoOrder(p);
  for (const [lo, hi] of [['B-roll', 'Finish'], ['Overlay', 'Finish'], ['Finish', 'FX'], ['FX', 'Titles']]) assert.ok(order.indexOf(lo) < order.indexOf(hi), `${lo} below ${hi}: ${order}`);
  // Split screen: two clips, each filling its half of the tall frame.
  const cells = p.clips.filter((c) => c.kind === 'media' && c.start === 8 && ['v1', 'v2'].includes(c.mediaId));
  assert.equal(new Set(cells.map((c) => c.trackId)).size, 2);
  const rects = cells.map((c) => V.shownRect(1920, 1080, 1080, 1920, { scale: c.props.scale, x: c.props.x, y: c.props.y, crop: c.crop })).sort((a, b) => a.y - b.y);
  near(rects[0].y, 0, 0.6);
  near(rects[1].y + rects[1].h, 1920, 0.6);
  near(rects[0].w, 1080, 0.6);
  // Sticker and progress bar.
  assert.equal(onTrack(p, 'Stickers')[0].text.animIn, 'pop');
  assert.ok(r.quality && r.quality.overlays >= 3, 'the quality floor measured the overlays');
  const bar = onTrack(p, 'Progress')[0];
  assert.equal(bar.shape.shape, 'progress');
  near(V.clipDuration(bar), V.projectDuration(p) - 0, 0.05);
  assert.match(r.summary, /end card/);
});

test('edit_plan style: framing covers the frame, motion blur is kept, B-roll cuts move onto the beat', () => {
  const p = project();
  const beats = Array.from({ length: 40 }, (_, i) => 0.25 + i * 0.5);
  const r = V.applyPlan(p, { style: 'punchy_ad', main: [{ media_id: 'vo' }], broll: [...broll(['v1', 'v2', 'v3', 'v4'], 2.1)].map((b, i) => ({ ...b, motion_blur: i === 0 ? 60 : undefined })), music: [{ media_id: 'song', at: 0 }], beats, sfx_media: { whoosh: 'wh', pop: 'pop', hit: 'hit' } });
  const shots = onTrack(p, 'B-roll').filter((c) => c.kind === 'media');
  // A 16:9 clip on a 9:16 frame fills it (crop, no bars).
  const s0 = V.shownRect(1920, 1080, 1080, 1920, { scale: shots[0].props.scale, x: shots[0].props.x, y: shots[0].props.y, crop: shots[0].crop });
  near(s0.h, 1920, 0.6);
  near(s0.w, 1080, 0.6);
  assert.equal(shots[0].motionBlur, 60);
  // The cuts at 2.1, 4.2, 6.3 → the nearest half-beat grid times (punchy: every half beat = 0.25 s grid).
  for (const c of shots.slice(1)) assert.ok(Math.abs(c.start - 0.25 - Math.round((c.start - 0.25) / 0.25) * 0.25) <= 1 / 60 + 1e-6, `cut at ${c.start} on the grid (to the frame)`);
  assert.match(r.summary, /moved onto the beat/);
  assert.ok(r.style, 'the style ran');
});

test('style preset: transition policy and variety rules on a real timeline', () => {
  for (const id of V.STYLE_IDS) {
    const p = project();
    // 14 shots of 2 s (28 s): plenty of cuts to choose from.
    const ids = ['v1', 'v2', 'v3', 'v4'];
    const r = V.applyPlan(p, { style: id, broll: Array.from({ length: 14 }, (_, i) => ({ media_id: ids[i % 4], at: i * 2, out: 2 })), seed: 3 });
    const pr = V.styleById(id);
    const shots = onTrack(p, 'B-roll').filter((c) => c.kind === 'media');
    const withTr = shots.filter((c) => c.trIn && V.neighbours(p, c).prev);
    const types = withTr.map((c) => c.trIn.type);
    assert.ok(types.every((t) => pr.transitions.allowed.includes(t)), `${id}: only its family (${types})`);
    assert.ok(withTr.length <= Math.round((pr.transitions.per30 * 28) / 30), `${id}: under the limit (${withTr.length})`);
    assert.ok(withTr.every((c) => c.start >= 1.5), `${id}: nothing in the first 1.5 s`);
    for (let i = 1; i < withTr.length; i++) {
      if (pr.transitions.allowed.length > 1) assert.notEqual(withTr[i].trIn.type, withTr[i - 1].trIn.type, `${id}: no repeats back to back`);
      assert.ok(withTr[i].start - withTr[i - 1].start >= pr.transitions.spacing - 1e-6, `${id}: spaced out`);
    }
    for (const c of withTr) assert.ok(c.trIn.duration <= 2 * 0.25 + 1e-6, `${id}: a quarter of the shot at most`);
    assert.equal(r.style.flashesPerSecond <= 3, true);
    // Every shot moves (push or punch) when the style has motion; the look is on every shot.
    if (pr.push) assert.ok(shots.every((c) => c.kf.scale?.length >= 2), `${id}: every static shot moves`);
    if (Object.keys(V.lookColour(pr)).length) assert.ok(shots.every((c) => c.colour.contrast === V.lookColour(pr).contrast || c.colour.saturation === V.lookColour(pr).saturation), `${id}: the look`);
    // The finish only where the style has one.
    assert.equal(onTrack(p, 'Finish').length, V.adjustActive(pr.finish) ? 1 : 0, `${id}: finish`);
  }
});

test('style preset: punch-ins on a talking shot, Ken Burns on stills, captions restyled, sound effects placed and limited', () => {
  const p = project();
  V.applyPlan(p, { style: 'punchy_ad', main: [{ media_id: 'talk', in: 0, out: 12 }], broll: [{ media_id: 'img', at: 3, duration: 3 }, { media_id: 'v1', at: 6, out: 2 }, { media_id: 'v2', at: 8, out: 2 }], titles: [{ text: 'Benefit one', at: 6.2, duration: 1.5, preset: 'super' }], end_card: { brand: 'B', cta: 'Shop now' }, sfx_media: { whoosh: 'wh', pop: 'pop', hit: 'hit' }, seed: 2 });
  const talk = p.clips.find((c) => c.mediaId === 'talk' && track(p, c).kind === 'video');
  const keys = talk.kf.scale || [];
  assert.ok(keys.length >= 3, 'punch-ins keyed');
  assert.ok(keys.every((k) => k.ease === 'hold'), 'cut-style, not smooth zooms');
  const scales = [...new Set(keys.map((k) => Math.round(k.v)))];
  assert.ok(scales.some((v) => v >= 112 * talk.props.scale / 100 - 1), `a 112–118% punch (${scales})`);
  const still = onTrack(p, 'B-roll').find((c) => c.mediaId === 'img');
  assert.equal(still.kf.scale.length, 2, 'Ken Burns on the still');
  // Sound effects: a hit on the end card, a pop on the super; never two within 0.5 s; at most one per 2 s.
  const sfx = onTrack(p, 'SFX');
  assert.ok(sfx.some((c) => c.mediaId === 'hit'), 'a hit on the card');
  assert.ok(sfx.some((c) => c.mediaId === 'pop' && Math.abs(c.start - 6.2) < 0.05), 'a pop on the super');
  assert.ok(sfx.length <= Math.floor(V.projectDuration(p) / 2));
  for (let i = 1; i < sfx.length; i++) assert.ok(sfx[i].start - sfx[i - 1].start >= 0.5 - 1e-6);
  // Captions restyled from plain cues: the style's words a caption, karaoke words, inside the safe zone.
  const q = project();
  const cap = V.laneTrack(q, 'captions');
  const c = V.textClip(q, 1, 3, { text: 'this is a long caption with eight words' }, cap.id);
  q.clips.push(c);
  const n = V.restyleCaptions(q, 'karaoke', { maxWords: 3 });
  assert.equal(n, 3);
  const caps = onTrack(q, 'Captions');
  assert.deepEqual(caps.map((x) => x.text.text), ['THIS IS A', 'LONG CAPTION WITH', 'EIGHT WORDS']);
  assert.ok(caps.every((x) => x.text.karaoke.words.length === x.text.text.split(' ').length));
  assert.ok(caps.every((x) => x.props.y === Math.round(1920 * 0.1)), 'at +0.10H, inside the safe box');
  near(caps[0].start, 1, 1 / 30);
  near(V.clipEnd(caps[2]), 4, 0.05, 'the cue’s time is shared out');
});

test('transition plan: one family, spacing, budget, no repeats, asked-for ones honoured', () => {
  const pr = V.styleById('music_video');
  const cuts = Array.from({ length: 30 }, (_, i) => ({ t: 1 + i * 2, before: 2, after: 2 }));
  const plan = V.transitionPlan(cuts, pr, 61, 5);
  const used = plan.map((x, i) => (x ? { ...x, t: cuts[i].t } : null)).filter(Boolean);
  assert.ok(used.length <= Math.round((pr.transitions.per30 * 61) / 30));
  assert.ok(used.every((u) => u.t >= 1.5));
  for (let i = 1; i < used.length; i++) {
    assert.notEqual(used[i].type, used[i - 1].type);
    assert.ok(used[i].t - used[i - 1].t >= pr.transitions.spacing);
  }
  // The same seed gives the same plan; a different one may differ.
  assert.deepEqual(V.transitionPlan(cuts, pr, 61, 5), plan);
  // Cuts only for UGC; wipes asked for are never kept; the asked type wins when it's in the family.
  assert.ok(V.transitionPlan(cuts, V.styleById('ugc'), 61, 1).every((x) => x === null));
  const film = V.styleById('cinematic');
  const asked = V.transitionPlan([{ t: 5, before: 4, after: 4, asked: 'wipe' }, { t: 12, before: 4, after: 4, asked: 'dissolve' }], film, 20, 1);
  assert.equal(asked[1].type, 'dissolve');
  assert.ok(asked[0] === null || asked[0].type === 'dissolve');
  assert.equal(V.flashesPerSecond([{ t: 1, type: 'flash' }, { t: 1.2, type: 'dipWhite' }, { t: 1.5, type: 'leak' }, { t: 1.7, type: 'flash' }, { t: 3, type: 'flash' }]), 4);
});

test('beats: a 120 BPM click track is found, and cuts snap to it within tolerance', () => {
  const rate = 22050;
  const x = new Float32Array(rate * 12);
  // A kick (decaying 60 Hz) every 0.5 s from 0.3 s, with quiet noise between.
  let seed = 7;
  for (let i = 0; i < x.length; i++) x[i] = ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.01;
  for (let b = 0.3; b < 12; b += 0.5) for (let k = 0; k < rate * 0.12; k++) x[Math.round(b * rate) + k] += Math.sin((2 * Math.PI * 60 * k) / rate) * Math.exp(-k / (rate * 0.03)) * 0.9;
  const r = V.detectBeats(x, rate);
  near(r.bpm, 120, 2, 'tempo');
  assert.ok(r.confidence > 0.15, `confidence ${r.confidence}`);
  const err = r.beats.filter((t) => t < 11.5).map((t) => Math.abs(((t - 0.3) % 0.5 + 0.5) % 0.5 > 0.25 ? 0.5 - (((t - 0.3) % 0.5 + 0.5) % 0.5) : ((t - 0.3) % 0.5 + 0.5) % 0.5));
  assert.ok(Math.max(...err) < 0.05, `beats within 50 ms of the clicks (worst ${Math.max(...err).toFixed(3)})`);
  // Snapping: nearest beat within tolerance, order and a minimum shot kept, far ones left alone.
  const beats = [0, 0.5, 1, 1.5, 2, 2.5, 3];
  assert.deepEqual(V.snapToBeats([0.9, 1.6, 2.04], beats, { tol: 0.2, minShot: 0.4 }), [1, 1.5, 2]);
  assert.deepEqual(V.snapToBeats([0.9, 1.1], beats, { tol: 0.2, minShot: 0.4 }), [1, 1.5].slice(0, 1).concat([1.4]), 'the second can’t take the same beat: a minimum shot after it');
  assert.deepEqual(V.snapToBeats([5.2], beats, { tol: 0.2 }), [5.2]);
  assert.deepEqual(V.snapToBeats([1.9], beats, { tol: 0.6, cutsOn: 'downbeat' }), [2], 'bars of four: 0 and 2');
  assert.deepEqual(V.snapToBeats([1.2], beats, { tol: 0.2, cutsOn: 'halfbeat' }), [1.25]);
});

test('reframe and layout maths: cover, fit, focus, picture-in-picture, grid, close-up, safe zone', () => {
  // 16:9 into 9:16: covers the frame exactly, cropping the sides; the focus picks which part stays.
  const W = 1080;
  const H = 1920;
  const full = { x: 0, y: 0, w: W, h: H };
  for (const fx of [0, 0.25, 0.5, 1]) {
    const pl = V.placeInRect(1920, 1080, W, H, full, 'cover', { x: fx });
    const s = V.shownRect(1920, 1080, W, H, pl);
    near(s.x, 0, 0.6);
    near(s.w, W, 0.6);
    near(s.y, 0, 0.6);
    near(s.h, H, 0.6);
    assert.equal(pl.crop.top + pl.crop.bottom, 0);
    near(pl.crop.left + pl.crop.right, (1 - (W / H) / (1920 / 1080)) * 100, 0.01, 'crop share');
  }
  assert.ok(V.placeInRect(1920, 1080, W, H, full, 'cover', { x: 0.1 }).crop.left < V.placeInRect(1920, 1080, W, H, full, 'cover', { x: 0.9 }).crop.left, 'a focus to the left keeps the left');
  // Fit: the whole picture, bars above and below.
  const fit = V.shownRect(1920, 1080, W, H, V.placeInRect(1920, 1080, W, H, full, 'fit'));
  near(fit.w, W, 0.6);
  near(fit.h, (W * 1080) / 1920, 0.6);
  // Picture-in-picture: inside the frame, in its corner, with margins.
  const [, inset] = V.layoutRects('pip', 2, 1920, 1080, { corner: 'tr', size: 0.3 });
  near(inset.w, 576, 0.01);
  assert.ok(inset.x + inset.w <= 1920 - 40 && inset.y >= 40);
  const pip = V.shownRect(1920, 1080, 1920, 1080, V.placeInRect(1920, 1080, 1920, 1080, inset));
  near(pip.x, inset.x, 0.6);
  near(pip.w, inset.w, 0.6);
  // Grid of 4: 2×2 with gaps, each cell filled.
  const g = V.layoutRects('grid', 4, 1920, 1080, { gap: 10 });
  assert.equal(g.length, 4);
  near(g[1].x, 965, 0.01);
  near(g[3].y, 545, 0.01);
  // Close-up: zoomed in further than cover.
  const p = V.newProject(1080, 1080, 30);
  p.media = [media('v1', 'video')];
  const c = V.baseClip(p.tracks[0].id, 'media', 'v1', 0, 2);
  c.mediaId = 'v1';
  V.applyLayout(p, [c], 'closeup', { zoom: 1.5, focus: [{ x: 0.5, y: 0.5 }] });
  const cover = V.placeInRect(1920, 1080, 1080, 1080, { x: 0, y: 0, w: 1080, h: 1080 });
  near(c.props.scale / cover.scale, 1.5, 0.01);
  // The tall safe box keeps clear of the platform buttons; text is clamped inside it.
  const sa = V.safeArea(1080, 1920);
  assert.ok(sa.y >= 1920 * 0.12 && sa.y + sa.h <= 1920 * 0.8 && sa.x + sa.w <= 1080 * 0.9);
  assert.equal(V.clampToSafe(900, 100, 1080, 1920), Math.round(sa.y + sa.h - 50 - 960));
});

test('caption looks: styles, word timing, splitting and reading load', () => {
  const k = V.captionStyle('karaoke', 1080, 1920, { accent: '#FFD400' });
  assert.equal(k.karaoke.mode, 'current');
  assert.equal(k.y, 192);
  assert.equal(k.style.size, 64);
  assert.equal(V.captionStyle('highlight', 1080, 1920).karaoke.mode, 'box');
  assert.equal(V.captionStyle('reveal', 1080, 1920).karaoke.mode, 'reveal');
  assert.equal(V.captionStyle('pop', 1080, 1920).karaoke.pop, true);
  assert.equal(V.captionStyle('boxed', 1920, 1080).karaoke, null);
  assert.equal(V.captionStyle('subtitle', 1920, 1080).y, Math.round(1080 * 0.36));
  assert.equal(V.captionStyle('subtitle', 1080, 1920, { y: 0.3 }).y, Math.round(1920 * 0.13), 'a tall frame keeps captions out of the buttons');
  // Word times: from 0, increasing, longer words take longer, all inside the cue.
  const t = V.estimateWordTimes('a wonderful day', 3);
  assert.equal(t[0], 0);
  assert.ok(t[1] > t[0] && t[2] > t[1] && t[2] < 3);
  assert.ok(t[2] - t[1] > t[1] - t[0], 'wonderful takes longer than a');
  const parts = V.splitCue({ start: 10, end: 13, text: 'one two three four five' }, 2);
  assert.deepEqual(parts.map((x) => x.text), ['one two', 'three four', 'five']);
  near(parts[0].start, 10);
  near(parts[2].end, 13);
  for (let i = 1; i < parts.length; i++) near(parts[i].start, parts[i - 1].end, 1e-6, 'back to back');
  assert.ok(parts.every((x) => x.words[0] === 0));
  // Reading load: long lines, too many words, too fast.
  const probs = V.readingProblems([{ start: 0, end: 2, text: 'fine caption' }, { start: 2, end: 2.5, text: 'way too many words in this one' }, { start: 3, end: 5, text: 'a'.repeat(50) }], 4);
  assert.equal(probs.length, 2);
  assert.match(probs[0], /7 words.*s a word/);
  assert.match(probs[1], /42 characters/);
  assert.equal(V.superSeconds('three word super'), 1.4);
});

test('finish: shake is smooth, bounded and repeatable; motion blur follows the move; letterbox bars; the flash transition', () => {
  assert.deepEqual(V.shakeAt(0, 6, 1.3), { dx: 0, dy: 0, rot: 0, zoom: 1 });
  let maxD = 0;
  let maxStep = 0;
  let prev = V.shakeAt(100, 6, 0);
  for (let t = 1 / 60; t < 5; t += 1 / 60) {
    const s = V.shakeAt(100, 6, t);
    maxD = Math.max(maxD, Math.abs(s.dx), Math.abs(s.dy));
    maxStep = Math.max(maxStep, Math.abs(s.dx - prev.dx));
    assert.ok(s.zoom >= 1 + Math.max(Math.abs(s.dx), Math.abs(s.dy)) * 2 - 1e-9, 'zoomed enough to hide the edges');
    prev = s;
  }
  assert.ok(maxD <= 0.02 + 1e-9 && maxD > 0.01, `about 2% at 100 (${maxD})`);
  assert.ok(maxStep < maxD * 0.5, `smooth: no jumps (${maxStep} a frame at most, ${maxD} at most)`);
  assert.deepEqual(V.shakeAt(50, 6, 2.2), V.shakeAt(50, 6, 2.2));
  const c = V.baseClip('t', 'media', 'c', 0, 2);
  c.motionBlur = 100;
  assert.equal(V.motionBlurAt(c, 1, 30, 1920, 1080), 0, 'not moving: no blur');
  c.kf.x = [{ t: 0, v: 0, ease: 'linear' }, { t: 1, v: 600, ease: 'linear' }];
  const mb = V.motionBlurAt(c, 0.5, 30, 1920, 1080);
  near(mb, (20 * 0.5) / 3, 1e-6, '20 px a frame at a 180° shutter');
  c.motionBlur = 50;
  near(V.motionBlurAt(c, 0.5, 30, 1920, 1080), mb / 2, 1e-6);
  const u = V.adjustUniforms({ letterbox: 2.39 }, 0, 30, 1920, 1080, 1);
  near(u.letterbox, (1 - 1.7778 / 2.39) / 2, 1e-3);
  assert.equal(V.adjustActive({}), false);
  assert.equal(V.adjustActive({ colour: { contrast: 5 } }), true);
  // Flash: a hard cut at the middle under a white flash.
  const a = V.layerMod({ role: 'A', type: 'flash', dir: 'left', p: 0.6, lone: false }, 1920, 1080);
  const b = V.layerMod({ role: 'B', type: 'flash', dir: 'left', p: 0.4, lone: false }, 1920, 1080);
  assert.equal(a.hidden, true);
  assert.equal(b.hidden, true);
  assert.ok(V.layerMod({ role: 'B', type: 'flash', dir: 'left', p: 0.5, lone: false }, 1920, 1080).dip.alpha > 0.85);
});

test('stand-in sound effects: real WAVs at -1 dBFS, whoosh peaking in the middle', () => {
  for (const k of V.SFX_KINDS) {
    const s = V.synthSfx(k);
    let peak = 0;
    for (const v of s) peak = Math.max(peak, Math.abs(v));
    near(peak, 0.891, 0.002, k);
    const w = V.wavOf(s);
    const dv = new DataView(w.buffer);
    assert.equal(String.fromCharCode(...w.slice(0, 4)), 'RIFF');
    assert.equal(dv.getUint32(24, true), 48000);
    assert.equal(dv.getUint32(40, true), s.length * 2);
  }
  const wh = V.synthSfx('whoosh');
  const rms = (a, b) => Math.sqrt(wh.slice(a, b).reduce((x, v) => x + v * v, 0) / (b - a));
  const n = wh.length;
  assert.ok(rms(n * 0.4, n * 0.6) > 3 * rms(0, n * 0.1), 'loudest in the middle');
});

test('pickStyle and overrides', () => {
  assert.equal(V.pickStyle({ format: 'ad' }), 'punchy_ad');
  assert.equal(V.pickStyle({ format: 'ad', brief: 'A customer testimonial for our app' }), 'ugc');
  assert.equal(V.pickStyle({ format: 'video', brief: 'How it works: our new oven, explained' }), 'explainer');
  assert.equal(V.pickStyle({ format: 'short' }), 'cinematic');
  assert.equal(V.pickStyle({ format: 'music' }), 'music_video');
  assert.equal(V.pickStyle({ format: 'podcast' }), 'podcast');
  assert.equal(V.pickStyle({ format: 'product' }), 'product_demo');
  assert.equal(V.pickStyle({ aspect: '16:9' }), 'cinematic');
  assert.equal(V.pickStyle({}), 'punchy_ad');
  const o = V.withOverrides(V.styleById('punchy_ad'), { transitions: { allowed: ['dissolve'] }, punchIn: null, captions: { look: 'pop' } });
  assert.deepEqual(o.transitions.allowed, ['dissolve']);
  assert.equal(o.transitions.per30, 3, 'the rest of the nested value kept');
  assert.equal(o.punchIn, null);
  assert.equal(o.captions.words, 3);
  assert.equal(V.styleById('punchy_ad').punchIn !== null, true, 'the preset itself unchanged');
  assert.throws(() => V.resolveStyle('nope'), /Style must be one of/);
  // Kea 0.151: "auto" and "free" are no preset; the brief's or guidelines' words shape the free base.
  assert.equal(V.resolveStyle({ id: 'auto', format: 'music' }).id, 'free');
  const slow = V.resolveStyle({ id: 'free', guidelines: 'slow and calm, handwritten captions, soft dissolves' });
  assert.equal(slow.shot.median, 3.4);
  assert.equal(slow.text.font, 'Segoe Print');
  assert.deepEqual(slow.transitions.allowed, ['dissolve']);
  // A preset is a starting point the guidelines adjust; explicit overrides win over both.
  const adj = V.resolveStyle({ id: 'punchy_ad', guidelines: 'no transitions, hard cuts', captions: { look: 'clean' } });
  assert.deepEqual([adj.id, adj.transitions.allowed, adj.captions.look], ['punchy_ad', [], 'clean']);
});

test('shot matching: exposure, white balance and saturation toward the hero, within limits', () => {
  const hero = { median: 50, r: 50, g: 50, b: 50, saturation: 30 };
  assert.deepEqual(V.matchGrade({ ...hero }, hero), {}, 'already matching');
  assert.deepEqual(V.matchGrade({ median: 45, r: 50.5, g: 50, b: 49.5, saturation: 29 }, hero), {}, 'inside the tolerances');
  const dark = V.matchGrade({ median: 25, r: 50, g: 50, b: 50, saturation: 30 }, hero);
  assert.equal(dark.exposure, 1, 'one stop up');
  assert.equal(V.matchGrade({ median: 10, r: 50, g: 50, b: 50, saturation: 30 }, hero).far, true, 'over a stop: make it again');
  const warm = V.matchGrade({ median: 50, r: 56, g: 50, b: 44, saturation: 30 }, hero);
  assert.ok(warm.temperature < 0, 'a warm shot is cooled');
  assert.equal(warm.temperature, -40, 'limited to ±40');
  const green = V.matchGrade({ median: 50, r: 48, g: 54, b: 48, saturation: 30 }, hero);
  assert.ok(green.tint > 0, 'a green cast gets magenta tint');
  assert.equal(V.matchGrade({ median: 50, r: 50, g: 50, b: 50, saturation: 20 }, hero).saturation, 30, 'saturation up, capped');
  assert.deepEqual(V.addGrade({ ...V.NEUTRAL_COLOUR, temperature: 10, contrast: 5 }, { temperature: -20, exposure: 0.5 }), { ...V.NEUTRAL_COLOUR, temperature: -10, contrast: 5, exposure: 0.5 });
  assert.equal(V.heroOf([{ id: 'a', seconds: 2 }, { id: 'b', seconds: 3 }, { id: 'c', seconds: 3 }]).id, 'b');
});
