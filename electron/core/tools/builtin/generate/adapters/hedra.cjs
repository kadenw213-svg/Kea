// Hedra talking avatars on Hedra's v3 API: upload the photo and the voice (POST /v3/files), ask the price
// (POST /v3/models/{model}/estimate), run the model (POST /v3/models/{model}), poll GET /v3/jobs/{id}/status, then read
// GET /v3/jobs/{id}. Checked 2026-12-04 against https://www.hedra.com/docs/api-reference/v3/ (upload-file, run-hedra-
// character-3, estimate, get-job-status, get-job) and …/developer/v3/authentication.md. Key: Authorization: Bearer
// <api key>, or Key <key id>:<secret> when the Connection holds "id:secret".
'use strict';
const RES = ['540p', '720p', '1080p'];

module.exports = {
  id: 'hedra',
  title: 'Hedra',
  base: 'https://api.hedra.com',
  hosts: ['api.hedra.com'],
  // (Audit 2026-12-11 H1: an idempotency key, the same one when Kea retries a send it was cut off in the middle of.
  // Docs checked 2026-12-10: https://www.hedra.com/docs/pages/developer/v3/errors-and-retries.md, the idempotency_key body field.)
  idempotent: true,
  kinds: ['avatar'],
  minPollMs: 3000,
  sign(req, secret) {
    return { ...req, headers: { ...req.headers, authorization: String(secret).includes(':') ? `Key ${secret}` : `Bearer ${secret}` } };
  },
  async start(_kind, p, h) {
    if (!p.photo) throw new Error('Hedra needs a photo of the face: link a step that gives a picture (or pick one in Input).');
    if (!p.audio) throw new Error('Hedra needs the voice as a sound file: link a Voice-over step before this one.');
    const up = async (file) => {
      const f = h.readInput(file);
      const r = (await h.call('POST', '/v3/files', { form: { file: { buf: f.buf, filename: f.name, type: f.type } }, timeoutMs: 300000 })).json || {};
      if (!r.url) throw new Error(`Hedra didn’t accept ${f.name}.`);
      return { url: r.url };
    };
    const img = await up(p.photo);
    const aud = await up(p.audio);
    // Hedra prices each job itself: ask first (nothing is made), and stop when it's over what this step may still spend.
    const est = (await h.call('POST', `/v3/models/${model(p)}/estimate`, { json: { input: inputOf(p, img, aud) } })).json || {};
    const cost = typeof est.cost === 'number' ? est.cost : Number(est.cost);
    if (!Number.isFinite(cost)) throw new Error('Hedra didn’t say what this would cost, so Kea didn’t start it.');
    if (typeof p.capLeft === 'number' && cost > p.capLeft + 1e-9) throw new Error(`Hedra would charge $${cost.toFixed(2)} for this video, more than this step may still spend ($${Math.max(0, p.capLeft).toFixed(2)}). Raise Advanced → Spending limit to make it.`);
    const r = (await h.call('POST', `/v3/models/${model(p)}`, { json: { input: inputOf(p, img, aud), ...(h.idempotencyKey ? { idempotency_key: h.idempotencyKey } : {}) } })).json || {};
    if (!r.job_id) throw new Error('Hedra didn’t give a job id.');
    return { done: false, state: { id: r.job_id }, cost };
  },
  async poll(s, h) {
    const st = (await h.call('GET', `/v3/jobs/${encodeURIComponent(s.id)}/status`)).json || {};
    if (st.status === 'FAILED') throw Object.assign(new Error('Hedra: the job failed.'), { jobFailed: true });
    if (st.status !== 'COMPLETED') return { done: false, progress: typeof st.progress === 'number' ? st.progress : null };
    const j = (await h.call('GET', `/v3/jobs/${encodeURIComponent(s.id)}`)).json || {};
    const o = (j.outputs || []).find((x) => x && x.url && x.status !== 'FAILED');
    if (!o) throw Object.assign(new Error(`Hedra finished but sent back no video${j.error?.message ? `: ${j.error.message}` : '.'}`), { jobFailed: true });
    return { done: true, outputs: [{ url: o.url }], meta: { cost: j.cost ?? null, currency: j.currency || null } };
  }
};
function model(p) {
  return p.model === 'hedra-avatar' ? 'hedra-avatar' : 'hedra-character-3';
}
function inputOf(p, img, aud) {
  return { prompt: String(p.prompt || '').trim() || 'A person talking naturally to the camera.', start_image: { source: 'url', url: img.url }, audio: { source: 'url', url: aud.url }, resolution: RES.includes(p.resolution) ? p.resolution : '720p', aspect_ratio: p.aspect || '9:16' };
}
