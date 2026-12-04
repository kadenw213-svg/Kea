// FLUX through fal.ai's queue: submit, poll the status address it gives, then read the result address. Checked
// 2026-12-04 against https://fal.ai/docs/model-apis/model-endpoints/queue and https://fal.ai/models/fal-ai/flux-2/api.
// Key: Authorization: Key <key>. The status and result addresses come from the submit answer (they leave out a model's
// sub-path) and must be on fal's queue host.
'use strict';
const SIZE = { '1:1': 'square_hd', '16:9': 'landscape_16_9', '9:16': 'portrait_16_9' };

module.exports = {
  id: 'fal',
  title: 'fal.ai',
  base: 'https://queue.fal.run',
  hosts: ['queue.fal.run'],
  kinds: ['image'],
  minPollMs: 1000,
  sign(req, secret) {
    return { ...req, headers: { ...req.headers, authorization: `Key ${secret}` } };
  },
  async start(_kind, p, h) {
    const model = p.model || 'fal-ai/flux-2';
    if (!/^fal-ai\/[\w./-]+$/.test(model)) throw new Error(`“${model}” isn’t a fal.ai model id.`);
    const input = { prompt: String(p.prompt || ''), image_size: SIZE[p.aspect] || 'square_hd', num_images: 1, output_format: 'png' };
    if (Number.isInteger(p.seed) && p.seed > 0) input.seed = p.seed;
    const r = (await h.call('POST', `/${model}`, { json: input })).json || {};
    if (!r.request_id || !r.status_url || !r.response_url) throw new Error('fal.ai didn’t give a job id.');
    return { done: false, state: { id: r.request_id, status_url: r.status_url, response_url: r.response_url } };
  },
  async poll(s, h) {
    const st = (await h.call('GET', s.status_url)).json || {};
    if (st.status !== 'COMPLETED') return { done: false, progress: null };
    if (st.error) throw Object.assign(new Error(`fal.ai: ${st.error}`), { jobFailed: true });
    const r = (await h.call('GET', s.response_url)).json || {};
    const imgs = (r.images || []).filter((i) => i && i.url);
    if (!imgs.length) throw Object.assign(new Error('fal.ai finished but sent back no picture.'), { jobFailed: true });
    return { done: true, outputs: imgs.map((i) => ({ url: i.url })), meta: { seed: r.seed } };
  }
};
