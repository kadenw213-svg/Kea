// FLUX through Replicate: a prediction on an official model, polled until it has succeeded. Checked 2026-12-04 against
// https://replicate.com/docs/reference/http and the models' llms.txt pages (black-forest-labs/flux-schnell,
// flux-dev, flux-1.1-pro). Key: Authorization: Bearer. Output files need the key too (they're on replicate.delivery),
// and are deleted after an hour, so they're downloaded at once.
'use strict';

module.exports = {
  id: 'replicate',
  title: 'Replicate',
  base: 'https://api.replicate.com',
  hosts: ['api.replicate.com', '.replicate.delivery'],
  kinds: ['image'],
  minPollMs: 1000,
  sign(req, secret) {
    return { ...req, headers: { ...req.headers, authorization: `Bearer ${secret}` } };
  },
  async start(_kind, p, h) {
    const model = p.model || 'black-forest-labs/flux-schnell';
    if (!/^[\w-]+\/[\w.-]+$/.test(model)) throw new Error(`“${model}” isn’t a Replicate model (owner/name).`);
    const input = { prompt: String(p.prompt || ''), aspect_ratio: p.aspect || '1:1', output_format: 'png' };
    if (/flux-schnell|flux-dev/.test(model)) input.num_outputs = 1;
    // (FLUX 3, Kea 0.148, https://replicate.com/black-forest-labs/flux-3-image/llms.txt 2026-12-09: no seed; a resolution;
    // "grounding" searches the web first, on by default, so Kea turns it off: the picture follows the description.)
    const flux3 = /\/flux-3-image$/.test(model);
    if (flux3) Object.assign(input, { resolution: '1k', grounding: false });
    if (Number.isInteger(p.seed) && p.seed > 0 && !flux3) input.seed = p.seed;
    const r = (await h.call('POST', `/v1/models/${model}/predictions`, { json: { input } })).json || {};
    if (!r.id) throw new Error('Replicate didn’t give a prediction id.');
    return { done: false, state: { id: r.id } };
  },
  async poll(s, h) {
    const r = (await h.call('GET', `/v1/predictions/${encodeURIComponent(s.id)}`)).json || {};
    if (r.status === 'failed' || r.status === 'canceled') throw Object.assign(new Error(`Replicate: ${r.error || `the prediction was ${r.status}`}`), { jobFailed: true });
    if (r.status !== 'succeeded') return { done: false };
    const urls = (Array.isArray(r.output) ? r.output : [r.output]).filter((u) => typeof u === 'string');
    if (!urls.length) throw Object.assign(new Error('Replicate finished but sent back no picture.'), { jobFailed: true });
    const outputs = [];
    for (const u of urls) outputs.push({ buf: (await h.call('GET', u, { accept: '*/*', maxBytes: 100 * 1024 * 1024 })).body });
    return { done: true, outputs };
  }
};
