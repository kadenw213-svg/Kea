// A local stand-in for every Generate provider, for the tests and the app's harness: it answers each adapter's
// requests in the shapes the providers document (checked 2026-12-04; see electron/core/tools/builtin/generate/adapters/), with
// jobs that need a poll or two before they're done, and small real media files made here: a WAV (a sine tone as long as
// asked, or as the text would take to say), a PNG (a coloured picture) and an MP4 (a minimal container, for download
// tests only). Every request is recorded (method, path, headers, body). No real provider is ever called.
//
//   const fake = await require('./fakeProviders.cjs').start();   // fake.base → KEA_GEN_FAKE
//   node packs/pipelines/test/fakeProviders.cjs 47140                  // standalone, for the app harness
'use strict';
const http = require('http');
const zlib = require('zlib');

// ---------- Media ----------
function wav(seconds = 1, freq = 440, rate = 24000) {
  const n = Math.max(1, Math.round(seconds * rate));
  const pcm = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) pcm.writeInt16LE(Math.round(Math.sin((2 * Math.PI * freq * i) / rate) * 8000 * Math.min(1, i / 2400, (n - i) / 2400)), i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
const CRC = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return (buf) => {
    let c = -1;
    for (const b of buf) c = t[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ -1) >>> 0;
  };
})();
function png(w = 64, h = 64, rgb = [80, 140, 220]) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(CRC(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const o = y * (w * 3 + 1) + 1 + x * 3;
      const shade = 0.6 + 0.4 * (x / w);
      raw[o] = Math.round(rgb[0] * shade);
      raw[o + 1] = Math.round(rgb[1] * (0.6 + 0.4 * (y / h)));
      raw[o + 2] = rgb[2];
    }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
/** A minimal MP4 container (ftyp + a moov with only its movie header, saying `seconds` long), enough to be recognised, measured and saved; not playable. */
function mp4(seconds = 5) {
  const box = (type, body) => {
    const b = Buffer.alloc(8);
    b.writeUInt32BE(8 + body.length);
    b.write(type, 4);
    return Buffer.concat([b, body]);
  };
  const mvhd = Buffer.alloc(100);
  mvhd.writeUInt32BE(1000, 12); // timescale
  mvhd.writeUInt32BE(Math.round(seconds * 1000), 16); // duration
  return Buffer.concat([box('ftyp', Buffer.from('isom\0\0\x02\0isomiso2avc1mp41', 'latin1')), box('moov', box('mvhd', mvhd))]);
}
const SVG = Buffer.from('<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#3a7"/></svg>');
const COLOURS = [[220, 120, 60], [60, 160, 120], [90, 110, 220], [200, 80, 160], [220, 190, 70], [70, 190, 210]];

// ---------- The server ----------
const KEYS = { elevenlabs: 'el-test-key', openai: 'sk-test-openai', stability: 'sk-test-stab', fal: 'fal-test-key', replicate: 'r8-test', gemini: 'gm-test-key', runway: 'rw-test-key', kling: 'kl-test-key', luma: 'luma-test-key', heygen: 'hg-test-key', hedra: 'hd-test-key', higgsfield: 'hf-key-id:hf-key-secret', ideogram: 'id-test-key', recraft: 'rc-test-key', sync: 'sy-test-key' };

// (Kea 0.149, the directed production flow: `realMedia` makes playable H.264 clips of the shape and length asked for
// and pictures of the shape asked for, both coloured from the prompt (fakeMedia.cjs), and the finishing steps
// (upscale, smoother motion, lip-sync, video edit) give back the clip they were sent. `maxShort`: the clips' short side
// is at most this many pixels (smaller is quicker to make). Off: the small placeholder files the older tests expect.)
const FM = require('../../../test/video/fakeMedia.cjs');
/** The parts of a multipart body: name → { buf, filename, type }. */
function partsOf(body, contentType) {
  const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType || '');
  if (!m) return {};
  const sep = Buffer.from(`--${m[1] || m[2]}`);
  const out = {};
  let at = body.indexOf(sep);
  while (at >= 0) {
    const next = body.indexOf(sep, at + sep.length);
    if (next < 0) break;
    const part = body.subarray(at + sep.length + 2, next - 2);
    const headEnd = part.indexOf('\r\n\r\n');
    if (headEnd > 0) {
      const head = part.subarray(0, headEnd).toString('latin1');
      const name = /name="([^"]+)"/.exec(head)?.[1];
      if (name) (out[name] = out[name] || []).push({ buf: part.subarray(headEnd + 4), filename: /filename="([^"]*)"/.exec(head)?.[1] || '', type: /content-type:\s*(\S+)/i.exec(head)?.[1] || '' });
    }
    at = next;
  }
  return out;
}

