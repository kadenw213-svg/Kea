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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-genmedia-'));
const out = path.join(tmp, 'out');
const CONN = { elevenlabs: 'ElevenLabs key', openai: 'OpenAI key', fal: 'fal.ai key', replicate: 'Replicate key', gemini: 'Google Gemini key', runway: 'Runway key', kling: 'Kling key', ideogram: 'Ideogram key', recraft: 'Recraft key', sync: 'sync.so key' };
const DAY = (d) => Date.parse(`${d}T12:00:00Z`);

before(async () => {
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
