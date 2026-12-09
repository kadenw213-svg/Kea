// Ideogram 4.6 pictures (Kea 0.148): the strongest at lettering, logos and posters. One synchronous call,
// POST /v2/image/generate/ideogram-4-6 (multipart form, as the API spec gives it), answering data[] with a url for each
// picture (empty when it failed Ideogram's safety check); the link lasts "a limited time", so it's downloaded at once.
// Checked 2026-12-09 against https://developer.ideogram.ai/v2/api-reference/images/generate/ideogram-4-6.md,
// https://developer.ideogram.ai/openapi/ideogram-api-v2.json and https://ideogram.ai/features/api-pricing.
// Key: the Api-Key header. (Ideogram's vector model answers only by webhook or a poll whose states aren't documented,
// so it isn't used.)
'use strict';
// Sizes: multiples of 32, about 1 megapixel (the 1K price).
const SIZE = { '1:1': '1024x1024', '16:9': '1344x768', '9:16': '768x1344' };

module.exports = {
  id: 'ideogram',
  title: 'Ideogram',
  base: 'https://api.ideogram.ai',
  hosts: ['api.ideogram.ai'],
  kinds: ['image'],
  sign(req, secret) {
    return { ...req, headers: { ...req.headers, 'api-key': secret }, secretHeader: 'api-key' };
  },
  async start(_kind, p, h) {
    const quality = ['very_low', 'low', 'medium', 'high'].includes(p.quality) ? p.quality : 'medium';
    const form = {
      prompt: String(p.prompt || ''),
      quality,
      size: SIZE[p.aspect] || SIZE['1:1'],
      num_images: '1',
      magic_prompt: p.magicPrompt === 'on' ? 'on' : p.magicPrompt === 'auto' ? 'auto' : 'off',
      ...(p.transparent ? { background: 'transparent' } : {}),
      ...(Number.isInteger(p.seed) && p.seed > 0 ? { seed: String(p.seed) } : {})
    };
    const r = (await h.call('POST', '/v2/image/generate/ideogram-4-6', { form, timeoutMs: 300000 })).json || {};
    const d = (r.data || []).find((x) => x && x.url);
    if (!d) throw Object.assign(new Error(r.data?.length ? 'Ideogram’s safety check held this picture back. Change the description and try again.' : 'Ideogram sent back no picture.'), { jobFailed: true });
    return { done: true, outputs: [{ url: d.url }], meta: { seed: d.seed ?? r.seed ?? null } };
  },
  async poll() {
    return { done: true, outputs: [] };
  }
};
