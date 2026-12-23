// fal.ai: many models behind one key, through fal's queue: submit, poll the status address it gives, then read the
// result address. Checked 2026-12-04 against https://fal.ai/docs/model-apis/model-endpoints/queue and
// https://fal.ai/models/fal-ai/flux-2/api; and 2026-12-09 (Kea 0.148) against each model's own page and llms.txt
// (https://fal.ai/models/<id>/llms.txt) for the fields and prices, and https://fal.ai/docs/api-reference/inference-api/
// (status and result addresses come from the submit answer, for every owner, not only fal-ai/):
// - pictures: FLUX 3 / 3.1 (fal-ai/flux-3-image, no seed), Seedream 5.5 (bytedance/seedream/v5.5/text-to-image), FLUX.2;
// - upscaling: Topaz (topaz/upscale/video/generative, fal-ai/topaz/upscale/image), SeedVR2 (fal-ai/seedvr/upscale/…);
// - smoother motion: Topaz (topaz/interpolate/video);
// - background removal: Bria RMBG (fal-ai/bria/background/remove);
// - sound for a video: MMAudio v2 (fal-ai/mmaudio-v2, gives the video back with sound) and Mirelo SFX 2.0
//   (mirelo-ai/sfx2.0/video-to-audio, gives sound files);
// - lip-sync: sync lipsync-2-pro (fal-ai/sync-lipsync/v2/pro).
// Files from this PC go to fal's storage first, the way fal's own client does it (@fal-ai/client 1.11.0 storage.js:
// POST rest.fal.ai/storage/upload/initiate?storage_type=fal-cdn-v3 { content_type, file_name } → { upload_url,
// file_url }, then a PUT of the bytes to upload_url with no key); fal's docs describe URLs, not this call, so it's
// noted as taken from the official client. Key: Authorization: Key <key>.
'use strict';
const SIZE = { '1:1': 'square_hd', '16:9': 'landscape_16_9', '9:16': 'portrait_16_9' };
// Seedream 5.5 needs at least 921,600 pixels: about 1 megapixel at each shape.
const SEEDREAM_SIZE = { '1:1': { width: 1024, height: 1024 }, '16:9': { width: 1344, height: 768 }, '9:16': { width: 768, height: 1344 } };
const fail = (m) => Object.assign(new Error(m), { jobFailed: true });

/** A file from this PC on fal's storage: its public address. */
async function upload(h, file) {
  const f = h.readInput(file);
  const r = (await h.call('POST', '/storage/upload/initiate', { hostKey: 'rest', query: { storage_type: 'fal-cdn-v3' }, json: { content_type: f.type, file_name: f.name } })).json || {};
  if (!r.upload_url || !r.file_url) throw new Error('fal.ai didn’t give Kea an address to upload the file to.');
  await h.put(r.upload_url, f.buf, { 'Content-Type': f.type });
  return r.file_url;
}

