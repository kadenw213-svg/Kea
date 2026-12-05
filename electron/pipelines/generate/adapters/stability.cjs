// Stability AI images: Stable Image Ultra, Core and SD 3.5 (multipart form; the picture comes back with Accept: image/*).
// Checked 2026-12-04 against https://docs.stability.ai/api-reference/generate/stable-image-ultra.md, …/stable-image-core.md
// and …/stable-diffusion-35.md. Key: Authorization: Bearer.
'use strict';
const ENDPOINT = { ultra: 'ultra', core: 'core' };

module.exports = {
  id: 'stability',
  title: 'Stability AI',
  base: 'https://api.stability.ai',
  hosts: ['api.stability.ai'],
  kinds: ['image'],
  sign(req, secret) {
    return { ...req, headers: { ...req.headers, authorization: `Bearer ${secret}` } };
  },
  async start(_kind, p, h) {
    const model = p.model || 'core';
    const path = `/v2beta/stable-image/generate/${ENDPOINT[model] || 'sd3'}`;
    const form = { prompt: String(p.prompt || ''), aspect_ratio: p.aspect || '1:1', output_format: 'png', negative_prompt: p.negative || undefined, seed: Number.isInteger(p.seed) && p.seed > 0 ? p.seed : undefined, style_preset: p.style || undefined };
    if (!ENDPOINT[model]) form.model = model;
    const res = await h.call('POST', path, { form, accept: 'image/*', timeoutMs: 180000 });
    if (/CONTENT_FILTERED/i.test(res.headers['finish-reason'] || '')) throw Object.assign(new Error('Stability AI’s content filter blurred this picture. Change the prompt and try again.'), { jobFailed: true });
    return { done: true, outputs: [{ buf: res.body }] };
  },
  async poll() {
    return { done: true, outputs: [] };
  }
};
