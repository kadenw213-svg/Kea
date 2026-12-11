// OpenAI: voice-over (POST /v1/audio/speech, the audio file comes back) and images (POST /v1/images/generations, the
// picture comes back as base64). Checked 2026-12-04 against
// https://developers.openai.com/api/reference/resources/audio/subresources/speech/methods/create and
// https://developers.openai.com/api/reference/resources/images/methods/generate. gpt-image-1 and 1.5 are shut down;
// tts-1, tts-1-hd and gpt-4o-mini-tts shut down 2027-01-06. Key: Authorization: Bearer.
'use strict';
const SIZES = { '1:1': '1024x1024', '16:9': '1536x1024', '9:16': '1024x1536' };
// OpenAI shuts down gpt-4o-mini-tts, tts-1 and tts-1-hd on 2027-01-06 (https://developers.openai.com/api/docs/guides/text-to-speech,
// re-checked 2026-12-09); its replacement works only through the Realtime API, so Kea moves voice to Gemini instead.
const VOICE_ENDS = Date.UTC(2027, 0, 6);
const VOICE_ENDED = 'OpenAI turned off its voice models on 6 January 2027. Change this step’s Provider to Google Gemini (it uses your Google Gemini key) or ElevenLabs.';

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
      // (Kea 0.148: after the shutdown, a plain answer instead of OpenAI's 404. genSpecs says the same before sending.)
      if (Date.now() >= VOICE_ENDS) throw Object.assign(new Error(VOICE_ENDED), { jobFailed: true });
      const model = p.model || 'gpt-4o-mini-tts';
      const body = { model, input: String(p.text || ''), voice: p.voice || 'marin', response_format: p.format === 'mp3' ? 'mp3' : 'wav', speed: Math.max(0.25, Math.min(4, Number(p.speed) || 1)) };
      if (p.instructions && !/^tts-1/.test(model)) body.instructions = String(p.instructions).slice(0, 4096);
      const res = await h.call('POST', '/v1/audio/speech', { json: body, accept: 'audio/*', timeoutMs: 180000 });
      return { done: true, outputs: [{ buf: res.body }] };
    }
    // (Kea 0.148: gpt-image-2 shuts down 2027-02-10, so 2.6 Sunburst is the default. 1024x1536 and 1536x1024 are
    // recommended sizes for 2.5/2.6 too: https://developers.openai.com/api/docs/guides/image-generation, 2026-12-09.)
    const body = { model: p.model || (Date.now() < Date.parse('2027-02-10T00:00:00Z') ? 'gpt-image-2' : 'gpt-image-2.6-sunburst'), prompt: String(p.prompt || ''), n: 1, size: SIZES[p.aspect] || 'auto', quality: ['low', 'medium', 'high'].includes(p.quality) ? p.quality : 'medium', output_format: 'png' };
    if (p.transparent) body.background = 'transparent';
    // (Kea 0.149, Direct a video: reference pictures (a character sheet, the product) go to the edits endpoint as
    // image[] parts, up to 16 (https://developers.openai.com/api/reference/resources/images/methods/edit).)
    const refs = (Array.isArray(p.references) ? p.references : []).slice(0, 16);
    const res = refs.length
      ? await h.call('POST', '/v1/images/edits', { form: { ...Object.fromEntries(Object.entries(body).map(([k, v]) => [k, String(v)])), 'image[]': refs.map((r) => { const f = h.readInput(r); return { buf: f.buf, filename: f.name, type: f.type }; }) }, timeoutMs: 300000 })
      : await h.call('POST', '/v1/images/generations', { json: body, timeoutMs: 300000 });
    const data = res.json?.data || [];
    if (!data.length || !data[0].b64_json) throw new Error('OpenAI sent back no picture.');
    // What it really cost, from the tokens OpenAI reports: $30 per 1M image tokens out, $5 per 1M text tokens in
    // (https://developers.openai.com/api/docs/pricing, 2026-12-09; the same for gpt-image-2, 2.5 and 2.6).
    const u = res.json.usage || null;
    const cost = u && Number.isFinite(Number(u.output_tokens)) ? Math.round((Number(u.output_tokens) * 30 + Number(u.input_tokens || 0) * 5) / 1e6 * 10000) / 10000 : undefined;
    return { done: true, outputs: data.map((d) => ({ buf: Buffer.from(d.b64_json, 'base64') })), meta: { usage: u }, ...(cost !== undefined ? { cost } : {}) };
  },
  async poll() {
    return { done: true, outputs: [] };
  }
};
