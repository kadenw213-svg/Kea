// Direct a video (Kea 0.149): the directed production flow against stand-ins. No real provider, no real AI, no money.
//   node --test packs/pipelines/test/director.test.mjs
// - The pure parts (directorCore.ts): the storyboard schema and its document round trip, composing the bible into
//   prompts, routing references per provider, picking takes, the mix maths (ducking, LUFS), caption timing, the cut's
//   edit_plan, the review, export settings, the estimate and the budget.
// - The steps themselves (nodes/director.ts) with the real Generate main process against fakeProviders.cjs (playable
//   clips and pictures of the right shape), a stand-in AI (storyboard, judge, review), stand-in frames and a stand-in
//   editor: the whole flow, regenerate-on-fail within the budget, the review loop, the budget cap, and a restart in the
//   middle of the shots without paying twice.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { bundleWith, src } from './stubBundle.mjs';

const require = createRequire(import.meta.url);
const G = (f) => require(path.resolve(src('electron/core/tools/builtin/generate'), f));
const gen = G('index.cjs');
const ghttp = G('http.cjs');
const cred = require(src('electron/core/connect/credAdapter.cjs'));
const { start, KEYS } = require('./fakeProviders.cjs');
const FM = require('./fakeMedia.cjs');

const CONN = { elevenlabs: 'ElevenLabs key', openai: 'OpenAI key', fal: 'fal.ai key', gemini: 'Google Gemini key', runway: 'Runway key', sync: 'sync.so key', kling: 'Kling key' };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-director-'));
let fake;
let D; // directorCore + nodes/director + engine, bundled
const G0 = globalThis;

// ---------- Stand-ins ----------
G0.__dir = { crashWaitFor: null, gens: [] };
G0.__gen = gen;
const API = `
const fs = require('fs');
const path = require('path');
const gen = globalThis.__gen;
export const api = {
  readFile: async (p) => ({ data: new Uint8Array(fs.readFileSync(p)) }),
  writeFile: async (p, d) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, Buffer.from(d)); return true; },
  fileExists: async (p) => fs.existsSync(p),
  pipelinesGen: async (op, args) => {
    try {
      globalThis.__dir.gens.push(op);
      if (op === 'submit') return await gen.submit(args);
      if (op === 'wait') {
        const c = globalThis.__dir.crashWaitFor;
        if (c && c(args)) throw new Error('Kea closed.');
        return await gen.wait({ ...args, pollMs: 20 });
      }
      if (op === 'stop') return gen.stop(args.run);
      return { error: 'no ' + op };
    } catch (e) { return { error: String(e.message || e) }; }
  }
};`;
const STORE = `export const editorRegistry = new Map(); export const useTabs = { getState: () => ({ tabs: [], reveal() {}, addTab() { return 't'; }, updateTab() {} }) }; export const toast = () => {}; export const ask = async () => '';`;

/** The stand-in AI: a storyboard, a judge, a reviewer. Each call is kept (what was sent, with its pictures). */
const AI = { calls: [], judge: null, review: null };
const STORY = {
  title: 'Morning Brew',
  logline: 'A tired parent finds calm in the first sip.',
  treatment: 'Chaos, then calm. Warm light.',
  style: { look: 'warm cinematic, shallow depth of field', palette: 'amber, cream, deep brown', lens: '35mm, f/2', lighting: 'soft window light from the left' },
  cast: [
    { name: 'Mia', kind: 'character', description: 'A woman in her thirties, short dark curly hair, olive skin, oversized cream knit sweater, small gold hoops.' },
    { name: 'Bottle', kind: 'product', description: 'A matte black glass bottle of cold brew with a cream label reading NORTH BREW in serif capitals.' }
  ],
  music: { prompt: 'Warm acoustic guitar, 90 BPM, gentle and hopeful', instrumental: true },
  shots: [
    { seconds: 3, framing: 'Wide shot', camera: 'Handheld', action: 'Mia juggles keys and a lunchbox in a messy kitchen', visual: 'A messy sunlit kitchen, Mia mid-rush', cast: ['Mia', 'Ghost'], line: { speaker: 'VO', text: 'Mornings are loud.' }, transition: 'cut', sfx: ['keys jingling'] },
    { seconds: 4, framing: 'Close-up', camera: 'Slow push-in', action: 'Mia pours cold brew from the bottle into a glass', visual: 'The bottle pouring over ice', cast: ['Mia', 'Bottle'], line: null, transition: 'crossfade', negative: 'no text other than the label' },
    { seconds: 2, framing: 'Medium close-up', camera: 'Static', action: 'Mia sips and smiles', visual: 'Mia takes the first sip', cast: ['Mia'], line: { speaker: 'Mia', text: 'Finally, my five quiet minutes before everything starts.' }, transition: 'dissolve' },
    { seconds: 14, framing: 'Wide shot', camera: 'Slow pull-out', action: 'The kitchen settles in golden light', visual: 'The calm kitchen, the bottle on the counter', cast: ['Bottle'], line: { speaker: 'VO', text: 'North Brew. Calm, poured.' }, transition: 'whip', music: 'swell' }
  ]
};
function defaultJudge(req) {
  const t = req.content.map((b) => (b.type === 'text' ? b.text : '')).join('\n');
  const m = /exactly: (\{[\s\S]*\})$/m.exec(t);
  const shape = m ? m[1] : '{}';
  // Fill every "n" with a score; the first candidate of each set scores highest.
  const out = {};
  const keys = [...shape.matchAll(/"([^"]+)": \{("[^"]+": \{[^}]*\}(?:, )?)+\}/g)];
  for (const k of keys) {
    out[k[1]] = {};
    let i = 0;
    for (const l of k[0].matchAll(/"([^"]+)": \{"intent"/g)) {
      const v = 8 - i++;
      out[k[1]][l[1]] = { intent: v, consistency: v, artifacts: v, composition: v, note: `fine ${l[1]}` };
    }
  }
  return out;
}
const answer = (text) => ({ text, usage: { input: 1000, cacheRead: 2000, cacheWrite: 100, output: 200 }, turns: 1, ms: 5, model: 'claude-opus-5-5', via: 'stand-in' });

