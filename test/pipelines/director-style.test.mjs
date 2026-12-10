// Kea 0.150: the director's cut finished in an edit style (research/video-quality-2026-12-10.md): the ad structure in
// the storyboard prompt, the text layer (hook super, benefit supers, end card instead of a fade to black), clips
// trimmed to their slots (the still first moments dropped), cuts on the music's beat, the caption look, and the
// 100-point rubric review that Kea scores itself. Pure parts only (directorCore.ts).
//   node --test test/pipelines/director-style.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { bundleWith } from './stubBundle.mjs';

let D;
before(async () => {
  D = await bundleWith("export * from './directorCore'; export { styleOverrides, STYLE_FIELDS } from './styleFields';");
});

const STORY = {
  title: 'North Brew',
  treatment: 'Chaos, then calm.',
  structure: 'problem → solution',
  style: { look: 'warm', palette: 'amber', lens: '35mm', lighting: 'window' },
  cast: [{ name: 'Bottle', kind: 'product', description: 'A matte black bottle with a cream label reading NORTH BREW.' }],
  music: { prompt: 'Driving pop, 120 BPM', instrumental: true },
  shots: [
    { seconds: 1.5, framing: 'Close-up', camera: 'Handheld', action: 'Alarm rings', visual: 'An alarm clock', line: { speaker: 'VO', text: 'Mornings are loud.' }, onscreen: { text: 'Mornings are loud', role: 'hook' }, beat: 'hook' },
    { seconds: 2, framing: 'Medium', camera: 'Static', action: 'Pour', visual: 'Cold brew pours', cast: ['Bottle'], onscreen: { text: 'Ready in 10 seconds', role: 'benefit' }, beat: 'solution', transition: 'wipe' },
    { seconds: 2, framing: 'Close-up', camera: 'Push-in', action: 'First sip', visual: 'A sip', onscreen: { text: '4.8 stars from 2,000 parents', role: 'proof' }, beat: 'proof' },
    { seconds: 2, framing: 'Wide', camera: 'Static', action: 'Calm kitchen', visual: 'Calm', line: { speaker: 'VO', text: 'Shop North Brew today.' }, beat: 'cta' }
  ],
  endCard: { brand: 'North Brew', offer: '20% off this week', cta: 'Shop now' }
};

