// Recraft V4.1 (Kea 0.148): pictures and true vector (SVG) art for logos, icons and brand work, and background
// removal. Synchronous: POST /v1/images/generations { prompt, model, size, n, response_format: url } → data[0].url
// (an SVG file for the vector models); POST /v1/images/removeBackground (multipart "file") → { image: { url } }.
// Links last about a day, so they're downloaded at once. Checked 2026-12-09 against
// https://www.recraft.ai/docs/api-reference/endpoints, …/models/recraft-v4-1.md, …/tools/remove-background.md,
// …/pricing.md and …/appendix (sizes). Key: Authorization: Bearer.
'use strict';
const MODELS = ['recraftv4_1', 'recraftv4_1_vector', 'recraftv4_1_pro', 'recraftv4_1_pro_vector'];

module.exports = {
  id: 'recraft',
  title: 'Recraft',
  base: 'https://external.api.recraft.ai',
  hosts: ['external.api.recraft.ai'],
  kinds: ['image', 'cutout'],
  sign(req, secret) {
    return { ...req, headers: { ...req.headers, authorization: `Bearer ${secret}` } };
  },
  async start(kind, p, h) {
    if (kind === 'cutout') {
      if (!p.image) throw new Error('Link a step that gives a picture.');
      const f = h.readInput(p.image);
      if (!/^image\/(png|jpeg|webp)$/.test(f.type || '')) throw new Error('Recraft removes backgrounds from PNG, JPEG or WebP pictures.');
      const r = (await h.call('POST', '/v1/images/removeBackground', { form: { file: { buf: f.buf, filename: f.name, type: f.type }, response_format: 'url', image_format: 'png' }, timeoutMs: 300000 })).json || {};
      if (!r.image?.url) throw Object.assign(new Error('Recraft sent back no picture.'), { jobFailed: true });
      return { done: true, outputs: [{ url: r.image.url }] };
    }
    const model = MODELS.includes(p.model) ? p.model : 'recraftv4_1';
    // (The w:h ratios work for every model, vector ones included.)
    const body = { prompt: String(p.prompt || '').slice(0, 10000), model, size: ['1:1', '16:9', '9:16'].includes(p.aspect) ? p.aspect : '1:1', n: 1, response_format: 'url' };
    if (!/vector/.test(model)) body.image_format = 'png';
    if (Number.isInteger(p.seed) && p.seed > 0) body.random_seed = p.seed;
    const r = (await h.call('POST', '/v1/images/generations', { json: body, timeoutMs: 300000 })).json || {};
    const url = r.data?.[0]?.url;
    if (!url) throw Object.assign(new Error('Recraft sent back no picture.'), { jobFailed: true });
    return { done: true, outputs: [{ url }] };
  },
  async poll() {
    return { done: true, outputs: [] };
  }
};
