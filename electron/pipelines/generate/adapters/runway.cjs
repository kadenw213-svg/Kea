// Runway: one key for many video models. A task (text to video, image to video from a first frame, video to video,
// character performance or video upscale), polled no more than every 5 s.
// Checked 2026-12-04 against https://docs.dev.runwayml.com/api/ and https://docs.dev.runwayml.com/guides/pricing/, and
// 2026-12-09 (Kea 0.148) against https://docs.dev.runwayml.com/api.md (the per-model request fields),
// …/guides/models.md, …/guides/pricing.md, …/assets/inputs.md and …/assets/uploads.md:
// - the resold models seedance2_5, seedance2_5_flash, kling_4, kling_4_flash, wan3, h3_max and gemini_omni_flash_1.2,
//   each with its own ratios, lengths and fields (below);
// - video edit (aleph2, and seedance2_5 / kling_4 on /v1/video_to_video), character performance (act_two on
//   /v1/character_performance), upscaling (magnific_video_upscaler_creative) and smoother motion (enhance_frame_rate),
//   both on /v1/video_upscale.
// Inputs: a data: URI up to 5 MB encoded; anything bigger is uploaded first (POST /v1/uploads → uploadUrl + fields, a
// multipart POST of the file there with no key, then the runway:// URI). Key: Authorization: Bearer, plus
// X-Runway-Version. Output links expire in a day or two, so they're downloaded at once.
'use strict';
const ASPECTS = ['16:9', '9:16', '1:1'];
// Ratios per model and resolution, in the order 16:9, 9:16, 1:1 (null: that shape isn't offered).
const RATIOS = {
  seedance: { '480p': ['854:480', '480:854', '640:640'], '720p': ['1280:720', '720:1280', '960:960'], '1080p': ['1920:1080', '1080:1920', '1440:1440'], '4k': ['3840:2160', '2160:3840', '3840:3840'] },
  seedanceFlash: { '480p': ['854:480', '480:854', '640:640'], '720p': ['1280:720', '720:1280', '960:960'] },
  kling_4: { '720p': ['1280:720', '720:1280', '940:940'], '1080p': ['1920:1080', '1080:1920', '1440:1440'] },
  kling_4_flash: { '720p': ['1280:720', '720:1280', '960:960'] },
  wan3: { '480p': ['832:480', '480:832', '624:624'], '720p': ['1280:720', '720:1280', '960:960'], '1080p': ['1920:1080', '1080:1920', '1440:1440'] },
  omni: { '360p': ['640:360', '360:640', null], '720p': ['1280:720', '720:1280', null], '1080p': ['1920:1080', '1080:1920', null], '4k': ['3840:2160', '2160:3840', null] },
  // (gen4.5, gen4_turbo and act_two: 1280:720 / 720:1280 / 960:960; Veo 3.1 has no square.)
  classic: { '720p': ['1280:720', '720:1280', '960:960'] },
  veo: { '720p': ['1280:720', '720:1280', null], '1080p': ['1920:1080', '1080:1920', null] }
};
const RES_ORDER = ['360p', '480p', '540p', '720p', '768p', '1080p', '2k', '4k'];
/** The model's nearest resolution at or below the one asked for (else its lowest). */
function resOf(table, want) {
  const have = Object.keys(table).sort((a, b) => RES_ORDER.indexOf(a) - RES_ORDER.indexOf(b));
  const w = RES_ORDER.indexOf(String(want || '720p').toLowerCase());
  return [...have].reverse().find((r) => RES_ORDER.indexOf(r) <= w) || have[0];
}
const LENGTHS = { 'gen4.5': [2, 10], gen4_turbo: [2, 10], seedance2_5: [4, 30], seedance2_5_flash: [4, 30], kling_4: [3, 30], kling_4_flash: [3, 20], wan3: [2, 30], h3_max: [5, 15], 'gemini_omni_flash_1.2': [3, 15] };
const TABLE = { seedance2_5: 'seedance', seedance2_5_flash: 'seedanceFlash', kling_4: 'kling_4', kling_4_flash: 'kling_4_flash', wan3: 'wan3', 'gemini_omni_flash_1.2': 'omni', 'veo3.1': 'veo', 'veo3.1_fast': 'veo' };
const WITH_SEED = new Set(['gen4.5', 'seedance2_5', 'seedance2_5_flash', 'h3_max', 'veo3.1', 'veo3.1_fast', 'aleph2', 'act_two']);
const WITH_AUDIO = new Set(['seedance2_5', 'seedance2_5_flash', 'wan3']);
const DATA_URI_MAX = 5 * 1024 * 1024;

