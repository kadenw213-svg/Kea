// ElevenLabs: voice-over (one voice, or a dialogue of several), music, sound effects, transcription (Scribe) and
// instant voice cloning. Everything answers at once (no job to poll).
// Checked 2026-12-04 against https://elevenlabs.io/docs/api-reference/text-to-speech/convert,
// https://elevenlabs.io/docs/api-reference/music/compose and
// https://elevenlabs.io/docs/api-reference/text-to-sound-effects/convert; and 2026-12-09 (Kea 0.148) against
// https://elevenlabs.io/docs/overview/models (eleven_v4, eleven_v4_turbo, scribe_v3),
// https://elevenlabs.io/docs/api-reference/text-to-dialogue/convert (POST /v1/text-to-dialogue: inputs[{ text,
// voice_id }], at most 10 voices, keep it under 2,000 characters), https://elevenlabs.io/docs/api-reference/voices/ivc/create
// (POST /v1/voices/add, multipart name + files → { voice_id, requires_verification }) and
// https://elevenlabs.io/docs/api-reference/speech-to-text/convert (POST /v1/speech-to-text, multipart model_id + file,
// diarize, timestamps_granularity → { text, words[{ text, type, start, end, speaker_id }] }). Key: the xi-api-key header.
// Music and sound effects always send model_id: left out, ElevenLabs still picks music_v1 (removed 2027-01-31) and
// eleven_text_to_sound_v2 (removed 2027-03-01).
'use strict';
const fmt = (f) => (f === 'mp3' ? 'mp3_44100_128' : 'wav_24000'); // (44.1 kHz WAV needs ElevenLabs' Pro plan.)
const MUSIC_MODELS = ['music_v2_5', 'music_v2'];
const SFX_MODELS = ['eleven_text_to_sound_v3'];