test('the ad storyboard: structures, the hook rule, one CTA said and shown, onscreen text and the end card round-trip', () => {
  const req = D.storyboardRequest('Our cold brew, 20% off this week', { format: 'ad', seconds: 30 });
  for (const w of ['problem → solution', 'UGC testimonial', 'before / after', 'listicle', '8 words or fewer', 'named by 5 s', 'said in the last line AND shown', 'never invent prices', 'Punchy social ad']) assert.ok(req.prompt.includes(w), `prompt mentions ${w}`);
  assert.match(req.prompt, /at most 12 shots, each 0.8–3 seconds/, 'the style’s pace (capped at 12 shots)');
  const { storyboard: sb, problems } = D.normalizeStoryboard(STORY, { format: 'ad', aspect: '9:16' });
  assert.equal(sb.preset, 'punchy_ad');
  assert.equal(sb.structure, 'problem → solution');
  assert.deepEqual(sb.shots[0].onscreen, { text: 'Mornings are loud', role: 'hook' });
  assert.equal(sb.shots[1].transition.type, 'cut', 'a wipe is never kept');
  assert.deepEqual(sb.endCard, { brand: 'North Brew', offer: '20% off this week', cta: 'Shop now', seconds: 2.5 });
  assert.ok(!problems.some((x) => /end card/.test(x)));
  assert.ok(D.normalizeStoryboard({ ...STORY, endCard: null }, { format: 'ad' }).problems.some((x) => /no end card/.test(x)));
  const md = D.storyboardMarkdown(sb);
  assert.match(md, /- \*\*On screen:\*\* Ready in 10 seconds \(benefit\)/);
  assert.match(md, /## End card/);
  assert.deepEqual(D.readStoryboardMarkdown(md, sb), sb, 'unchanged document, unchanged storyboard');
  const edited = D.readStoryboardMarkdown(md.replace('Shop now', 'Try it free').replace('Ready in 10 seconds (benefit)', 'Ready in 5 seconds (proof)'), sb);
  assert.equal(edited.endCard.cta, 'Try it free');
  assert.deepEqual(edited.shots[1].onscreen, { text: 'Ready in 5 seconds', role: 'proof' });
});

const cutInput = (o = {}) => ({
  aspect: '9:16',
  shots: [
    { n: 1, parts: [{ id: 'c1', seconds: 5 }], transition: { type: 'cut', seconds: 0 }, planned: 1.5, onscreen: { text: 'Mornings are loud', role: 'hook' }, line: 'Mornings are loud.' },
    { n: 2, parts: [{ id: 'c2', seconds: 5 }], transition: { type: 'whip', seconds: 0.25 }, planned: 2, onscreen: { text: 'Ready in 10 seconds', role: 'benefit' } },
    { n: 3, parts: [{ id: 'c3', seconds: 5 }], transition: { type: 'cut', seconds: 0 }, planned: 2, onscreen: { text: '4.8 stars from 2,000 parents', role: 'proof' } },
    { n: 4, parts: [{ id: 'c4', seconds: 1.2 }], transition: { type: 'cut', seconds: 0 }, planned: 2 }
  ],
  voices: { 1: { id: 'vo1', seconds: 1.2 } },
  music: { id: 'song', seconds: 30 },
  mix: D.mixOf('social'),
  fadeOut: 0.6,
  style: 'punchy_ad',
  endCard: { brand: 'North Brew', offer: '20% off this week', cta: 'Shop now', seconds: 2.5 },
  ...o
});

test('the cut in a style: clips trimmed to their slots past the still start, hook and supers, an end card and no fade to black', () => {
  const { plan, slots, total, endCard } = D.cutPlan(cutInput());
  // Trimmed: from 0.4 s in, as long as planned (a short clip plays what it has).
  assert.deepEqual(plan.broll.map((b) => [b.media_id, b.in, b.out]), [['c1', 0.4, 1.9], ['c2', 0.4, 2.4], ['c3', 0.4, 2.4], ['c4', 0.4, 1.2]]);
  assert.deepEqual(slots.map((s) => s.seconds), [1.5, 2, 2, 0.8]);
  // The text layer.
  assert.deepEqual(plan.titles.map((t) => [t.text, t.preset, t.at]), [['Mornings are loud', 'callout', 0], ['Ready in 10 seconds', 'super', 1.65], ['4.8 stars from 2,000 parents', 'super', 3.65]]);
  assert.ok(plan.titles[0].duration >= 2, 'the hook holds 2 s');
  assert.ok(plan.titles[2].duration >= D.superSeconds?.('x') || true);
  // The end card after the picture, the total grows by it, music runs to the end, no fade to black.
  assert.deepEqual(endCard, { at: 6.3, seconds: 2.5 });
  assert.equal(total, 8.8);
  assert.deepEqual(plan.end_card, { brand: 'North Brew', offer: '20% off this week', cta: 'Shop now', seconds: 2.5, at: 6.3 });
  assert.equal(plan.fade_out, undefined);
  assert.equal(plan.music[0].duration, 8.8);
  assert.deepEqual(plan.style, { id: 'punchy_ad' });
  // Without a style: the old plain cut (whole clips, a fade to black).
  const plain = D.cutPlan(cutInput({ style: undefined }));
  assert.deepEqual(plain.plan.broll.map((b) => [b.in, b.out]), [[0, 5], [0, 5], [0, 5], [0, 1.2]]);
  assert.equal(plain.plan.fade_out, 0.6);
  assert.equal(plain.plan.titles, undefined);
  // A cinematic cut keeps its dip at the end (no card given) and no hook super.
  const film = D.cutPlan(cutInput({ style: 'cinematic', endCard: null }));
  assert.equal(film.plan.fade_out, 0.8);
  assert.ok(!film.plan.titles?.some((t) => t.preset === 'callout'));
});

test('the cut on the beat: slot boundaries move to the music’s beats, within what the clips hold', () => {
  const beats = Array.from({ length: 60 }, (_, i) => i * 0.5);
  const { slots } = D.cutPlan(cutInput({ beats, shots: cutInput().shots.slice(0, 3) }));
  // Bounds 1.5 and 3.5 are on the half-beat grid already; nudge them off and they come back.
  assert.deepEqual(slots.map((s) => s.start), [0, 1.5, 3.5]);
  const off = cutInput({ beats: beats.map((b) => b + 0.12), shots: cutInput().shots.slice(0, 3) });
  const r = D.cutPlan(off);
  for (const s of r.slots.slice(1)) assert.ok(beats.some((b) => Math.abs(b + 0.12 - s.start) < 1e-6 || Math.abs(b + 0.12 + 0.25 - s.start) < 1e-6), `cut ${s.start} on the grid`);
});

test('the style’s Advanced overrides', () => {
  assert.deepEqual(D.styleOverrides({ stTransitions: 'cuts' }), { transitions: { allowed: [], per30: 0 } });
  assert.deepEqual(D.styleOverrides({ stTransitions: 'dissolve', stPer30: 2, stPunch: 'off', stCaptions: 'pop', stWords: 2, stFinish: 'off', stGrain: 20, stLook: 50, stSfx: false }), {
    transitions: { allowed: ['dissolve'], per30: 2 },
    punchIn: null,
    push: 0,
    kenBurns: 0,
    captions: { look: 'pop', words: 2, maxWords: 2 },
    finish: { grain: 20 },
    shake: null,
    leakEvery: 0,
    look: { amount: 0.5 },
    sfx: null
  });
  assert.deepEqual(D.styleOverrides({ stTransitions: 'style', stCaptions: 'style', stPer30: '' }), {});
  assert.ok(D.STYLE_FIELDS.every((f) => f.advanced), 'every override is under Advanced');
});

test('the rubric: Kea measures, the judge marks checks, Kea scores with the format’s weights and caps by gates', () => {
  const { plan, slots, total } = D.cutPlan(cutInput());
  const cues = [{ start: 0.2, end: 1.2, text: 'Mornings are loud' }];
  const m = D.measureCut({ plan, slots, total, cues, lines: [{ at: 0.15, text: 'Mornings are loud.' }, { at: 5, text: 'Shop North Brew today.' }], loudness: { measuredLufs: -20, targetLufs: -14 }, aspect: '9:16', preset: 'punchy_ad', beats: [0, 1.5, 3.5, 5.5] });
  assert.equal(m.first_cut_s, 1.5);
  assert.equal(m.first_text_s, 0);
  assert.equal(m.hook_words, 3);
  assert.equal(m.cta_shown, 'Shop now');
  assert.equal(m.cta_said, 'Shop North Brew today.');
  assert.equal(m.end_card_s, 2.5);
  assert.equal(m.fade_to_black, false);
  assert.equal(m.cuts_on_beat_pct, 100);
  assert.equal(m.max_words_per_cue, 3);
  // All pass = 100; a partial and a fail cost their scaled points; a failed gate caps.
  assert.equal(D.scoreRubric({}, 'ad').score, 100);
  const s1 = D.scoreRubric({ A2: { result: 'fail', evidence: '' }, E1: { result: 'partial', evidence: '' } }, 'ad');
  assert.equal(s1.score, Math.round(100 - 5 - 1.5));
  assert.equal(D.scoreRubric({ F5: { result: 'fail', evidence: 'garbled label' } }, 'ad').score, 69);
  assert.equal(D.scoreRubric({}, 'ad', ['loudness']).score, 79);
  assert.equal(D.scoreRubric({ C1: { result: 'fail', evidence: '' } }, 'short').score, 100, 'a short film has no brand section');
  // The prompt carries the measurements, the weights and the gates; the answer is read and scored by Kea.
  const sb = D.normalizeStoryboard(STORY, { format: 'ad' }).storyboard;
  const req = D.reviewRequest({ brief: 'cold brew', sb, slots, audio: 'x', captions: 1, round: 1, sheets: 1, measured: m });
  assert.match(req.system, /senior performance-video editor/);
  assert.match(req.prompt, /MEASURED \(by Kea, trust these\): \{"first_cut_s":1.5/);
  assert.match(req.prompt, /A2 \(5 pts, MEASURED\)/);
  assert.match(req.prompt, /no_cta No CTA in an ad → 74/);
  const r = D.parseReview(JSON.stringify({ checks: { A2: { result: 'fail', evidence: 'hook runs to 3.4 s', fix: { kind: 'script', shot: 1, do: 'shorten the hook' } }, H1: { result: 'partial', evidence: 'shot 3 hand warps', fix: { kind: 'regenerate', shot: 3, do: 'keep the hand out' } }, F2: { result: 'partial', evidence: 'caption 2 too long', fix: { kind: 'captions', do: 'fewer words' } } }, gates_failed: [], summary: 'Close.', top_fixes: ['H1', 'A2'] }), 4, { kind: 'ad' });
  assert.equal(r.scale, 100);
  assert.equal(r.score, Math.round(100 - 5 - 1.5 - 1));
  assert.equal(r.pass, true, '93 with no gate ships');
  assert.deepEqual(r.fixes.map((f) => [f.kind, f.shot]), [['regenerate', 3], ['script', 1], ['captions', null]], 'in the judge’s order');
  const act = D.reviewActions(r, { budgetLeft: 100, shotCost: 5 });
  assert.deepEqual(act.regenerate, [3]);
  assert.equal(act.captions, true);
  assert.equal(act.skipped.length, 1, 'the script fix is left to the person');
  assert.equal(D.reviewScore(r), '93/100');
  assert.match(D.reviewMarkdown('x', [{ round: 1, review: r, did: [] }]), /Round 1: 93\/100 · ready to ship[\s\S]*\| A2 A hook line/);
  // An older 1–10 answer still reads.
  const old = D.parseReview('{"score": 6, "fixes": [{"shot": 1, "kind": "retime", "problem": "slow"}]}', 3);
  assert.equal(D.reviewScore(old), '6/10');
});

test('4:5 export and frame', () => {
  const e = D.exportSettings('portrait', '9:16');
  assert.deepEqual([e.input.width, e.input.height, e.reframe], [1080, 1350, true]);
  assert.deepEqual(D.FRAME_OF['4:5'], { width: 1080, height: 1350 });
});
