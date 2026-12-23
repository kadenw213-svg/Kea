// Pipelines, Generate steps, Kea 0.148: the services added or updated from the 2026-12-09 media research, against the
// local stand-in of every provider (fakeProviders.cjs). No real provider, key or money is ever involved.
//   node --test packs/pipelines/test/generate-media.test.mjs
// - Gemini voice (one voice and two speakers) and Lyria music on the Interactions API; OpenAI voice's end date;
// - ElevenLabs v4, dialogue, Scribe (timed words, speakers, SRT) and instant cloning (consent);
// - fal.ai: files uploaded to fal's storage with no key, FLUX 3, Seedream 5.5, Topaz/SeedVR2 upscaling, Topaz frame
//   interpolation, Bria cut-outs, MMAudio and Mirelo sound for a video, sync lip-sync;
// - Runway's resold models (Seedance 2.5, Kling 4.0, Wan 3, Omni…), video edit, Act-Two, upscaling, frame rate, big
//   files through Runway's uploads, and the cost it reports;
// - Kling 4.0 4K/HDR and 4.0 Flash; Ideogram; Recraft (SVG); sync.so;
// - the price cards, the spending limit, lengths measured from the files, and the new steps' items.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const G = (f) => require(path.resolve(here, '../../../electron/core/tools/builtin/generate', f));
const cred = require(path.resolve(here, '../../../electron/core/connect/credAdapter.cjs'));
const gen = G('index.cjs');
const ghttp = G('http.cjs');
const media = G('media.cjs');
const { start, wav, png, mp4, KEYS } = require('./fakeProviders.cjs');

let fake;
let S;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-genmedia-'));
const out = path.join(tmp, 'out');
const CONN = { elevenlabs: 'ElevenLabs key', openai: 'OpenAI key', fal: 'fal.ai key', replicate: 'Replicate key', gemini: 'Google Gemini key', runway: 'Runway key', kling: 'Kling key', ideogram: 'Ideogram key', recraft: 'Recraft key', sync: 'sync.so key' };
const DAY = (d) => Date.parse(`${d}T12:00:00Z`);

