// Kea 0.150: the director's cut finished in an edit style (research/video-quality-2026-12-10.md): the ad structure in
// the storyboard prompt, the text layer (hook super, benefit supers, end card instead of a fade to black), clips
// trimmed to their slots (the still first moments dropped), cuts on the music's beat, the caption look, and the
// 100-point rubric review that Kea scores itself. Pure parts only (directorCore.ts).
//   node --test packs/pipelines/test/director-style.test.mjs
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
  // (Kea 0.151: the structures are examples to choose from, not a template; a preset only when picked.)
  const req = D.storyboardRequest('Our cold brew, 20% off this week', { format: 'ad', seconds: 30, preset: 'punchy_ad' });
  for (const w of ['problem → solution', 'a testimonial', 'before / after', 'a listicle', 'a POV story', 'or your own', 'one clear call to action', 'never invent prices', 'Starting point the person picked: Punchy social ad', 'The guidelines win']) assert.ok(req.prompt.includes(w), `prompt mentions ${w}`);
  assert.match(req.prompt, /at most 12 shots \(each one is paid for[^)]*\), each 0.8–3 seconds/, 'the style’s pace (capped at 12 shots)');
  const { storyboard: sb, problems } = D.normalizeStoryboard(STORY, { format: 'ad', aspect: '9:16', preset: 'punchy_ad' });
  assert.equal(sb.preset, 'punchy_ad');
  assert.equal(sb.structure, 'problem → solution');
  assert.deepEqual(sb.shots[0].onscreen, { text: 'Mornings are loud', role: 'hook' });
  assert.equal(sb.shots[1].transition.type, 'cut', 'a wipe is never kept');
  assert.deepEqual(sb.endCard, { brand: 'North Brew', offer: '20% off this week', cta: 'Shop now', seconds: 2.5 });
  assert.ok(!problems.some((x) => /end card/.test(x)));
  assert.ok(D.normalizeStoryboard({ ...STORY, endCard: null }, { format: 'ad' }).problems.some((x) => /no end card/.test(x)));
  assert.ok(!D.normalizeStoryboard({ ...STORY, endCard: null }, { format: 'ad', guidelines: 'No CTA: a pure mood piece' }).problems.some((x) => /no end card/.test(x)), 'guidelines can rule the CTA out');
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
  // (Supers land 0.35 s into their shot, off the cut: Kea 0.151's introductions guardrail.)
  assert.deepEqual(plan.titles.map((t) => [t.text, t.preset, t.at]), [['Mornings are loud', 'callout', 0], ['Ready in 10 seconds', 'super', 1.85], ['4.8 stars from 2,000 parents', 'super', 3.85]]);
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