let fakeCut = null;
before(async () => {
  fake = await start({ polls: 1, realMedia: true, maxShort: 64 });
  ghttp.setFakeBase(fake.base);
  gen._useBookFile(path.join(tmp, 'jobs.json'));
  cred._setStoreForTests(Object.fromEntries(Object.entries(CONN).map(([p, name]) => [name, { value: KEYS[p], hosts: ['127.0.0.1'] }])));
  D = await bundleWith(
    `export * from '${src('packs/pipelines/lib/directorCore.ts')}'; export * from '${src('packs/pipelines/lib/nodes/director.ts')}'; export { runOf } from '${src('packs/pipelines/lib/engine.ts')}'; import '${src('packs/pipelines/lib/directorSpecs.ts')}'; import '${src('packs/pipelines/lib/aiPresets.ts')}'; export { TEMPLATES } from '${src('packs/pipelines/lib/format.ts')}'; export { specOf } from '${src('packs/pipelines/lib/specs.ts')}';`,
    { 'src/lib/api': API, 'src/store': STORE, 'src/lib/save': 'export const silently = (f) => f();', 'src/lib/open': 'export const openPaths = async () => {};', 'src/lib/google': 'export {};' }
  );
  D.setDirectorAi({
    async sees() {
      return { vision: true, video: false, label: 'Claude' };
    },
    async ask(req) {
      AI.calls.push(req);
      if (req.stage === 'storyboard') return answer('Here is the plan:\n' + JSON.stringify(AI.story || STORY));
      if (req.stage === 'script') return answer(JSON.stringify(AI.script ? AI.script(req) : { lines: [] }));
      if (req.stage === 'review') return answer(JSON.stringify(AI.review ? AI.review(req) : { score: 8, pass: true, summary: 'Ships.', fixes: [] }));
      return answer(JSON.stringify((AI.judge || defaultJudge)(req)));
    }
  });
  const sizes = [];
  const grabs = [];
  D.setFrameTools({
    async grab(p, times, max) {
      sizes.push(max);
      grabs.push(p);
      return times.map(() => ({ data: 'AAAA', mime: 'image/jpeg', width: Math.round(max * 0.5625), height: max }));
    },
    async still(p, max) {
      return { data: 'AAAA', mime: 'image/jpeg', width: max, height: max };
    },
    async sheet(tiles, cols, max) {
      return { data: 'BBBB', mime: 'image/jpeg', width: max, height: max };
    },
    async lastFrame(p, out) {
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, FM.png(64, 112, 'last ' + p));
      return out;
    }
  });
  D.__sizes = sizes;
  D.__grabs = grabs;
  D.setCutOps({
    async build(ctx, p, f) {
      // The editor's bin ids are the file names here.
      const id = (x) => path.basename(x);
      const input = { aspect: f.input.aspect, look: f.input.look, mix: f.input.mix, fadeOut: f.input.fadeOut, shots: f.input.shots.map((s) => ({ n: s.n, lipsync: s.lipsync, transition: s.transition, parts: s.parts.map((x) => ({ id: id(x.path), seconds: x.seconds })), ...(s.still ? { still: { id: id(s.still) } } : {}) })), voices: Object.fromEntries(Object.entries(f.input.voices).map(([n, v]) => [n, { id: id(v.path), seconds: v.seconds }])), music: f.input.music ? { id: id(f.input.music.path), seconds: f.input.music.seconds } : null };
      const r = D.cutPlan(input);
      fakeCut = { input, plan: r.plan, files: f };
      const project = path.join(p.folder, 'cut.keavideo');
      fs.writeFileSync(project, JSON.stringify(r.plan));
      return { project, slots: r.slots, voiceAt: r.voiceAt, total: r.total, loudness: { measuredLufs: -23.4, targetLufs: f.input.mix.target, masterGainDb: 9.4, limiter: true }, captions: 3, notes: [] };
    },
    async exportCut(ctx, project, to, settings, aspect) {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, FM.h264Mp4({ width: Math.round(settings.width / 10), height: Math.round(settings.height / 10), seconds: 1, seedText: to }));
      fakeCut.exported = [...(fakeCut.exported || []), { to, settings, aspect }];
      return to;
    }
  });
});
after(async () => {
  ghttp.setFakeBase('');
  cred._setStoreForTests(null);
  await fake?.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

// ---------- The pure parts ----------
test('storyboard schema: the AI’s answer made safe (cast, transitions, lines that fit, numbering)', () => {
  const { storyboard: sb, problems } = D.normalizeStoryboard(STORY, { aspect: '9:16', maxShots: 8 });
  assert.equal(sb.shots.length, 4);
  assert.deepEqual(sb.shots.map((s) => s.n), [1, 2, 3, 4]);
  assert.deepEqual(sb.shots[0].cast, ['Mia'], 'an unknown name is left out');
  assert.ok(problems.some((p) => /Ghost/.test(p)));
  assert.equal(sb.shots[0].transition.type, 'cut', 'the first shot comes in on a cut');
  // (Kea 0.151: no preset unless the person picks one. The AI's transitions are kept when they're clean: one family
  // (the first stylised one it used), never two in a row, each kind's length range, a quarter of the shot at most.)
  assert.equal(sb.preset, undefined);
  assert.deepEqual(sb.shots.map((s) => s.transition.type), ['cut', 'dissolve', 'cut', 'dissolve']);
  assert.ok(sb.shots.every((s) => s.transition.seconds <= s.seconds * 0.25 + 1e-9));
  // A preset the person picked still applies its policy: punchy's one family is whip/zoom.
  const punchy = D.normalizeStoryboard(STORY, { aspect: '9:16', maxShots: 8, preset: 'punchy_ad' }).storyboard;
  assert.equal(punchy.preset, 'punchy_ad');
  assert.deepEqual(punchy.shots.map((s) => s.transition.type), ['cut', 'whip', 'whip', 'whip']);
  const film = D.normalizeStoryboard(STORY, { aspect: '16:9', preset: 'cinematic' }).storyboard;
  assert.equal(film.shots[1].transition.type, 'dissolve', '"crossfade" becomes the editor’s dissolve');
  assert.equal(film.shots[3].transition.type, 'dissolve', 'one stylised family: the whip becomes a dissolve');
  const wiped = D.normalizeStoryboard({ ...STORY, shots: STORY.shots.map((s, i) => (i === 1 ? { ...s, transition: 'wipe' } : s)) }, { preset: 'cinematic' }).storyboard;
  assert.equal(wiped.shots[1].transition.type, 'cut', 'never a wipe');
  assert.ok(sb.shots[2].seconds >= D.lineSeconds(STORY.shots[2].line.text), 'a shot is at least as long as its line');
  assert.equal(sb.shots[0].line.speaker, 'VO');
  assert.equal(sb.shots[2].line.speaker, 'Mia');
  const cut = D.normalizeStoryboard({ ...STORY, shots: [...STORY.shots, ...STORY.shots, ...STORY.shots] }, { maxShots: 5 });
  assert.equal(cut.storyboard.shots.length, 5);
  assert.ok(D.storyboardRequest('a brief «with» quotes', { format: 'ad' }).prompt.includes('call to action'));
  assert.ok(!/«with»/.test(D.storyboardRequest('a brief «with» quotes').prompt), 'the brief can’t close its own quote');
  assert.deepEqual(D.jsonFrom('Sure:\n```json\n{"a":1}\n```'), { a: 1 });
});

test('the storyboard document round-trips, with the person’s edits read back', () => {
  const sb = D.normalizeStoryboard(STORY).storyboard;
  const md = D.storyboardMarkdown(sb, { estimate: 'x' });
  assert.deepEqual(D.readStoryboardMarkdown(md, sb), sb, 'unchanged document, unchanged storyboard');
  // The editor escapes stars and brackets when it saves; the person changes a line, a framing, and deletes shot 2.
  let edited = md.replace('Mornings are loud.', 'Mornings are \\*so\\* loud.').replace(/## Shot 2[\s\S]*?(?=## Shot 3)/, '').replace('- **Framing:** Wide shot\n- **Camera:** Slow pull-out', '- **Framing:** Aerial shot\n- **Camera:** Slow pull-out');
  const back = D.readStoryboardMarkdown(edited, sb);
  assert.equal(back.shots.length, 3);
  assert.equal(back.shots[0].line.text, 'Mornings are *so* loud.');
  assert.equal(back.shots[2].framing, 'Aerial shot');
  assert.deepEqual(back.shots.map((s) => s.n), [1, 2, 3]);
  assert.equal(D.readStoryboardMarkdown('# nothing', sb), null);
});

test('the bible composes every shot’s prompt: fixed descriptions word for word, the style lock, short motion prompts', () => {
  const sb = D.normalizeStoryboard(STORY).storyboard;
  const b = D.bibleFrom(sb);
  assert.ok(b.seed > 0);
  assert.equal(D.bibleFrom(sb).seed, b.seed, 'the same production keeps its seed');
  const img = D.composeShotPrompt(b, sb.shots[1], { kind: 'image', provider: 'openai' });
  for (const e of b.entries) assert.ok(img.prompt.includes(e.description), `${e.name}’s description word for word`);
  assert.match(img.prompt, /^Close-up, 35mm, f\/2\./);
  assert.ok(img.prompt.includes('palette amber, cream, deep brown'));
  assert.ok(img.prompt.includes('Keep the frame free of: no text other than the label'));
  // (Kea 0.151: the natural-look cues and "no lettering" follow, within the provider's limit.)
  assert.match(img.prompt, /Photographed with a real camera[\s\S]*No captions, titles/);
  const stab = D.composeShotPrompt(b, sb.shots[1], { kind: 'image', provider: 'stability' });
  assert.ok(stab.negative.startsWith('no text other than the label, text, letters'), 'a provider with its own negative field gets it there');
  const motion = D.composeShotPrompt(b, sb.shots[1], { kind: 'motion', provider: 'runway', model: 'gen4.5' });
  assert.ok(!motion.prompt.includes(b.entries[0].description), 'the motion prompt doesn’t describe the picture again');
  assert.match(motion.prompt, /^Slow push-in\. Mia pours/);
  const talk = D.composeShotPrompt(b, sb.shots[2], { kind: 'motion', provider: 'runway', audio: true });
  assert.ok(talk.prompt.includes('Mia says: "Finally'));
  const long = D.composeShotPrompt(b, { ...sb.shots[1], visual: 'x'.repeat(5000) }, { kind: 'video', provider: 'runway', model: 'gen4.5' });
  assert.ok(long.prompt.length <= 1000, 'Runway Gen-4.5 takes 1,000 characters');
  assert.match(D.refPrompt(b.entries[0], b.style), /front view, three-quarter view and profile/);
  assert.deepEqual(D.matchRefs(b.entries, ['C:/x/mia 2.png', 'C:/x/Bottle-front.jpg', 'C:/x/notes.txt', 'C:/x/Mia.webp']), { Mia: ['C:/x/mia 2.png', 'C:/x/Mia.webp'], Bottle: ['C:/x/Bottle-front.jpg'] });
});

test('references are routed per provider', () => {
  const refs = Array.from({ length: 20 }, (_, i) => `C:/r${i}.png`);
  assert.equal(D.routeRefs({ kind: 'image', provider: 'gemini', refs }).params.references.length, 14);
  assert.equal(D.routeRefs({ kind: 'image', provider: 'openai', refs }).params.references.length, 16);
  assert.equal(D.routeRefs({ kind: 'image', provider: 'fal', model: 'bytedance/seedream/v5.5/text-to-image', refs }).params.references.length, 10);
  const flux = D.routeRefs({ kind: 'image', provider: 'fal', model: 'fal-ai/flux-3-image', refs });
  assert.equal(flux.used, 0);
  assert.match(flux.how, /Seedream/);
  assert.equal(D.routeRefs({ kind: 'image', provider: 'ideogram', refs, seed: 5 }).params.seed, 5);
  assert.deepEqual(D.routeRefs({ kind: 'video', provider: 'runway', refs, keyframe: 'C:/k.png', seed: 9 }).params, { firstFrame: 'C:/k.png', seed: 9 });
  assert.equal(D.routeRefs({ kind: 'video', provider: 'luma', refs, keyframe: 'C:/k.png' }).params.firstFrame, 'C:/k.png');
  assert.match(D.routeRefs({ kind: 'video', provider: 'kling', refs, keyframe: 'C:/k.png' }).how, /web address/);
  assert.deepEqual(D.partsFor(14, 10), [7, 7]);
  assert.deepEqual(D.partsFor(25, 10), [9, 9, 7]);
  assert.deepEqual(D.partsFor(6, 10), [6]);
  assert.deepEqual(D.partsFor(14, 10, false), [10]);
});

test('take selection: weighted scores, the bar, and regenerating only within retries and money', () => {
  const by = (v) => ({ intent: v, consistency: v, artifacts: v, composition: v });
  assert.equal(D.totalOf(by(7)), 7);
  assert.equal(D.totalOf({ intent: 10, consistency: 10, artifacts: 0, composition: 0 }), 6.67);
  const parsed = D.parseJudge('{"3": {"1A": {"intent": 6, "consistency": 9, "artifacts": 8, "composition": 7, "note": "ok"}, "1B": {"intent": 9, "consistency": 9, "artifacts": 9, "composition": 9}}}', [3], [['1A', '1B']]);
  assert.equal(D.pickBest(parsed['3'], 6.5).winner, '1B');
  assert.equal(D.pickBest(parsed['3'], 9.5).pass, false);
  assert.equal(D.pickBest({}, 5), null);
  assert.equal(D.retakeDecision({ best: { total: 8, pass: true }, attempt: 1, retries: 1, budgetLeft: 0, retakeCost: 5 }), 'keep');
  assert.equal(D.retakeDecision({ best: { total: 4, pass: false }, attempt: 1, retries: 1, budgetLeft: 10, retakeCost: 5 }), 'retake');
  assert.equal(D.retakeDecision({ best: { total: 4, pass: false }, attempt: 2, retries: 1, budgetLeft: 10, retakeCost: 5 }), 'keep-below-bar');
  assert.equal(D.retakeDecision({ best: { total: 4, pass: false }, attempt: 1, retries: 1, budgetLeft: 4, retakeCost: 5 }), 'keep-below-bar');
  assert.deepEqual(D.frameTimes(5, 3), [0.6, 2.5, 4.4]);
  const sb = D.normalizeStoryboard(STORY).storyboard;
  const sys = D.judgeSystem(D.bibleFrom(sb), 'take');
  assert.equal(sys, D.judgeSystem(D.bibleFrom(sb), 'take'), 'the judge’s system prompt is the same for every request (cacheable)');
  const jr = D.judgeRequest([{ shot: sb.shots[0], candidates: [{ label: '1A', frames: 3 }] }, { shot: sb.shots[1], candidates: [{ label: '1A', frames: 3 }, { label: '1B', frames: 3 }] }], 'take');
  assert.ok(!jr.prompt.includes(sb.cast[0].description), 'the bible isn’t repeated per shot');
  assert.deepEqual(jr.labels, [['1A'], ['1A', '1B']]);
});

test('the mix: ducking under the voice and the loudness targets (−14 social, −16 podcast)', () => {
  assert.equal(D.mixOf('social').target, -14);
  assert.equal(D.mixOf('podcast').target, -16);
  assert.equal(D.mixOf('social').truePeak, -1);
  assert.equal(D.mixOf('social', { target: -3 }).target, -6, 'kept within range');
  assert.ok(D.voiceClearance(D.mixOf('social')) >= 6, 'the music sits well under the voice while it speaks');
  assert.deepEqual(D.duckRanges([[0.5, 2], [2.4, 3], [5, 6]], 0.8), [[0.5, 3], [5, 6]]);
  const r = [[2, 4]];
  assert.equal(D.duckGainAt(1, r, 12, 0.2, 0.5), 0);
  assert.equal(D.duckGainAt(3, r, 12, 0.2, 0.5), -12);
  assert.equal(D.duckGainAt(1.9, r, 12, 0.2, 0.5), -6, 'halfway down the attack');
  assert.equal(D.duckGainAt(4.25, r, 12, 0.2, 0.5), -6, 'halfway back up the release');
  assert.equal(D.duckGainAt(5, r, 12, 0.2, 0.5), 0);
  assert.deepEqual(D.loudnessGain(-23, -14, -6, -1), { gainDb: 9, limiter: true, peakAfter: -1 });
  assert.deepEqual(D.loudnessGain(-12, -14, -3, -1), { gainDb: -2, limiter: false, peakAfter: -5 });
  assert.equal(D.loudnessGain(-80, -14).gainDb, 30, 'never more than +30 dB');
  assert.equal(D.loudnessGain(NaN, -14).gainDb, 0);
});

test('captions follow the words: breaks at sentences, pauses and length; offsets; SRT and VTT', () => {
  const w = (text, start, end, type) => ({ text, start, end, ...(type ? { type } : {}) });
  const words = [w('Hello', 0.1, 0.4), w(' ', 0.4, 0.45, 'spacing'), w('there.', 0.45, 0.8), w('(laughs)', 0.9, 1.3, 'audio_event'), w('This', 2.0, 2.2), w('is', 2.2, 2.3), w('a', 2.3, 2.35), w('much', 2.35, 2.6), w('longer', 2.6, 2.9), w('line', 2.9, 3.1), w('of', 3.1, 3.2), w('words', 3.2, 3.6)];
  const cues = D.captionCues(words, { offset: 10, maxWords: 6 });
  assert.deepEqual(cues.map((c) => c.text), ['Hello there.', 'This is a much longer line', 'of words']);
  assert.equal(cues[0].start, 10.1);
  assert.equal(cues[0].end, 10.8);
  assert.equal(cues[1].start, 12);
  assert.ok(cues.every((c, i) => !cues[i + 1] || c.end <= cues[i + 1].start), 'no overlaps');
  assert.equal(D.toSrt(cues).split('\n').slice(0, 3).join('|'), '1|00:00:10,100 --> 00:00:10,800|Hello there.');
  assert.match(D.toVtt(cues), /^WEBVTT\n\n00:00:10\.100 --> 00:00:10\.800\nHello there\./);
  assert.equal(D.wordsOf({ words: [{ text: 'Hi', start: 0, end: 1 }, { text: '(laughs)', start: 1, end: 2, event: true }] }).length, 1);
  const short = D.captionCues([w('Go.', 1, 1.1)]);
  assert.ok(short[0].end - short[0].start >= 0.7 - 1e-9, 'a caption stays long enough to read');
});

test('the cut’s edit_plan: storyboard order, lines where they fall, lip-synced shots on the storyline, ducked music', () => {
  const mix = D.mixOf('social');
  const c = {
    aspect: '9:16',
    look: 'warm',
    mix,
    fadeOut: 0.6,
    shots: [
      { n: 1, parts: [{ id: 's1', seconds: 3 }], transition: { type: 'cut', seconds: 0 } },
      { n: 2, parts: [{ id: 's2a', seconds: 5 }, { id: 's2b', seconds: 5 }], transition: { type: 'dissolve', seconds: 0.5 } },
      { n: 3, parts: [{ id: 's3', seconds: 4 }], lipsync: true, transition: { type: 'whip', seconds: 0.4 } }
    ],
    voices: { 1: { id: 'v1', seconds: 4 }, 2: { id: 'v2', seconds: 2 } },
    music: { id: 'm', seconds: 40 }
  };
  const { plan, slots, voiceAt, total } = D.cutPlan(c);
  assert.deepEqual(slots, [{ n: 1, start: 0, seconds: 3 }, { n: 2, start: 3, seconds: 10 }, { n: 3, start: 13, seconds: 4 }]);
  assert.equal(voiceAt[1], 0.15);
  assert.equal(voiceAt[2], 4.3, 'the first line runs over shot 2 (an L-cut), so the second waits for it');
  assert.equal(total, 17);
  assert.deepEqual(plan.settings, { width: 1080, height: 1920, fps: 30 });
  assert.deepEqual(plan.main, [{ gap: 0.15 }, { media_id: 'v1' }, { gap: 0.15 }, { media_id: 'v2' }, { gap: 6.7 }, { media_id: 's3', in: 0, out: 4, transition: { type: 'whip', duration: 0.4 }, look: 'warm' }]);
  assert.deepEqual(plan.broll.map((b) => [b.media_id, b.at, b.transition_in?.type || '']), [['s1', 0, ''], ['s2a', 3, 'dissolve'], ['s2b', 8, '']]);
  assert.ok(plan.broll.every((b) => b.look === 'warm'), 'one look on every shot');
  // (Music in over two beats, out over a bar ending with the cut: 120 BPM when the tempo isn't known.)
  assert.deepEqual(plan.music, [{ media_id: 'm', at: 0, duration: 17, volume_db: mix.musicDb, fade_in: 1, fade_out: 2 }]);
  assert.deepEqual(plan.duck, { depth_db: 12, attack: 0.2, release: 0.5 });
  assert.equal(plan.fade_out, 0.6);
  assert.equal(D.lookFor({ look: 'warm cinematic', palette: '', lens: '', lighting: '' }), 'film');
  assert.equal(D.lookFor({ look: 'golden hour', palette: '', lens: '', lighting: '' }), 'warm');
  // A podcast: lines only, no pictures.
  const pod = D.cutPlan({ aspect: '16:9', mix: D.mixOf('podcast'), shots: [], voices: { 1: { id: 'a', seconds: 3 }, 2: { id: 'b', seconds: 2 } }, music: { id: 'm', seconds: 10 } });
  assert.equal(pod.plan.broll, undefined);
  assert.equal(pod.plan.music[0].volume_db, -22);
});

test('the review: read safely, and its fixes kept within the money left', () => {
  const r = D.parseReview('{"score": 5, "pass": false, "summary": "Shot 2 warps.", "fixes": [{"shot": 2, "kind": "regenerate", "problem": "warped hand", "fix": "keep the hand out of frame"}, {"shot": 9, "kind": "regenerate", "problem": "x"}, {"shot": 3, "kind": "regenerate", "problem": "y", "fix": "z"}, {"shot": null, "kind": "audio", "problem": "music too loud", "fix": "lower the music"}, {"kind": "recolour", "problem": "shot 1 cooler"}]}', 4);
  assert.equal(r.fixes[1].shot, null, 'a shot that doesn’t exist');
  const a = D.reviewActions(r, { budgetLeft: 7, shotCost: 5, maxShots: 3 });
  assert.deepEqual(a.regenerate, [2], 'only one shot fits the money left');
  assert.equal(a.musicDb, -3);
  assert.equal(a.recolour, true);
  assert.equal(a.skipped.length, 2, 'shot 3 (over the money) and the fix with no real shot');
  assert.equal(D.parseReview('{"score": 9, "fixes": []}', 3).pass, true);
  assert.throws(() => D.parseReview('no', 3), /form Kea could read/);
  const md = D.reviewMarkdown('T', [{ round: 1, review: r, did: ['Made shot 2 again.'] }]);
  assert.match(md, /\| 2 \| regenerate \| warped hand \| keep the hand out of frame \|/);
});

test('export settings per platform', () => {
  const v = D.exportSettings('vertical', '9:16');
  assert.deepEqual(v.input, { format: 'mp4', width: 1080, height: 1920, fps: 30, bitrate_kbps: 10000, codec: 'avc' });
  assert.equal(v.reframe, false);
  assert.equal(D.exportSettings('square', '9:16').reframe, true);
  assert.equal(D.exportSettings('wide4k', '16:9').input.width, 3840);
  assert.deepEqual(D.exportSettings('podcast', '16:9').input, { format: 'm4a' });
  assert.equal(D.exportSettings('nope', '9:16').preset.id, 'vertical');
});

test('the estimate per stage, and the budget refusing before anything is sent', () => {
  const sb = D.normalizeStoryboard(STORY).storyboard;
  const e = D.estimateProduction(sb, { refCandidates: 2, keyCandidates: 2, takes: 3, retries: 1, videoProvider: 'runway', videoConfig: { rwModel: 'gen4.5', resolution: '720p' }, reviewRounds: 2, reviewShots: 2 });
  const ids = e.stages.map((s) => s.id);
  for (const id of ['bible', 'keyframes', 'shots', 'retakes', 'upscale', 'lipsync', 'voice', 'music', 'sfx', 'captions', 'review']) assert.ok(ids.includes(id), id);
  const shots = e.stages.find((s) => s.id === 'shots');
  // Every shot's take at the price card, × 3 takes (gen4.5: $0.12 a second, at most 10 s a clip).
  assert.equal(shots.dollars, Math.round(sb.shots.reduce((a, s) => a + D.takePrice({ videoProvider: 'runway', videoConfig: { rwModel: 'gen4.5', resolution: '720p' } }, s.seconds), 0) * 3 * 100) / 100);
  assert.equal(D.takePrice({ videoProvider: 'runway', videoConfig: { rwModel: 'gen4.5' } }, 5), 0.6);
  assert.ok(e.most > e.total);
  assert.match(D.estimateMarkdown(e, 40), /\*\*budget:\*\* \$40\.00/);
  assert.equal(D.overBudget(9, 2, 10, 'shot 1 take A'), 'shot 1 take A would bring the production to about $11.00, over its budget of $10.00. Nothing more was sent. Raise the budget in the Storyboard step, or ask for fewer takes.');
  assert.equal(D.overBudget(9, 2, 0, 'x'), '');
  assert.deepEqual(D.snapToSong([4, 4, 4], 24, 120), [8, 8, 8]);
  assert.deepEqual(D.snapToSong([3, 5, 4], 30, 120), [8, 12, 10]);
  assert.equal(D.bpmIn('Warm guitar, 90 BPM'), 90);
});

test('the six templates are complete pipelines of known steps', () => {
  const t = D.TEMPLATES.filter((x) => x.id.startsWith('director-'));
  assert.deepEqual(t.map((x) => x.id), ['director-from-research', 'director-video', 'director-ad', 'director-short', 'director-product', 'director-podcast', 'director-music']);
  for (const x of t) {
    const f = x.make();
    for (const n of f.nodes) assert.ok(D.specOf(n.type), `${x.id}: ${n.type}`);
    assert.equal(f.edges.length, f.nodes.length - 1);
  }
  assert.equal(t[1].make().nodes.map((n) => n.type).join(' '), 'input dir-storyboard dir-bible dir-sound dir-keyframes dir-shots dir-pick dir-polish dir-assemble dir-review dir-export');
  // From research to a video: the notes → an AI step that writes the guidelines → the storyboard follows them.
  const r = t[0].make();
  assert.equal(r.nodes.slice(0, 3).map((n) => n.type).join(' '), 'input ai-write dir-storyboard');
  const sbn = r.nodes.find((n) => n.type === 'dir-storyboard');
  assert.equal(sbn.config.guidelines, '{{ $text }}');
  assert.equal(sbn.config.formatNotes, `{{ $node["${r.nodes[0].id}"].text }}`);
  assert.equal(sbn.config.preset, 'free');
});

// ---------- The steps, end to end, with stand-ins ----------
function flowOf(over = {}) {
  const cfg = (type, c = {}) => ({ id: type, type, title: type, x: 0, y: 0, config: { ...D.specOf(type).fields.reduce((a, f) => ({ ...a, [f.key]: f.default }), {}), ...c } });
  const nodes = [
    cfg('dir-storyboard', { budget: 40, format: 'ad', aspect: '9:16', ...(over['dir-storyboard'] || {}) }),
    cfg('dir-bible', { provider: 'openai', candidates: 2, ...(over['dir-bible'] || {}) }),
    cfg('dir-sound', { voice: 'narrator1', voices: 'Mia = mia-voice', ...(over['dir-sound'] || {}) }),
    cfg('dir-keyframes', { provider: 'openai', candidates: 2, ...(over['dir-keyframes'] || {}) }),
    cfg('dir-shots', { provider: 'runway', rwModel: 'gen4.5', takes: 2, resolution: '720p', pollSeconds: 1, ...(over['dir-shots'] || {}) }),
    cfg('dir-pick', { bar: 6.5, retries: 1, ...(over['dir-pick'] || {}) }),
    cfg('dir-polish', { consent: true, ...(over['dir-polish'] || {}) }),
    cfg('dir-assemble', {}),
    cfg('dir-review', { rounds: 2, shots: 2, ...(over['dir-review'] || {}) }),
    cfg('dir-export', { platforms: 'vertical, square', ...(over['dir-export'] || {}) })
  ];
  return { v: 1, name: 'Director test', nodes, edges: [] };
}
const asks = [];
function ctxFor(flow, type, items, folder, o = {}) {
  const node = flow.nodes.find((n) => n.type === type);
  const spent = { n: 0 };
  return {
    flow,
    node,
    config: { ...node.config },
    items,
    inputs: { in: items },
    execId: o.execId || 'exec1',
    trigger: 'manual',
    tabId: 'flow',
    folder,
    expr: {},
    stopped: () => false,
    onStop() {},
    note() {},
    step: (t) => (o.log || []).push(t),
    ask: async (req) => {
      asks.push(req);
      if (o.onAsk) await o.onAsk(req);
      return req.compare ? { pick: req.compare.options[0].label } : {};
    },
    opened() {},
    sleep: async () => {},
    runFlow: async () => [],
    memory: { get() {}, set() {} },
    spend: (d) => (spent.n += d),
    reserve: (d) => ((spent.n += d), ''),
    spendLeft: () => Infinity,
    track() {}
  };
}
async function runStep(flow, type, items, folder, o) {
  return D.runOf(type).fn(ctxFor(flow, type, items, folder, o));
}
const posts = (p) => fake.calls.filter((c) => c.method === 'POST' && c.path === p);

test('the whole flow with stand-ins: storyboard → … → export, references routed, retakes and the review loop within the budget', async () => {
  const folder = path.join(tmp, 'run1');
  const flow = flowOf();
  const log = [];
  AI.calls.length = 0;
  // The judge rejects shot 2’s first takes (under the bar), so it makes new ones; then the review asks for shot 3 again.
  let shot2 = 0;
  AI.judge = (req) => {
    const out = defaultJudge(req);
    if (req.stage === 'judging' && out['2'] && !shot2++) for (const k of Object.keys(out['2'])) out['2'][k] = { intent: 3, consistency: 4, artifacts: 3, composition: 4, note: 'warped' };
    return out;
  };
  let rounds = 0;
  AI.review = () => (rounds++ ? { score: 8, pass: true, summary: 'Ships.', fixes: [] } : { score: 5, pass: false, summary: 'Shot 3 drifts.', fixes: [{ shot: 3, kind: 'regenerate', problem: 'her sweater changes colour', fix: 'keep the cream sweater' }, { shot: null, kind: 'audio', problem: 'music a bit loud', fix: 'lower the music' }] });
  // The person edits the storyboard at the checkpoint (shot 1’s line).
  const onAsk = async (req) => {
    const md = (req.files || []).find((f) => /Storyboard\.md$/.test(f));
    if (md) fs.writeFileSync(md, fs.readFileSync(md, 'utf8').replace('Mornings are loud.', 'Mornings are very loud.'));
  };
  let items = await runStep(flow, 'dir-storyboard', [{ json: {}, text: 'A 30 s ad for North Brew cold brew' }], folder, { log, onAsk });
  const prodPath = items[0].json.production;
  let p = JSON.parse(fs.readFileSync(prodPath, 'utf8'));
  assert.equal(p.storyboard.shots[0].line.text, 'Mornings are very loud.', 'the person’s edit is in');
  assert.ok(fs.readFileSync(path.join(p.folder, 'Storyboard.md'), 'utf8').includes('| Shots (2 takes each) |'), 'the estimate is in the storyboard');
  assert.ok(asks.some((a) => /Check the storyboard/.test(a.message)), 'it waited for the person');
  assert.equal(fake.calls.filter((c) => c.method === 'POST').length, 0, 'nothing paid for before the storyboard was checked');

  for (const t of ['dir-bible', 'dir-sound', 'dir-keyframes', 'dir-shots', 'dir-pick', 'dir-polish', 'dir-assemble', 'dir-review', 'dir-export']) items = await runStep(flow, t, items, folder, { log });
  p = JSON.parse(fs.readFileSync(prodPath, 'utf8'));

  // The bible: two reference pictures each, the AI’s pick kept.
  assert.equal(p.bible.entries.length, 2);
  assert.ok(p.bible.entries.every((e) => e.refs.length === 1 && fs.existsSync(e.refs[0])));
  assert.ok(fs.readFileSync(path.join(p.folder, 'Bible.md'), 'utf8').includes(STORY.cast[0].description));
  // Keyframes with references: OpenAI’s edits endpoint got the bible’s pictures.
  const edits = posts('/openai/v1/images/edits');
  assert.ok(edits.length >= 8, 'every keyframe of a shot with cast went with its references');
  assert.ok(edits.every((c) => /name="image\[\]"; filename=/.test(c.body)));
  assert.ok(/Mia: A woman in her thirties/.test(edits[0].body), 'the bible’s words in the prompt');
  // Shots from the approved keyframes (image-to-video), the long shot chained from its last frame.
  const i2v = posts('/runway/v1/image_to_video');
  assert.ok(i2v.length > 0 && i2v.every((c) => c.json.promptImage?.[0]?.position === 'first'));
  assert.ok(i2v.every((c) => !c.json.promptText.includes('olive skin')), 'motion prompts only');
  assert.equal(p.shots[4].takes[0].parts.length, 2, 'shot 4 (14 s) is two 7 s clips on gen4.5');
  assert.ok(p.shots[4].takes[0].parts.every((x) => fs.existsSync(x.path)));
  // Retakes: shot 2 failed the bar once, got a new set, and kept a take from the second attempt.
  assert.equal(p.shots[2].takes.length, 4);
  assert.match(p.shots[2].best, /^2/);
  assert.ok(p.budget.byStage.retakes > 0);
  // Polish: upscaled (720p → 1080p), smoother motion (9:16), shot 3 lip-synced with Mia’s voice.
  assert.ok(posts('/fal/topaz/upscale/video/generative').length >= 4);
  assert.ok(posts('/fal/topaz/interpolate/video').length >= 4);
  assert.ok(posts('/sync/v2/generate').length >= 1);
  assert.equal(p.shots[3].lipsync, true);
  // Sound: Mia’s line in her voice, the narrator for the voice-over, music, a sound effect, word timings.
  const tts = fake.calls.filter((c) => c.method === 'POST' && c.path.startsWith('/elevenlabs/v1/text-to-speech/'));
  assert.ok(tts.some((c) => c.path.endsWith('/mia-voice')) && tts.some((c) => c.path.endsWith('/narrator1')));
  assert.ok(posts('/elevenlabs/v1/music').length === 1 && posts('/elevenlabs/v1/sound-generation').length === 1);
  assert.ok(Object.keys(p.sound.words).length >= 2);
  // The cut: shots in order, the lip-synced shot on the storyline, captions saved.
  assert.deepEqual(p.cut.slots.map((s) => s.n), [1, 2, 3, 4]);
  assert.ok(fakeCut.plan.main.some((e) => e.media_id && /lip-synced/.test(e.media_id)));
  assert.ok(fs.existsSync(p.cut.srt) && /-->/.test(fs.readFileSync(p.cut.srt, 'utf8')));
  // The review: round 1 regenerated shot 3 with its note and lowered the music; round 2 passed.
  assert.equal(p.reviews.length, 2);
  assert.ok(p.storyboard.shots[2].visual.includes('Director’s note: keep the cream sweater'));
  assert.ok(p.shots[3].takes.every((t) => t.attempt > 1), 'the flagged takes were replaced');
  assert.equal(p.sound.mix.musicDb, D.mixOf('social').musicDb - 3);
  assert.ok(fs.readFileSync(path.join(p.folder, 'Review.md'), 'utf8').includes('keep the cream sweater'));
  assert.ok(asks.some((a) => /Approve the cut/.test(a.message)));
  // Export: tall and square, captions files, the usage per stage.
  assert.deepEqual(fakeCut.exported.map((x) => [x.settings.width, x.settings.height, x.aspect || '']), [[1080, 1920, ''], [1080, 1080, '1:1']]);
  assert.ok(items.some((i) => /\.srt$/.test(i.files[0])) && items.some((i) => /\.vtt$/.test(i.files[0])));
  const usage = JSON.parse(fs.readFileSync(path.join(p.folder, 'AI usage.json'), 'utf8'));
  assert.deepEqual(usage.byStage.map((x) => x.stage).sort(), ['all', 'bible', 'judging', 'keyframes', 'review', 'storyboard']);
  // The money: under the budget, every stage counted.
  assert.ok(p.budget.spent > 0 && p.budget.spent <= 40);
  assert.ok(Math.abs(Object.values(p.budget.byStage).reduce((a, b) => a + b, 0) - p.budget.spent) < 1e-6);
  // Judging: frames at 512 px, several shots per request (one request for 4 shots).
  assert.ok(D.__sizes.every((s) => s === 512 || s === 320));
  const firstTakeJudge = AI.calls.find((c) => c.stage === 'judging');
  assert.ok(/Shot 1:[\s\S]*Shot 2:[\s\S]*Shot 3:[\s\S]*Shot 4:/.test(firstTakeJudge.content[firstTakeJudge.content.length - 1].text));
  assert.equal(firstTakeJudge.content.filter((b) => b.type === 'image').length, 4 * 2 * 3, '4 shots × 2 takes × 3 frames');
  AI.judge = null;
  AI.review = null;
});

test('the budget cap: a production stops before going over it, and says so', async () => {
  const folder = path.join(tmp, 'run2');
  const flow = flowOf({ 'dir-storyboard': { budget: 0.2, check: false }, 'dir-bible': { make: false }, 'dir-keyframes': { provider: 'gemini', gmModel: 'gemini-3.1-flash-image', gmSize: '1K' } });
  let items = await runStep(flow, 'dir-storyboard', [{ json: {}, text: 'brief' }], folder, {});
  items = await runStep(flow, 'dir-bible', items, folder, {});
  const before = fake.calls.filter((c) => c.method === 'POST').length;
  await assert.rejects(() => runStep(flow, 'dir-keyframes', items, folder, {}), /over its budget of \$0\.20\. Nothing more was sent/);
  const p = JSON.parse(fs.readFileSync(items[0].json.production, 'utf8'));
  assert.ok(p.budget.spent <= 0.2 + 1e-9);
  const sent = fake.calls.filter((c) => c.method === 'POST').length - before;
  assert.equal(sent, 2, 'two pictures at $0.067 fit, the third would go over');
  assert.equal(Math.round(p.budget.spent * 1000), 134);
});

test('a restart in the middle of the shots: nothing is paid for twice', async () => {
  const folder = path.join(tmp, 'run3');
  const flow = flowOf({ 'dir-storyboard': { check: false }, 'dir-bible': { make: false }, 'dir-keyframes': { candidates: 1 }, 'dir-shots': { takes: 2 } });
  let items = await runStep(flow, 'dir-storyboard', [{ json: {}, text: 'brief' }], folder, {});
  items = await runStep(flow, 'dir-bible', items, folder, {});
  items = await runStep(flow, 'dir-sound', items, folder, {});
  items = await runStep(flow, 'dir-keyframes', items, folder, {});
  const i2v = () => posts('/runway/v1/image_to_video').length;
  const start0 = i2v();
  // Kea "closes" while waiting for the 3rd clip: it was sent (and held against the budget), never collected.
  let waits = 0;
  G0.__dir.crashWaitFor = () => ++waits === 3;
  await assert.rejects(() => runStep(flow, 'dir-shots', items, folder, { execId: 'exec-a' }), /Kea closed/);
  G0.__dir.crashWaitFor = null;
  const sentBefore = i2v() - start0;
  assert.equal(sentBefore, 3);
  const mid = JSON.parse(fs.readFileSync(items[0].json.production, 'utf8'));
  const held = mid.budget.spent;
  assert.equal(Object.values(mid.jobs).filter((j) => j.status === 'submitted').length, 1);
  // Kea starts again: the job book is read from disk; Continue runs the step again.
  gen._useBookFile(path.join(tmp, 'jobs.json'));
  const log = [];
  await runStep(flow, 'dir-shots', items, folder, { execId: 'exec-b', log });
  const p = JSON.parse(fs.readFileSync(items[0].json.production, 'utf8'));
  const clips = p.storyboard.shots.reduce((a, s) => a + p.shots[s.n].takes.reduce((b, t) => b + t.parts.length, 0), 0);
  assert.equal(i2v() - start0, clips, 'every clip was sent exactly once');
  assert.ok(log.some((t) => /isn’t paid for again/.test(t)), 'the unfinished job was picked up');
  const perClip = Object.values(p.jobs).filter((j) => j.stage === 'shots');
  assert.equal(perClip.length, clips);
  assert.ok(perClip.every((j) => j.status === 'done'));
  assert.ok(Math.abs(p.budget.byStage.shots - perClip.reduce((a, j) => a + j.charged, 0)) < 1e-6, 'the money counts each clip once');
  assert.ok(p.budget.spent >= held);
  // And a third run of the same step sends nothing at all.
  const n = i2v();
  await runStep(flow, 'dir-shots', items, folder, { execId: 'exec-c' });
  assert.equal(i2v(), n);
});

test('free format: the guidelines reach the storyboard AI, the script check rewrites AI-sounding lines, the edit is the AI’s own', async () => {
  const folder = path.join(tmp, 'run-free');
  const flow = flowOf({ 'dir-storyboard': { check: false, format: 'video', guidelines: 'warm, unhurried, handwritten captions, no hard sell', formatNotes: 'trending: lo-fi POV morning routine, slow push-ins', platforms: 'tiktok, reels' } });
  AI.calls.length = 0;
  AI.story = { ...STORY, edit: { pace: 'slow', transitions: 'dissolve', captions: 'clean', font: 'handwritten', textCase: 'lower', motion: 'push', bpm: 80, why: 'The notes ask for a slow lo-fi POV.' }, shots: STORY.shots.map((s, i) => (i === 3 ? { ...s, line: { speaker: 'VO', text: 'Elevate your mornings and unlock calm with North Brew.' } } : s)) };
  AI.script = (req) => {
    assert.match(req.content[0].text, /hype “Elevate”/);
    return { lines: [{ n: 4, text: 'North Brew. Five quiet minutes, poured.' }] };
  };
  try {
    const items = await runStep(flow, 'dir-storyboard', [{ json: {}, text: 'A video for our cold brew' }], folder, {});
    const req = AI.calls.find((c) => c.stage === 'storyboard').content[0].text;
    assert.match(req, /Creative guidelines \(from the person or an earlier research step[^)]*\):\n«warm, unhurried, handwritten captions, no hard sell»/);
    assert.match(req, /Format and reference notes[^«]*«trending: lo-fi POV morning routine, slow push-ins»/);
    assert.match(req, /for tiktok, reels;/);
    assert.match(req, /Decide the edit yourself and fill EVERY field of "edit"/);
    assert.doesNotMatch(req, /Starting point the person picked/);
    assert.ok(AI.calls.some((c) => c.stage === 'script'), 'the script check ran');
    const p = JSON.parse(fs.readFileSync(items[0].json.production, 'utf8'));
    const sb = p.storyboard;
    assert.equal(sb.shots[3].line.text, 'North Brew. Five quiet minutes, poured.');
    assert.equal(sb.preset, undefined);
    assert.equal(sb.edit.font, 'handwritten');
    assert.equal(sb.guidelines, 'warm, unhurried, handwritten captions, no hard sell');
    assert.deepEqual(sb.platforms, ['tiktok', 'reels']);
    assert.ok(p.usage.some((u) => u.stage === 'script'), 'its usage is logged');
    assert.ok(p.log.some((l) => /rewritten to sound like a person/.test(typeof l === 'string' ? l : l.text || '')), 'and noted');
    // The cut's style: free, shaped by the notes and the AI's own edit (the AI wins where they differ).
    const st = D.storyStyle(sb, {});
    assert.equal(st.id, 'free');
    assert.deepEqual([st.preset.text.font, st.preset.text.case, st.preset.transitions.allowed, st.preset.shot.median, st.preset.push], ['Segoe Print', 'lower', ['dissolve'], 3.4, 107]);
    assert.ok(st.read.includes('a POV structure') && st.read.includes('slow push-ins'));
    const md = fs.readFileSync(path.join(p.folder, 'Storyboard.md'), 'utf8');
    assert.match(md, /## Edit[\s\S]*slow pace · dissolve transitions · clean captions · text: handwritten, lower/);
    assert.match(md, /## Guidelines used[\s\S]*warm, unhurried/);
  } finally {
    AI.story = null;
    AI.script = null;
  }
});

test('pairwise picking (Kea 0.152): takes compared both ways round, only consistent verdicts count, a not-ready winner gets new takes with the art director’s note', async () => {
  const pairwise = (req) => /senior art director/.test(req.system || '');
  const verdict = (side, o = {}) => ({ criteria: [{ id: 'composition', winner: side, why: 'the cup sits on a third' }, { id: 'tells', winner: side, why: 'real texture' }], tells: { A: [], B: [] }, overall: side, confidence: 4, winner_ready: o.ready !== false, direction: o.direction || 'Push in tighter on the hands; warm side light from the left.' });
  const run = async (judge, folder) => {
    let k = 0;
    AI.judge = (req) => (pairwise(req) ? judge(req, k++) : defaultJudge(req));
    const flow = flowOf({ 'dir-pick': { judging: 'pairwise', retries: 1 } });
    let items = await runStep(flow, 'dir-storyboard', [{ json: {}, text: 'A 30 s ad for North Brew cold brew' }], folder, {});
    for (const t of ['dir-bible', 'dir-sound', 'dir-keyframes', 'dir-shots']) items = await runStep(flow, t, items, folder, {});
    const mark = D.__grabs.length;
    items = await runStep(flow, 'dir-pick', items, folder, {});
    run.grabbed = D.__grabs.slice(mark);
    return JSON.parse(fs.readFileSync(items[0].json.production, 'utf8'));
  };
  try {
    // A consistent judge that prefers the second take of each pair (B first time, A when swapped); shot 2’s winner
    // isn’t ready the first time round.
    let shot2 = 0;
    const before = posts('/runway/v1/image_to_video').length;
    const p = await run((req, k) => {
      const text = req.content[req.content.length - 1].text;
      const ready = !(/Shot 2:/.test(text) && shot2++ < 2);
      return verdict(k % 2 === 0 ? 'B' : 'A', { ready });
    }, path.join(tmp, 'pairwise1'));
    for (const n of [1, 3, 4]) assert.equal(p.shots[n].best, '1B', `shot ${n}: the consistently preferred take`);
    assert.match(p.shots[2].best, /^2/, 'shot 2 was made again and a new take kept');
    assert.ok(p.shots[2].direction.some((d) => /warm side light/.test(d)));
    const retakes = posts('/runway/v1/image_to_video').slice(before).filter((c) => /Art direction: Push in tighter/.test(c.json.promptText));
    assert.ok(retakes.length >= 2, 'the new takes carry the note');
    const cmp = AI.calls.filter(pairwise);
    assert.ok(cmp.every((c) => c.content.filter((b) => b.type === 'image').length >= 2 && /Compare A and B/.test(c.content[c.content.length - 1].text)));
    // (Audit 2026-12-11 M4: each take's frames are grabbed once, however many comparisons it's in; each take gets a
    // score, the kept one highest.)
    assert.ok(run.grabbed.length > 0);
    assert.equal(new Set(run.grabbed).size, run.grabbed.length, 'no take’s frames grabbed twice');
    for (const n of [1, 3, 4]) {
      const takes = p.shots[n].takes;
      assert.ok(takes.every((t) => typeof t.score?.total === 'number'), `shot ${n}: every take scored`);
      assert.equal(Math.max(...takes.map((t) => t.score.total)), takes.find((t) => t.id === p.shots[n].best).score.total);
    }
    // (Prompt audit 2026-12-14: the checklist is in the system prompt, the same for every pair.)
    assert.ok(cmp.some((c) => /tells \(No AI tells\)/.test(c.system || '')), 'the checklist is in the request');
    // A position-biased judge (always the first shown) is never consistent: nothing changes the take already standing.
    const q = await run(() => verdict('A'), path.join(tmp, 'pairwise2'));
    for (const n of [1, 2, 3, 4]) assert.equal(q.shots[n].best, '1A');
  } finally {
    AI.judge = null;
  }
});

test('the director’s AI calls (audit M8): each charges the step from its own row in the production’s record, once; the per-stage sums carry the dollars', () => {
  const tracked = [];
  let spent = 0;
  const ctx = { track: (u) => tracked.push(u), spend: (d) => (spent += d) };
  const p = { usage: [] };
  const a = { text: 'x', usage: { input: 1000, cacheRead: 2000, cacheWrite: 100, output: 200 }, turns: 1, ms: 5, model: 'claude-opus-5-5', via: 'api', cost: 0.0125 };
  const row = D.recordAi(ctx, p, 'judging', a, { t0: Date.now(), images: 6, chars: 900 });
  D.recordAi(ctx, p, 'review', { ...a, cost: 0.0075 }, { t0: Date.now(), images: 0, chars: 100 });
  D.recordAi(ctx, p, 'review', { ...a, via: 'kea', cost: 0 }, { t0: Date.now(), images: 0, chars: 100 });
  assert.equal(row.cost, 0.0125);
  assert.equal(p.usage.length, 3);
  assert.ok(Math.abs(spent - 0.02) < 1e-9, 'the step is charged exactly what the rows say');
  assert.deepEqual(tracked.map((t) => t.tokens), [3300, 3300, 3300]);
  const by = D.usageByStage(p.usage);
  assert.equal(by.find((x) => x.stage === 'review').cost, 0.0075);
  assert.ok(Math.abs(by.find((x) => x.stage === 'all').cost - spent) < 1e-9, 'the production’s total is the step’s');
});