before(async () => {
  const bundle = path.join(os.tmpdir(), `kea-genmedia-${process.pid}.cjs`);
  await require('esbuild').build({
    stdin: { contents: "export * from './genSpecs'; export * from '../../../src/core/connect/genPrices'; export * from './format'; export * from './specs';", resolveDir: path.resolve(here, '../lib'), loader: 'ts' },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: bundle,
    logLevel: 'silent'
  });
  S = require(bundle);
  fs.rmSync(bundle, { force: true });
  fake = await start({ polls: 1 });
  ghttp.setFakeBase(fake.base);
  gen._useBookFile(path.join(tmp, 'jobs.json'));
  cred._setStoreForTests(Object.fromEntries(Object.entries(CONN).map(([p, name]) => [name, { value: KEYS[p], hosts: ['127.0.0.1'] }])));
});
after(async () => {
  ghttp.setFakeBase('');
  cred._setStoreForTests(null);
  await fake?.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

let k = 0;
async function make(provider, kind, params) {
  const s = await gen.submit({ provider, kind, params, credential: CONN[provider], folder: out, base: `${provider}-${kind}`, key: `m${++k}` });
  const w = await gen.wait({ id: s.id, pollMs: 20, timeoutMs: 20000 });
  return { s, w };
}
const since = (n, provider) => fake.calls.slice(n).filter((c) => !provider || c.provider === provider);
const put = (name, buf) => {
  const f = path.join(tmp, name);
  fs.writeFileSync(f, buf);
  return f;
};

// ---------- Voice: Gemini replaces OpenAI; ElevenLabs v4 and dialogue ----------
test('Gemini voice: one voice and two speakers on the Interactions API, WAV saved', async () => {
  let n = fake.calls.length;
  const one = await make('gemini', 'voice', { model: 'gemini-3.8-flash-tts', text: 'Hello from Kea.', voice: 'puck', instructions: 'warm and slow' });
  let c = since(n, 'gemini')[0];
  assert.equal(c.path, '/gemini/v1beta/interactions');
  assert.equal(c.headers['x-goog-api-key'], KEYS.gemini);
  assert.equal(c.headers['api-revision'], '2026-05-20');
  assert.deepEqual(c.json, {
    model: 'gemini-3.8-flash-tts',
    input: [{ type: 'user_input', content: [{ type: 'text', text: 'Hello from Kea.', annotations: [{ type: 'speech_metadata', style: 'warm and slow' }] }] }],
    response_format: { type: 'audio', mime_type: 'audio/wav', sample_rate: 24000 },
    generation_config: { speech_config: [{ voice: 'Puck' }] }
  });
  assert.equal(one.w.files[0].kind, 'audio');
  assert.match(one.w.files[0].path, /\.wav$/);
  assert.ok(one.w.files[0].seconds > 0, 'its length is measured');
  // Two speakers: one item per turn, speech_config.speakers.
  const plan = S.planJobs('voice', { ...S.defaultConfig('gen-voice'), provider: 'gemini', dialogue: true, text: 'Ana: Hi Ben. [B-roll: a cafe]\nBen: Hi Ana!\nHow are you?', speakers: 'Ana = Kore\nBen = Charon' });
  assert.equal(plan.length, 1);
  assert.deepEqual(plan[0].params.dialogue, [{ speaker: 'Ana', text: 'Hi Ben.', voice: 'Kore' }, { speaker: 'Ben', text: 'Hi Ana! How are you?', voice: 'Charon' }]);
  n = fake.calls.length;
  await make('gemini', 'voice', plan[0].params);
  c = since(n, 'gemini')[0];
  assert.deepEqual(c.json.generation_config, { speech_config: { speakers: [{ speaker: 'Ana', voice: 'Kore' }, { speaker: 'Ben', voice: 'Charon' }] } });
  assert.deepEqual(c.json.input[0].content.map((x) => x.annotations[0].speaker), ['Ana', 'Ben']);
  await assert.rejects(() => make('gemini', 'voice', { dialogue: [{ speaker: 'A', text: 'x', voice: 'Kore' }, { speaker: 'B', text: 'y', voice: 'Puck' }, { speaker: 'C', text: 'z', voice: 'Leda' }] }), /at most 2 speakers/);
});

test('Lyria music on Gemini: the description is the whole input, priced per song', async () => {
  const n = fake.calls.length;
  const r = await make('gemini', 'music', { model: 'lyria-3.5', prompt: 'A warm piano ballad', instrumental: true, seconds: 90 });
  const c = since(n, 'gemini')[0];
  assert.deepEqual(c.json, { model: 'lyria-3.5', input: 'A warm piano ballad\nInstrumental only, no vocals. About 90 seconds long.' });
  assert.equal(r.w.files[0].kind, 'audio');
  const j = S.planJobs('music', { ...S.defaultConfig('gen-music'), provider: 'gemini', prompt: 'x' })[0];
  assert.equal(j.params.model, 'lyria-3.5');
  assert.equal(S.priceJob('music', 'gemini', j.params).dollars, 0.08);
  assert.equal(S.priceJob('music', 'gemini', { model: 'lyria-3-clip-preview' }).dollars, 0.04);
});

test('OpenAI voice: warned until 6 January 2027, refused in plain words after; Gemini is offered', () => {
  assert.equal(S.openaiVoiceEnded(DAY('2027-01-05')), false);
  assert.equal(S.openaiVoiceEnded(DAY('2027-01-06')), true);
  const voice = S.specOf('gen-voice');
  const provider = voice.fields.find((f) => f.key === 'provider');
  assert.ok(provider.options.some((o) => o.value === 'gemini'), 'Gemini is a voice provider');
  // (Today, 2026-12-09 or later in the test run: still offered, with its end date in the label, and a warning.)
  if (!S.openaiVoiceEnded()) {
    assert.equal(provider.options.find((o) => o.value === 'openai').label, 'OpenAI (ends 6 January 2027)');
    assert.match(voice.check({ provider: 'openai' }, { inputs: 0 })[0].text, /turns off on 6 January 2027.*Google Gemini/);
    assert.equal(voice.check({ provider: 'openai' }, { inputs: 0 })[0].level, 'warning');
  }
  assert.deepEqual(voice.check({ provider: 'gemini' }, { inputs: 0 }), []);
  assert.match(S.OPENAI_VOICE_ENDED_TEXT, /Change this step’s Provider to Google Gemini/);
  // The adapter says the same if a job somehow reaches it after the date.
  const src = fs.readFileSync(path.resolve(here, '../../../electron/core/tools/builtin/generate/adapters/openai.cjs'), 'utf8');
  assert.match(src, /Date\.UTC\(2027, 0, 6\)/);
});

test('ElevenLabs: Eleven v4 by default, a dialogue on /v1/text-to-dialogue in requests under 2,000 characters', async () => {
  assert.equal(S.defaultConfig('gen-voice').model, 'eleven_v4');
  assert.equal(S.planJobs('voice', { ...S.defaultConfig('gen-voice'), text: 'x'.repeat(30000) }).length, 2, 'v4 takes 20,000 at a time');
  const { lines, missing } = S.parseDialogue('Host: Welcome!\nGuest: Thanks.\nThird: Hi', 'host = v1\nGuest=v2');
  assert.deepEqual(missing, ['Third']);
  assert.equal(lines[0].voice, 'v1');
  const long = Array.from({ length: 6 }, (_, i) => `${i % 2 ? 'B' : 'A'}: ${'word '.repeat(80)}`).join('\n');
  const jobs = S.planJobs('voice', { ...S.defaultConfig('gen-voice'), dialogue: true, text: long, speakers: 'A = va\nB = vb' });
  assert.ok(jobs.length >= 2 && jobs.every((j) => j.params.dialogue.reduce((a, l) => a + l.text.length, 0) <= 2000));
  const n = fake.calls.length;
  const r = await make('elevenlabs', 'voice', jobs[0].params);
  const c = since(n, 'elevenlabs')[0];
  assert.equal(c.path, '/elevenlabs/v1/text-to-dialogue');
  assert.equal(c.json.model_id, 'eleven_v4');
  assert.deepEqual(Object.keys(c.json.inputs[0]).sort(), ['text', 'voice_id']);
  assert.equal(c.json.inputs[0].voice_id, 'va');
  assert.equal(r.w.files[0].kind, 'audio');
  // Priced at the model's rate per character.
  assert.equal(S.priceJob('voice', 'elevenlabs', { model: 'eleven_v4', dialogue: [{ text: 'x'.repeat(1000) }] }).dollars, 0.08);
  assert.equal(S.priceJob('voice', 'elevenlabs', { model: 'eleven_v4_turbo', text: 'x'.repeat(1000) }).dollars, 0.04);
});

test('ElevenLabs music and sound effects always name a current model, even an empty or retired one', async () => {
  let n = fake.calls.length;
  await make('elevenlabs', 'music', { prompt: 'lofi', seconds: 5, model: '' });
  assert.equal(since(n, 'elevenlabs')[0].json.model_id, 'music_v2_5');
  n = fake.calls.length;
  await make('elevenlabs', 'music', { prompt: 'lofi', seconds: 5, model: 'music_v1' });
  assert.equal(since(n, 'elevenlabs')[0].json.model_id, 'music_v2_5');
  n = fake.calls.length;
  await make('elevenlabs', 'sfx', { prompt: 'door', seconds: 1, model: 'eleven_text_to_sound_v2' });
  assert.equal(since(n, 'elevenlabs')[0].json.model_id, 'eleven_text_to_sound_v3');
});

// ---------- Transcription and cloning ----------
test('Scribe v3: the file, timed words and speakers; JSON or SRT; the text for the next steps', async () => {
  const rec = put('talk.wav', wav(2.5));
  let n = fake.calls.length;
  const r = await make('elevenlabs', 'transcribe', { model: 'scribe_v3', audio: rec, format: 'json', speakers: true, numSpeakers: 2, language: 'en' });
  const c = since(n, 'elevenlabs')[0];
  assert.equal(c.path, '/elevenlabs/v1/speech-to-text');
  for (const [k, v] of [['model_id', 'scribe_v3'], ['timestamps_granularity', 'word'], ['diarize', 'true'], ['num_speakers', '2'], ['language_code', 'en']]) assert.match(c.body, new RegExp(`name="${k}"\\r\\n\\r\\n${v}\\r\\n`));
  assert.match(c.body, /name="file"; filename="talk\.wav"/);
  const saved = JSON.parse(fs.readFileSync(r.w.files[0].path, 'utf8'));
  assert.equal(saved.text, 'Hello there. Hi.');
  assert.deepEqual(saved.words.map((w) => w.text), ['Hello', 'there.', '(laughs)', 'Hi.'], 'spacing left out');
  assert.equal(r.w.files[0].kind, 'text');
  assert.equal(r.w.meta.speakers, 2);
  const job = S.planJobs('transcribe', { ...S.defaultConfig('gen-transcribe') }, { audio: rec, audioSeconds: 2.5 })[0];
  const items = S.genItems('transcribe', job, r.w.files, 0.0001, {}, r.w.meta);
  assert.equal(items[0].json.text, 'Hello there. Hi.');
  assert.equal(items[0].json.role, 'transcript');
  // SRT: a new caption when the speaker changes.
  n = fake.calls.length;
  const srt = await make('elevenlabs', 'transcribe', { audio: rec, format: 'srt' });
  assert.equal(fs.readFileSync(srt.w.files[0].path, 'utf8'), '1\n00:00:00,100 --> 00:00:00,800\nHello there.\n\n2\n00:00:02,000 --> 00:00:02,300\nHi.\n');
  assert.equal(S.priceJob('transcribe', 'elevenlabs', { seconds: 1800 }).dollars, 0.1);
});

test('Clone a voice: consent first, the sample as a file, the voice id as an item for a Voice-over', async () => {
  const sample = put('me.wav', wav(12));
  await assert.rejects(() => make('elevenlabs', 'clone', { audio: sample, name: 'Me', consent: false }), /consent/);
  const n = fake.calls.length;
  const r = await make('elevenlabs', 'clone', { audio: sample, name: 'Me', consent: true, denoise: false });
  const c = since(n, 'elevenlabs')[0];
  assert.equal(c.path, '/elevenlabs/v1/voices/add');
  assert.match(c.body, /name="name"\r\n\r\nMe\r\n/);
  assert.match(c.body, /name="files"; filename="me\.wav"\r\nContent-Type: audio\/wav/);
  assert.doesNotMatch(c.body, /remove_background_noise/);
  assert.deepEqual(r.w.files, []);
  const job = S.planJobs('clone', { ...S.defaultConfig('gen-clone'), name: 'Me', consent: true }, { audio: sample })[0];
  const items = S.genItems('clone', job, [], 0, {}, r.w.meta);
  assert.deepEqual([items[0].json.voice_id, items[0].json.name], ['cloned-voice-123', 'Me']);
  assert.equal(S.specOf('gen-clone').check({ consent: false }, { inputs: 1 })[0].level, 'error');
  assert.equal(S.priceJob('clone', 'elevenlabs', {}).dollars, 0);
  await assert.rejects(() => make('elevenlabs', 'clone', { audio: put('me.png', png(4, 4)), name: 'x', consent: true }), /has to be a sound file/);
});

// ---------- Pictures ----------
test('Pictures: newer defaults, FLUX 3 with no seed, Seedream 5.5, Ideogram, Recraft SVG; [dev] marked non-commercial', async () => {
  const img = S.specOf('gen-image');
  const def = S.defaultConfig('gen-image');
  // (Audit 2026-12-11 M7: verified ids by default; gpt-image-2 until OpenAI turns it off on 10 February 2027.)
  assert.equal(def.oaModel, Date.now() < Date.parse('2027-02-10T00:00:00Z') ? 'gpt-image-2' : 'gpt-image-2.6-sunburst');
  assert.equal(def.gmModel, 'gemini-3.1-flash-image');
  assert.equal(def.falModel, 'fal-ai/flux-3-image');
  for (const v of ['fal-ai/flux-2', 'fal-ai/flux/dev']) assert.match(img.fields.find((f) => f.key === 'falModel').options.find((o) => o.value === v).label, /not for commercial use/);
  assert.match(img.fields.find((f) => f.key === 'repModel').options.find((o) => o.value === 'black-forest-labs/flux-dev').label, /non-commercial/);
  let n = fake.calls.length;
  await make('fal', 'image', { model: 'fal-ai/flux-3-image', prompt: 'a fox', aspect: '9:16', seed: 5 });
  assert.deepEqual(since(n, 'fal')[0].json, { prompt: 'a fox', aspect_ratio: '9:16', resolution: '1k', output_format: 'png' });
  n = fake.calls.length;
  await make('fal', 'image', { model: 'bytedance/seedream/v5.5/text-to-image', prompt: 'a jar', aspect: '16:9', transparent: true });
  let c = since(n, 'fal')[0];
  assert.equal(c.path, '/fal/bytedance/seedream/v5.5/text-to-image');
  assert.deepEqual(c.json, { prompt: 'a jar', image_size: { width: 1344, height: 768 }, num_images: 1, output_format: 'png', background: 'transparent' });
  // Replicate's FLUX 3: no seed, no web search first.
  n = fake.calls.length;
  await make('replicate', 'image', { model: 'black-forest-labs/flux-3-image', prompt: 'owl', aspect: '1:1', seed: 3 });
  assert.deepEqual(since(n, 'replicate')[0].json.input, { prompt: 'owl', aspect_ratio: '1:1', output_format: 'png', resolution: '1k', grounding: false });
  // OpenAI: the real cost from the tokens it reports.
  n = fake.calls.length;
  const oa = await make('openai', 'image', { model: 'gpt-image-2.6-sunburst', prompt: 'cat', aspect: '1:1', quality: 'high' });
  assert.equal(since(n, 'openai')[0].json.model, 'gpt-image-2.6-sunburst');
  assert.equal(oa.w.cost, 0.03, '1,000 image tokens × $30 per 1M');
  // Ideogram: a form, the Api-Key header.
  n = fake.calls.length;
  const id = await make('ideogram', 'image', { prompt: 'A poster that says OPEN LATE', aspect: '9:16', quality: 'high', magicPrompt: 'off', seed: 9 });
  c = since(n, 'ideogram')[0];
  assert.equal(c.path, '/ideogram/v2/image/generate/ideogram-4-6');
  assert.equal(c.headers['api-key'], KEYS.ideogram);
  for (const [k, v] of [['prompt', 'A poster that says OPEN LATE'], ['quality', 'high'], ['size', '768x1344'], ['num_images', '1'], ['magic_prompt', 'off'], ['seed', '9']]) assert.match(c.body, new RegExp(`name="${k}"\\r\\n\\r\\n${v}\\r\\n`));
  assert.equal(id.w.files[0].kind, 'image');
  // Recraft: a vector model gives an SVG file.
  n = fake.calls.length;
  const rc = await make('recraft', 'image', { model: 'recraftv4_1_vector', prompt: 'a fox logo', aspect: '1:1' });
  c = since(n, 'recraft')[0];
  assert.equal(c.headers.authorization, `Bearer ${KEYS.recraft}`);
  assert.deepEqual(c.json, { prompt: 'a fox logo', model: 'recraftv4_1_vector', size: '1:1', n: 1, response_format: 'url' });
  assert.match(rc.w.files[0].path, /\.svg$/);
  assert.equal(rc.w.files[0].kind, 'image');
  // Prices.
  const p = (prov, params) => S.priceJob('image', prov, params).dollars;
  assert.equal(p('fal', { model: 'fal-ai/flux-3-image' }), 0.048);
  assert.equal(p('fal', { model: 'bytedance/seedream/v5.5/text-to-image' }), 0.03);
  assert.equal(p('gemini', { model: 'gemini-nano-banana-3', size: '4K' }), 0.113);
  assert.equal(p('ideogram', { quality: 'very_low' }), 0.008);
  assert.equal(p('recraft', { model: 'recraftv4_1_pro_vector' }), 0.3);
  assert.equal(p('replicate', { model: 'black-forest-labs/flux-3-image' }), 0.048);
});

// ---------- fal.ai: files go to fal's storage first ----------
test('fal.ai: a file from this PC is uploaded to fal’s storage (key to rest.fal.ai, none to the upload address), then upscaled', async () => {
  const clip = put('clip.mp4', mp4(6));
  const n = fake.calls.length;
  const r = await make('fal', 'upscale', { model: 'topaz/upscale/video/generative', media: 'video', video: clip, factor: 2 });
  const calls = since(n);
  const init = calls.find((c) => c.path === '/fal/rest/storage/upload/initiate');
  assert.equal(init.headers.authorization, `Key ${KEYS.fal}`);
  assert.equal(init.query.storage_type, 'fal-cdn-v3');
  assert.deepEqual(init.json, { content_type: 'video/mp4', file_name: 'clip.mp4' });
  const up = calls.find((c) => c.provider === 'fal-upload');
  assert.equal(up.method, 'PUT');
  assert.equal(up.headers.authorization, undefined, 'no key to the storage address');
  const submit = calls.find((c) => c.path === '/fal/topaz/upscale/video/generative');
  assert.deepEqual(submit.json, { video_url: `${fake.base}/files/${up.path.split('/').pop()}`, upscale_factor: 2, H264_output: true });
  assert.equal(r.w.files[0].kind, 'video');
  assert.equal(r.w.files[0].seconds, 5, 'the stand-in’s 5 s result, measured');
  // A picture: Topaz, the image back.
  const pic = put('pic.png', png(16, 16));
  const im = await make('fal', 'upscale', { model: 'fal-ai/topaz/upscale/image', media: 'image', image: pic, factor: 4 });
  assert.equal(im.w.files[0].kind, 'image');
  assert.equal(since(n).find((c) => c.path === '/fal/fal-ai/topaz/upscale/image').json.upscale_factor, 4);
  // SeedVR2 video to a target size.
  const b = fake.calls.length;
  await make('fal', 'upscale', { model: 'fal-ai/seedvr/upscale/video', media: 'video', video: clip, target: '2160p', seed: 4 });
  assert.deepEqual(since(b).find((c) => c.path === '/fal/fal-ai/seedvr/upscale/video').json, { video_url: since(b).find((c) => c.provider === 'fal' && c.json?.video_url).json.video_url, upscale_mode: 'target', target_resolution: '2160p', seed: 4 });
  // A picture where a video was asked for is refused in plain words.
  await assert.rejects(() => make('fal', 'upscale', { model: 'topaz/upscale/video/generative', media: 'video' }), /Link a step that gives a video/);
});

test('fal.ai: smoother motion, cut-outs, sound for a video (MMAudio’s video, Mirelo’s sound) and lip-sync', async () => {
  const clip = put('c2.mp4', mp4(4));
  const voice = put('v2.wav', wav(3));
  const pic = put('p2.png', png(16, 16));
  let n = fake.calls.length;
  await make('fal', 'interpolate', { video: clip, fps: 60, tpModel: 'Chronos' });
  assert.deepEqual(Object.keys(since(n).find((c) => c.path === '/fal/topaz/interpolate/video').json).sort(), ['H264_output', 'model', 'target_fps', 'video_url']);
  assert.equal(since(n).find((c) => c.path === '/fal/topaz/interpolate/video').json.model, 'Chronos');
  n = fake.calls.length;
  const cut = await make('fal', 'cutout', { image: pic });
  assert.ok(since(n).some((c) => c.path === '/fal/fal-ai/bria/background/remove' && /^http/.test(c.json.image_url)));
  assert.equal(cut.w.files[0].kind, 'image');
  n = fake.calls.length;
  const mm = await make('fal', 'foley', { model: 'fal-ai/mmaudio-v2', video: clip, prompt: '', seconds: 40 });
  const mmCall = since(n).find((c) => c.path === '/fal/fal-ai/mmaudio-v2');
  assert.equal(mmCall.json.duration, 30, 'MMAudio makes at most 30 s');
  assert.ok(mmCall.json.prompt, 'MMAudio needs a prompt: Kea gives a plain one');
  assert.equal(mm.w.files[0].kind, 'video');
  const mmItem = S.genItems('foley', { kind: 'foley', provider: 'fal', label: '', params: { model: 'fal-ai/mmaudio-v2' } }, mm.w.files, 0.004);
  assert.equal(mmItem[0].json.role, 'clip', 'MMAudio’s video goes on as a clip');
  n = fake.calls.length;
  const mi = await make('fal', 'foley', { model: 'mirelo-ai/sfx2.0/video-to-audio', video: clip, prompt: 'rain', seconds: 4 });
  const miCall = since(n).find((c) => c.path === '/fal/mirelo-ai/sfx2.0/video-to-audio');
  assert.equal(miCall.json.text_prompt, 'rain');
  assert.equal(miCall.json.num_samples, 1);
  assert.equal(mi.w.files[0].kind, 'audio');
  n = fake.calls.length;
  const ls = await make('fal', 'lipsync', { video: clip, audio: voice, syncMode: 'loop' });
  const lsCall = since(n).find((c) => c.path === '/fal/fal-ai/sync-lipsync/v2/pro');
  assert.deepEqual(Object.keys(lsCall.json).sort(), ['audio_url', 'sync_mode', 'video_url']);
  assert.equal(lsCall.json.sync_mode, 'loop');
  assert.equal(ls.w.files[0].kind, 'video');
});

// ---------- Runway ----------
test('Runway: the resold models get their own shapes, lengths and fields', async () => {
  const body = async (params) => {
    const n = fake.calls.length;
    await make('runway', 'video', { prompt: 'waves', ...params });
    return since(n, 'runway').find((c) => c.method === 'POST');
  };
  let c = await body({ model: 'seedance2_5', aspect: '9:16', resolution: '1080p', seconds: 40, audio: true, seed: 3 });
  assert.deepEqual(c.json, { model: 'seedance2_5', promptText: 'waves', duration: 30, ratio: '1080:1920', audio: true, seed: 3 });
  c = await body({ model: 'kling_4', aspect: '1:1', resolution: '4k', seconds: 2 });
  assert.deepEqual(c.json, { model: 'kling_4', promptText: 'waves', duration: 3, ratio: '1440:1440' }, 'no 4K for Kling 4.0 on Runway: its nearest, 1080p');
  c = await body({ model: 'wan3', aspect: '16:9', resolution: '480p', seconds: 12, audio: false });
  assert.deepEqual(c.json, { model: 'wan3', promptText: 'waves', duration: 12, ratio: '832:480', audio: false });
  c = await body({ model: 'h3_max', resolution: '1080p', seconds: 3 });
  assert.deepEqual(c.json, { model: 'h3_max', promptText: 'waves', duration: 5, resolution: '768p' });
  await assert.rejects(() => body({ model: 'gemini_omni_flash_1.2', aspect: '1:1' }), /can’t make square videos/);
  // From a picture: Kling 4.0 takes the picture's own shape.
  const frame = put('f.png', png(32, 32));
  c = await body({ model: 'kling_4', aspect: '9:16', resolution: '1080p', firstFrame: frame });
  assert.equal(c.path, '/runway/v1/image_to_video');
  assert.equal(c.json.ratio, 'auto_1080p');
  assert.match(c.json.promptImage[0].uri, /^data:image\/png;base64,/);
  // What Runway reports it charged counts (60 credits in the stand-in).
  const r = await make('runway', 'video', { model: 'gen4.5', prompt: 'x', seconds: 5 });
  assert.equal(r.w.cost, 0.6);
});

test('Runway: video edit (Aleph 2, Kling 4.0, Seedance), Act-Two, Magnific upscale, frame rate; a big file is uploaded first', async () => {
  const clip = put('e.mp4', mp4(8));
  const face = put('face.png', png(32, 32));
  const post = async (kind, params) => {
    const n = fake.calls.length;
    const r = await make('runway', kind, params);
    return { r, calls: since(n), c: since(n, 'runway').filter((x) => x.method === 'POST').pop() };
  };
  let { c, r } = await post('vedit', { model: 'aleph2', prompt: 'make it snow', video: clip, seed: 2 });
  assert.equal(c.path, '/runway/v1/video_to_video');
  assert.deepEqual(Object.keys(c.json).sort(), ['model', 'promptText', 'seed', 'videoUri']);
  assert.match(c.json.videoUri, /^data:video\/mp4;base64,/);
  assert.equal(r.w.files[0].kind, 'video');
  ({ c } = await post('vedit', { model: 'kling_4', prompt: 'night', video: clip, aspect: '16:9', resolution: '720p' }));
  assert.deepEqual(Object.keys(c.json).sort(), ['model', 'promptText', 'ratio', 'videoUri']);
  ({ c } = await post('vedit', { model: 'seedance2_5', prompt: 'night', video: clip, aspect: '9:16', resolution: '720p' }));
  assert.equal(c.json.mode, 'edit');
  assert.equal(c.json.duration, 'auto');
  assert.ok(c.json.promptVideo);
  ({ c } = await post('perform', { character: face, video: clip, aspect: '9:16', body: true, intensity: 4 }));
  assert.equal(c.path, '/runway/v1/character_performance');
  assert.equal(c.json.model, 'act_two');
  assert.equal(c.json.character.type, 'image');
  assert.equal(c.json.reference.type, 'video');
  assert.equal(c.json.expressionIntensity, 4);
  assert.equal(c.json.ratio, '720:1280');
  ({ c } = await post('upscale', { media: 'video', video: clip, target: '4k' }));
  assert.equal(c.path, '/runway/v1/video_upscale');
  assert.deepEqual([c.json.model, c.json.resolution], ['magnific_video_upscaler_creative', '4k']);
  ({ c } = await post('interpolate', { video: clip, fps: 48 }));
  assert.deepEqual([c.json.model, c.json.targetFramerate], ['enhance_frame_rate', 48]);
  // A file over Runway's 5 MB data: limit goes through /v1/uploads, a form POST with no key, then runway://.
  const big = put('big.mp4', Buffer.concat([mp4(10), Buffer.alloc(4 * 1024 * 1024)]));
  let calls;
  ({ c, calls } = await post('vedit', { model: 'aleph2', prompt: 'x', video: big }));
  const asked = calls.find((x) => x.path === '/runway/v1/uploads');
  assert.deepEqual(asked.json, { filename: 'big.mp4', type: 'ephemeral' });
  const sent = calls.find((x) => x.provider === 'rw-upload');
  assert.equal(sent.method, 'POST');
  assert.equal(sent.headers.authorization, undefined);
  assert.match(sent.body, /name="policy"\r\n\r\np0l1cy\r\n/);
  assert.match(sent.body, /name="file"; filename="big\.mp4"/);
  assert.match(c.json.videoUri, /^runway:\/\/rw\d+$/);
});

test('Kling: 4.0 in 4K with HDR, 4.0 Flash at 720p, no audio setting where the model has none', async () => {
  const body = async (params) => {
    const n = fake.calls.length;
    await make('kling', 'video', { prompt: 'city', aspect: '16:9', ...params });
    return since(n, 'kling').find((c) => c.method === 'POST');
  };
  let c = await body({ model: 'kling-4.0', resolution: '4k', hdr: true, seconds: 12, audio: true });
  assert.equal(c.path, '/kling/text-to-video/kling-4.0');
  assert.deepEqual(c.json.settings, { resolution: '4k', aspect_ratio: '16:9', duration: 12, dynamic_range: 'hdr' });
  c = await body({ model: 'kling-4.0-flash', resolution: '1080p', seconds: 25 });
  assert.deepEqual(c.json.settings, { resolution: '720p', aspect_ratio: '16:9', duration: 20 });
  c = await body({ model: 'kling-2.5-turbo', resolution: '720p', seconds: 5, audio: true });
  assert.deepEqual(c.json.settings, { resolution: '720p', aspect_ratio: '16:9', duration: 5 });
  c = await body({ model: 'kling-3.0', resolution: '4k', seconds: 5, audio: true });
  assert.deepEqual(c.json.settings, { resolution: '4k', aspect_ratio: '16:9', duration: 5, audio: 'native' });
  const p = (params) => S.priceJob('video', 'kling', { seconds: 10, ...params }).dollars;
  assert.equal(p({ model: 'kling-4.0', resolution: '4k', hdr: true }), 6.27);
  assert.equal(p({ model: 'kling-4.0', resolution: '1080p' }), 2.35);
  assert.equal(p({ model: 'kling-4.0-flash', resolution: '1080p' }), 0.94);
  assert.equal(p({ model: 'kling-3.0', resolution: '4k', audio: true }), 4.2);
});

test('sync.so: the face video and the voice as files, polled to done', async () => {
  const clip = put('s.mp4', mp4(4));
  const voice = put('s.wav', wav(4));
  const n = fake.calls.length;
  const r = await make('sync', 'lipsync', { model: 'sync-3', video: clip, audio: voice, syncMode: 'bounce' });
  const mine = since(n, 'sync');
  const c = mine[0];
  assert.equal(c.path, '/sync/v2/generate');
  assert.equal(c.headers['x-api-key'], KEYS.sync);
  assert.match(c.body, /name="model"\r\n\r\nsync-3\r\n/);
  assert.match(c.body, /name="options"\r\n\r\n\{"sync_mode":"bounce"\}\r\n/);
  assert.match(c.body, /name="video"; filename="s\.mp4"\r\nContent-Type: video\/mp4/);
  assert.match(c.body, /name="audio"; filename="s\.wav"\r\nContent-Type: audio\/wav/);
  assert.ok(mine.filter((x) => x.method === 'GET').length >= 2, 'polled');
  assert.equal(r.w.files[0].kind, 'video');
  await assert.rejects(() => make('sync', 'lipsync', { video: clip }), /voice as a sound file/);
  await assert.rejects(() => make('recraft', 'cutout', {}), /Link a step that gives a picture/);
  const cut = await make('recraft', 'cutout', { image: put('rc.png', png(8, 8)) });
  assert.equal(cut.w.files[0].kind, 'image');
});

// ---------- Prices, limits, lengths ----------
test('price cards for the new kinds, dated changes, and the spending limit before sending', () => {
  const p = (kind, provider, params, now) => S.priceJob(kind, provider, params, now).dollars;
  // Gemini voice doubles on 2027-01-01; Mirelo rises after 2026-12-13.
  assert.equal(p('voice', 'gemini', { model: 'gemini-3.8-flash-tts', text: 'x'.repeat(1000) }, DAY('2026-12-31')), 0.02);
  assert.equal(p('voice', 'gemini', { model: 'gemini-3.8-flash-tts', text: 'x'.repeat(1000) }, DAY('2027-01-01')), 0.04);
  assert.equal(p('foley', 'fal', { model: 'mirelo-ai/sfx2.0/video-to-audio', seconds: 10 }, DAY('2026-12-13')), 0.1);
  assert.equal(p('foley', 'fal', { model: 'mirelo-ai/sfx2.0/video-to-audio', seconds: 10 }, DAY('2026-12-14')), 0.15);
  assert.equal(p('foley', 'fal', { model: 'fal-ai/mmaudio-v2', seconds: 50 }), 0.03);
  assert.equal(p('lipsync', 'sync', { model: 'sync-3', seconds: 10 }), 1.3325);
  assert.equal(p('lipsync', 'fal', { seconds: 60 }), 5);
  assert.equal(p('cutout', 'fal', {}), 0.018);
  assert.equal(p('cutout', 'recraft', {}), 0.01);
  assert.equal(p('upscale', 'fal', { model: 'topaz/upscale/video/generative', media: 'video', seconds: 10 }), 2.6);
  assert.equal(p('upscale', 'fal', { model: 'fal-ai/seedvr/upscale/video', media: 'video', seconds: 10, target: '1080p' }), 0.6221);
  assert.equal(p('upscale', 'runway', { media: 'video', seconds: 10, target: '2k' }), 2.7);
  assert.equal(p('interpolate', 'runway', { seconds: 9 }), 0.05);
  assert.equal(p('interpolate', 'fal', { seconds: 10 }), 0.6);
  assert.equal(p('vedit', 'runway', { model: 'aleph2', seconds: 1 }), 0.56, 'Aleph 2’s minimum');
  assert.equal(p('vedit', 'runway', { model: 'aleph2', seconds: 10 }), 2.8);
  assert.equal(p('perform', 'runway', { seconds: 12 }), 0.6);
  // Runway's resold models: by resolution, with minimums, rounded up to whole credits.
  assert.equal(p('video', 'runway', { model: 'seedance2_5', seconds: 5, resolution: '1080p' }), 3.4);
  assert.equal(p('video', 'runway', { model: 'seedance2_5', seconds: 2, resolution: '480p' }), 0.8, 'its 80-credit minimum');
  assert.equal(p('video', 'runway', { model: 'kling_4_flash', seconds: 3 }), 0.29);
  assert.equal(p('video', 'runway', { model: 'gemini_omni_flash_1.2', seconds: 10, resolution: '4k' }), 2.1);
  assert.equal(p('video', 'runway', { model: 'wan3', seconds: 10, resolution: '1080p' }), 2);
  // Every provider's card says when it was checked.
  for (const id of ['ideogram', 'recraft', 'sync', 'gemini', 'runway', 'kling', 'fal', 'elevenlabs']) assert.equal(S.PRICE_SOURCES[id].checked, '2026-12-09', id);
  // The limit refuses a lip-sync that would go over it, before anything is sent.
  assert.match(S.overCap(0, S.priceJob('lipsync', 'sync', { model: 'sync-3', seconds: 60 }), 5), /over its spending limit of \$5\.00/);
  // Estimates for the new steps: by "Length for the estimate" until a file comes in.
  const est = S.estimateStep('gen-lipsync', { provider: 'sync', consent: true, seconds: 30 });
  assert.equal(est.dollars, 4);
  assert.equal(est.guessed, true);
  assert.match(est.text, /up to 1 lip-synced video on sync\.so, about \$4\.00/);
  assert.equal(S.estimateStep('gen-clone', { name: 'x', consent: true }).dollars, 0);
  // A measured length wins over the field.
  assert.equal(S.planJobs('lipsync', { ...S.defaultConfig('gen-lipsync'), seconds: 30 }, { video: 'C:\\v.mp4', audio: 'C:\\a.wav', audioSeconds: 7.4 })[0].params.seconds, 7);
});

test('lengths are read from the files: WAV, MP4, MP3; the probe; items carry them', () => {
  assert.equal(media.durationOf(wav(2.5), 'wav'), 2.5);
  assert.equal(media.durationOf(mp4(12.5), 'mp4'), 12.5);
  // A 128 kb/s MP3 frame header, 16,000 bytes: 1 s.
  const mp3 = Buffer.alloc(16000);
  mp3[0] = 0xff;
  mp3[1] = 0xfb;
  mp3[2] = 0x90;
  assert.equal(media.durationOf(mp3, 'mp3'), 1);
  assert.equal(media.durationOf(png(4, 4), 'png'), null);
  assert.deepEqual(gen.probe(put('probe.mp4', mp4(3))), { seconds: 3 });
  assert.deepEqual(gen.probe(path.join(tmp, 'nope.exe')), { seconds: null });
  const items = S.genItems('video', { kind: 'video', provider: 'runway', label: '', params: { prompt: 'x', model: 'gen4.5' } }, [{ path: 'C:\\x\\a.mp4', kind: 'video', seconds: 5 }], 0.6);
  assert.equal(items[0].json.seconds, 5);
  assert.equal(media.sniff(Buffer.from('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"></svg>')).ext, 'svg');
  assert.equal(media.sniff(Buffer.from('<html><body>not an svg</body></html>')), null);
});

test('the new steps: listed for the AI builder, with providers whose keys and hosts are in the quick-add table', () => {
  const ks = require(path.resolve(here, '../../../electron/core/connect/keyServices.cjs'));
  for (const type of ['gen-lipsync', 'gen-upscale', 'gen-interpolate', 'gen-cutout', 'gen-foley', 'gen-vedit', 'gen-perform', 'gen-transcribe', 'gen-clone']) {
    const spec = S.specOf(type);
    assert.ok(spec, type);
    assert.match(S.describeSpec(spec), new RegExp(`^- ${type}: `));
    const kind = S.KIND_OF_TYPE[type];
    for (const o of spec.fields.find((f) => f.key === 'provider').options) {
      assert.ok(S.providerOf(o.value).kinds.includes(kind), `${type}: ${o.value}`);
      assert.ok(gen.ADAPTERS[o.value].kinds.includes(kind), `${o.value}’s adapter makes ${kind}`);
      assert.ok(ks.byId(o.value), `${o.value} is in the quick-add table`);
    }
  }
  for (const id of ['ideogram', 'recraft', 'sync']) assert.equal(ks.byId(id).connName, S.connectionOf({ provider: id }));
  // The consent steps refuse without it.
  for (const type of ['gen-lipsync', 'gen-perform', 'gen-clone']) assert.equal(S.specOf(type).check({ consent: false }, { inputs: 1 })[0].level, 'error');
});
