// sync.so lip-sync (Kea 0.148): makes the face in a video say a voice-over. POST /v2/generate as a multipart form
// with the files themselves (video and audio parts, plus model and options as JSON text), then GET /v2/generate/{id}
// until COMPLETED (outputUrl) or FAILED / REJECTED. Checked 2026-12-09 against
// https://sync.so/docs/api-reference/api/generate-api/create-with-files.md, …/generate-api/create.md (models, options),
// …/generate-api/get.md and https://sync.so/pricing (per second of output, 25 fps). Key: the x-api-key header.
'use strict';
const MODELS = ['sync-3', 'lipsync-2-pro', 'lipsync-2', 'react-1'];
const MODES = ['bounce', 'loop', 'cut_off', 'silence', 'remap'];

module.exports = {
  id: 'sync',
  title: 'sync.so',
  base: 'https://api.sync.so',
  hosts: ['api.sync.so'],
  // (Audit 2026-12-11 H1: an idempotency key, the same one when Kea retries a send it was cut off in the middle of.
  // Docs checked 2026-12-10: https://sync.so/docs/developer-guides/error-handling, the Idempotency-Key header, kept 7 days.)
  idempotent: true,
  kinds: ['lipsync'],
  minPollMs: 5000,
  sign(req, secret) {
    return { ...req, headers: { ...req.headers, 'x-api-key': secret }, secretHeader: 'x-api-key' };
  },
  async start(_kind, p, h) {
    if (!p.video) throw new Error('Link a step that gives the video of the face (a Video clip or Talking avatar step, or a file in Input).');
    if (!p.audio) throw new Error('Link a step that gives the voice as a sound file (a Voice-over step).');
    const v = h.readInput(p.video);
    const a = h.readInput(p.audio);
    if (!/^video\//.test(v.type || '')) throw new Error('sync.so needs a video of the face (MP4, MOV or WebM).');
    if (!/^audio\//.test(a.type || '')) throw new Error('sync.so needs the voice as a sound file.');
    const model = MODELS.includes(p.model) ? p.model : 'sync-3';
    const form = { model, options: JSON.stringify({ sync_mode: MODES.includes(p.syncMode) ? p.syncMode : 'cut_off' }), outputFileName: 'kea-lipsync', video: { buf: v.buf, filename: v.name, type: v.type }, audio: { buf: a.buf, filename: a.name, type: a.type } };
    const r = (await h.call('POST', '/v2/generate', { form, timeoutMs: 600000, ...(h.idempotencyKey ? { headers: { 'Idempotency-Key': h.idempotencyKey } } : {}) })).json || {};
    if (!r.id) throw new Error('sync.so didn’t give a job id.');
    return { done: false, state: { id: r.id } };
  },
  async poll(s, h) {
    const r = (await h.call('GET', `/v2/generate/${encodeURIComponent(s.id)}`)).json || {};
    if (r.status === 'FAILED' || r.status === 'REJECTED') throw Object.assign(new Error(`sync.so: ${r.error || (r.status === 'REJECTED' ? 'the job was rejected' : 'the job failed')}`), { jobFailed: true });
    if (r.status === 'NO_OP') throw Object.assign(new Error('sync.so had nothing to do with this video and voice.'), { jobFailed: true });
    if (r.status !== 'COMPLETED') return { done: false };
    if (!r.outputUrl) throw Object.assign(new Error('sync.so finished but sent back no video.'), { jobFailed: true });
    return { done: true, outputs: [{ url: r.outputUrl }], meta: { seconds: r.outputDuration ?? null } };
  }
};
