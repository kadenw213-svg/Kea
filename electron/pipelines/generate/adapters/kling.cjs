// Kling video clips on Kling's current API standard: POST /text-to-video/<model>, then GET /tasks?task_ids=<id>.
// Checked 2026-12-04 against https://kling.ai/document-api/api/get-started/authentication.md,
// https://kling.ai/document-api/api/video/2-6/text-to-video.md and …/2-6/image-to-video.md. Key: an API key from Kling's
// console, as Authorization: Bearer (the legacy access-key/secret JWT and /v1/videos/text2video aren't used).
// A first frame has to be a web address on this standard, so a picture from this PC can't be sent (Runway or Luma can).
'use strict';

module.exports = {
  id: 'kling',
  title: 'Kling',
  base: 'https://api-singapore.klingai.com',
  hosts: ['api-singapore.klingai.com'],
  kinds: ['video'],
  minPollMs: 5000,
  sign(req, secret) {
    return { ...req, headers: { ...req.headers, authorization: `Bearer ${secret}` } };
  },
  async start(_kind, p, h) {
    const model = p.model || 'kling-2.6';
    if (!/^kling-[\w.-]+$/.test(model)) throw new Error(`“${model}” isn’t a Kling model.`);
    const resolution = p.resolution === '1080p' || (p.audio && model === 'kling-2.6') ? '1080p' : '720p';
    const four = model === 'kling-4.0';
    const max = four ? 30 : model === 'kling-3.0' ? 15 : 10;
    let duration = Math.round(Number(p.seconds) || 5);
    duration = model === 'kling-2.6' || model === 'kling-2.5-turbo' ? (duration > 7 ? 10 : 5) : Math.max(3, Math.min(max, duration));
    const settings = { resolution, aspect_ratio: p.aspect || '16:9', duration };
    if (!four) settings.audio = p.audio ? 'native' : 'off';
    let path = `/text-to-video/${model}`;
    let body = { prompt: String(p.prompt || '').slice(0, 2500), settings };
    if (p.firstFrameUrl) {
      path = `/image-to-video/${model}`;
      body = { contents: [{ type: 'prompt', text: String(p.prompt || '').slice(0, 2500) }, { type: 'first_frame', url: p.firstFrameUrl }], settings };
    } else if (p.firstFrame) throw new Error('Kling takes a first frame only as a web address. Use Runway or Luma to start from a picture on this PC.');
    const r = (await h.call('POST', path, { json: body })).json || {};
    const id = r.data?.id;
    if (!id) throw new Error(`Kling didn’t give a task id${r.message ? `: ${r.message}` : '.'}`);
    return { done: false, state: { id } };
  },
  async poll(s, h) {
    const r = (await h.call('GET', '/tasks', { query: { task_ids: s.id } })).json || {};
    const t = (Array.isArray(r.data) ? r.data : [r.data]).find((x) => x && x.id === s.id) || (Array.isArray(r.data) ? r.data[0] : r.data) || {};
    if (t.status === 'failed') throw Object.assign(new Error(`Kling: ${t.status_message || t.message || r.message || 'the task failed'}`), { jobFailed: true });
    if (t.status !== 'succeeded') return { done: false };
    const urls = (t.outputs || []).filter((o) => o && o.url && (!o.type || o.type === 'video')).map((o) => o.url);
    if (!urls.length) throw Object.assign(new Error('Kling finished but sent back no video.'), { jobFailed: true });
    return { done: true, outputs: urls.map((url) => ({ url })) };
  }
};
