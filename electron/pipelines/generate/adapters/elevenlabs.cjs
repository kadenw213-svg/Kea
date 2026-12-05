// ElevenLabs: voice-over, music and sound effects. All three answer with the audio file itself (no job to poll).
// Checked 2026-12-04 against https://elevenlabs.io/docs/api-reference/text-to-speech/convert,
// https://elevenlabs.io/docs/api-reference/music/compose and
// https://elevenlabs.io/docs/api-reference/text-to-sound-effects/convert. Key: the xi-api-key header.
'use strict';
const fmt = (f) => (f === 'mp3' ? 'mp3_44100_128' : 'wav_24000'); // (44.1 kHz WAV needs ElevenLabs' Pro plan.)

module.exports = {
  id: 'elevenlabs',
  title: 'ElevenLabs',
  base: 'https://api.elevenlabs.io',
  hosts: ['api.elevenlabs.io'],
  kinds: ['voice', 'music', 'sfx'],
  sign(req, secret) {
    return { ...req, headers: { ...req.headers, 'xi-api-key': secret }, secretHeader: 'xi-api-key' };
  },
  async start(kind, p, h) {
    const accept = 'audio/*';
    let res;
    if (kind === 'voice') {
      const voice = String(p.voice || '').trim() || '6WwXjDDEMyNmFG95zycZ';
      const body = { text: String(p.text || ''), model_id: p.model || 'eleven_multilingual_v2', voice_settings: { stability: num(p.stability, 0.5), similarity_boost: num(p.similarity, 0.75), speed: num(p.speed, 1) } };
      if (Number.isInteger(p.seed) && p.seed > 0) body.seed = p.seed;
      res = await h.call('POST', `/v1/text-to-speech/${encodeURIComponent(voice)}`, { query: { output_format: fmt(p.format) }, json: body, accept, timeoutMs: 180000 });
    } else if (kind === 'music') {
      const body = { prompt: String(p.prompt || ''), model_id: p.model || 'music_v2_5', force_instrumental: !!p.instrumental };
      if (p.seconds) body.music_length_ms = Math.round(Math.max(3, Math.min(600, Number(p.seconds))) * 1000);
      res = await h.call('POST', '/v1/music', { query: { output_format: 'mp3_44100_128' }, json: body, accept, timeoutMs: 600000 });
    } else {
      const body = { text: String(p.prompt || ''), model_id: p.model || 'eleven_text_to_sound_v3', loop: !!p.loop, prompt_influence: num(p.influence, 0.3) };
      if (p.seconds) body.duration_seconds = Math.max(0.5, Math.min(30, Number(p.seconds)));
      res = await h.call('POST', '/v1/sound-generation', { query: { output_format: 'mp3_44100_128' }, json: body, accept, timeoutMs: 180000 });
    }
    return { done: true, outputs: [{ buf: res.body }] };
  },
  async poll() {
    return { done: true, outputs: [] };
  }
};
function num(v, d) {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
}