module.exports = {
  id: 'elevenlabs',
  title: 'ElevenLabs',
  base: 'https://api.elevenlabs.io',
  hosts: ['api.elevenlabs.io'],
  kinds: ['voice', 'music', 'sfx', 'transcribe', 'clone'],
  sign(req, secret) {
    return { ...req, headers: { ...req.headers, 'xi-api-key': secret }, secretHeader: 'xi-api-key' };
  },
  async start(kind, p, h) {
    const accept = 'audio/*';
    let res;
    if (kind === 'voice' && Array.isArray(p.dialogue)) {
      const inputs = p.dialogue.map((l) => ({ text: String(l.text || ''), voice_id: String(l.voice || '').trim() })).filter((l) => l.text && l.voice_id);
      if (!inputs.length) throw new Error('The dialogue has no lines with a voice. Write it as “Name: what they say”, one line each, and give each name a voice id.');
      if (new Set(inputs.map((l) => l.voice_id)).size > 10) throw new Error('ElevenLabs takes at most 10 different voices in one dialogue.');
      const body = { inputs, model_id: p.model === 'eleven_v3' ? 'eleven_v3' : 'eleven_v4', settings: { stability: num(p.stability, 0.5) } };
      if (Number.isInteger(p.seed) && p.seed > 0) body.seed = p.seed;
      res = await h.call('POST', '/v1/text-to-dialogue', { query: { output_format: fmt(p.format) }, json: body, accept, timeoutMs: 300000 });
    } else if (kind === 'voice') {
      const voice = String(p.voice || '').trim() || '6WwXjDDEMyNmFG95zycZ';
      const body = { text: String(p.text || ''), model_id: p.model || 'eleven_multilingual_v2', voice_settings: { stability: num(p.stability, 0.5), similarity_boost: num(p.similarity, 0.75), speed: num(p.speed, 1), ...(p.styleExaggeration !== undefined ? { style: num(p.styleExaggeration, 0) } : {}) } };
      if (Number.isInteger(p.seed) && p.seed > 0) body.seed = p.seed;
      res = await h.call('POST', `/v1/text-to-speech/${encodeURIComponent(voice)}`, { query: { output_format: fmt(p.format) }, json: body, accept, timeoutMs: 180000 });
    } else if (kind === 'music') {
      // (Always a current model, even when the setting is empty or an old one: see the note at the top.)
      const body = { prompt: String(p.prompt || ''), model_id: MUSIC_MODELS.includes(p.model) ? p.model : 'music_v2_5', force_instrumental: !!p.instrumental };
      if (p.seconds) body.music_length_ms = Math.round(Math.max(3, Math.min(600, Number(p.seconds))) * 1000);
      res = await h.call('POST', '/v1/music', { query: { output_format: 'mp3_44100_128' }, json: body, accept, timeoutMs: 600000 });
    } else if (kind === 'sfx') {
      const body = { text: String(p.prompt || ''), model_id: SFX_MODELS.includes(p.model) ? p.model : 'eleven_text_to_sound_v3', loop: !!p.loop, prompt_influence: num(p.influence, 0.3) };
      if (p.seconds) body.duration_seconds = Math.max(0.5, Math.min(30, Number(p.seconds)));
      res = await h.call('POST', '/v1/sound-generation', { query: { output_format: 'mp3_44100_128' }, json: body, accept, timeoutMs: 180000 });
    } else if (kind === 'transcribe') {
      if (!p.audio) throw new Error('Link a step that gives a sound or video file to transcribe.');
      const f = h.readInput(p.audio);
      const form = { model_id: p.model || 'scribe_v3', file: { buf: f.buf, filename: f.name, type: f.type }, timestamps_granularity: 'word', diarize: p.speakers === false ? 'false' : 'true', tag_audio_events: p.events ? 'true' : 'false', language_code: String(p.language || '').trim() || undefined };
      if (Number(p.numSpeakers) > 0) form.num_speakers = String(Math.min(32, Math.round(Number(p.numSpeakers))));
      const r = (await h.call('POST', '/v1/speech-to-text', { form, timeoutMs: 900000 })).json || {};
      if (typeof r.text !== 'string') throw Object.assign(new Error('ElevenLabs finished but sent back no transcript.'), { jobFailed: true });
      const words = (Array.isArray(r.words) ? r.words : []).filter((w) => w && w.type !== 'spacing').map((w) => ({ text: w.text, start: w.start, end: w.end, ...(w.speaker_id ? { speaker: w.speaker_id } : {}), ...(w.type === 'audio_event' ? { event: true } : {}) }));
      const out = p.format === 'srt' ? { text: srtOf(words), ext: 'srt' } : p.format === 'txt' ? { text: r.text, ext: 'txt' } : { text: JSON.stringify({ text: r.text, language: r.language_code || null, seconds: r.audio_duration_secs ?? null, words }, null, 1), ext: 'json' };
      return { done: true, outputs: [out], meta: { text: r.text, language: r.language_code || null, seconds: r.audio_duration_secs ?? null, words: words.length, speakers: [...new Set(words.map((w) => w.speaker).filter(Boolean))].length } };
    } else if (kind === 'clone') {
      if (!p.audio) throw new Error('Link a step (or Input) that gives the voice sample: a sound file of the speaker, at least 10 seconds.');
      if (p.consent !== true) throw new Error('Confirm that you have the speaker’s consent to clone their voice.');
      const f = h.readInput(p.audio);
      if (!/^audio\//.test(f.type || '')) throw new Error('The voice sample has to be a sound file (WAV, MP3, M4A, OGG or FLAC).');
      const form = { name: String(p.name || 'Kea voice').slice(0, 100), files: { buf: f.buf, filename: f.name, type: f.type }, description: String(p.description || '').slice(0, 500) || undefined, remove_background_noise: p.denoise ? 'true' : undefined };
      const r = (await h.call('POST', '/v1/voices/add', { form, timeoutMs: 300000 })).json || {};
      if (!r.voice_id) throw new Error('ElevenLabs didn’t give a voice id.');
      return { done: true, outputs: [], meta: { voice_id: r.voice_id, name: form.name, requires_verification: !!r.requires_verification } };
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
/** Captions from timed words: a new caption at a speaker change, a pause, or about 7 words. */
function srtOf(words) {
  const t = (s) => {
    const ms = Math.max(0, Math.round(Number(s || 0) * 1000));
    const p = (n, w = 2) => String(n).padStart(w, '0');
    return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
  };
  const cues = [];
  let cur = null;
  for (const w of words.filter((x) => !x.event)) {
    if (!cur || cur.words.length >= 7 || w.speaker !== cur.speaker || Number(w.start) - cur.end > 0.8) cues.push((cur = { start: Number(w.start) || 0, end: Number(w.end) || 0, speaker: w.speaker, words: [] }));
    cur.words.push(String(w.text).trim());
    cur.end = Number(w.end) || cur.end;
  }
  return cues.map((c, i) => `${i + 1}\n${t(c.start)} --> ${t(c.end)}\n${c.words.join(' ')}\n`).join('\n');
}
module.exports._test = { srtOf };
