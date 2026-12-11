// Higgsfield pictures and video clips (Kea 0.143): one API for many models, each at its own address. Ask the price
// (POST /estimate/<model>, { usd }), submit (POST /<model>, JSON; an Idempotency-Key so a retried submit isn't paid
// twice), then poll GET /requests/{id}/status until completed (images[].url or video.url). Failed, nsfw and canceled
// jobs end the step (Higgsfield doesn't charge for failed or nsfw ones). A first frame is uploaded first: POST
// /files/generate-upload-url { content_type } → { public_url, upload_url, upload_headers }, then a PUT of the file to
// upload_url with exactly those headers and no key.
// Checked 2026-12-08 against https://docs.higgsfield.ai/docs/quickstart, …/api-reference/requests/get-request-status,
// …/concepts/billing-and-retention (estimate), …/concepts/file-uploads, …/models/soul-standard/generate and
// …/models/kling-3/pro-text-to-video, pro-image-to-video. Key: Authorization: Key <key id>:<key secret> (the Connection
// holds both, joined by a colon). Higgsfield publishes no per-model price list: every job is priced by its estimate.
'use strict';
const crypto = require('crypto');

const IMAGE_MODEL = 'higgsfield-ai/soul/standard';
const VIDEO_MODEL = 'kling-video/v3.0/pro/text-to-video';
const IMAGE_TO_VIDEO = { 'kling-video/v3.0/pro/text-to-video': 'kling-video/v3.0/pro/image-to-video' };
const SOUL_ASPECTS = ['9:16', '16:9', '4:3', '3:4', '1:1', '2:3', '3:2'];
const KLING_ASPECTS = ['16:9', '9:16', '1:1'];