/** A file for Runway: a data: URI when it fits (5 MB encoded), else an upload (runway:// URI, valid 24 h). */
async function uriOf(h, file) {
  const f = h.readInput(file);
  if (f.dataUri.length <= DATA_URI_MAX) return f.dataUri;
  const up = (await h.call('POST', '/v1/uploads', { json: { filename: f.name, type: 'ephemeral' } })).json || {};
  if (!up.uploadUrl || !up.runwayUri) throw new Error('Runway didn’t give Kea an address to upload the file to.');
  await h.postForm(up.uploadUrl, { ...(up.fields || {}), file: { buf: f.buf, filename: f.name, type: f.type } });
  return up.runwayUri;
}
const ratioOf = (model, aspect, res) => {
  const table = RATIOS[TABLE[model] || 'classic'];
  const r = resOf(table, res);
  const v = table[r][Math.max(0, ASPECTS.indexOf(aspect))];
  if (!v) throw new Error(`${model} on Runway can’t make square videos. Choose 16:9 or 9:16.`);
  return v;
};

module.exports = {
  id: 'runway',
  title: 'Runway',
  base: 'https://api.dev.runwayml.com',
  hosts: ['api.dev.runwayml.com'],
  kinds: ['video', 'vedit', 'perform', 'upscale', 'interpolate'],
  minPollMs: 5000,
  sign(req, secret) {
    return { ...req, headers: { ...req.headers, authorization: `Bearer ${secret}`, 'x-runway-version': '2024-11-06' } };
  },
  async start(kind, p, h) {
    const submit = async (path, body) => {
      const r = (await h.call('POST', path, { json: body })).json || {};
      if (!r.id) throw new Error('Runway didn’t give a task id.');
      return { done: false, state: { id: r.id } };
    };
    const seed = Number.isInteger(p.seed) && p.seed > 0 ? p.seed : undefined;
    if (kind === 'vedit') {
      if (!p.video) throw new Error('Link a step that gives the video to edit (a Video clip step, or a file in Input).');
      const model = p.model || 'aleph2';
      const videoUri = await uriOf(h, p.video);
      const prompt = String(p.prompt || '').trim();
      if (model === 'aleph2') return submit('/v1/video_to_video', { model, videoUri, ...(prompt ? { promptText: prompt.slice(0, 1000) } : {}), ...(seed ? { seed } : {}) });
      if (model === 'kling_4') return submit('/v1/video_to_video', { model, videoUri, promptText: prompt.slice(0, 26000) || 'Keep the video as it is.', ratio: ratioOf(model, p.aspect, p.resolution) });
      if (model === 'seedance2_5') return submit('/v1/video_to_video', { model, promptVideo: videoUri, mode: 'edit', ...(prompt ? { promptText: prompt.slice(0, 15000) } : {}), ratio: ratioOf(model, p.aspect, p.resolution), duration: 'auto', audio: !!p.audio, ...(seed ? { seed } : {}) });
      throw new Error(`Kea doesn’t edit videos with “${model}” on Runway.`);
    }
    if (kind === 'perform') {
      if (!p.character) throw new Error('Link a picture (or video) of the character to drive.');
      if (!p.video) throw new Error('Link the performance video (someone acting it out, 3 to 30 seconds).');
      const character = { type: /\.(mp4|mov|webm)$/i.test(p.character) ? 'video' : 'image', uri: await uriOf(h, p.character) };
      const body = { model: 'act_two', character, reference: { type: 'video', uri: await uriOf(h, p.video) }, bodyControl: p.body !== false, expressionIntensity: Math.max(1, Math.min(5, Math.round(Number(p.intensity) || 3))), ratio: ratioOf('act_two', p.aspect, '720p'), ...(seed ? { seed } : {}) };
      return submit('/v1/character_performance', body);
    }
    if (kind === 'upscale') {
      if (!p.video) throw new Error('Runway upscales videos: link a step that gives a video.');
      const resolution = ['720p', '1k', '2k', '4k'].includes(p.target) ? p.target : '2k';
      return submit('/v1/video_upscale', { model: 'magnific_video_upscaler_creative', videoUri: await uriOf(h, p.video), resolution, creativity: Math.max(0, Math.min(100, Math.round(Number(p.creativity) || 0))) });
    }
    if (kind === 'interpolate') {
      if (!p.video) throw new Error('Link a step that gives a video.');
      const fps = ['24', '25', '30', '48', '50', '60', '120'].includes(String(p.fps)) ? Number(p.fps) : 60;
      return submit('/v1/video_upscale', { model: 'enhance_frame_rate', videoUri: await uriOf(h, p.video), targetFramerate: fps });
    }
    // A clip.
    const model = p.model || 'gen4.5';
    const veo = /^veo/.test(model);
    let duration = Math.round(Number(p.seconds) || 5);
    const [lo, hi] = LENGTHS[model] || [2, 10];
    duration = veo ? [4, 6, 8].reduce((a, b) => (Math.abs(b - duration) < Math.abs(a - duration) ? b : a)) : Math.max(lo, Math.min(hi, duration));
    const prompt = String(p.prompt || '');
    const body = { model, promptText: prompt.slice(0, veo || /^gen4/.test(model) ? 1000 : model === 'gemini_omni_flash_1.2' ? 4000 : model === 'h3_max' ? 6000 : 15000), duration };
    if (model === 'h3_max') body.resolution = resOf({ '480p': 1, '768p': 1 }, p.resolution);
    else body.ratio = ratioOf(model, p.aspect, p.resolution);
    if (WITH_AUDIO.has(model)) body.audio = !!p.audio;
    if (seed && WITH_SEED.has(model)) body.seed = seed;
    let path = '/v1/text_to_video';
    if (p.firstFrame) {
      body.promptImage = [{ uri: await uriOf(h, p.firstFrame), position: 'first' }];
      path = '/v1/image_to_video';
      // (From a picture, Kling 4.0, its Flash and Wan 3 take only an "auto" shape: the picture's own.)
      if (model === 'kling_4') body.ratio = resOf({ '720p': 1, '1080p': 1 }, p.resolution) === '1080p' ? 'auto_1080p' : 'auto_720p';
      if (model === 'kling_4_flash') body.ratio = 'auto_720p';
      if (model === 'wan3') body.ratio = `auto_${resOf(RATIOS.wan3, p.resolution)}`;
    } else if (model === 'gen4_turbo') throw new Error('Gen-4 Turbo only animates a picture: link a step that gives a first frame (an image), or choose Gen-4.5.');
    return submit(path, body);
  },
  async poll(s, h) {
    const r = (await h.call('GET', `/v1/tasks/${encodeURIComponent(s.id)}`)).json || {};
    if (r.status === 'FAILED' || r.status === 'CANCELLED') throw Object.assign(new Error(`Runway: ${r.failure || `the task was ${String(r.status).toLowerCase()}`}`), { jobFailed: true });
    if (r.status !== 'SUCCEEDED') return { done: false, progress: typeof r.progress === 'number' ? r.progress : null };
    const urls = (r.output || []).filter((u) => typeof u === 'string');
    if (!urls.length) throw Object.assign(new Error('Runway finished but sent back no video.'), { jobFailed: true });
    // (Runway reports what it charged in credits, $0.01 each.)
    const credits = r.cost?.credits ?? null;
    return { done: true, outputs: urls.slice(0, 1).map((url) => ({ url, want: 'video' })), meta: { credits }, ...(typeof credits === 'number' ? { cost: Math.round(credits) / 100 } : {}) };
  }
};
module.exports._test = { resOf, ratioOf, RATIOS };
