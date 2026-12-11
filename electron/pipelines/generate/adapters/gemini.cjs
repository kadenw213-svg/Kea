// Google Gemini: pictures ("Nano Banana", through generateContent; the picture comes back inline as base64), and since
// Kea 0.148 voice-over (Gemini 3.8 Flash TTS) and music (Lyria 3.5) through the Interactions API, the way Google's
// current guides show them.
// Pictures checked 2026-12-04 against https://aistudio.google.com/api-reference/generate-content and
// https://aistudio.google.com/docs/image-generation, and 2026-12-09 against https://aistudio.google.com/docs/models/gemini-nano-banana-3
// (it takes generateContent too; 8K only through Interactions, so Kea offers 1K–4K). Imagen and the "-preview" image
// models are shut down in the Gemini API.
// Voice and music checked 2026-12-09 against https://aistudio.google.com/docs/speech-generation,
// https://aistudio.google.com/docs/music-generation and https://aistudio.google.com/docs/deprecations:
//   POST /v1beta/interactions { model, input, response_format, generation_config } → steps[] with type "model_output",
//   whose content item of type "audio" has base64 data. Voice: one text item (a style annotation), or for two speakers
//   one item per turn with a speaker annotation and speech_config.speakers; WAV at 24 kHz. Music: the description is
//   the whole input (no lyric, length or instrumental fields); the Api-Revision header the guide sends.
// Key: the x-goog-api-key header.
'use strict';
const API_REVISION = '2026-05-20';
const VOICES = ['Zephyr', 'Puck', 'Charon', 'Kore', 'Fenrir', 'Leda', 'Orus', 'Aoede', 'Callirrhoe', 'Autonoe', 'Enceladus', 'Iapetus', 'Umbriel', 'Algieba', 'Despina', 'Erinome', 'Algenib', 'Rasalgethi', 'Laomedeia', 'Achernar', 'Alnilam', 'Schedar', 'Gacrux', 'Pulcherrima', 'Achird', 'Zubenelgenubi', 'Vindemiatrix', 'Sadachbia', 'Sadaltager', 'Sulafat'];
const voiceOf = (v) => VOICES.find((x) => x.toLowerCase() === String(v || '').trim().toLowerCase()) || 'Kore';

/** The audio (base64) in an Interactions answer, or null. */
function audioOf(r) {
  for (const s of r.steps || []) {
    if (s?.type !== 'model_output') continue;
    for (const c of Array.isArray(s.content) ? s.content : []) if (c?.type === 'audio' && c.data) return c.data;
  }
  return r.output_audio?.data || null;
}

module.exports = {
  id: 'gemini',
  title: 'Google Gemini',
  base: 'https://generativelanguage.googleapis.com',
  hosts: ['generativelanguage.googleapis.com'],
  kinds: ['image', 'voice', 'music'],
  sign(req, secret) {
    return { ...req, headers: { ...req.headers, 'x-goog-api-key': secret }, secretHeader: 'x-goog-api-key' };
  },
  async start(kind, p, h) {
    if (kind === 'voice' || kind === 'music') {
      const model = p.model || (kind === 'voice' ? 'gemini-3.8-flash-tts' : 'lyria-3.5');
      if (!/^[\w.-]+$/.test(model)) throw new Error(`“${model}” isn’t a Gemini model id.`);
      let body;
      if (kind === 'voice') {
        const style = String(p.instructions || '').trim();
        const lines = Array.isArray(p.dialogue) ? p.dialogue.filter((l) => l && String(l.text || '').trim()) : null;
        if (lines && lines.length) {
          const names = [...new Set(lines.map((l) => String(l.speaker)))];
          if (names.length > 2) throw new Error('Gemini’s voices take at most 2 speakers in one dialogue. Use ElevenLabs for more.');
          body = {
            model,
            input: [{ type: 'user_input', content: lines.map((l) => ({ type: 'text', text: String(l.text), annotations: [{ type: 'speech_metadata', speaker: String(l.speaker), ...(style ? { style } : {}) }] })) }],
            response_format: { type: 'audio', mime_type: 'audio/wav', sample_rate: 24000 },
            generation_config: { speech_config: { speakers: names.map((n) => ({ speaker: n, voice: voiceOf(lines.find((l) => String(l.speaker) === n).voice) })) } }
          };
        } else {
          body = {
            model,
            input: [{ type: 'user_input', content: [{ type: 'text', text: String(p.text || ''), ...(style ? { annotations: [{ type: 'speech_metadata', style }] } : {}) }] }],
            response_format: { type: 'audio', mime_type: 'audio/wav', sample_rate: 24000 },
            generation_config: { speech_config: [{ voice: voiceOf(p.voice) }] }
          };
        }
      } else {
        // (Lyria takes no length or instrumental field: both are asked for in words.)
        const extra = [p.instrumental ? 'Instrumental only, no vocals.' : '', model === 'lyria-3.5' && Number(p.seconds) > 0 ? `About ${Math.round(Number(p.seconds))} seconds long.` : ''].filter(Boolean).join(' ');
        body = { model, input: `${String(p.prompt || '').trim()}${extra ? `\n${extra}` : ''}` };
      }
      const r = (await h.call('POST', '/v1beta/interactions', { json: body, headers: { 'api-revision': API_REVISION }, timeoutMs: 600000 })).json || {};
      const data = audioOf(r);
      if (!data) throw Object.assign(new Error(`Gemini sent back no sound${r.error?.message ? `: ${r.error.message}` : '.'}`), { jobFailed: true });
      // (Voice comes back as WAV; older answers were raw 24 kHz PCM, which becomes WAV.)
      return { done: true, outputs: [{ buf: Buffer.from(data, 'base64'), pcm: 24000 }] };
    }
    // (Audit 2026-12-11 M7: the default is Google's documented id; gemini-nano-banana-3 isn't verified yet.)
    const model = p.model || 'gemini-3.1-flash-image';
    if (!/^[\w.-]+$/.test(model)) throw new Error(`“${model}” isn’t a Gemini model id.`);
    const parts = [{ text: String(p.prompt || '') }];
    // (Kea 0.149, Direct a video: several references, a character sheet per person and the product; Nano Banana takes
    // up to 14 pictures in one request.)
    for (const ref of [...(p.reference ? [p.reference] : []), ...(Array.isArray(p.references) ? p.references : [])].slice(0, 14)) {
      const f = h.readInput(ref);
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
module.exports.VOICES = VOICES;
