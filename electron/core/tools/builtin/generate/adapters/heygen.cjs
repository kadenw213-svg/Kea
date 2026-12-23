// HeyGen talking avatars on HeyGen's v3 API (v1/v2 reached end of support on 2026-10-31): POST /v3/videos, then
// GET /v3/videos/{id}. A photo goes inline as base64 (type "image"); a voice file is uploaded first (POST /v3/assets).
// Checked 2026-12-04 against https://developers.heygen.com/docs/reference/create-video.md, …/get-video.md and
// …/upload-asset.md. Key: the x-api-key header.
'use strict';

module.exports = {
  id: 'heygen',
  title: 'HeyGen',
  base: 'https://api.heygen.com',
  hosts: ['api.heygen.com'],
  // (Audit 2026-12-11 H1: an idempotency key, the same one when Kea retries a send it was cut off in the middle of.
  // Docs checked 2026-12-10: https://developers.heygen.com/docs/reference/create-video.md, the Idempotency-Key header, kept 24 hours.)
  idempotent: true,
  kinds: ['avatar'],
  minPollMs: 5000,
  sign(req, secret) {
    return { ...req, headers: { ...req.headers, 'x-api-key': secret }, secretHeader: 'x-api-key' };
  },
  async start(_kind, p, h) {
    const body = { resolution: p.resolution === '1080p' ? '1080p' : '720p', aspect_ratio: p.aspect || '9:16', title: 'Kea pipeline' };
    if (p.photo) {
      const f = h.readInput(p.photo);
      if (!/^image\/(jpeg|png)$/.test(f.type)) throw new Error('HeyGen’s photo has to be a JPEG or PNG.');
      Object.assign(body, { type: 'image', image: { media_type: f.type, data: f.buf.toString('base64') } });
    } else if (p.avatarId) Object.assign(body, { type: 'avatar', avatar_id: String(p.avatarId) });
    else throw new Error('Give HeyGen an avatar (its look id) or link a step that gives a photo.');
    if (p.audio) {
      const f = h.readInput(p.audio);
      const up = (await h.call('POST', '/v3/assets', { form: { file: { buf: f.buf, filename: f.name, type: f.type } }, timeoutMs: 300000 })).json || {};
      if (!up.data?.asset_id) throw new Error('HeyGen didn’t accept the voice file.');
      body.audio_asset_id = up.data.asset_id;
    } else {
      if (!String(p.script || '').trim()) throw new Error('Give HeyGen a script, or link a Voice-over step.');
      body.script = String(p.script);
      if (p.voiceId) body.voice_id = String(p.voiceId);
      else if (body.type === 'image') throw new Error('A photo avatar needs a HeyGen voice id (or link a Voice-over step).');
    }
    const r = (await h.call('POST', '/v3/videos', { json: body, timeoutMs: 120000, ...(h.idempotencyKey ? { headers: { 'idempotency-key': h.idempotencyKey } } : {}) })).json || {};
    if (!r.data?.video_id) throw new Error('HeyGen didn’t give a video id.');
    return { done: false, state: { id: r.data.video_id } };
  },
  async poll(s, h) {
    const d = (await h.call('GET', `/v3/videos/${encodeURIComponent(s.id)}`)).json?.data || {};
    if (d.status === 'failed') throw Object.assign(new Error(`HeyGen: ${d.failure_message || d.failure_code || 'the video failed'}`), { jobFailed: true });
    if (d.status !== 'completed') return { done: false };
    if (!d.video_url) throw Object.assign(new Error('HeyGen finished but sent back no video.'), { jobFailed: true });
    return { done: true, outputs: [{ url: d.video_url }], meta: { duration: d.duration ?? null } };
  }
};
