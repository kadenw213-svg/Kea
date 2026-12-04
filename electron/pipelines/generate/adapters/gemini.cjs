// Google's Gemini image models ("Nano Banana") through generateContent; the picture comes back inline as base64.
// Checked 2026-12-04 against https://aistudio.google.com/api-reference/generate-content and
// https://aistudio.google.com/docs/image-generation. Imagen and the "-preview" image models are shut down in the
// Gemini API. Key: the x-goog-api-key header.
'use strict';

module.exports = {
  id: 'gemini',
  title: 'Google Gemini',
  base: 'https://generativelanguage.googleapis.com',
  hosts: ['generativelanguage.googleapis.com'],
  kinds: ['image'],
  sign(req, secret) {
    return { ...req, headers: { ...req.headers, 'x-goog-api-key': secret }, secretHeader: 'x-goog-api-key' };
  },
  async start(_kind, p, h) {
    const model = p.model || 'gemini-3.1-flash-image';
    if (!/^[\w.-]+$/.test(model)) throw new Error(`“${model}” isn’t a Gemini model id.`);
    const parts = [{ text: String(p.prompt || '') }];
    if (p.reference) {
      const f = h.readInput(p.reference);
      parts.push({ inlineData: { mimeType: f.type, data: f.buf.toString('base64') } });
    }
    const body = { contents: [{ parts }], generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: p.aspect || '1:1', imageSize: p.size || '1K' } } };
    const r = (await h.call('POST', `/v1beta/models/${model}:generateContent`, { json: body, timeoutMs: 300000 })).json || {};
    const out = [];
    for (const c of r.candidates || []) for (const part of c?.content?.parts || []) if (part?.inlineData?.data) out.push({ buf: Buffer.from(part.inlineData.data, 'base64') });
    if (!out.length) throw Object.assign(new Error(`Gemini sent back no picture${r.candidates?.[0]?.finishReason ? ` (${r.candidates[0].finishReason})` : r.promptFeedback?.blockReason ? ` (blocked: ${r.promptFeedback.blockReason})` : ''}.`), { jobFailed: true });
    return { done: true, outputs: out.slice(0, 1) };
  },
  async poll() {
    return { done: true, outputs: [] };
  }
};
