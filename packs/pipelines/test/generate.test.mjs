// Pipelines, phase 7: the Generate steps, against a local fake of every provider (fakeProviders.cjs). No real provider
// and no money is ever involved.
//   node --test packs/pipelines/test/generate.test.mjs
// - each adapter's request (path, body) and where its key goes (header name and form);
// - keys only for the provider's own hosts, and only from a Connection allowed for that host;
// - jobs that need polls, and a job picked up again after Kea "restarts" (not paid twice);
// - the spending limit refusing before anything is sent (and Hedra's own price checked against it);
// - the price cards' estimate maths, the run estimate (paid steps count as outside steps), and Assemble's edit plan;
// - the media checks (sniffing, WAV wrapping, refusing a wrong kind of file).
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
let S; // genSpecs + genPrices + estimate + format, bundled
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-gen-'));
const out = path.join(tmp, 'out');
const bookFile = path.join(tmp, 'jobs.json');
const CONN = { elevenlabs: 'ElevenLabs key', openai: 'OpenAI key', stability: 'Stability AI key', fal: 'fal.ai key', replicate: 'Replicate key', gemini: 'Google Gemini key', runway: 'Runway key', kling: 'Kling key', luma: 'Luma key', heygen: 'HeyGen key', hedra: 'Hedra key', higgsfield: 'Higgsfield key' };

