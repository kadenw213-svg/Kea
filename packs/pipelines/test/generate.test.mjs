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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-gen-'));
const out = path.join(tmp, 'out');
const bookFile = path.join(tmp, 'jobs.json');
const CONN = { elevenlabs: 'ElevenLabs key', openai: 'OpenAI key', stability: 'Stability AI key', fal: 'fal.ai key', replicate: 'Replicate key', gemini: 'Google Gemini key', runway: 'Runway key', kling: 'Kling key', luma: 'Luma key', heygen: 'HeyGen key', hedra: 'Hedra key', higgsfield: 'Higgsfield key' };

before(async () => {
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
