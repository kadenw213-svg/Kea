// OpenAI: voice-over (POST /v1/audio/speech, the audio file comes back) and images (POST /v1/images/generations, the
// picture comes back as base64). Checked 2026-12-04 against
// https://developers.openai.com/api/reference/resources/audio/subresources/speech/methods/create and
// https://developers.openai.com/api/reference/resources/images/methods/generate. gpt-image-1 and 1.5 are shut down;
// tts-1, tts-1-hd and gpt-4o-mini-tts shut down 2027-01-06. Key: Authorization: Bearer.
'use strict';
const SIZES = { '1:1': '1024x1024', '16:9': '1536x1024', '9:16': '1024x1536' };

module.exports = {
  id: 'openai',
  title: 'OpenAI',
  base: 'https://api.openai.com',
  hosts: ['api.openai.com'],
  kinds: ['voice', 'image'],
  sign(req, secret) {
    return { ...req, headers: { ...req.headers, authorization: `Bearer ${secret}` } };
  },
  async start(kind, p, h) {
    if (kind === 'voice') {
      const model = p.model || 'gpt-4o-mini-tts';
      const body = { model, input: String(p.text || ''), voice: p.voice || 'marin', response_format: p.format === 'mp3' ? 'mp3' : 'wav', speed: Math.max(0.25, Math.min(4, Number(p.speed) || 1)) };
      if (p.instructions && !/^tts-1/.test(model)) body.instructions = String(p.instructions).slice(0, 4096);
      const res = await h.call('POST', '/v1/audio/speech', { json: body, accept: 'audio/*', timeoutMs: 180000 });
      return { done: true, outputs: [{ buf: res.body }] };
    }
    const body = { model: p.model || 'gpt-image-2', prompt: String(p.prompt || ''), n: 1, size: SIZES[p.aspect] || 'auto', quality: p.quality || 'medium', output_format: 'png' };
    if (p.transparent) body.background = 'transparent';
    const res = await h.call('POST', '/v1/images/generations', { json: body, timeoutMs: 300000 });
    const data = res.json?.data || [];
    if (!data.length || !data[0].b64_json) throw new Error('OpenAI sent back no picture.');
    return { done: true, outputs: data.map((d) => ({ buf: Buffer.from(d.b64_json, 'base64') })), meta: { usage: res.json.usage || null } };
  },
  async poll() {
    return { done: true, outputs: [] };
  }
};