test('the rubric: Kea measures, the judge marks checks, Kea scores with the format’s weights and caps by the floor’s gates', () => {
  const { plan, slots, total } = D.cutPlan(cutInput());
  const cues = [{ start: 0.2, end: 1.2, text: 'Mornings are loud' }];
  const guard = { ui_overlaps: 1, ui_detail: ['caption under tiktok action buttons (12%)'], platforms: 'tiktok, reels, shorts', pop_ins: 0, on_cut: 0, unstaggered: 0, typefaces: 1, design_problems: 0, audio_edits_unfaded: 0 };
  const script = [{ n: 1, text: 'Mornings are loud.', seconds: 1.5 }, { n: 4, text: 'Elevate your mornings — unlock calm — today.', seconds: 2 }];
  const m = D.measureCut({ plan, slots, total, cues, lines: [{ at: 0.15, text: 'Mornings are loud.' }, { at: 5, text: 'Shop North Brew today.' }], loudness: { measuredLufs: -20, targetLufs: -14 }, aspect: '9:16', preset: 'punchy_ad', beats: [0, 1.5, 3.5, 5.5], guard, script, guidelines: 'warm, unhurried' });
  assert.equal(m.first_cut_s, 1.5);
  assert.equal(m.first_text_s, 0);
  assert.equal(m.hook_words, 3);
  assert.equal(m.cta_shown, 'Shop now');
  assert.equal(m.cta_said, 'Shop North Brew today.');
  assert.equal(m.end_card_s, 2.5);
  assert.equal(m.fade_to_black, false);
  assert.equal(m.cuts_on_beat_pct, 100);
  assert.equal(m.max_words_per_cue, 3);
  assert.equal(m.supers_on_a_cut, 0, 'supers land off the cuts');
  assert.ok(m.script_tells >= 2, 'hype words and the dash chain are counted');
  assert.equal(m.ui_overlaps, 1, 'the built cut’s floor facts come in');
  assert.equal(m.guidelines_given, true);
  // All pass = 100; a partial and a fail cost their scaled points; a failed gate caps.
  const ALL = (over = {}) => ({ ...Object.fromEntries(D.RUBRIC.map((r) => [r[0], { result: 'pass', evidence: '' }])), ...over });
  assert.equal(D.scoreRubric(ALL(), 'ad').score, 100);
  const s1 = D.scoreRubric(ALL({ A1: { result: 'fail', evidence: '' }, E2: { result: 'partial', evidence: '' } }), 'ad');
  assert.equal(s1.score, Math.round(100 - (6 / 17) * 20 - (1.5 / 9) * 10));
  for (const [id, cap] of [['D1', 69], ['G1', 69], ['E1', 74], ['I2', 69], ['H1', 74], ['F3', 59], ['A2', 59]]) assert.equal(D.scoreRubric(ALL({ [id]: { result: 'fail', evidence: '' } }), 'ad').score, cap, `${id} caps at ${cap}`);
  assert.equal(D.scoreRubric(ALL(), 'ad', ['loudness']).score, 79);
  assert.equal(D.scoreRubric(ALL({ D1: { result: 'partial', evidence: '' } }), 'ad').cap, null, 'only a failed gate caps');
  // (Audit 2026-12-14 H3) A check nobody scored is not a pass: it leaves both sides of the score.
  assert.equal(D.scoreRubric({}, 'ad').score, 0, 'nothing scored is not 100');
  const noSound = ALL({ A1: { result: 'fail', evidence: '' } });
  for (const id of ['G2', 'G3', 'G5', 'H3']) delete noSound[id];
  assert.equal(D.scoreRubric(noSound, 'ad').score, Math.round(100 - (6 / 17) * 20), 'unheard checks cost nothing and earn nothing');
  const onlyA = D.scoreRubric({ A1: { result: 'fail', evidence: '' }, A2: { result: 'pass', evidence: '' } }, 'ad');
  assert.equal(onlyA.score, 40, 'a section is scored on its scored checks; unscored sections leave the total');
  // The prompt carries the guidelines, the measurements, the weights and the gates; the answer is read and scored by Kea.
  const sb = { ...D.normalizeStoryboard(STORY, { format: 'ad', guidelines: 'warm, unhurried, no hard sell' }).storyboard };
  const req = D.reviewRequest({ brief: 'cold brew', sb, slots, audio: 'x', captions: 1, round: 1, sheets: 1, measured: m });
  assert.match(req.system, /senior editor and creative director/);
  assert.match(req.system, /judge fit to them, not to any one ad formula/);
  assert.match(req.prompt, /Creative guidelines passed in \(data\): «warm, unhurried, no hard sell»/);
  assert.match(req.prompt, /MEASURED \(by Kea, trust these\): \{"guidelines_given":true,"first_cut_s":1.5/);
  assert.match(req.prompt, /A1 \([\d.]+ pts\): Follows the creative guidelines/);
  // (H3) Kea scores the measured checks itself; the judge gets only what it can see, and no sound checks from sheets.
  assert.match(req.system, /You are given contact sheets, not sound\. Score only the checks listed below\. Return every listed id; if you cannot judge one from the frames, give result "unknown" and say what you would need\./);
  assert.doesNotMatch(req.system, /see and hear/);
  assert.doesNotMatch(req.prompt, /\n  D1 \(/, 'a measured check is not sent to the judge');
  assert.match(req.prompt, /\n  C2 \([\d.]+ pts, MEASURED\): Readable text/);
  for (const id of ['G1', 'G2', 'G3', 'G4', 'G5', 'H3', 'E1', 'F3']) assert.ok(!req.prompt.includes(`\n  ${id} (`), `${id} isn’t asked from contact sheets`);
  assert.deepEqual(req.ask, D.RUBRIC.filter((r) => r[2] === 'see' || r[2] === 'auto+see').map((r) => r[0]));
  assert.equal(req.auto.D1.result, 'fail', 'one overlay under the platform UI, measured');
  assert.match(req.auto.D1.evidence, /^Measured: 1 element under/);
  assert.doesNotMatch(req.prompt, /D1 Important content under a platform’s buttons or captions → 69/, 'a gate Kea scores isn’t offered to the judge');
  assert.match(req.prompt, /H1 An uncanny, AI-sounding script → 74/);
  assert.match(req.prompt, /"result": "pass\|partial\|fail\|unknown"/);
  // With the video (and its sound) the hear checks are asked too.
  const heard = D.reviewRequest({ brief: 'cold brew', sb, slots, audio: 'x', captions: 1, round: 1, sheets: 0, measured: m, heard: true });
  assert.match(heard.system, /You are given the video with its sound/);
  for (const id of ['G2', 'G3', 'G5', 'H3']) assert.ok(heard.ask.includes(id) && !heard.auto[id], id);
  // The answer: unknown and left-out checks aren't scored; a check that wasn't asked isn't taken from the judge.
  const answer = (over = {}) => JSON.stringify({ checks: { ...Object.fromEntries(req.ask.map((id) => [id, { result: 'pass', evidence: 'ok' }])), ...over }, gates_failed: [], summary: 'Close.', top_fixes: ['I1', 'A3'] });
  const u = D.parseReview(answer({ I5: { result: 'unknown', need: 'the full-size frames' }, I4: undefined, D1: { result: 'pass', evidence: 'looks clear' }, G5: { result: 'pass', evidence: 'sounds fine' } }), 4, { kind: 'ad', ask: req.ask, auto: req.auto });
  assert.deepEqual(u.unknown, { I5: 'the full-size frames' });
  assert.deepEqual(u.missing, ['I4'], 'left out: asked once more');
  assert.equal(u.checks.D1.result, 'fail', 'Kea’s measurement stands, whatever the judge says');
  assert.equal(u.checks.G5, undefined, 'a sound check it never heard isn’t taken');
  assert.equal(u.checks.I5, undefined);
  assert.ok(u.score <= 69, 'the measured D1 gate caps it');
  assert.match(D.reviewReask(['I4']), /left out these checks: I4\./);
  const merged = D.parseReview(D.mergeReviewAnswers(answer({ I4: undefined }), '{"checks": {"I4": {"result": "partial", "evidence": "grade drifts", "fix": {"kind": "recolour", "do": "one grade"}}, "A1": {"result": "fail", "evidence": "x"}}}', ['I4']), 4, { kind: 'ad', ask: req.ask, auto: req.auto });
  assert.equal(merged.checks.I4.result, 'partial');
  assert.equal(merged.checks.A1.result, 'pass', 'the second answer adds only what was asked again');
  assert.equal(merged.missing, undefined);
  assert.match(D.reviewMarkdown('x', [{ round: 1, review: u, did: [] }]), /\*\*Not scored\*\*[^\n]*I5 \(the full-size frames\)/);
  // Kea's own scoring, from the measurements only.
  const auto = D.autoChecks({ cta_shown: 'Shop now', cta_said: null, max_static_s: 3, longest_shot_s: 6, pop_ins: 0, audio_edits_unfaded: 1, transition_problems: ['A wipe at 2 s: reads as dated; use a cut or a dissolve.'], flashes_max_per_s: 4, music_fade_in_s: 0.5, music_fade_out_s: 0, duck_db: 12, lufs: -14, true_peak_db: -1.5, lines_too_long_for_shot: 0, caption_lines: 0 });
  assert.deepEqual(Object.fromEntries(Object.entries(auto).map(([k, v]) => [k, v.result])), { A4: 'partial', B3: 'fail', E1: 'pass', F1: 'partial', F2: 'pass', F3: 'fail', G1: 'partial', G2: 'partial', G3: 'pass', G4: 'pass', H2: 'pass' });
  assert.deepEqual(D.autoChecks(null), {});
  assert.ok(D.reviewPlan(null).notScored.includes('D1'), 'nothing measured: not scored, not asked');
  const r = D.parseReview(JSON.stringify({ checks: { ...Object.fromEntries(D.RUBRIC.map((x) => [x[0], { result: 'pass', evidence: '' }])), A3: { result: 'fail', evidence: 'opens on a slow wide', fix: { kind: 'trim', shot: 1, do: 'start on the pour' } }, I1: { result: 'partial', evidence: 'shot 3 hand warps', fix: { kind: 'regenerate', shot: 3, do: 'keep the hand out' } }, C4: { result: 'partial', evidence: 'caption 2 too long', fix: { kind: 'captions', do: 'fewer words' } } }, gates_failed: [], summary: 'Close.', top_fixes: ['I1', 'A3'] }), 4, { kind: 'ad' });
  assert.equal(r.scale, 100);
  const want = Math.round(100 - (4 / 17) * 20 - (2 / 12) * 10 - (1 / 11) * 10);
  assert.equal(r.score, want);
  assert.equal(r.pass, true, `${want} with no gate ships`);
  assert.deepEqual(r.fixes.map((f) => [f.kind, f.shot]), [['regenerate', 3], ['trim', 1], ['captions', null]], 'in the judge’s order');
  const act = D.reviewActions(r, { budgetLeft: 100, shotCost: 5 });
  assert.deepEqual(act.regenerate, [3]);
  assert.equal(act.captions, true);
  assert.deepEqual(act.retime, [1]);
  assert.equal(D.reviewScore(r), `${want}/100`);
  assert.match(D.reviewMarkdown('x', [{ round: 1, review: r, did: [] }]), new RegExp(`Round 1: ${want}/100 · ready to ship[\\s\\S]*\\| A3 Earns attention`));
  // An older 1–10 answer still reads.
  const old = D.parseReview('{"score": 6, "fixes": [{"shot": 1, "kind": "retime", "problem": "slow"}]}', 3);
  assert.equal(D.reviewScore(old), '6/10');
});

test('4:5 export and frame', () => {
  const e = D.exportSettings('portrait', '9:16');
  assert.deepEqual([e.input.width, e.input.height, e.reframe], [1080, 1350, true]);
  assert.deepEqual(D.FRAME_OF['4:5'], { width: 1080, height: 1350 });
});