/** The model and its input for one job. */
async function inputOf(kind, p, h) {
  const model = String(p.model || '');
  if (kind === 'image') {
    const m = model || 'fal-ai/flux-3-image';
    if (/^fal-ai\/flux-3(\.1)?-image$/.test(m)) return [m, { prompt: String(p.prompt || ''), aspect_ratio: p.aspect || '1:1', resolution: p.resolution === '2k' ? '2k' : '1k', output_format: 'png' }];
    // (Kea 0.149, Direct a video: Seedream 5.5 with reference pictures is its edit model, up to 10 image_urls:
    // https://fal.ai/models/bytedance/seedream/v5.5/edit/llms.txt.)
    const refs = (Array.isArray(p.references) ? p.references : []).slice(0, 10);
    if (refs.length && /^bytedance\/seedream\/v5\.5\//.test(m)) {
      const image_urls = [];
      for (const r of refs) image_urls.push(await upload(h, r));
      return ['bytedance/seedream/v5.5/edit', { prompt: String(p.prompt || ''), image_urls, image_size: SEEDREAM_SIZE[p.aspect] || SEEDREAM_SIZE['1:1'], num_images: 1, output_format: 'png' }];
    }
    if (m === 'bytedance/seedream/v5.5/text-to-image') return [m, { prompt: String(p.prompt || ''), image_size: SEEDREAM_SIZE[p.aspect] || SEEDREAM_SIZE['1:1'], num_images: 1, output_format: 'png', ...(p.transparent ? { background: 'transparent' } : {}) }];
    if (!/^fal-ai\/flux[\w./-]*$/.test(m)) throw new Error(`Kea doesn’t make pictures with “${m}” on fal.ai.`);
    const input = { prompt: String(p.prompt || ''), image_size: SIZE[p.aspect] || 'square_hd', num_images: 1, output_format: 'png' };
    if (Number.isInteger(p.seed) && p.seed > 0) input.seed = p.seed;
    return [m, input];
  }
  if (kind === 'upscale') {
    const m = model || (p.media === 'video' ? 'topaz/upscale/video/generative' : 'fal-ai/topaz/upscale/image');
    const factor = Number(p.factor) === 4 ? 4 : 2;
    if (m === 'topaz/upscale/video/generative') return [m, { video_url: await upload(h, need(p.video, 'video')), upscale_factor: factor, H264_output: true }];
    if (m === 'fal-ai/seedvr/upscale/video') return [m, { video_url: await upload(h, need(p.video, 'video')), upscale_mode: 'target', target_resolution: p.target === '2160p' ? '2160p' : '1080p', ...(p.seed ? { seed: p.seed } : {}) }];
    if (m === 'fal-ai/topaz/upscale/image') return [m, { image_url: await upload(h, need(p.image, 'image')), upscale_factor: factor, output_format: 'png' }];
    if (m === 'fal-ai/seedvr/upscale/image') return [m, { image_url: await upload(h, need(p.image, 'image')), upscale_mode: 'factor', upscale_factor: factor, output_format: 'png', ...(p.seed ? { seed: p.seed } : {}) }];
    throw new Error(`Kea doesn’t upscale with “${m}” on fal.ai.`);
  }
  if (kind === 'interpolate') return ['topaz/interpolate/video', { video_url: await upload(h, need(p.video, 'video')), model: ['Apollo', 'Chronos', 'Aion'].includes(p.tpModel) ? p.tpModel : 'Apollo', target_fps: [30, 48, 60].includes(Number(p.fps)) ? Number(p.fps) : 60, H264_output: true }];
  if (kind === 'cutout') return ['fal-ai/bria/background/remove', { image_url: await upload(h, need(p.image, 'image')) }];
  if (kind === 'foley') {
    const m = model || 'fal-ai/mmaudio-v2';
    const secs = Math.max(1, Number(p.seconds) || 8);
    if (m === 'fal-ai/mmaudio-v2') return [m, { video_url: await upload(h, need(p.video, 'video')), prompt: String(p.prompt || '').trim() || 'Natural sound effects that match the video.', duration: Math.min(30, secs), ...(p.negative ? { negative_prompt: String(p.negative) } : {}), ...(p.seed ? { seed: Math.min(65535, p.seed) } : {}) }];
    if (m === 'mirelo-ai/sfx2.0/video-to-audio') return [m, { video_url: await upload(h, need(p.video, 'video')), ...(String(p.prompt || '').trim() ? { text_prompt: String(p.prompt).trim() } : {}), duration: Math.min(600, secs), num_samples: 1, preserve_speech: true, upload_audio_format: 'wav', ...(p.seed ? { seed: p.seed } : {}) }];
    throw new Error(`Kea doesn’t make sound for a video with “${m}” on fal.ai.`);
  }
  if (kind === 'lipsync') return ['fal-ai/sync-lipsync/v2/pro', { video_url: await upload(h, need(p.video, 'video')), audio_url: await upload(h, need(p.audio, 'audio')), sync_mode: ['cut_off', 'loop', 'bounce', 'silence', 'remap'].includes(p.syncMode) ? p.syncMode : 'cut_off' }];
  throw new Error(`fal.ai can’t make this kind of file in Kea.`);
}
function need(file, what) {
  if (!file) throw new Error(what === 'video' ? 'Link a step that gives a video (a Video clip step, or a file in Input).' : what === 'audio' ? 'Link a step that gives the voice as a sound file (a Voice-over step).' : 'Link a step that gives a picture.');
  return file;
}

module.exports = {
  id: 'fal',
  title: 'fal.ai',
  base: 'https://queue.fal.run',
  bases: { rest: 'https://rest.fal.ai' },
  hosts: ['queue.fal.run', 'rest.fal.ai'],
  kinds: ['image', 'upscale', 'interpolate', 'cutout', 'foley', 'lipsync'],
  minPollMs: 1000,
  sign(req, secret) {
    return { ...req, headers: { ...req.headers, authorization: `Key ${secret}` } };
  },
  async start(kind, p, h) {
    const [model, input] = await inputOf(kind, p, h);
    if (!/^[a-z0-9][\w.-]*(\/[\w.-]+)+$/i.test(model) || model.includes('..')) throw new Error(`“${model}” isn’t a fal.ai model id.`);
    const r = (await h.call('POST', `/${model}`, { json: input })).json || {};
    if (!r.request_id || !r.status_url || !r.response_url) throw new Error('fal.ai didn’t give a job id.');
    return { done: false, state: { id: r.request_id, status_url: r.status_url, response_url: r.response_url, kind } };
  },
  async poll(s, h) {
    const st = (await h.call('GET', s.status_url)).json || {};
    if (st.status !== 'COMPLETED') return { done: false, progress: null };
    if (st.error) throw fail(`fal.ai: ${st.error}`);
    // (A failed request also ends COMPLETED: the result says what happened.)
    const r = (await h.call('GET', s.response_url)).json || {};
    const urls = [];
    for (const i of r.images || []) if (i && i.url) urls.push({ url: i.url });
    if (r.image?.url) urls.push({ url: r.image.url });
    if (r.video?.url) urls.push({ url: r.video.url, want: 'video' });
    for (const a of Array.isArray(r.audio) ? r.audio : r.audio ? [r.audio] : []) if (a && a.url) urls.push({ url: a.url, want: 'audio' });
    if (!urls.length) throw fail(`fal.ai finished but sent back nothing${typeof r.detail === 'string' ? `: ${r.detail.slice(0, 200)}` : Array.isArray(r.detail) && r.detail[0]?.msg ? `: ${String(r.detail[0].msg).slice(0, 200)}` : '.'}`);
    return { done: true, outputs: urls.slice(0, 1), meta: { seed: r.seed ?? null } };
  }
};
module.exports._test = { inputOf };