before(async () => {
  const bundle = path.join(os.tmpdir(), `kea-genspecs-${process.pid}.cjs`);
  await require('esbuild').build({
    stdin: { contents: "export * from './genSpecs'; export * from '../../../src/core/connect/genPrices'; export * from './estimate'; export * from './format'; export * from './specs';", resolveDir: path.resolve(here, '../lib'), loader: 'ts' },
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
  gen._useBookFile(bookFile);
  cred._setStoreForTests(Object.fromEntries(Object.entries(CONN).map(([p, name]) => [name, { value: KEYS[p], hosts: ['127.0.0.1'] }])));
});
after(async () => {
  ghttp.setFakeBase('');
  cred._setStoreForTests(null);
  await fake?.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

let k = 0;
async function make(provider, kind, params, extra = {}) {
  const s = await gen.submit({ provider, kind, params, credential: CONN[provider], folder: out, base: `${provider}-${kind}`, key: `t${++k}`, ...extra });
  const w = await gen.wait({ id: s.id, pollMs: 20, timeoutMs: 20000 });
  return { s, w };
}
const lastCall = (provider, method = 'POST') => [...fake.calls].reverse().find((c) => c.provider === provider && c.method === method);

// ---------- Adapters: requests, auth, outputs ----------
test('ElevenLabs: voice, music and sound effects, with the key in xi-api-key', async () => {
  const v = await make('elevenlabs', 'voice', { text: 'Hello there, this is a test of the voice.', model: 'eleven_multilingual_v2', voice: 'abc123', format: 'wav', speed: 1.1 });
  let c = lastCall('elevenlabs');
  assert.equal(c.path, '/elevenlabs/v1/text-to-speech/abc123');
  assert.equal(c.query.output_format, 'wav_24000');
  assert.equal(c.headers['xi-api-key'], KEYS.elevenlabs);
  assert.equal(c.headers.authorization, undefined);
  assert.deepEqual(Object.keys(c.json).sort(), ['model_id', 'text', 'voice_settings']);
  assert.equal(c.json.voice_settings.speed, 1.1);
  assert.equal(v.w.files[0].kind, 'audio');
  assert.match(v.w.files[0].path, /elevenlabs-voice\.wav$/);
  await make('elevenlabs', 'music', { prompt: 'lofi', seconds: 12, instrumental: true });
  c = lastCall('elevenlabs');
  assert.equal(c.path, '/elevenlabs/v1/music');
  assert.deepEqual(c.json, { prompt: 'lofi', model_id: 'music_v2_5', force_instrumental: true, music_length_ms: 12000 });
  await make('elevenlabs', 'sfx', { prompt: 'whoosh', seconds: 2, loop: false, influence: 0.4 });
  c = lastCall('elevenlabs');
  assert.equal(c.path, '/elevenlabs/v1/sound-generation');
  assert.deepEqual(c.json, { text: 'whoosh', model_id: 'eleven_text_to_sound_v3', loop: false, prompt_influence: 0.4, duration_seconds: 2 });
});

test('OpenAI: speech and gpt-image-2, Bearer key, base64 picture saved as PNG', async () => {
  await make('openai', 'voice', { text: 'Hi', model: 'gpt-4o-mini-tts', voice: 'marin', format: 'wav', instructions: 'cheerful' });
  let c = lastCall('openai');
  assert.equal(c.path, '/openai/v1/audio/speech');
  assert.equal(c.headers.authorization, `Bearer ${KEYS.openai}`);
  assert.deepEqual(c.json, { model: 'gpt-4o-mini-tts', input: 'Hi', voice: 'marin', response_format: 'wav', speed: 1, instructions: 'cheerful' });
  // tts-1 takes no speaking style.
  await make('openai', 'voice', { text: 'Hi', model: 'tts-1', voice: 'nova', format: 'mp3', instructions: 'cheerful' });
  assert.equal(lastCall('openai').json.instructions, undefined);
  const r = await make('openai', 'image', { prompt: 'a cat', aspect: '9:16', quality: 'low', transparent: true, model: 'gpt-image-2' });
  c = lastCall('openai');
  assert.equal(c.path, '/openai/v1/images/generations');
  assert.deepEqual(c.json, { model: 'gpt-image-2', prompt: 'a cat', n: 1, size: '1024x1536', quality: 'low', output_format: 'png', background: 'transparent' });
  assert.equal(r.w.files[0].kind, 'image');
  assert.match(r.w.files[0].path, /\.png$/);
});

test('Stability: multipart form to the model’s endpoint; sd3.5 models name the model', async () => {
  await make('stability', 'image', { prompt: 'a dog', aspect: '16:9', model: 'ultra', negative: 'blur' });
  let c = lastCall('stability');
  assert.equal(c.path, '/stability/v2beta/stable-image/generate/ultra');
  assert.equal(c.headers.authorization, `Bearer ${KEYS.stability}`);
  assert.equal(c.headers.accept, 'image/*');
  assert.match(c.headers['content-type'], /^multipart\/form-data; boundary=/);
  assert.match(c.body, /name="prompt"\r\n\r\na dog\r\n/);
  assert.match(c.body, /name="aspect_ratio"\r\n\r\n16:9\r\n/);
  assert.match(c.body, /name="negative_prompt"\r\n\r\nblur\r\n/);
  assert.doesNotMatch(c.body, /name="model"/);
  await make('stability', 'image', { prompt: 'a dog', aspect: '1:1', model: 'sd3.5-large' });
  c = lastCall('stability');
  assert.equal(c.path, '/stability/v2beta/stable-image/generate/sd3');
  assert.match(c.body, /name="model"\r\n\r\nsd3\.5-large\r\n/);
});

test('fal.ai: queue submit, then the status and result addresses it gave (polled), Key auth', async () => {
  const before = fake.calls.length;
  const r = await make('fal', 'image', { prompt: 'a fox', aspect: '9:16', model: 'fal-ai/flux-2' });
  const mine = fake.calls.slice(before).filter((c) => c.provider === 'fal');
  assert.equal(mine[0].path, '/fal/fal-ai/flux-2');
  assert.deepEqual(mine[0].json, { prompt: 'a fox', image_size: 'portrait_16_9', num_images: 1, output_format: 'png' });
  assert.ok(mine.every((c) => c.headers.authorization === `Key ${KEYS.fal}`));
  assert.ok(mine.filter((c) => c.path.endsWith('/status')).length >= 2, 'polled until COMPLETED');
  // The finished file was downloaded without the key.
  const dl = fake.calls.slice(before).find((c) => c.provider === 'files');
  assert.equal(dl.headers.authorization, undefined);
  assert.equal(r.w.files[0].kind, 'image');
});

test('Replicate: a prediction on an official model, polled; output fetched with the key', async () => {
  const before = fake.calls.length;
  await make('replicate', 'image', { prompt: 'a owl', aspect: '1:1', model: 'black-forest-labs/flux-schnell' });
  const mine = fake.calls.slice(before).filter((c) => c.provider === 'replicate');
  assert.equal(mine[0].path, '/replicate/v1/models/black-forest-labs/flux-schnell/predictions');
  assert.deepEqual(mine[0].json, { input: { prompt: 'a owl', aspect_ratio: '1:1', output_format: 'png', num_outputs: 1 } });
  assert.ok(mine.some((c) => c.path.startsWith('/replicate/v1/predictions/')));
  assert.ok(mine.every((c) => c.headers.authorization === `Bearer ${KEYS.replicate}`));
});

test('Gemini: generateContent with IMAGE out, x-goog-api-key, inline picture read', async () => {
  const r = await make('gemini', 'image', { prompt: 'a bird', aspect: '9:16', model: 'gemini-3.1-flash-image', size: '1K' });
  const c = lastCall('gemini');
  assert.equal(c.path, '/gemini/v1beta/models/gemini-3.1-flash-image:generateContent');
  assert.equal(c.headers['x-goog-api-key'], KEYS.gemini);
  assert.deepEqual(c.json.generationConfig, { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: '9:16', imageSize: '1K' } });
  assert.equal(r.w.files[0].kind, 'image');
});

test('Runway, Kling, Luma: tasks polled to done, video saved; Runway sends its version header and the first frame', async () => {
  const frame = path.join(tmp, 'frame.png');
  fs.writeFileSync(frame, png(32, 32));
  const rw = await make('runway', 'video', { prompt: 'waves', aspect: '9:16', seconds: 5, model: 'gen4.5', firstFrame: frame });
  let c = lastCall('runway');
  assert.equal(c.path, '/runway/v1/image_to_video');
  assert.equal(c.headers['x-runway-version'], '2024-11-06');
  assert.equal(c.json.ratio, '720:1280');
  assert.equal(c.json.duration, 5);
  assert.match(c.json.promptImage[0].uri, /^data:image\/png;base64,/);
  assert.equal(c.json.promptImage[0].position, 'first');
  assert.equal(rw.w.files[0].kind, 'video');
  assert.match(rw.w.files[0].path, /\.mp4$/);
  await make('kling', 'video', { prompt: 'city', aspect: '16:9', seconds: 10, model: 'kling-2.6', resolution: '720p' });
  c = lastCall('kling');
  assert.equal(c.path, '/kling/text-to-video/kling-2.6');
  assert.equal(c.headers.authorization, `Bearer ${KEYS.kling}`);
  assert.deepEqual(c.json, { prompt: 'city', settings: { resolution: '720p', aspect_ratio: '16:9', duration: 10, audio: 'off' } });
  assert.ok(fake.calls.some((x) => x.provider === 'kling' && x.method === 'GET' && x.path === '/kling/tasks' && x.query.task_ids));
  await make('luma', 'video', { prompt: 'forest', aspect: '9:16', seconds: 5, resolution: '720p', firstFrame: frame });
  c = lastCall('luma');
  assert.equal(c.path, '/luma/v1/generations');
  assert.equal(c.json.model, 'ray-3.2');
  assert.equal(c.json.type, 'video');
  assert.equal(c.json.video.duration, '5s');
  assert.equal(c.json.video.start_frame.media_type, 'image/png');
  // Kling can't take a picture from this PC.
  await assert.rejects(() => make('kling', 'video', { prompt: 'x', model: 'kling-2.6', firstFrame: frame }), /web address/);
});

test('HeyGen v3 and Hedra v3: uploads, the avatar job, polling', async () => {
  const voice = path.join(tmp, 'voice.wav');
  const face = path.join(tmp, 'face.png');
  fs.writeFileSync(voice, wav(2));
  fs.writeFileSync(face, png(64, 64));
  const before = fake.calls.length;
  const hg = await make('heygen', 'avatar', { avatarId: 'look1', audio: voice, aspect: '9:16', resolution: '720p' });
  const mine = fake.calls.slice(before).filter((c) => c.provider === 'heygen');
  assert.equal(mine[0].path, '/heygen/v3/assets');
  assert.match(mine[0].body, /name="file"; filename="voice\.wav"/);
  const create = mine.find((c) => c.path === '/heygen/v3/videos');
  assert.deepEqual(create.json, { resolution: '720p', aspect_ratio: '9:16', title: 'Kea pipeline', type: 'avatar', avatar_id: 'look1', audio_asset_id: create.json.audio_asset_id });
  assert.ok(mine.every((c) => c.headers['x-api-key'] === KEYS.heygen));
  assert.equal(hg.w.files[0].kind, 'video');
  const b2 = fake.calls.length;
  const hd = await make('hedra', 'avatar', { photo: face, audio: voice, aspect: '9:16', resolution: '720p', model: 'hedra-character-3', capLeft: 5 });
  const hm = fake.calls.slice(b2).filter((c) => c.provider === 'hedra');
  assert.deepEqual(hm.map((c) => `${c.method} ${c.path.replace(/job_job\d+/, 'ID')}`).slice(0, 5), ['POST /hedra/v3/files', 'POST /hedra/v3/files', 'POST /hedra/v3/models/hedra-character-3/estimate', 'POST /hedra/v3/models/hedra-character-3', 'GET /hedra/v3/jobs/ID/status']);
  const run = hm[3].json.input;
  assert.deepEqual(Object.keys(run).sort(), ['aspect_ratio', 'audio', 'prompt', 'resolution', 'start_image']);
  assert.deepEqual(run.start_image, { source: 'url', url: hm[0] && run.start_image.url });
  assert.equal(hd.w.cost, 0.42);
});

// ---------- Keys: only to the provider, only from an allowed Connection ----------
test('a Connection not allowed for the provider’s host is never used; a key never goes to another host', async () => {
  cred._setStoreForTests({ 'ElevenLabs key': { value: KEYS.elevenlabs, hosts: ['api.elevenlabs.io'] } });
  try {
    await assert.rejects(() => make('elevenlabs', 'voice', { text: 'hi' }), /no Connection called “ElevenLabs key” allowed for 127\.0\.0\.1/);
  } finally {
    cred._setStoreForTests(Object.fromEntries(Object.entries(CONN).map(([p, name]) => [name, { value: KEYS[p], hosts: ['127.0.0.1'] }])));
  }
  // With the real addresses, a call anywhere but the provider's own hosts is refused before any network.
  ghttp.setFakeBase('');
  try {
    const c = ghttp.makeCaller(gen.ADAPTERS.fal, 'fal.ai key');
    await assert.rejects(() => c.call('GET', 'https://evil.example/requests/1/status'), /only sends your fal\.ai key to fal\.ai itself, not to evil\.example/);
    const r = ghttp.makeCaller(gen.ADAPTERS.replicate, 'Replicate key');
    await assert.rejects(() => r.call('GET', 'https://replicate.delivery.evil.example/x.png'), /not to replicate\.delivery\.evil\.example/);
  } finally {
    ghttp.setFakeBase(fake.base);
  }
  // A wrong key: the provider's own words, with the key masked.
  cred._setStoreForTests({ 'OpenAI key': { value: 'sk-wrong-key-123456', hosts: ['127.0.0.1'] } });
  try {
    await assert.rejects(() => make('openai', 'voice', { text: 'hi' }), /OpenAI didn’t accept the key \(check the Connection\): Invalid API key/);
  } finally {
    cred._setStoreForTests(Object.fromEntries(Object.entries(CONN).map(([p, name]) => [name, { value: KEYS[p], hosts: ['127.0.0.1'] }])));
  }
});

// ---------- Jobs survive a restart ----------
test('Higgsfield: Key id:secret, the model in the address, its own estimate first, pictures and clips, a first frame uploaded with no key', async () => {
  // The step's settings → the connection name, the model and the live price.
  assert.equal(S.connectionOf({ provider: 'higgsfield' }), 'Higgsfield key');
  assert.deepEqual(S.providerOf('higgsfield').kinds, ['image', 'video']);
  const pr = S.priceJob('image', 'higgsfield', {});
  assert.equal(pr.live, true);
  assert.equal(pr.dollars, null);
  assert.equal(S.PRICE_SOURCES.higgsfield.checked, '2026-12-08');
  const ij = S.planJobs('image', { ...S.defaultConfig('gen-image'), provider: 'higgsfield', prompt: 'a lake at dawn', hfRes: '1080p' });
  assert.equal(ij[0].params.model, 'higgsfield-ai/soul/standard');
  assert.equal(ij[0].params.resolution, '1080p');
  const vj = S.planJobs('video', { ...S.defaultConfig('gen-video'), provider: 'higgsfield', prompt: 'a slow push-in', hfOther: ' kling-video/v3.0/pro/image-to-video ' });
  assert.equal(vj[0].params.model, 'kling-video/v3.0/pro/image-to-video');
  assert.equal(S.estimateStep('gen-image', { provider: 'higgsfield', prompt: 'x', maxSpend: 3 }).live, true);

  // A picture: estimate, then submit to the same model address, then a poll or two.
  let b = fake.calls.length;
  const im = await make('higgsfield', 'image', { model: 'higgsfield-ai/soul/standard', prompt: 'a lake at dawn', aspect: '9:16', resolution: '720p', seed: 7, capLeft: 2 });
  let mine = fake.calls.slice(b).filter((c) => c.provider === 'higgsfield');
  assert.deepEqual(mine.map((c) => `${c.method} ${c.path.replace(/job\d+/, 'ID')}`).slice(0, 3), ['POST /higgsfield/estimate/higgsfield-ai/soul/standard', 'POST /higgsfield/higgsfield-ai/soul/standard', 'GET /higgsfield/requests/ID/status']);
  assert.ok(mine.every((c) => c.headers.authorization === `Key ${KEYS.higgsfield}`));
  assert.deepEqual(mine[1].json, { prompt: 'a lake at dawn', aspect_ratio: '9:16', resolution: '720p', seed: 7 });
  assert.deepEqual(mine[0].json, mine[1].json, 'the estimate asks about exactly what is sent');
  assert.match(mine[1].headers['idempotency-key'], /^[0-9a-f-]{36}$/);
  assert.equal(im.w.files[0].kind, 'image');
  assert.equal(im.s.cost, 0.094);

  // A clip from a picture: upload address, a PUT with only the headers given (no key), then image-to-video.
  const frame = path.join(tmp, 'hf-frame.png');
  fs.writeFileSync(frame, png(32, 32));
  b = fake.calls.length;
  const vid = await make('higgsfield', 'video', { model: 'kling-video/v3.0/pro/text-to-video', prompt: 'the lake comes alive', aspect: '9:16', seconds: 40, audio: true, firstFrame: frame, capLeft: 5 });
  const all = fake.calls.slice(b);
  const put = all.find((c) => c.provider === 'hf-upload');
  assert.equal(put.method, 'PUT');
  assert.equal(put.headers.authorization, undefined, 'no key goes to the storage address');
  assert.equal(put.headers['x-amz-tagging'], 'kea=test');
  assert.equal(put.headers['content-type'], 'image/png');
  mine = all.filter((c) => c.provider === 'higgsfield');
  assert.deepEqual(mine[0].json, { content_type: 'image/png' });
  const submit = mine.find((c) => c.path === '/higgsfield/kling-video/v3.0/pro/image-to-video');
  assert.ok(submit, 'a first frame switches Kling 3.0 to image-to-video');
  assert.deepEqual(submit.json, { prompt: 'the lake comes alive', duration: 15, image_url: `${fake.base}/files/${put.path.split('/').pop()}`, sound: 'on' });
  assert.equal(vid.w.files[0].kind, 'video');

  // Text to video: aspect ratio, no image.
  b = fake.calls.length;
  await make('higgsfield', 'video', { model: 'kling-video/v3.0/pro/text-to-video', prompt: 'waves', aspect: '1:1', seconds: 1, capLeft: 5 });
  const tv = fake.calls.slice(b).find((c) => c.path === '/higgsfield/kling-video/v3.0/pro/text-to-video');
  assert.deepEqual(tv.json, { prompt: 'waves', duration: 3, aspect_ratio: '1:1', sound: 'off' });

  // Over the limit by Higgsfield's own price: nothing is made.
  fake.state.hfUsd = '1.50';
  const submits = () => fake.calls.filter((c) => c.provider === 'higgsfield' && c.method === 'POST' && !/estimate|files/.test(c.path)).length;
  const was = submits();
  try {
    await assert.rejects(() => make('higgsfield', 'image', { prompt: 'expensive', capLeft: 1 }), /Higgsfield would charge \$1\.50 .* \(\$1\.00\)/);
    assert.equal(submits(), was, 'never submitted');
  } finally {
    delete fake.state.hfUsd;
  }
  // nsfw and failed end the job in plain words; a bad model address is refused before anything is sent.
  fake.state.hfFail = 'nsfw';
  try {
    await assert.rejects(() => make('higgsfield', 'image', { prompt: 'something', capLeft: 1 }), /unsafe content \(nsfw\)\. It isn’t charged/);
  } finally {
    delete fake.state.hfFail;
  }
  await assert.rejects(() => make('higgsfield', 'image', { model: '../admin', prompt: 'x' }), /isn’t a Higgsfield model address/);
});

test('a job still running when Kea closes is polled again on start and picked up, not paid for twice', async () => {
  fake.state.polls = 3;
  try {
    const args = { provider: 'runway', kind: 'video', params: { prompt: 'sunrise', aspect: '16:9', seconds: 5, model: 'gen4.5' }, credential: CONN.runway, folder: out, base: 'restart', key: 'flow|n4|0|0' };
    const s = await gen.submit(args);
    assert.equal(s.state, 'pending');
    assert.ok(s.providerJob);
    const posts = () => fake.calls.filter((c) => c.provider === 'runway' && c.method === 'POST').length;
    const sent = posts();
    // "Kea restarts": a fresh read of the job book, then the start-up resume.
    gen._useBookFile(bookFile);
    assert.equal(JSON.parse(fs.readFileSync(bookFile, 'utf8')).jobs.find((j) => j.id === s.id).state, 'pending');
    assert.doesNotMatch(fs.readFileSync(bookFile, 'utf8'), new RegExp(KEYS.runway), 'no key in the job book');
    assert.deepEqual(gen.resumeAll({ pollMs: 20 }), [s.id]);
    // The run asks again for the same thing ("Continue"): it gets the same job.
    const again = await gen.submit(args);
    assert.equal(again.reused, true);
    assert.equal(again.id, s.id);
    assert.equal(posts(), sent, 'no second task was started');
    const w = await gen.wait({ id: again.id, pollMs: 20, timeoutMs: 20000 });
    assert.match(w.files[0].path, /restart\.mp4$/);
    // Claimed: the next run makes a new one.
    const third = await gen.submit(args);
    assert.equal(third.reused, false);
    assert.notEqual(third.id, s.id);
    await gen.wait({ id: third.id, pollMs: 20, timeoutMs: 20000 });
  } finally {
    fake.state.polls = 1;
  }
});

test('a job Kea closed in the middle of sending ends with a plain reason, is never “picked up”, and the retry sends the same request id (audit H1)', async () => {
  const args = { provider: 'higgsfield', kind: 'image', params: { prompt: 'a red apple', capLeft: 5 }, credential: CONN.higgsfield, folder: out, base: 'cut-off', key: 'flow|cut|0|0' };
  const { makeBook } = G('jobs.cjs');
  // Kea was killed between booking the job and Higgsfield's answer: the book has it 'submitting', no provider job.
  const crypto = await import('node:crypto');
  const keyOf = (a) => crypto.createHash('sha256').update(JSON.stringify([a.key || '', a.provider, a.kind, { ...(a.params || {}), capLeft: undefined }, a.n || 1])).digest('hex').slice(0, 32);
  const book = makeBook(() => bookFile);
  book.put({ id: 'cut0001', key: keyOf(args), provider: 'higgsfield', kind: 'image', credential: CONN.higgsfield, folder: out, base: 'cut-off', n: 1, state: 'submitting', claimed: false, createdAt: Date.now() - 60000, updatedAt: Date.now() - 60000, polls: 0, params: args.params, requestId: 'req-from-the-first-try' });
  // Kea starts again: the job is ended, with what to check.
  gen._useBookFile(bookFile);
  const j = gen.list().find((x) => x.id === 'cut0001');
  assert.equal(j.state, 'failed');
  assert.equal(j.interrupted, true);
  assert.match(j.error, /Kea closed while sending this to Higgsfield.*Check your Higgsfield account.*same request id/);
  await assert.rejects(() => gen.wait({ id: 'cut0001', pollMs: 20, timeoutMs: 5000 }), /Kea closed while sending/);
  // Running the step again isn't "picked up" (that failed "The job didn't finish." for 7 days): a new job, with the
  // first try's request id, so Higgsfield answers with the job it already has instead of charging again.
  const s = await gen.submit(args);
  assert.equal(s.reused, false);
  assert.notEqual(s.id, 'cut0001');
  assert.deepEqual(s.interrupted && { provider: s.interrupted.provider, same: s.interrupted.sameRequestId }, { provider: 'Higgsfield', same: true });
  const sent = [...fake.calls].reverse().find((c) => c.provider === 'higgsfield' && c.method === 'POST' && !/estimate|files/.test(c.path));
  assert.equal(sent.headers['idempotency-key'], 'req-from-the-first-try');
  await gen.wait({ id: s.id, pollMs: 20, timeoutMs: 20000 });
  // Only one retry carries it; later runs get their own.
  const later = await gen.submit(args);
  assert.equal(later.interrupted, undefined);
  await gen.wait({ id: later.id, pollMs: 20, timeoutMs: 20000 });
  // A 'submitting' job is never handed out by unclaimed(), even in the same Kea.
  const b2 = makeBook(() => bookFile);
  b2.put({ id: 'cut0002', key: 'k-sub', state: 'submitting', claimed: false, createdAt: Date.now() });
  assert.equal(b2.unclaimed('k-sub'), null);
  // A provider whose docs give no idempotency key: the reason says to check the account, without promising anything.
  const b3 = makeBook(() => bookFile);
  b3.put({ id: 'cut0003', key: 'k-rw', provider: 'runway', state: 'submitting', claimed: false, createdAt: Date.now(), requestId: 'x' });
  gen._useBookFile(bookFile);
  const rw = gen.list().find((x) => x.id === 'cut0003');
  assert.match(rw.error, /Kea closed while sending this to Runway/);
  assert.doesNotMatch(rw.error, /same request id/);
});

test('idempotency keys go only to the providers whose docs give one (HeyGen, Hedra, Higgsfield, sync.so)', () => {
  assert.deepEqual(Object.values(gen.ADAPTERS).filter((a) => a.idempotent).map((a) => a.id).sort(), ['hedra', 'heygen', 'higgsfield', 'sync']);
});

test('a provider that says the job failed ends it with its reason', async () => {
  // (A Runway task id the fake doesn't know: a 404 is a final answer, not something to retry.)
  const { makeBook } = G('jobs.cjs');
  const book = makeBook(() => bookFile);
  const s = await gen.submit({ provider: 'runway', kind: 'video', params: { prompt: 'x', model: 'gen4.5' }, credential: CONN.runway, folder: out, base: 'bad', key: 'bad1' });
  book.update(s.id, { poll: { id: 'nope' } });
  gen._useBookFile(bookFile);
  await assert.rejects(() => gen.wait({ id: s.id, pollMs: 20, timeoutMs: 5000 }), /Runway doesn’t know this/);
});

// ---------- Spending limit and estimates ----------
test('price cards: the estimate maths', () => {
  const p = (kind, provider, params) => S.priceJob(kind, provider, params).dollars;
  assert.equal(p('voice', 'elevenlabs', { text: 'x'.repeat(1500), model: 'eleven_multilingual_v2' }), 0.12);
  assert.equal(p('voice', 'elevenlabs', { text: 'x'.repeat(1000), model: 'eleven_flash_v2_5' }), 0.04);
  assert.equal(p('voice', 'openai', { text: 'x'.repeat(2000), model: 'tts-1' }), 0.03);
  assert.equal(p('music', 'elevenlabs', { seconds: 30 }), 0.075);
  assert.equal(p('sfx', 'elevenlabs', { seconds: 6 }), 0.012);
  assert.equal(p('image', 'openai', { quality: 'medium', aspect: '1:1' }), 0.053);
  assert.equal(p('image', 'openai', { quality: 'low', aspect: '9:16' }), 0.009);
  assert.equal(p('image', 'stability', { model: 'ultra' }), 0.08);
  assert.equal(p('image', 'fal', { model: 'fal-ai/flux-2', aspect: '1:1' }), 0.024);
  assert.equal(p('image', 'fal', { model: 'fal-ai/flux-2-pro', aspect: '1:1' }), 0.045);
  assert.equal(p('image', 'gemini', { model: 'gemini-3-pro-image', size: '4K' }), 0.24);
  assert.equal(p('video', 'runway', { model: 'gen4.5', seconds: 10 }), 1.2);
  assert.equal(p('video', 'kling', { model: 'kling-2.6', seconds: 5, resolution: '720p', audio: true }), 0.7);
  assert.equal(p('video', 'kling', { model: 'kling-3.0', seconds: 5, resolution: '1080p' }), 0.56);
  assert.equal(p('video', 'luma', { seconds: 5, resolution: '720p' }), null, 'Luma needs the person’s credit price');
  assert.equal(p('video', 'luma', { seconds: 10, resolution: '1080p', creditPrice: 0.001 }), 1.2);
  assert.equal(p('avatar', 'heygen', { seconds: 30 }), null);
  assert.equal(p('avatar', 'heygen', { seconds: 30, perMinute: 3 }), 1.5);
  assert.equal(S.priceJob('avatar', 'hedra', {}).live, true);
  assert.equal(S.PRICES_CHECKED, '2026-12-09');
  for (const id of ['elevenlabs', 'openai', 'stability', 'fal', 'replicate', 'gemini', 'runway', 'kling', 'luma', 'heygen', 'hedra']) assert.match(S.PRICE_SOURCES[id].checked, /^2026-12-0[49]$/);
});

test('the spending limit refuses before sending', async () => {
  assert.equal(S.overCap(0, { dollars: 1.2, how: '' }, 2), '');
  assert.match(S.overCap(1.5, { dollars: 1.2, how: '' }, 2), /over its spending limit of \$2\.00/);
  assert.equal(S.overCap(10, { dollars: 1.2, how: '' }, 0), '', '0: no limit');
  assert.match(S.overCap(0, { dollars: null, how: 'set your price' }, 2), /can’t tell what this would cost \(set your price\)/);
  // Hedra prices it itself: over what's left, nothing is made.
  const voice = path.join(tmp, 'v2.wav');
  const face = path.join(tmp, 'f2.png');
  fs.writeFileSync(voice, wav(1));
  fs.writeFileSync(face, png(16, 16));
  const runs = () => fake.calls.filter((c) => c.provider === 'hedra' && /^\/hedra\/v3\/models\/[\w-]+$/.test(c.path)).length;
  const was = runs();
  await assert.rejects(() => make('hedra', 'avatar', { photo: face, audio: voice, capLeft: 0.1 }), /Hedra would charge \$0\.42 .* \(\$0\.10\)/);
  assert.equal(runs(), was, 'the job was never started');
});

test('jobs from a step’s settings: notes, spoken text, long text in pieces', () => {
  const script = 'Hook: Iced coffee, but better. [B-roll: iced coffee being poured]\nIt takes two minutes. [Picture: a stopwatch on a counter]\n# Ending\nTry it today! [b-roll: a smiling person sipping]';
  assert.deepEqual(S.notesIn(script), ['iced coffee being poured', 'a stopwatch on a counter', 'a smiling person sipping']);
  assert.equal(S.spokenText(script), 'Iced coffee, but better.\nIt takes two minutes.\nEnding\nTry it today!');
  const parts = S.chunkText('One. Two two. Three three three. Four.', 20);
  assert.ok(parts.every((x) => x.length <= 20) && parts.length === 3);
  assert.equal(parts.join(' '), 'One. Two two. Three three three. Four.');
  const img = S.planJobs('image', { provider: 'openai', prompt: script, split: 'notes', aspect: '9:16', maxImages: 2, style: 'photo', quality: 'low', craft: false });
  assert.equal(img.length, 2);
  assert.equal(img[0].params.prompt, 'iced coffee being poured. photo');
  // (Kea 0.151: by default the natural-look cues and "no lettering" follow the person's words.)
  assert.match(S.planJobs('image', { provider: 'openai', prompt: 'iced coffee', aspect: '9:16' })[0].params.prompt, /^iced coffee\. Photographed with a real camera[\s\S]*No captions, titles/);
  assert.equal(S.planJobs('image', { provider: 'ideogram', prompt: 'A poster that says "OPEN"', aspect: '9:16' })[0].params.prompt, 'A poster that says "OPEN"', 'lettering providers are left alone');
  // (Audit 2026-12-11 M7: the verified gpt-image-2 until OpenAI turns it off on 10 February 2027.)
  assert.equal(img[0].params.model, Date.now() < Date.parse('2027-02-10T00:00:00Z') ? 'gpt-image-2' : 'gpt-image-2.6-sunburst');
  const voice = S.planJobs('voice', { provider: 'openai', text: 'x '.repeat(5000), spokenOnly: true, oaModel: 'tts-1' });
  assert.equal(voice.length, 3);
  assert.ok(voice.every((j) => j.params.text.length <= 4000));
  const av = S.planJobs('avatar', { provider: 'hedra', script: 'Hello', hdModel: 'hedra-avatar' }, { image: 'C:\\a.png', audio: 'C:\\v.wav', audioSeconds: 12 });
  assert.equal(av[0].params.photo, 'C:\\a.png');
  assert.equal(av[0].params.seconds, 12);
  assert.equal(av[0].params.model, 'hedra-avatar');
});

test('the run estimate: Generate steps count as reaching outside and as paid, with their spend', () => {
  const t = S.TEMPLATES.find((x) => x.id === 'creator-tiktok');
  assert.ok(t, 'the creator template is listed');
  const flow = t.make();
  const est = S.estimateRun(flow, null, 0.08);
  assert.equal(est.aiRuns, 1);
  assert.deepEqual(est.paid.map((p) => p.id), ['n3', 'n4', 'n5']);
  assert.ok(est.outside.some((o) => o.id === 'n3') && est.outside.some((o) => o.id === 'n4'));
  // Voice: a guessed 600 characters × $0.08/1k = 0.048; 6 pictures × $0.009; music 35 s × $0.15/min = 0.0875.
  assert.equal(est.paid[0].dollars, 0.05);
  assert.equal(est.paid[1].dollars, 0.05);
  assert.equal(est.paid[2].dollars, 0.09);
  assert.equal(est.spend, 0.19);
  assert.match(est.text, /On your own provider accounts \(not Kea’s\): “Voice-over” up to 1 voice-over on ElevenLabs, about \$0\.05; “B-roll pictures” up to 6 pictures on OpenAI, about \$0\.05; “Music bed” 1 music track on ElevenLabs, about \$0\.09\. At most about \$0\.19/);
  // The spending limit caps a step's estimate; an unknown price makes the whole unknown.
  const capped = S.estimateStep('gen-video', { provider: 'runway', prompt: 'x', seconds: 10, rwModel: 'veo3.1', maxSpend: 2 });
  assert.equal(capped.dollars, 2);
  assert.match(capped.text, /stops at the \$2\.00 limit/);
  const luma = S.estimateStep('gen-video', { provider: 'luma', prompt: 'x' });
  assert.equal(luma.dollars, null);
  flow.nodes.push({ id: 'n9', type: 'gen-video', title: 'Clip', x: 0, y: 0, config: { ...S.defaultConfig('gen-video'), provider: 'luma', prompt: 'x' } });
  assert.equal(S.estimateRun(flow, null, 0.08).spend, null);
  // Every Generate step is listed for the AI builder, with its settings.
  for (const type of ['gen-voice', 'gen-music', 'gen-sfx', 'gen-image', 'gen-video', 'gen-avatar', 'gen-assemble']) assert.match(S.describeSpec(S.specOf(type)), new RegExp(`^- ${type}: `));
  assert.match(S.briefSpec(S.specOf('gen-image')), /\(outside Kea\)/);
});

// ---------- Assemble video ----------
test('Assemble’s plan: voice on the storyline, pictures spread over it with slow zooms, music ducked, SFX at the cuts', () => {
  const media = [
    { id: 'v1', path: 'a.wav', kind: 'audio', role: 'voice', duration: 6, hasAudio: true },
    { id: 'v2', path: 'b.wav', kind: 'audio', role: 'voice', duration: 4, hasAudio: true },
    ...[1, 2, 3, 4].map((i) => ({ id: `i${i}`, path: `${i}.png`, kind: 'image', role: 'image', duration: 0 })),
    { id: 'm1', path: 'm.wav', kind: 'audio', role: 'music', duration: 30, hasAudio: true },
    { id: 's1', path: 's.wav', kind: 'audio', role: 'sfx', duration: 1, hasAudio: true }
  ];
  // (Kea 0.151: by default the free style finishes the edit, shaped by any guidelines; 'none' is the plain plan.)
  const styled = S.assemblePlan(media, { aspect: '9:16' }).plan;
  assert.deepEqual(styled.style, { id: 'free' }, 'no preset by default');
  assert.ok(styled.broll.every((b) => !b.ken_burns), 'the style moves the pictures itself');
  assert.equal(styled.fade_out, undefined);
  assert.deepEqual([styled.music[0].fade_in, styled.music[0].fade_out], [1, 2], 'music in over two beats, out over a bar');
  const guided = S.assemblePlan(media, { aspect: '9:16', guidelines: 'slow, handwritten captions', formatNotes: 'trending: lo-fi POV', platforms: ['tiktok'] }).plan;
  assert.deepEqual([guided.guidelines, guided.format_notes, guided.platforms], ['slow, handwritten captions', 'trending: lo-fi POV', ['tiktok']], 'the guidelines go to edit_plan');
  const carded = S.assemblePlan(media, { aspect: '16:9', fadeOut: 0.5, endCard: { brand: 'North Brew', cta: 'Shop now' } }).plan;
  assert.equal(carded.style.id, 'free');
  assert.deepEqual(carded.end_card, { brand: 'North Brew', offer: '', cta: 'Shop now' });
  assert.equal(carded.fade_out, undefined, 'it ends on the card, not on black');
  assert.deepEqual(S.assemblePlan(media, { aspect: '9:16', style: 'ugc', styleConfig: { stTransitions: 'cuts', stSeed: 7 }, beats: [1, 2] }).plan.style, { id: 'ugc', transitions: { allowed: [], per30: 0 } });
  const { plan, summary } = S.assemblePlan(media, { aspect: '9:16', style: 'none' });
  assert.deepEqual(plan.settings, { width: 1080, height: 1920 });
  assert.deepEqual(plan.main, [{ media_id: 'v1' }, { media_id: 'v2' }]);
  assert.deepEqual(plan.broll.map((b) => [b.media_id, b.at, b.duration]), [['i1', 0, 2.5], ['i2', 2.5, 2.5], ['i3', 5, 2.5], ['i4', 7.5, 2.5]]);
  assert.deepEqual(plan.broll[0].ken_burns, { from: { scale: 100 }, to: { scale: 112 } });
  assert.deepEqual(plan.broll[1].ken_burns, { from: { scale: 112 }, to: { scale: 100 } });
  assert.deepEqual(plan.music, [{ media_id: 'm1', at: 0, duration: 10, volume_db: -18, fade_in: 1, fade_out: 2 }]);
  assert.equal(plan.duck, undefined, 'ducked (edit_plan’s default)');
  assert.deepEqual(plan.sfx.map((s) => s.at), [2.35, 4.85, 7.35]);
  assert.equal(plan.replace, true);
  assert.deepEqual(summary, { voice: 2, avatar: 0, images: 4, clips: 0, music: 1, sfx: 1, duration: 10 });
  // No voice: 4 s a picture; clips at their own length; options.
  const b = S.assemblePlan([{ id: 'i1', kind: 'image', role: 'image', duration: 0 }, { id: 'c1', kind: 'video', role: 'clip', duration: 5, hasAudio: false }], { aspect: '16:9', kenBurns: false, duck: false, style: 'none' });
  assert.deepEqual(b.plan.settings, { width: 1920, height: 1080 });
  assert.deepEqual(b.plan.broll, [{ media_id: 'i1', at: 0, duration: 4 }, { media_id: 'c1', at: 4, duration: 5 }]);
  assert.equal(b.summary.duration, 9);
  // An avatar video carries the storyline; pictures become short cutaways over it.
  const c = S.assemblePlan([{ id: 'a1', kind: 'video', role: 'avatar', duration: 12, hasAudio: true }, { id: 'i1', kind: 'image', role: 'image', duration: 0 }]);
  assert.deepEqual(c.plan.main, [{ media_id: 'a1' }]);
  assert.deepEqual([c.plan.broll[0].at, c.plan.broll[0].duration], [4.5, 3]);
  // Roles of files that came in from elsewhere.
  assert.equal(S.roleOfFile('C:\\x\\intro.png'), 'image');
  assert.equal(S.roleOfFile('C:\\x\\music bed.mp3'), 'music');
  assert.equal(S.roleOfFile('C:\\x\\take.wav'), 'voice');
  assert.equal(S.roleOfFile('C:\\x\\a.wav', { role: 'sfx' }), 'sfx');
  assert.equal(S.roleOfFile('C:\\x\\notes.docx'), '');
  // The bin, read from the video editor's own description.
  const bin = S.readBin('Media bin:\n- media m1 "Voice-over.wav" [audio] 6.20 s · C:\\Gen\\Voice-over.wav\n- media m2 "B-roll 1.png" [image] 1024×1536 · C:\\Gen\\B-roll 1.png\n- media m3 "clip.mp4" [video] 5.00 s 1280×720 with sound · C:\\Gen\\clip.mp4');
  assert.deepEqual(bin, [
    { id: 'm1', name: 'Voice-over.wav', kind: 'audio', duration: 6.2, hasAudio: true, path: 'C:\\Gen\\Voice-over.wav' },
    { id: 'm2', name: 'B-roll 1.png', kind: 'image', duration: 0, hasAudio: false, path: 'C:\\Gen\\B-roll 1.png' },
    { id: 'm3', name: 'clip.mp4', kind: 'video', duration: 5, hasAudio: true, path: 'C:\\Gen\\clip.mp4' }
  ]);
});

// ---------- Media checks ----------
test('outputs are sniffed: raw PCM becomes WAV, a wrong kind of file or an error page is refused', () => {
  assert.equal(media.sniff(png(4, 4)).ext, 'png');
  assert.equal(media.sniff(wav(0.1)).ext, 'wav');
  assert.equal(media.sniff(mp4()).kind, 'video');
  const pcm = Buffer.alloc(4800);
  const m = media.asMedia(pcm, 'voice', { pcm: 24000 });
  assert.equal(m.ext, 'wav');
  assert.equal(m.buf.readUInt32LE(24), 24000);
  assert.throws(() => media.asMedia(png(4, 4), 'voice'), /sent back a picture \(png\) where a sound file was expected/);
  assert.throws(() => media.asMedia(Buffer.from('<html>error</html>'), 'image'), /isn’t a picture, sound or video/);
  assert.throws(() => gen.readInput(path.join(tmp, 'x.exe')), /only sends pictures, sound and video/);
});
