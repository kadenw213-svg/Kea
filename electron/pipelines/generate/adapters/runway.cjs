// Runway video clips: a task (text to video, or image to video from a first frame), polled no more than every 5 s.
// Checked 2026-12-04 against https://docs.dev.runwayml.com/api/ and https://docs.dev.runwayml.com/guides/pricing/.
// Key: Authorization: Bearer, plus X-Runway-Version. Output links expire in a day or two, so they're downloaded at once.
'use strict';
// gen4.5 and gen4_turbo take 1280:720 / 720:1280 / 960:960; Veo 3.1 takes 1080:1920 and 1920:1080 too (no square).
const RATIO = { '16:9': '1280:720', '9:16': '720:1280', '1:1': '960:960' };

module.exports = {
  id: 'runway',
  title: 'Runway',
  base: 'https://api.dev.runwayml.com',
  hosts: ['api.dev.runwayml.com'],
  kinds: ['video'],
  minPollMs: 5000,
  sign(req, secret) {
    return { ...req, headers: { ...req.headers, authorization: `Bearer ${secret}`, 'x-runway-version': '2024-11-06' } };
  },
  async start(_kind, p, h) {
    const model = p.model || 'gen4.5';
    const veo = /^veo/.test(model);
    let duration = Math.round(Number(p.seconds) || 5);
    duration = veo ? [4, 6, 8].reduce((a, b) => (Math.abs(b - duration) < Math.abs(a - duration) ? b : a)) : Math.max(2, Math.min(10, duration));
    let ratio = RATIO[p.aspect] || '1280:720';
    if (veo && ratio === '960:960') throw new Error('Veo 3.1 on Runway can’t make square videos. Choose 16:9 or 9:16.');
    const body = { model, promptText: String(p.prompt || '').slice(0, 1000), ratio, duration };
    let path = '/v1/text_to_video';
    if (p.firstFrame) {
      body.promptImage = [{ uri: h.readInput(p.firstFrame).dataUri, position: 'first' }];
      path = '/v1/image_to_video';
    } else if (model === 'gen4_turbo') throw new Error('Gen-4 Turbo only animates a picture: link a step that gives a first frame (an image), or choose Gen-4.5.');
    const r = (await h.call('POST', path, { json: body })).json || {};
    if (!r.id) throw new Error('Runway didn’t give a task id.');
    return { done: false, state: { id: r.id } };
  },
  async poll(s, h) {
    const r = (await h.call('GET', `/v1/tasks/${encodeURIComponent(s.id)}`)).json || {};
    if (r.status === 'FAILED' || r.status === 'CANCELLED') throw Object.assign(new Error(`Runway: ${r.failure || `the task was ${String(r.status).toLowerCase()}`}`), { jobFailed: true });
    if (r.status !== 'SUCCEEDED') return { done: false, progress: typeof r.progress === 'number' ? r.progress : null };
    const urls = (r.output || []).filter((u) => typeof u === 'string');
    if (!urls.length) throw Object.assign(new Error('Runway finished but sent back no video.'), { jobFailed: true });
    return { done: true, outputs: urls.map((url) => ({ url })), meta: { credits: r.cost?.credits ?? null } };
  }
};