function start({ port = 0, polls = 1, keys = KEYS, imageSize = [270, 480], realMedia = false, maxShort = 360 } = {}) {
  const calls = [];
  const jobs = new Map(); // id → { polls, kind, out }
  const files = new Map(); // name → { buf, type }
  let seq = 0;
  let base = '';
  const state = { polls, realMedia, maxShort };
  /** A clip of this shape ("720:1280", "9:16") and length, coloured from the prompt (real mode), else the placeholder. */
  const clipOf = (shape, seconds, seed) => {
    if (!state.realMedia) return mp4(seconds || 5);
    const [a, b] = String(shape || '16:9').split(':').map(Number);
    let [w, h] = a > 50 && b > 50 ? [a, b] : FM.videoSize(shape, '720p');
    const k = Math.min(1, state.maxShort / Math.min(w, h));
    w = Math.max(32, Math.round((w * k) / 2) * 2);
    h = Math.max(32, Math.round((h * k) / 2) * 2);
    return FM.h264Mp4({ width: w, height: h, seconds: Math.max(1, Number(seconds) || 5), fps: 24, seedText: String(seed || '') });
  };
  /** A picture of this shape, coloured from the prompt (real mode). */
  const pictureOf = (aspect, seed, fallback) => {
    if (!state.realMedia) return fallback();
    const [w, h] = FM.sizeFor(aspect || '1:1', 512);
    return FM.png(w, h, String(seed || ''));
  };
  /** A clip the request sent (a data: URI, an upload here, or a file part), to give back as a finished one. */
  const sentClip = (ref) => {
    const r = String(ref || '');
    if (r.startsWith('data:')) return Buffer.from(r.slice(r.indexOf(',') + 1), 'base64');
    const name = r.startsWith('runway://') ? r.slice(9) : r.split('/files/')[1];
    return (name && files.get(name)?.buf) || null;
  };
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const u = new URL(req.url, 'http://x');
      const parts = u.pathname.split('/').filter(Boolean);
      const provider = parts[0];
      let json = null;
      if (/json/.test(req.headers['content-type'] || '')) {
        try {
          json = JSON.parse(body.toString('utf8'));
        } catch {}
      }
      calls.push({ method: req.method, path: u.pathname, query: Object.fromEntries(u.searchParams), headers: req.headers, json, body: /multipart/.test(req.headers['content-type'] || '') ? body.toString('latin1') : undefined, provider });
      const send = (code, obj, type = 'application/json', headers = {}) => {
        res.writeHead(code, { 'content-type': type, ...headers });
        res.end(Buffer.isBuffer(obj) ? obj : JSON.stringify(obj));
      };
      const file = (name, buf, type) => {
        files.set(name, { buf, type });
        return `${base}/files/${name}`;
      };
      // Higgsfield's presigned upload address: a PUT with the headers it gave, and never a key.
      // fal's storage (a PUT, no key) and Runway's presigned form upload (a multipart POST, no key). Kea 0.148.
      if (provider === 'fal-upload' || provider === 'rw-upload') {
        if (req.method !== (provider === 'fal-upload' ? 'PUT' : 'POST')) return send(405, { error: 'wrong method' });
        if (req.headers.authorization || req.headers['x-api-key']) return send(400, { error: 'no key here' });
        files.set(parts[1], { buf: body, type: req.headers['content-type'] || '' });
        return send(provider === 'rw-upload' ? 204 : 200, {});
      }
      if (provider === 'hf-upload') {
        if (req.method !== 'PUT') return send(405, { error: 'PUT only' });
        files.set(parts[1], { buf: body, type: req.headers['content-type'] || '' });
        return send(200, {});
      }
      if (provider === 'files') {
        const f = files.get(parts[1]);
        return f ? send(200, f.buf, f.type) : send(404, { error: 'gone' });
      }
      // Auth, each provider's own way.
      const h = req.headers;
      const auth = {
        elevenlabs: h['xi-api-key'],
        openai: (h.authorization || '').replace(/^Bearer /, ''),
        stability: (h.authorization || '').replace(/^Bearer /, ''),
        fal: (h.authorization || '').replace(/^Key /, ''),
        replicate: (h.authorization || '').replace(/^Bearer /, ''),
        gemini: h['x-goog-api-key'],
        runway: (h.authorization || '').replace(/^Bearer /, ''),
        kling: (h.authorization || '').replace(/^Bearer /, ''),
        luma: (h.authorization || '').replace(/^Bearer /, ''),
        heygen: h['x-api-key'],
        hedra: (h.authorization || '').replace(/^Bearer /, ''),
        higgsfield: (h.authorization || '').replace(/^Key /, ''),
        ideogram: h['api-key'],
        recraft: (h.authorization || '').replace(/^Bearer /, ''),
        sync: h['x-api-key']
      }[provider];
      if (!(provider in keys)) return send(404, { error: 'no such provider' });
      if (auth !== keys[provider]) return send(401, { error: { message: 'Invalid API key' } });
      const newJob = (out) => {
        const id = `job${++seq}`;
        jobs.set(id, { left: state.polls, out });
        return id;
      };
      const tick = (id) => {
        const j = jobs.get(id);
        if (!j) return null;
        if (j.left > 0) {
          j.left--;
          return { done: false };
        }
        return { done: true, out: j.out };
      };
      const n = ++seq;
      const voiceSecs = (t) => Math.max(1, Math.min(20, String(t || '').length / 15));
      const img = () => png(imageSize[0], imageSize[1], COLOURS[n % COLOURS.length]);
      const p = parts.slice(1).join('/');
      try {
        if (provider === 'elevenlabs') {
          if (req.method === 'POST' && p.startsWith('v1/text-to-speech/')) return send(200, wav(voiceSecs(json?.text), 220), String(u.searchParams.get('output_format') || '').startsWith('wav') ? 'audio/wav' : 'audio/mpeg');
          if (req.method === 'POST' && p === 'v1/music') return send(200, wav((json?.music_length_ms || 10000) / 1000, 330), 'audio/mpeg');
          if (req.method === 'POST' && p === 'v1/sound-generation') return send(200, wav(json?.duration_seconds || 1, 880), 'audio/mpeg');
          // (Kea 0.148: dialogue, Scribe, instant cloning.)
          if (req.method === 'POST' && p === 'v1/text-to-dialogue') {
            if (!Array.isArray(json?.inputs) || !json.inputs.every((x) => x.text && x.voice_id)) return send(422, { detail: [{ loc: ['body', 'inputs'], msg: 'inputs need text and voice_id', type: 'value_error' }] });
            return send(200, wav(voiceSecs(json.inputs.map((x) => x.text).join(' ')), 300), 'audio/wav');
          }
          if (req.method === 'POST' && p === 'v1/speech-to-text') {
            if (!/name="model_id"\r\n\r\nscribe_v3\r\n/.test(body.toString('latin1')) || !/name="file"; filename=/.test(body.toString('latin1'))) return send(422, { detail: [{ msg: 'model_id and file are required' }] });
            return send(200, { language_code: 'en', language_probability: 0.99, text: 'Hello there. Hi.', audio_duration_secs: 2.5, words: [{ text: 'Hello', type: 'word', start: 0.1, end: 0.4, speaker_id: 'speaker_0' }, { text: ' ', type: 'spacing', start: 0.4, end: 0.45 }, { text: 'there.', type: 'word', start: 0.45, end: 0.8, speaker_id: 'speaker_0' }, { text: '(laughs)', type: 'audio_event', start: 0.9, end: 1.3, speaker_id: 'speaker_0' }, { text: 'Hi.', type: 'word', start: 2.0, end: 2.3, speaker_id: 'speaker_1' }] });
          }
          if (req.method === 'POST' && p === 'v1/voices/add') {
            if (!/name="name"/.test(body.toString('latin1')) || !/name="files"; filename=/.test(body.toString('latin1'))) return send(422, { detail: [{ msg: 'name and files are required' }] });
            return send(200, { voice_id: 'cloned-voice-123', requires_verification: false });
          }
        }
        if (provider === 'gemini' && req.method === 'POST' && p === 'v1beta/interactions') {
          const out = /tts/.test(json?.model || '') ? wav(voiceSecs(JSON.stringify(json.input)), 260) : wav(30, 196);
          return send(200, { id: `int${n}`, status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: '[Verse 1]' }, { type: 'audio', mime_type: 'audio/wav', data: out.toString('base64') }] }] });
        }
        if (provider === 'ideogram' && req.method === 'POST' && p === 'v2/image/generate/ideogram-4-6') {
          if (!/name="prompt"/.test(body.toString('latin1'))) return send(400, { error: 'prompt is required' });
          return send(200, { generation_id: `g${n}`, seed: 12, data: [{ url: file(`id${n}.png`, img(), 'image/png'), resolution: '1024x1024', is_image_safe: true, seed: 12, prompt: 'x' }] });
        }
        if (provider === 'recraft') {
          if (req.method === 'POST' && p === 'v1/images/generations') return send(200, { created: 1, data: [/vector/.test(json?.model || '') ? { url: file(`rc${n}.svg`, SVG, 'image/svg+xml') } : { url: file(`rc${n}.png`, img(), 'image/png') }] });
          if (req.method === 'POST' && p === 'v1/images/removeBackground') return send(200, { created: 1, credits: 1, image: { image_id: `i${n}`, url: file(`rcbg${n}.png`, img(), 'image/png') } });
        }
        if (provider === 'sync') {
          if (req.method === 'POST' && p === 'v2/generate') {
            const b = body.toString('latin1');
            if (!/name="video"; filename=/.test(b) || !/name="audio"; filename=/.test(b) || !/name="model"\r\n\r\n[\w.-]+\r\n/.test(b)) return send(400, { message: 'model, video and audio are required' });
            const vid = state.realMedia ? partsOf(body, req.headers['content-type']).video?.[0]?.buf : null;
            return send(201, { id: newJob(vid || mp4(4)), status: 'PENDING', model: /name="model"\r\n\r\n([\w.-]+)\r\n/.exec(b)[1] });
          }
          if (req.method === 'GET' && p.startsWith('v2/generate/')) {
            const id = parts[3];
            const t = tick(id);
            if (!t) return send(404, { message: 'not found' });
            return send(200, { id, status: t.done ? 'COMPLETED' : 'PROCESSING', ...(t.done ? { outputUrl: file(`${id}.mp4`, t.out, 'video/mp4'), outputDuration: 4 } : {}) });
          }
        }
        if (provider === 'openai') {
          if (p === 'v1/audio/speech') return send(200, wav(voiceSecs(json?.input), 250), 'application/octet-stream');
          if (p === 'v1/images/generations') return send(200, { created: 1, data: [{ b64_json: pictureOf(String(json?.size || '').replace('x', ':'), json?.prompt, img).toString('base64') }], usage: { output_tokens: 1000 } });
          // (Kea 0.149: pictures from reference images, a multipart form with image[] parts.)
          if (p === 'v1/images/edits') {
            const f = partsOf(body, req.headers['content-type']);
            const prompt = f.prompt?.[0]?.buf.toString('utf8') || '';
            if (!prompt || !(f['image[]'] || f.image)) return send(400, { error: { message: 'prompt and image[] are required' } });
            return send(200, { created: 1, data: [{ b64_json: pictureOf(String(f.size?.[0]?.buf.toString('utf8') || '').replace('x', ':'), prompt, img).toString('base64') }], usage: { input_tokens: 500, output_tokens: 1000 } });
          }
        }
        if (provider === 'stability' && p.startsWith('v2beta/stable-image/generate/')) return send(200, img(), 'image/png', { 'finish-reason': 'SUCCESS', seed: '1' });
        if (provider === 'gemini' && /^v1beta\/models\/[^/]+:generateContent$/.test(p)) return send(200, { candidates: [{ content: { parts: [{ text: 'Here it is.' }, { inlineData: { mimeType: 'image/png', data: pictureOf(json?.generationConfig?.imageConfig?.aspectRatio, json?.contents?.[0]?.parts?.[0]?.text, img).toString('base64') } }] }, finishReason: 'STOP' }] });
        if (provider === 'fal') {
          // fal's storage: where a file from this PC goes first (Kea 0.148).
          if (parts[1] === 'rest') {
            if (req.method === 'POST' && p === 'rest/storage/upload/initiate' && u.searchParams.get('storage_type') === 'fal-cdn-v3' && json?.content_type) {
              const name = `up${n}-${String(json.file_name || 'f').replace(/[^\w.-]/g, '_')}`;
              return send(200, { upload_url: `${base}/fal-upload/${name}`, file_url: `${base}/files/${name}` });
            }
            return send(404, { detail: 'no such storage call' });
          }
          if (req.method === 'POST') {
            // What each model gives back (from its own page): pictures, one image, a video, or a list of sounds.
            const model = p;
            const shape = /^(fal-ai\/flux|bytedance\/seedream)/.test(model) ? 'images' : /(upscale\/image|bria\/background)/.test(model) ? 'image' : /^mirelo-ai\//.test(model) ? 'audio' : 'video';
            const falAspect = json?.aspect_ratio || (json?.image_size && typeof json.image_size === 'object' ? `${json.image_size.width}:${json.image_size.height}` : { square_hd: '1:1', landscape_16_9: '16:9', portrait_16_9: '9:16' }[json?.image_size]);
            const id = newJob(shape === 'video' ? (state.realMedia && sentClip(json?.video_url)) || mp4(json?.duration || 5) : shape === 'audio' ? wav(Math.min(5, json?.duration || 2), 500) : pictureOf(falAspect, json?.prompt || json?.image_url, img));
            Object.assign(jobs.get(id), { shape, model });
            // (The addresses leave out the model's sub-path: owner/app only.)
            const app = parts.slice(1, 3).join('/');
            return send(200, { request_id: id, status_url: `${base}/fal/${app}/requests/${id}/status`, response_url: `${base}/fal/${app}/requests/${id}`, queue_position: 0 });
          }
          const id = parts[parts.length - (p.endsWith('/status') ? 2 : 1)];
          const t = tick(id);
          if (!t) return send(404, { detail: 'not found' });
          if (p.endsWith('/status')) return send(t.done ? 200 : 202, t.done ? { status: 'COMPLETED' } : { status: 'IN_PROGRESS' });
          const shape = jobs.get(id).shape || 'images';
          if (shape === 'image') return send(200, { image: { url: file(`${id}.png`, t.out, 'image/png'), content_type: 'image/png' } });
          if (shape === 'video') return send(200, { video: { url: file(`${id}.mp4`, t.out, 'video/mp4'), content_type: 'video/mp4' } });
          if (shape === 'audio') return send(200, { model: 'sfx-2.0', audio: [{ url: file(`${id}.wav`, t.out, 'audio/wav'), content_type: 'audio/wav' }] });
          return send(200, { images: [{ url: file(`${id}.png`, t.out, 'image/png'), width: 1, height: 1, content_type: 'image/png' }], seed: 7 });
        }
        if (provider === 'replicate') {
          if (req.method === 'POST' && /^v1\/models\/[^/]+\/[^/]+\/predictions$/.test(p)) {
            const id = newJob(img());
            return send(201, { id, status: 'starting', urls: { get: `${base}/replicate/v1/predictions/${id}` } });
          }
          if (p.startsWith('v1/predictions/')) {
            const id = parts[3];
            const t = tick(id);
            if (!t) return send(404, { detail: 'not found' });
            if (!t.done) return send(200, { id, status: 'processing' });
            files.set(`${id}.png`, { buf: t.out, type: 'image/png' });
            return send(200, { id, status: 'succeeded', output: [`${base}/replicate/out/${id}.png`] });
          }
          if (p.startsWith('out/')) return send(200, files.get(parts[2]).buf, 'image/png');
        }
        if (provider === 'runway') {
          if (h['x-runway-version'] !== '2024-11-06') return send(400, { error: 'X-Runway-Version is required' });
          if (req.method === 'POST' && (p === 'v1/text_to_video' || p === 'v1/image_to_video')) return send(200, { id: newJob(clipOf(/^auto/.test(json?.ratio || '') ? '16:9' : json?.ratio, json?.duration, json?.promptText)) });
          // (Kea 0.148: video edit, character performance, upscaling and frame rate, and uploads.)
          if (req.method === 'POST' && ['v1/video_to_video', 'v1/character_performance', 'v1/video_upscale'].includes(p)) return send(200, { id: newJob((state.realMedia && sentClip(json?.videoUri || json?.promptVideo)) || mp4(json?.duration && json.duration !== 'auto' ? json.duration : 5)), estimatedCost: { credits: 140 } });
          if (req.method === 'POST' && p === 'v1/uploads') {
            if (json?.type !== 'ephemeral' || !json?.filename) return send(400, { error: 'filename and type: ephemeral are required' });
            const name = `rw${n}`;
            return send(200, { uploadUrl: `${base}/rw-upload/${name}`, fields: { key: `uploads/${name}`, policy: 'p0l1cy' }, runwayUri: `runway://${name}` });
          }
          if (p.startsWith('v1/tasks/')) {
            const id = parts[3];
            const t = tick(id);
            if (!t) return send(404, { error: 'Task not found' });
            return send(200, t.done ? { id, status: 'SUCCEEDED', output: [file(`${id}.mp4`, t.out, 'video/mp4')], cost: { credits: 60 } } : { id, status: 'RUNNING', progress: 0.5 });
          }
        }
        if (provider === 'kling') {
          if (req.method === 'POST' && /^(text|image)-to-video\/kling-[\w.-]+$/.test(p)) return send(200, { code: 0, message: 'SUCCEED', request_id: 'r1', data: { id: newJob(clipOf(json?.settings?.aspect_ratio || '16:9', json?.settings?.duration, json?.prompt || json?.contents?.[0]?.text)), status: 'submitted' } });
          if (req.method === 'GET' && p === 'tasks') {
            const id = u.searchParams.get('task_ids');
            const t = tick(id);
            if (!t) return send(404, { code: 1, message: 'not found' });
            return send(200, { code: 0, data: [{ id, status: t.done ? 'succeeded' : 'processing', outputs: t.done ? [{ type: 'video', id: 'v1', url: file(`${id}.mp4`, t.out, 'video/mp4'), duration: 5 }] : [] }] });
          }
        }
        if (provider === 'luma') {
          if (req.method === 'POST' && p === 'v1/generations') return send(201, { id: newJob(clipOf(json?.aspect_ratio, parseInt(json?.video?.duration, 10) || 5, json?.prompt)), state: 'queued' });
          if (p.startsWith('v1/generations/')) {
            const id = parts[3];
            const t = tick(id);
            if (!t) return send(404, { detail: 'not found' });
            return send(200, t.done ? { id, state: 'completed', output: [{ type: 'video', url: file(`${id}.mp4`, t.out, 'video/mp4') }], usage: { credits_charged: 100 } } : { id, state: 'processing' });
          }
        }
        if (provider === 'heygen') {
          if (p === 'v3/assets') return send(200, { data: { asset_id: `asset${n}`, url: `${base}/files/a${n}`, mime_type: 'audio/wav' } });
          if (req.method === 'POST' && p === 'v3/videos') return send(200, { data: { video_id: newJob(mp4()), status: 'waiting' } });
          if (p.startsWith('v3/videos/')) {
            const id = parts[3];
            const t = tick(id);
            if (!t) return send(404, { error: { code: 'not_found', message: 'Video not found' } });
            return send(200, { data: { id, status: t.done ? 'completed' : 'processing', ...(t.done ? { video_url: file(`${id}.mp4`, t.out, 'video/mp4'), duration: 6 } : {}) } });
          }
        }
        if (provider === 'hedra') {
          if (p === 'v3/files') return send(201, { url: `hedra-upload-${n}`, content_type: 'image/png', expires_at: 'later' });
          if (/^v3\/models\/[\w-]+\/estimate$/.test(p)) return send(200, { model: parts[3], cost: 0.42, currency: 'USD' });
          if (req.method === 'POST' && /^v3\/models\/[\w-]+$/.test(p)) {
            const id = `job_${newJob(mp4())}`;
            return send(202, { job_id: id, model: parts[3], status: 'IN_QUEUE', status_url: `${base}/hedra/v3/jobs/${id}/status`, result_url: `${base}/hedra/v3/jobs/${id}` });
          }
          if (p.startsWith('v3/jobs/')) {
            const id = parts[3];
            const j = jobs.get(id.replace(/^job_/, ''));
            if (!j) return send(404, { error: { code: 'not_found', message: 'no job' } });
            if (p.endsWith('/status')) {
              const t = tick(id.replace(/^job_/, ''));
              return send(200, { job_id: id, status: t.done ? 'COMPLETED' : 'IN_PROGRESS', progress: t.done ? 1 : 0.5 });
            }
            return send(200, { job_id: id, status: 'COMPLETED', outputs: [{ status: 'COMPLETED', url: file(`${id}.mp4`, j.out, 'video/mp4'), content_type: 'video/mp4' }], cost: 0.42, currency: 'USD' });
          }
        }
        if (provider === 'higgsfield') {
          if (req.method === 'POST' && p === 'files/generate-upload-url') {
            const name = `up${n}`;
            return send(200, { public_url: `${base}/files/${name}`, upload_url: `${base}/hf-upload/${name}`, content_type: json?.content_type, upload_headers: { 'Content-Type': json?.content_type, 'x-amz-tagging': 'kea=test' } });
          }
          if (req.method === 'POST' && p.startsWith('estimate/')) return send(200, { usd: String(state.hfUsd ?? '0.094') });
          if (req.method === 'GET' && /^requests\/[\w-]+\/status$/.test(p)) {
            const id = parts[2];
            const t = tick(id);
            if (!t) return send(404, { detail: 'The request does not exist or belongs to another account.' });
            const j = jobs.get(id);
            if (!t.done) return send(200, { status: j.left >= 0 && j.started ? 'in_progress' : 'queued', request_id: id });
            if (j.fail) return send(200, { status: j.fail, request_id: id, error: j.fail === 'failed' ? 'model error' : null });
            const isVideo = j.kind === 'video';
            return send(200, { status: 'completed', request_id: id, ...(isVideo ? { video: { url: file(`${id}.mp4`, t.out, 'video/mp4') } } : { images: [{ url: file(`${id}.png`, t.out, 'image/png') }] }), expires_at: '2026-12-15T00:00:00Z' });
          }
          if (req.method === 'POST' && p) {
            const video = /video/.test(p);
            const id = newJob(video ? mp4() : img());
            Object.assign(jobs.get(id), { kind: video ? 'video' : 'image', started: true, fail: state.hfFail || '' });
            return send(200, { status: 'queued', request_id: id, status_url: `${base}/higgsfield/requests/${id}/status`, cancel_url: `${base}/higgsfield/requests/${id}/cancel` });
          }
        }
      } catch (e) {
        return send(500, { error: String(e.message || e) });
      }
      send(404, { error: `The fake ${provider} has no ${req.method} ${p}` });
    });
  });
  return new Promise((resolve) =>
    server.listen(port, '127.0.0.1', () => {
      base = `http://127.0.0.1:${server.address().port}`;
      resolve({ base, calls, jobs, state, keys, close: () => new Promise((r) => server.close(r)) });
    })
  );
}

module.exports = { start, wav, png, mp4, KEYS };

if (require.main === module) {
  start({ port: Number(process.argv[2]) || 47140, polls: Number(process.argv[3] || 1) }).then((f) => {
    console.log(`fake providers on ${f.base}`);
    setInterval(() => {}, 1 << 30);
    const fs = require('fs');
    const log = process.argv[4];
    if (log) setInterval(() => fs.writeFileSync(log, f.calls.map((c) => `${c.method} ${c.path}${Object.keys(c.query).length ? `?${new URLSearchParams(c.query)}` : ''} ${JSON.stringify(c.json || '').slice(0, 160)}`).join('\n')), 1000);
  });
}