/** A model's address from its docs ("kling-video/v3.0/pro/text-to-video"): letters, digits, . _ - and /, no "..". */
function modelPath(m, fallback) {
  const s = String(m || '').trim().replace(/^https:\/\/api\.higgsfield\.ai\//i, '').replace(/^\/+|\/+$/g, '');
  if (!s) return fallback;
  if (!/^[a-z0-9][a-z0-9._/-]*$/i.test(s) || s.includes('..')) throw new Error(`“${s.slice(0, 60)}” isn’t a Higgsfield model address. Copy it from the model’s page in Higgsfield’s docs (for example kling-video/v3.0/pro/text-to-video).`);
  return s;
}

function bodyOf(kind, p, model, imageUrl) {
  const prompt = String(p.prompt || '').trim();
  if (kind === 'image') {
    const known = model === IMAGE_MODEL || /^higgsfield-ai\/soul\//.test(model);
    return {
      prompt,
      aspect_ratio: known ? (SOUL_ASPECTS.includes(p.aspect) ? p.aspect : '9:16') : p.aspect || '9:16',
      ...(known ? { resolution: p.resolution === '1080p' ? '1080p' : '720p' } : {}),
      ...(p.seed ? { seed: Math.max(1, Math.min(1000000, Math.round(p.seed))) } : {})
    };
  }
  const duration = Math.max(3, Math.min(15, Math.round(Number(p.seconds) || 5)));
  if (/^kling-video\//.test(model)) {
    return {
      prompt: prompt.slice(0, 2500),
      duration,
      ...(imageUrl ? { image_url: imageUrl } : { aspect_ratio: KLING_ASPECTS.includes(p.aspect) ? p.aspect : '16:9' }),
      sound: p.audio ? 'on' : 'off'
    };
  }
  // (Another model the person named: the fields most of Higgsfield's video models share.)
  return { prompt, duration, aspect_ratio: p.aspect || '16:9', ...(imageUrl ? { image_url: imageUrl } : {}) };
}

module.exports = {
  id: 'higgsfield',
  title: 'Higgsfield',
  base: 'https://api.higgsfield.ai',
  hosts: ['api.higgsfield.ai'],
  // (Audit 2026-12-11 H1: an idempotency key, the same one when Kea retries a send it was cut off in the middle of.
  // Docs checked 2026-12-10: https://docs.higgsfield.ai/docs/concepts/idempotency.md, the Idempotency-Key header.)
  idempotent: true,
  kinds: ['image', 'video'],
  minPollMs: 3000,
  sign(req, secret) {
    return { ...req, headers: { ...req.headers, authorization: `Key ${secret}` } };
  },
  async start(kind, p, h) {
    let model = modelPath(p.model, kind === 'image' ? IMAGE_MODEL : VIDEO_MODEL);
    let imageUrl = '';
    if (kind === 'video' && (p.firstFrame || p.firstFrameUrl)) {
      model = IMAGE_TO_VIDEO[model] || model;
      if (p.firstFrameUrl && /^https:\/\//.test(p.firstFrameUrl)) imageUrl = p.firstFrameUrl;
      else {
        const f = h.readInput(p.firstFrame);
        if (!/^image\//.test(f.type || '')) throw new Error('Higgsfield starts a clip from a picture: link a step that gives an image.');
        const up = (await h.call('POST', '/files/generate-upload-url', { json: { content_type: f.type } })).json || {};
        if (!up.upload_url || !up.public_url) throw new Error('Higgsfield didn’t give Kea an address to upload the picture to.');
        await h.put(up.upload_url, f.buf, up.upload_headers && typeof up.upload_headers === 'object' ? up.upload_headers : { 'Content-Type': f.type });
        imageUrl = up.public_url;
      }
    } else if (kind === 'video' && /image-to-video/.test(model)) throw new Error('That Higgsfield model animates a picture: turn on “Start from the picture that comes in” and link a step that gives an image.');
    const body = bodyOf(kind, p, model, imageUrl);
    if (!body.prompt) throw new Error('Describe what Higgsfield should make.');
    // Higgsfield prices each job itself: ask first (nothing is made), and stop when it's over what this step may spend.
    const est = (await h.call('POST', `/estimate/${model}`, { json: body })).json || {};
    const cost = Number(est.usd);
    if (!Number.isFinite(cost)) throw new Error('Higgsfield didn’t say what this would cost, so Kea didn’t start it.');
    if (typeof p.capLeft === 'number' && cost > p.capLeft + 1e-9) throw new Error(`Higgsfield would charge $${cost.toFixed(2)} for this, more than this step may still spend ($${Math.max(0, p.capLeft).toFixed(2)}). Raise Advanced → Spending limit to make it.`);
    const r = (await h.call('POST', `/${model}`, { json: body, headers: { 'idempotency-key': h.idempotencyKey || crypto.randomUUID() } })).json || {};
    if (!r.request_id) throw new Error('Higgsfield didn’t give a request id.');
    return { done: false, state: { id: String(r.request_id) }, cost };
  },
  async poll(s, h) {
    const r = (await h.call('GET', `/requests/${encodeURIComponent(s.id)}/status`)).json || {};
    if (r.status === 'nsfw') throw Object.assign(new Error('Higgsfield refused this as unsafe content (nsfw). It isn’t charged. Change the description and try again.'), { jobFailed: true });
    if (r.status === 'failed') throw Object.assign(new Error(`Higgsfield: the job failed${r.error ? `: ${String(r.error).slice(0, 200)}` : ''}. It isn’t charged.`), { jobFailed: true });
    if (r.status === 'canceled') throw Object.assign(new Error('Higgsfield: the job was canceled.'), { jobFailed: true });
    if (r.status !== 'completed') return { done: false };
    const urls = [...(Array.isArray(r.images) ? r.images : []), ...(r.video ? [r.video] : [])].map((o) => o && o.url).filter((u) => typeof u === 'string');
    if (!urls.length) throw Object.assign(new Error('Higgsfield finished but sent back nothing.'), { jobFailed: true });
    return { done: true, outputs: urls.map((url) => ({ url })), meta: { expiresAt: r.expires_at || null } };
  }
};
module.exports._test = { modelPath, bodyOf };
