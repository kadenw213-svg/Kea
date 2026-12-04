// Luma video clips (Ray 3.2) on Luma's current API (the Dream Machine API was replaced): POST /v1/generations, then
// GET /v1/generations/{id}. Checked 2026-12-04 against https://docs.agents.lumalabs.ai/guides/quickstart/ and
// https://docs.agents.lumalabs.ai/api/resources/generations/methods/create/. Key: Authorization: Bearer. The finished
// link expires after an hour, so it's downloaded at once.
'use strict';

module.exports = {
  id: 'luma',
  title: 'Luma',
  base: 'https://agents.lumalabs.ai',
  hosts: ['agents.lumalabs.ai'],
  kinds: ['video'],
  minPollMs: 2000,
  sign(req, secret) {
    return { ...req, headers: { ...req.headers, authorization: `Bearer ${secret}` } };
  },
  async start(_kind, p, h) {
    const video = { duration: Number(p.seconds) > 7 ? '10s' : '5s', resolution: ['360p', '540p', '720p', '1080p'].includes(p.resolution) ? p.resolution : '720p' };
    if (p.firstFrame) {
      const f = h.readInput(p.firstFrame);
      if (!/^image\/(jpeg|png|webp)$/.test(f.type)) throw new Error('Luma’s first frame has to be a JPEG, PNG or WebP picture.');
      video.start_frame = { data: f.buf.toString('base64'), media_type: f.type };
    }
    const body = { prompt: String(p.prompt || '').slice(0, 6000), type: 'video', model: p.model || 'ray-3.2', aspect_ratio: p.aspect || '16:9', video };
    const r = (await h.call('POST', '/v1/generations', { json: body })).json || {};
    if (!r.id) throw new Error('Luma didn’t give a generation id.');
    return { done: false, state: { id: r.id } };
  },
  async poll(s, h) {
    const r = (await h.call('GET', `/v1/generations/${encodeURIComponent(s.id)}`)).json || {};
    if (r.state === 'failed') throw Object.assign(new Error(`Luma: ${r.failure_reason || 'the generation failed'}`), { jobFailed: true });
    if (r.state !== 'completed') return { done: false };
    const urls = (r.output || []).map((o) => (typeof o === 'string' ? o : o?.url)).filter(Boolean);
    if (!urls.length) throw Object.assign(new Error('Luma finished but sent back no video.'), { jobFailed: true });
    return { done: true, outputs: urls.slice(0, 1).map((url) => ({ url })), meta: { credits: r.usage?.credits_charged ?? null } };
  }
};
