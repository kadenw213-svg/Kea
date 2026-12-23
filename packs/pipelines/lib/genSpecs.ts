// Pipelines, phase 7 (Kea 0.136): the Generate steps' declarations and the pure parts of what they do, so tests load
// them directly. The steps:
// - Voice-over (ElevenLabs, OpenAI), Music and Sound effect (ElevenLabs), Image (OpenAI, Stability AI, FLUX on fal.ai or
//   Replicate, Google Gemini), Video clip (Runway, Kling, Luma) and Talking avatar (HeyGen, Hedra): each calls the
//   person's own account with their own key (a Connection, by name), never Kea's AI credits;
// - Assemble video (no AI): voice, clips, pictures, music and sound effects into a video project.
// Each Generate step shows its estimate before a run and has a spending limit per run (core/connect/genPrices.ts). Its files are
// items ({ json: { kind, role, provider, cost… }, files: [path] }), so they flow into Save, an AI step or video steps.
// What they do at run time is in nodes/generate.ts (window side) and electron/pipelines/generate/ (the providers).
// Not built (research 2026-12-04, Appendix B): Suno and Udio (no usable API), Sora 2 (shut down), Veo and Imagen in the
// Gemini API (shut down).
import type { FieldSpec, Flow, FlowNode, Item, NodeSpec } from './types';
import { CATEGORIES, defaultConfig, registerSpec } from './specs';
import { TEMPLATES } from './format';
import { money, priceJob, type JobPrice } from '../../../src/core/packs/api/genPrices';
import { KOKORO_VOICES, localModel, localOptions, sizeText } from './localModels';
// (The other "On this PC" steps register with the Generate ones, wherever those are loaded.)
import './localSpecs';
import { STYLE_FIELDS, STYLE_OPTIONS, styleOverrides } from './styleFields';
import { styleById, isFreeStyle } from '../../../src/core/packs/api/videoStylePresets';
import { craftMusicPrompt, craftVisualPrompt, naturalVoice } from '../../../src/core/packs/api/videoCraft';
import { musicShape } from '../../../src/core/packs/api/videoGuardrails';
import { customServiceOf } from './genCustom';

if (!CATEGORIES.some((c) => c.id === 'generate')) CATEGORIES.push({ id: 'generate', label: 'Generate', color: '#f28b82' });

const IN = [{ id: 'in', label: 'In' }];
const OUT = [{ id: 'out', label: 'Out' }];
const clip = (s: any, n = 60) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

// ---------- Providers ----------
export interface ProviderInfo {
  id: string;
  title: string;
  /** The host its key is for (shown in the Connection help). */
  host: string;
  kinds: GenKind[];
}
export type GenKind = 'voice' | 'music' | 'sfx' | 'image' | 'video' | 'avatar' | 'lipsync' | 'upscale' | 'interpolate' | 'cutout' | 'foley' | 'vedit' | 'perform' | 'transcribe' | 'clone';
export const PROVIDERS: ProviderInfo[] = [
  // A model on this PC (Kea 0.137, localModels.ts): free and private, never the default (a weaker model doesn't replace
  // a stronger default without a blind test). Music and pictures have none yet: research/2026-12-05-local-models.md.
  { id: 'local', title: 'On this PC (free)', host: '', kinds: ['voice'] },
  { id: 'elevenlabs', title: 'ElevenLabs', host: 'api.elevenlabs.io', kinds: ['voice', 'music', 'sfx', 'transcribe', 'clone'] },
  // (Kea 0.148: Gemini voice replaces OpenAI's, which shuts down 2027-01-06; Lyria music.)
  { id: 'gemini', title: 'Google Gemini', host: 'generativelanguage.googleapis.com', kinds: ['voice', 'music', 'image'] },
  { id: 'openai', title: 'OpenAI', host: 'api.openai.com', kinds: ['voice', 'image'] },
  { id: 'stability', title: 'Stability AI', host: 'api.stability.ai', kinds: ['image'] },
  // (Kea 0.148: fal.ai and Replicate do more than FLUX now.)
  { id: 'fal', title: 'fal.ai', host: 'queue.fal.run, rest.fal.ai', kinds: ['image', 'upscale', 'interpolate', 'cutout', 'foley', 'lipsync'] },
  { id: 'replicate', title: 'Replicate', host: 'api.replicate.com, *.replicate.delivery', kinds: ['image'] },
  { id: 'ideogram', title: 'Ideogram', host: 'api.ideogram.ai', kinds: ['image'] },
  { id: 'recraft', title: 'Recraft', host: 'external.api.recraft.ai', kinds: ['image', 'cutout'] },
  { id: 'runway', title: 'Runway', host: 'api.dev.runwayml.com', kinds: ['video', 'vedit', 'perform', 'upscale', 'interpolate'] },
  { id: 'kling', title: 'Kling', host: 'api-singapore.klingai.com', kinds: ['video'] },
  { id: 'luma', title: 'Luma', host: 'agents.lumalabs.ai', kinds: ['video'] },
  { id: 'heygen', title: 'HeyGen', host: 'api.heygen.com', kinds: ['avatar'] },
  { id: 'hedra', title: 'Hedra', host: 'api.hedra.com', kinds: ['avatar'] },
  // (Kea 0.143: many models behind one key; each job is priced by Higgsfield's own estimate, like Hedra.)
  { id: 'higgsfield', title: 'Higgsfield', host: 'api.higgsfield.ai', kinds: ['image', 'video'] },
  { id: 'sync', title: 'sync.so', host: 'api.sync.so', kinds: ['lipsync'] },
  // (Kea 0.152: any picture, video, voice, music or sound API the person set up themselves: genCustom.ts.)
  { id: 'custom', title: 'Your own service', host: '', kinds: ['image', 'video', 'voice', 'music', 'sfx'] }
];
export const providerOf = (id: string) => PROVIDERS.find((p) => p.id === id);
/** The Connection a step uses: its own setting, else "<Provider> key". */
export const connectionOf = (c: Record<string, any>) => String(c.connection || '').trim() || (c.provider === 'custom' ? customServiceOf(c.service)?.connection || '' : '') || `${(providerOf(c.provider)?.title || c.provider || '').replace(/ \(.*\)$/, '')} key`;

/**
 * OpenAI's voice models (gpt-4o-mini-tts, tts-1, tts-1-hd) shut down on 2027-01-06; OpenAI's replacement works only
 * through its Realtime API. Until then the option works and says when it ends; after it, it isn't offered for new steps
 * and a step that still has it stops with a plain message naming Gemini (it isn't switched by itself: Gemini needs its
 * own key and has other voices).
 */
export const OPENAI_VOICE_ENDS = '2027-01-06';
export const openaiVoiceEnded = (now = Date.now()) => now >= Date.parse(`${OPENAI_VOICE_ENDS}T00:00:00Z`);
export const OPENAI_VOICE_ENDED_TEXT = 'OpenAI turned off its voice models on 6 January 2027. Change this step’s Provider to Google Gemini (it uses your Google Gemini key) or ElevenLabs.';

// ---------- Models and providers Kea hasn't tried against the real service (audit 2026-12-11 M7) ----------
// These ids, addresses and sign-ins came from research (some from leaderboard names), not from a real call with a key.
// Each is offered with "not yet verified" by it, none is a default (except where every choice is unverified), and when
// one fails in a way that looks like a wrong id, address or sign-in, the error says so plainly. Take an entry out once a
// real call has worked (the owner's keys, GenServicePanel's "Test it" pattern).
export const UNVERIFIED_MODELS: Record<string, string> = { 'gpt-image-2.6-sunburst': 'OpenAI', 'gpt-image-2.6-flare': 'OpenAI', 'gpt-image-2.5-sunburst': 'OpenAI', 'gemini-nano-banana-3': 'Google Gemini', 'gemini-nano-banana-2.1': 'Google Gemini', 'hedra-avatar': 'Hedra' };
export const UNVERIFIED_PROVIDERS: Record<string, string> = { sync: 'how Kea signs in to it (the x-api-key header)', luma: 'its address (agents.lumalabs.ai)' };
export const NOT_VERIFIED = 'not yet verified';
export const modelVerified = (id: string) => !Object.prototype.hasOwnProperty.call(UNVERIFIED_MODELS, String(id || ''));
export const providerVerified = (id: string) => !Object.prototype.hasOwnProperty.call(UNVERIFIED_PROVIDERS, String(id || ''));
/** An option's label with the flag the picker shows. */
export const flagged = (id: string, label: string) => (modelVerified(id) && providerVerified(id) ? label : `${label} · ${NOT_VERIFIED}`);
const vopts = (list: [string, string][]) => list.map(([value, label]) => ({ value, label: flagged(value, label) }));
/**
 * A failed request on an unverified model or provider: the provider's words, then what Kea hasn't checked and what to
 * pick instead. Only for errors that look like a wrong model, address or sign-in; others pass through as they are.
 */
export function unverifiedHint(provider: string, model: string, message: string): string {
  const m = String(message || '');
  if (!/\b(400|401|403|404|422)\b|not ?found|unknown|does ?n[o’']t exist|invalid|unsupported|not supported|unauthori[sz]ed|forbidden|couldn’t reach|could not reach|ENOTFOUND|getaddrinfo/i.test(m)) return m;
  if (model && !modelVerified(model)) return `${m} (Kea hasn’t verified the model “${model}” with ${UNVERIFIED_MODELS[model]} yet: it may have another id. Pick a model without “${NOT_VERIFIED}” under Advanced.)`;
  if (!providerVerified(provider)) return `${m} (Kea hasn’t verified ${UNVERIFIED_PROVIDERS[provider]} for ${providerOf(provider)?.title || provider} yet. Check your key, or use another provider for this step.)`;
  return m;
}

// ---------- Defaults by date, and old saved settings (audit 2026-12-11 M6, M7) ----------
/** OpenAI turns off gpt-image-2 on this day; until then it's the verified default. */
export const OPENAI_IMAGE_2_ENDS = '2027-02-10';
export const openaiImage2Ended = (now = Date.now()) => now >= Date.parse(`${OPENAI_IMAGE_2_ENDS}T00:00:00Z`);
export const openaiImageDefault = (now = Date.now()) => (openaiImage2Ended(now) ? 'gpt-image-2.6-sunburst' : 'gpt-image-2');
/** Nano Banana 2 (3.1 Flash Image): Google's own documented id. */
export const GEMINI_IMAGE_DEFAULT = 'gemini-3.1-flash-image';
export const FAL_IMAGE_DEFAULT = 'fal-ai/flux-3-image';
/**
 * A Generate step's settings as saved, brought up to date before it runs, with a plain line for the run log for each
 * change. Saved pipelines keep every default they were made with, so:
 * - FLUX.2 [dev] on fal.ai (the default before Kea 0.148; Black Forest Labs' non-commercial licence) → FLUX 3, unless
 *   the step says it's only for non-commercial use;
 * - gpt-image-2 after OpenAI turns it off (10 February 2027) → the newer OpenAI model.
 * The saved file isn't changed: the step shows the setting as it is until the person changes it.
 */
export function migrateGenConfig(c: Record<string, any>, now = Date.now()): { config: Record<string, any>; notes: string[] } {
  const notes: string[] = [];
  let config = c;
  if (c.provider === 'fal' && c.falModel === 'fal-ai/flux-2' && c.nonCommercial !== true) {
    config = { ...config, falModel: FAL_IMAGE_DEFAULT };
    notes.push('This step was set to FLUX.2 [dev], which is under a non-commercial licence (it was the default before Kea 0.148), so Kea used FLUX 3 instead. To keep FLUX.2 [dev], turn on Advanced → “Only for non-commercial use”.');
  }
  if (c.provider === 'openai' && c.oaModel === 'gpt-image-2' && openaiImage2Ended(now)) {
    config = { ...config, oaModel: openaiImageDefault(now) };
    notes.push(`OpenAI turned off gpt-image-2 on 10 February 2027, so Kea used ${openaiImageDefault(now)} instead. Choose another under Advanced → OpenAI model.`);
  }
  return { config, notes };
}

const opts = (list: [string, string][]) => list.map(([value, label]) => ({ value, label }));
const providerField = (kind: GenKind, def: string): FieldSpec => ({
  key: 'provider',
  type: 'select',
  label: 'Provider',
  default: def,
  options: PROVIDERS.filter((p) => p.kinds.includes(kind) && !(kind === 'voice' && p.id === 'openai' && openaiVoiceEnded())).map((p) => ({ value: p.id, label: kind === 'voice' && p.id === 'openai' ? 'OpenAI (ends 6 January 2027)' : flagged(p.id, p.title) })),
  help: PROVIDERS.some((p) => p.id === 'local' && p.kinds.includes(kind))
    ? 'Runs on your own account with that provider, with your own key (Kea’s AI credits are never used for this), or “On this PC (free)”: a model that downloads once and runs here, nothing sent anywhere; good, but not as good as the best paid voices.'
    : 'Runs on your own account with that provider, with your own key. Kea’s AI credits are never used for this.'
});
const CONNECTION: FieldSpec = {
  key: 'connection',
  type: 'text',
  label: 'Connection (your key)',
  default: '',
  placeholder: 'Empty: the provider’s key',
  help: 'Leave it empty: the step uses “<Provider> key”, the name Kea gives a key you paste here or in Settings → Connections. Type another name only to use a second key. The key never goes into the pipeline file or to anyone else. Higgsfield gives a key id and a key secret: paste them as one, joined by a colon (id:secret).'
};
const EACH: FieldSpec = { key: 'each', type: 'toggle', label: 'Once for each item that comes in', default: false, help: 'For example, one voice-over for each script. Off: once, with everything that comes in.' };
const ASPECT: FieldSpec = { key: 'aspect', type: 'select', label: 'Shape', default: '9:16', options: opts([['9:16', 'Tall 9:16 (TikTok, Reels, Shorts)'], ['16:9', 'Wide 16:9 (YouTube)'], ['1:1', 'Square 1:1']]) };
const ADVANCED_COMMON = (kind: GenKind): FieldSpec[] => [
  { key: 'maxSpend', type: 'number', label: 'Spending limit for a run ($)', default: ['video', 'avatar', 'lipsync', 'vedit', 'perform', 'upscale'].includes(kind) ? 5 : 2, min: 0, max: 500, advanced: true, help: 'This step stops before sending anything that would take it over this, on your provider account, in one run. 0: no limit.' },
  { key: 'fileName', type: 'text', label: 'File names', default: '', advanced: true, expressions: true, placeholder: 'Default: the step’s name', help: 'Files are numbered when there are several: “Voice-over 2.wav”.' },
  { key: 'folder', type: 'folder', label: 'Folder', default: '', advanced: true, help: 'Empty: a “Generated” folder inside the pipeline’s folder.' },
  { key: 'pollSeconds', type: 'number', label: 'Check for the result every (seconds)', default: ['video', 'avatar', 'lipsync', 'vedit', 'perform', 'upscale', 'interpolate'].includes(kind) ? 10 : 5, min: 1, max: 120, advanced: true },
  { key: 'seed', type: 'number', label: 'Seed', default: 0, min: 0, advanced: true, help: '0: a new random result each time. The same seed with the same settings gives a similar result (when the provider supports it).' }
];
const show = (provider: string | string[]) => ({ key: 'provider', equals: provider });

// ---------- Text helpers (pure) ----------
/** Picture notes in a script: “[B-roll: a close-up of…]” or “[Picture: …]”, in order. */
export function notesIn(text: string): string[] {
  const out: string[] = [];
  for (const m of String(text || '').matchAll(/\[(?:\s*(?:b-?roll|picture|image|visual|shot|scene)\s*:)\s*([^\]]+)\]/gi)) {
    const t = m[1].replace(/\s+/g, ' ').trim();
    if (t) out.push(t);
  }
  return out;
}
/** A script with its [bracketed] notes, headings and stage directions taken out: only what's said. */
export function spokenText(text: string): string {
  return String(text || '')
    .replace(/\[[^\]]*\]/g, ' ')
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(#+|[-*•]|\d+[.)])\s*/, '').replace(/^\s*(hook|line \d+|voice ?over|vo|narrator)\s*:\s*/i, '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}
/** Long text in pieces of at most `max` characters, split between paragraphs, then sentences. */
export function chunkText(text: string, max: number): string[] {
  const t = String(text || '').trim();
  if (t.length <= max) return t ? [t] : [];
  const out: string[] = [];
  let cur = '';
  const pieces = t.split(/(?<=[.!?…])\s+|\n+/).filter((x) => x.trim());
  for (const p of pieces) {
    if (p.length > max) {
      if (cur) out.push(cur), (cur = '');
      for (let i = 0; i < p.length; i += max) out.push(p.slice(i, i + max));
      continue;
    }
    if ((cur ? cur.length + 1 : 0) + p.length > max) out.push(cur), (cur = p);
    else cur = cur ? `${cur} ${p}` : p;
  }
  if (cur) out.push(cur);
  return out;
}
/**
 * The most characters one request takes. (Kea 0.148: eleven_v4 takes 100,000 a request, Kea sends 20,000 at a time;
 * v4 Turbo's limit isn't published, so 5,000. Gemini voice takes 8,192 tokens in and 16,384 out, about 10 minutes of
 * sound: 4,000 characters keeps well inside both. An ElevenLabs dialogue should stay under 2,000.)
 */
export const VOICE_MAX: Record<string, number> = { openai: 4000, eleven_v3: 5000, elevenlabs: 9500, eleven_v4: 20000, eleven_v4_turbo: 5000, gemini: 4000, local: 20000, dialogue: 2000 };

/** Gemini's prebuilt voices (https://aistudio.google.com/docs/speech-generation, 2026-12-09). */
export const GEMINI_VOICES = ['Zephyr', 'Puck', 'Charon', 'Kore', 'Fenrir', 'Leda', 'Orus', 'Aoede', 'Callirrhoe', 'Autonoe', 'Enceladus', 'Iapetus', 'Umbriel', 'Algieba', 'Despina', 'Erinome', 'Algenib', 'Rasalgethi', 'Laomedeia', 'Achernar', 'Alnilam', 'Schedar', 'Gacrux', 'Pulcherrima', 'Achird', 'Zubenelgenubi', 'Vindemiatrix', 'Sadachbia', 'Sadaltager', 'Sulafat'];

/**
 * A dialogue script ("Ana: Hi there." one line each) with the voices ("Ana = <voice>" one line each), as the lines to
 * say. Lines without a "Name:" carry on the last speaker's turn; [notes] are left out. Pure.
 * Returns the lines, and the names that have no voice.
 */
export function parseDialogue(text: string, voices: string): { lines: { speaker: string; text: string; voice: string }[]; missing: string[] } {
  const map = new Map<string, string>();
  for (const l of String(voices || '').split(/\r?\n/)) {
    const m = /^\s*([^=:]+?)\s*[=:]\s*(\S.*?)\s*$/.exec(l);
    if (m) map.set(m[1].toLowerCase(), m[2]);
  }
  const lines: { speaker: string; text: string; voice: string }[] = [];
  for (const raw of String(text || '').replace(/\[[^\]]*\]/g, ' ').split(/\r?\n/)) {
    const l = raw.trim();
    if (!l) continue;
    const m = /^([A-Za-z][\w .'-]{0,40}?)\s*:\s*(.+)$/.exec(l);
    if (m) lines.push({ speaker: m[1].trim(), text: m[2].trim(), voice: map.get(m[1].trim().toLowerCase()) || '' });
    else if (lines.length) lines[lines.length - 1].text += ` ${l}`;
  }
  const missing = [...new Set(lines.filter((l) => !l.voice).map((l) => l.speaker))];
  return { lines, missing };
}
/** Dialogue lines in requests of at most `max` characters, whole turns kept together. Pure. */
export function chunkDialogue<T extends { text: string }>(lines: T[], max: number): T[][] {
  const out: T[][] = [];
  let cur: T[] = [];
  let len = 0;
  for (const l of lines) {
    if (cur.length && len + l.text.length > max) out.push(cur), (cur = []), (len = 0);
    cur.push(l);
    len += l.text.length;
  }
  if (cur.length) out.push(cur);
  return out;
}

// ---------- The steps ----------
const SPECS: NodeSpec[] = [
  {
    type: 'gen-voice',
    title: 'Voice-over',
    what: 'Turns text into spoken audio with ElevenLabs, Google Gemini or OpenAI (until 6 January 2027), on your own account (your key), or free on this PC with a local voice model (provider "local": Kokoro, English; it downloads once). One voice, or a dialogue of several ("Name: line" with each name given a voice; ElevenLabs up to 10, Gemini 2). Gives one sound file per piece of text (an item with kind "audio", role "voice"), ready for Assemble video or the video editor.',
    icon: 'Mic',
    category: 'generate',
    inputs: IN,
    outputs: OUT,
    fields: [
      providerField('voice', 'elevenlabs'),
      { ...CONNECTION, showIf: show(['elevenlabs', 'gemini', 'openai']) },
      { key: 'localModel', type: 'localmodel', task: 'text-to-speech', label: 'Voice model on this PC', default: 'tts/kokoro', options: localOptions('text-to-speech'), showIf: show('local'), help: 'Downloads once, the first time (Kea asks first), then works offline. English only.' },
      { key: 'kVoice', type: 'select', label: 'Voice', default: 'af_heart', showIf: show('local'), options: KOKORO_VOICES.map((v) => ({ value: v.id, label: v.label })) },
      { key: 'text', type: 'longtext', label: 'Text to say', default: '{{ $text }}', required: true, expressions: true, help: '{{ $text }}: the text that comes in (a script from an AI step). For a dialogue: one line per turn, “Name: what they say”.' },
      { key: 'spokenOnly', type: 'toggle', label: 'Leave out [notes] and headings', default: true, help: 'Picture notes like [B-roll: …], headings and “Hook:” labels aren’t read out.' },
      { key: 'dialogue', type: 'toggle', label: 'Several speakers (a dialogue)', default: false, showIf: show(['elevenlabs', 'gemini']), help: 'Each line “Name: what they say”, and each name gets its own voice below. ElevenLabs: up to 10 voices (Eleven v4); Gemini: 2.' },
      { key: 'speakers', type: 'longtext', label: 'Voices for the speakers', default: '', expressions: true, showIf: { key: 'dialogue', equals: true }, placeholder: 'Ana = 6WwXjDDEMyNmFG95zycZ\nBen = JBFqnCBsd6RMkjVDRZzb', help: 'One line per speaker: “Name = voice”. ElevenLabs: a voice id from your voice library. Gemini: a voice name (Kore, Puck, Charon…).' },
      { key: 'voice', type: 'text', label: 'Voice (ElevenLabs voice id)', default: '6WwXjDDEMyNmFG95zycZ', expressions: true, showIf: show('elevenlabs'), help: 'Copy a voice id from your ElevenLabs voice library, or use {{ $json.voice_id }} after a “Clone a voice” step. The default is “Eldrin”, a crisp British voice.' },
      { key: 'gmVoice', type: 'select', label: 'Voice', default: 'Kore', showIf: show('gemini'), options: opts(GEMINI_VOICES.map((v) => [v, v])), help: 'Gemini’s voices speak 130 languages. Google marks everything it makes with an inaudible SynthID watermark.' },
      { key: 'oaVoice', type: 'select', label: 'Voice', default: 'marin', showIf: show('openai'), options: opts(['alloy', 'ash', 'ballad', 'cedar', 'coral', 'echo', 'fable', 'marin', 'nova', 'onyx', 'sage', 'shimmer', 'verse'].map((v) => [v, v[0].toUpperCase() + v.slice(1)])), help: 'OpenAI turns these voices off on 6 January 2027: switch to Google Gemini or ElevenLabs before then. OpenAI asks that listeners are told the voice is AI.' },
      EACH,
      { key: 'model', type: 'select', label: 'ElevenLabs model', default: 'eleven_v4', advanced: true, showIf: show('elevenlabs'), options: opts([['eleven_v4', 'Eleven v4, the newest ($0.08 / 1,000 characters)'], ['eleven_v4_turbo', 'Eleven v4 Turbo, fast ($0.04; one voice only)'], ['eleven_multilingual_v2', 'Multilingual v2 ($0.08)'], ['eleven_v3', 'Eleven v3 ($0.08)'], ['eleven_flash_v2_5', 'Flash v2.5, fast ($0.04)']]), help: 'A dialogue uses Eleven v4 (or v3 when that’s chosen).' },
      { key: 'gmModel', type: 'select', label: 'Gemini model', default: 'gemini-3.8-flash-tts', advanced: true, showIf: show('gemini'), options: opts([['gemini-3.8-flash-tts', 'Gemini 3.8 Flash TTS (about $0.02 / 1,000 characters; doubles 1 January 2027)'], ['gemini-3.8-flash-lite-tts', 'Gemini 3.8 Flash-Lite TTS (cheaper)']]) },
      { key: 'oaModel', type: 'select', label: 'OpenAI model', default: 'gpt-4o-mini-tts', advanced: true, showIf: show('openai'), options: opts([['gpt-4o-mini-tts', 'gpt-4o-mini-tts (follows a speaking style)'], ['tts-1-hd', 'tts-1-hd'], ['tts-1', 'tts-1 (cheapest)']]), help: 'OpenAI turns these off on 6 January 2027.' },
      { key: 'instructions', type: 'text', label: 'Speaking style', default: '', advanced: true, expressions: true, showIf: show(['openai', 'gemini']), placeholder: 'e.g. Upbeat and warm, like a friendly creator', help: 'Gemini, and OpenAI’s gpt-4o-mini-tts.' },
      { key: 'speed', type: 'number', label: 'Speed', default: 1, min: 0.7, max: 1.5, advanced: true },
      { key: 'stability', type: 'number', label: 'Steadiness (0–1)', default: 0.5, min: 0, max: 1, advanced: true, showIf: show('elevenlabs'), help: 'Lower: more emotional range; higher: steadier.' },
      { key: 'format', type: 'select', label: 'File type', default: 'wav', advanced: true, options: opts([['wav', 'WAV (best for editing)'], ['mp3', 'MP3 (smaller)']]), help: 'On this PC: always WAV.' },
      { key: 'byLine', type: 'toggle', label: 'One file for each paragraph', default: false, advanced: true, help: 'So each line can be placed on its own in the video editor.' },
      ...ADVANCED_COMMON('voice')
    ],
    each: { key: 'each', iterate: true },
    check: (c) =>
      c.provider !== 'openai'
        ? []
        : openaiVoiceEnded()
        ? [{ level: 'error', text: OPENAI_VOICE_ENDED_TEXT }]
        : [{ level: 'warning', text: 'uses OpenAI’s voice, which OpenAI turns off on 6 January 2027. Switch the Provider to Google Gemini (your Google Gemini key) or ElevenLabs before then.' }],
    cost: 'outside',
    timeout: 900,
    summary: (c) => `${providerOf(c.provider)?.title || c.provider}${c.dialogue && c.provider !== 'local' ? ' · dialogue' : ''} · ${clip(c.text, 40) || 'no text'}`
  },
  {
    type: 'gen-music',
    title: 'Music',
    what: 'Makes a music track from a description with ElevenLabs Music or Google’s Lyria (Gemini), on your own account. Gives a sound file (role "music") that Assemble video puts under the voice, ducked.',
    icon: 'Music',
    category: 'generate',
    inputs: IN,
    outputs: OUT,
    fields: [
      { ...providerField('music', 'elevenlabs'), help: 'Runs on your own account with that provider, with your own key. ElevenLabs’ music terms: commercial use is allowed except film, TV, radio and big games (those need its Enterprise Music plan); putting a song on streaming services needs its Creator plan or higher; don’t name artists, songs or lyrics in the description. Lyria: Google marks it with a SynthID watermark and claims no ownership.' },
      CONNECTION,
      { key: 'prompt', type: 'longtext', label: 'Describe the music', default: '', required: true, expressions: true, placeholder: 'e.g. Upbeat lo-fi beat with soft keys, 90 BPM, no vocals', help: 'Lyria: your own lyrics can go in the description too.' },
      { key: 'seconds', type: 'number', label: 'Length (seconds)', default: 30, min: 3, max: 300, help: 'ElevenLabs: up to 5 minutes. Lyria 3.5 makes about two minutes, guided by this; Lyria Clip always 30 seconds.' },
      { key: 'instrumental', type: 'toggle', label: 'Instrumental (no singing)', default: true },
      { key: 'craft', type: 'toggle', label: 'A natural intro and ending', default: true, advanced: true, help: 'Asks for an intro that eases in, an ending that resolves (never a chop), a human, played feel and the length you set.' },
      EACH,
      { key: 'model', type: 'select', label: 'ElevenLabs model', default: 'music_v2_5', advanced: true, showIf: show('elevenlabs'), options: opts([['music_v2_5', 'Music v2.5 (recommended)'], ['music_v2', 'Music v2']]) },
      { key: 'lyModel', type: 'select', label: 'Lyria model', default: 'lyria-3.5', advanced: true, showIf: show('gemini'), options: opts([['lyria-3.5', 'Lyria 3.5, a full song ($0.08)'], ['lyria-3-clip-preview', 'Lyria 3 Clip, 30 seconds ($0.04)']]) },
      ...ADVANCED_COMMON('music')
    ],
    each: { key: 'each', iterate: true },
    cost: 'outside',
    timeout: 900,
    summary: (c) => `${c.seconds || 30} s · ${clip(c.prompt, 40) || 'no description'}`
  },
  {
    type: 'gen-sfx',
    title: 'Sound effect',
    what: 'Makes a sound effect from a description (a whoosh, a door, rain) with ElevenLabs, on your own account. Gives a sound file (role "sfx") that Assemble video puts on the SFX lane at the cuts.',
    icon: 'AudioWaveform',
    category: 'generate',
    inputs: IN,
    outputs: OUT,
    fields: [
      providerField('sfx', 'elevenlabs'),
      CONNECTION,
      { key: 'prompt', type: 'longtext', label: 'Describe the sound', default: '', required: true, expressions: true, placeholder: 'e.g. A quick cinematic whoosh' },
      { key: 'seconds', type: 'number', label: 'Length (seconds)', default: 2, min: 0.5, max: 30 },
      { key: 'loop', type: 'toggle', label: 'Loops smoothly', default: false },
      EACH,
      { key: 'influence', type: 'number', label: 'Follow the description closely (0–1)', default: 0.3, min: 0, max: 1, advanced: true },
      ...ADVANCED_COMMON('sfx')
    ],
    each: { key: 'each', iterate: true },
    cost: 'outside',
    timeout: 600,
    summary: (c) => `${c.seconds || 2} s · ${clip(c.prompt, 40) || 'no description'}`
  },
  {
    type: 'gen-image',
    title: 'Image',
    what: 'Makes pictures from a description with OpenAI, Google Gemini, FLUX or Seedream (fal.ai or Replicate), Ideogram (best for lettering, logos and posters), Recraft (vector SVG art too), Stability AI or Higgsfield, on your own account. It can make one picture for each [B-roll: …] note in a script. Gives one image file per item (role "image").',
    icon: 'ImagePlus',
    category: 'generate',
    inputs: IN,
    outputs: OUT,
    fields: [
      providerField('image', 'openai'),
      CONNECTION,
      { key: 'prompt', type: 'longtext', label: 'Describe the picture', default: '', required: true, expressions: true, placeholder: 'e.g. A sunlit café table with an iced latte, photo' },
      { key: 'craft', type: 'toggle', label: 'Natural look, no text in the picture', default: true, advanced: true, help: 'Adds real-camera cues (lens, light, texture, small imperfections) against the flat, synthetic “AI” look, and keeps captions and lettering out of the picture (Kea sets words in the edit, cleanly). Off for posters, logos and lettering (Ideogram and Recraft never get it).' },
      {
        key: 'split',
        type: 'select',
        label: 'Make',
        default: 'one',
        options: opts([
          ['one', 'One picture from the description'],
          ['notes', 'One for each [B-roll: …] note in it'],
          ['lines', 'One for each line of it']
        ]),
        help: 'With a script coming in ({{ $text }}), “each note” makes the B-roll for every line.'
      },
      ASPECT,
      { key: 'maxImages', type: 'number', label: 'At most this many pictures', default: 6, min: 1, max: 30, showIf: { key: 'split', equals: ['notes', 'lines'] } },
      EACH,
      { key: 'style', type: 'text', label: 'Add to every description', default: '', advanced: true, expressions: true, placeholder: 'e.g. cinematic photo, soft light, no text', help: 'Added to the end of each description, for a consistent look.' },
      { key: 'oaModel', type: 'select', label: 'OpenAI model', default: openaiImageDefault(), advanced: true, showIf: show('openai'), options: vopts([...(openaiImage2Ended() ? [] : ([['gpt-image-2', 'gpt-image-2 (OpenAI turns it off 10 February 2027)']] as [string, string][])), ['gpt-image-2.6-sunburst', 'gpt-image-2.6 Sunburst (best, precise)'], ['gpt-image-2.6-flare', 'gpt-image-2.6 Flare (fast)'], ['gpt-image-2.5-sunburst', 'gpt-image-2.5 Sunburst']]), help: 'Models marked “not yet verified” haven’t been tried with a real OpenAI key yet; if one fails, the step says so.' },
      { key: 'quality', type: 'select', label: 'Quality', default: 'medium', advanced: true, showIf: show('openai'), options: opts([['low', 'Low (about $0.006)'], ['medium', 'Medium (about $0.05)'], ['high', 'High (about $0.21)']]), help: 'OpenAI publishes per-picture prices only for gpt-image-2; the newer models bill the same per token, so these are estimates, and Kea counts what OpenAI reports once each picture is made.' },
      { key: 'transparent', type: 'toggle', label: 'Transparent background', default: false, advanced: true, showIf: show(['openai', 'fal', 'ideogram']), help: 'OpenAI, Ideogram, and Seedream 5.5 on fal.ai.' },
      { key: 'idQuality', type: 'select', label: 'Ideogram quality', default: 'medium', advanced: true, showIf: show('ideogram'), options: opts([['very_low', 'Draft ($0.008)'], ['low', 'Low ($0.03)'], ['medium', 'Medium ($0.06)'], ['high', 'High ($0.10)']]), help: 'Ideogram 4.6, about 1 megapixel.' },
      { key: 'magicPrompt', type: 'select', label: 'Let Ideogram improve the description', default: 'off', advanced: true, showIf: show('ideogram'), options: opts([['off', 'No: use it as written'], ['auto', 'When it helps'], ['on', 'Always']]) },
      { key: 'rcModel', type: 'select', label: 'Recraft model', default: 'recraftv4_1', advanced: true, showIf: show('recraft'), options: opts([['recraftv4_1', 'Recraft V4.1 ($0.035)'], ['recraftv4_1_vector', 'Recraft V4.1 Vector, an SVG ($0.08)'], ['recraftv4_1_pro', 'Recraft V4.1 Pro, 2K ($0.21)'], ['recraftv4_1_pro_vector', 'Recraft V4.1 Pro Vector, an SVG ($0.30)']]), help: 'The vector models make SVG files: logos, icons and art that stay sharp at any size.' },
      { key: 'stModel', type: 'select', label: 'Stability model', default: 'core', advanced: true, showIf: show('stability'), options: opts([['core', 'Stable Image Core ($0.03)'], ['ultra', 'Stable Image Ultra ($0.08)'], ['sd3.5-large', 'SD 3.5 Large ($0.065)'], ['sd3.5-large-turbo', 'SD 3.5 Large Turbo ($0.04)'], ['sd3.5-medium', 'SD 3.5 Medium ($0.035)']]) },
      { key: 'negative', type: 'text', label: 'Leave out', default: '', advanced: true, showIf: show('stability'), placeholder: 'e.g. text, watermark, blurry' },
      { key: 'stylePreset', type: 'select', label: 'Style', default: '', advanced: true, showIf: show('stability'), options: opts([['', 'None'], ['photographic', 'Photographic'], ['cinematic', 'Cinematic'], ['digital-art', 'Digital art'], ['anime', 'Anime'], ['comic-book', 'Comic book'], ['3d-model', '3D model'], ['line-art', 'Line art']]) },
      {
        key: 'falModel',
        type: 'select',
        label: 'fal.ai model',
        default: 'fal-ai/flux-3-image',
        advanced: true,
        showIf: show('fal'),
        options: opts([
          ['fal-ai/flux-3-image', 'FLUX 3 ($0.048)'],
          ['fal-ai/flux-3.1-image', 'FLUX 3.1 ($0.03)'],
          ['bytedance/seedream/v5.5/text-to-image', 'Seedream 5.5 ($0.03)'],
          ['fal-ai/flux-2-pro', 'FLUX.2 [pro]'],
          ['fal-ai/flux-2/flash', 'FLUX.2 Flash (cheapest)'],
          ['fal-ai/flux/schnell', 'FLUX.1 [schnell]'],
          ['fal-ai/flux-2', 'FLUX.2 [dev]: not for commercial use'],
          ['fal-ai/flux/dev', 'FLUX.1 [dev]: not for commercial use']
        ]),
        help: 'FLUX 3 takes no seed. The [dev] models are under Black Forest Labs’ non-commercial licence: don’t use their pictures in anything you sell or advertise.'
      },
      { key: 'nonCommercial', type: 'toggle', label: 'Only for non-commercial use', default: false, advanced: true, showIf: { key: 'falModel', equals: 'fal-ai/flux-2' }, help: 'Off: a step set to FLUX.2 [dev] (the default before Kea 0.148) uses FLUX 3 instead, and the run log says so. On: it keeps FLUX.2 [dev]; don’t use its pictures in anything you sell or advertise.' },
      { key: 'repModel', type: 'select', label: 'Replicate model', default: 'black-forest-labs/flux-schnell', advanced: true, showIf: show('replicate'), options: opts([['black-forest-labs/flux-schnell', 'FLUX schnell ($0.003)'], ['black-forest-labs/flux-3-image', 'FLUX 3 ($0.048)'], ['black-forest-labs/flux-1.1-pro', 'FLUX 1.1 pro ($0.04)'], ['black-forest-labs/flux-dev', 'FLUX dev ($0.025): non-commercial licence']]), help: 'FLUX dev’s weights are under a non-commercial licence; Replicate says pictures made on Replicate may be used commercially. Check both before selling anything made with it.' },
      { key: 'gmModel', type: 'select', label: 'Gemini model', default: GEMINI_IMAGE_DEFAULT, advanced: true, showIf: show('gemini'), options: vopts([['gemini-3.1-flash-image', 'Nano Banana 2 (3.1 Flash Image)'], ['gemini-nano-banana-3', 'Nano Banana 3 (best)'], ['gemini-nano-banana-2.1', 'Nano Banana 2.1'], ['gemini-3.1-flash-lite-image', 'Nano Banana 2 Lite'], ['gemini-3-pro-image', 'Nano Banana Pro']]) },
      { key: 'gmSize', type: 'select', label: 'Size', default: '1K', advanced: true, showIf: show('gemini'), options: opts([['1K', '1K'], ['2K', '2K'], ['4K', '4K']]) },
      { key: 'reference', type: 'toggle', label: 'Use the picture that comes in as a reference', default: false, advanced: true, showIf: show('gemini') },
      { key: 'hfModel', type: 'select', label: 'Higgsfield model', default: 'higgsfield-ai/soul/standard', advanced: true, showIf: show('higgsfield'), options: opts([['higgsfield-ai/soul/standard', 'Soul (photo-real)']]), help: 'Higgsfield prices each picture when it runs; Kea asks it first and stops if it’s over the spending limit.' },
      { key: 'hfOther', type: 'text', label: 'Other Higgsfield model (its address from Higgsfield’s docs)', default: '', advanced: true, showIf: show('higgsfield'), placeholder: 'e.g. higgsfield-ai/soul/standard', help: 'Used instead of the model above. Kea sends the description, the shape and the seed.' },
      { key: 'hfRes', type: 'select', label: 'Resolution', default: '720p', advanced: true, showIf: show('higgsfield'), options: opts([['720p', '720p'], ['1080p', '1080p']]) },
      ...ADVANCED_COMMON('image')
    ],
    each: { key: 'each', iterate: true },
    cost: 'outside',
    timeout: 900,
    summary: (c) => `${providerOf(c.provider)?.title || c.provider} · ${c.split === 'notes' ? 'one per [B-roll] note' : c.split === 'lines' ? 'one per line' : clip(c.prompt, 40) || 'no description'}`
  },
  {
    type: 'gen-video',
    title: 'Video clip',
    what: 'Makes a short video clip from a description (or animates a picture that comes in) with Runway, Kling, Luma or Higgsfield, on your own account. Takes minutes; the job keeps going if Kea closes and is picked up again. Gives the clip (role "clip").',
    icon: 'Clapperboard',
    category: 'generate',
    inputs: IN,
    outputs: OUT,
    fields: [
      providerField('video', 'runway'),
      CONNECTION,
      { key: 'prompt', type: 'longtext', label: 'Describe the clip', default: '', required: true, expressions: true, placeholder: 'e.g. Slow push-in on a steaming coffee cup at sunrise' },
      { key: 'craft', type: 'toggle', label: 'Natural look and motion, no text in the frame', default: true, advanced: true, help: 'Adds real-camera cues and natural motion, and keeps captions and lettering out of the frame (Kea sets words in the edit).' },
      ASPECT,
      { key: 'seconds', type: 'number', label: 'Length (seconds)', default: 5, min: 2, max: 30 },
      { key: 'firstFrame', type: 'toggle', label: 'Start from the picture that comes in', default: false, help: 'Animates the first image that comes in (Runway, Luma, Higgsfield).' },
      EACH,
      {
        key: 'rwModel',
        type: 'select',
        label: 'Runway model',
        default: 'gen4.5',
        advanced: true,
        showIf: show('runway'),
        options: opts([
          ['gen4.5', 'Gen-4.5 ($0.12/s)'],
          ['seedance2_5', 'Seedance 2.5 ($0.20–1.10/s)'],
          ['seedance2_5_flash', 'Seedance 2.5 Flash ($0.13–0.20/s)'],
          ['kling_4', 'Kling 4.0 ($0.16–0.24/s)'],
          ['kling_4_flash', 'Kling 4.0 Flash ($0.09/s)'],
          ['wan3', 'Wan 3 ($0.05–0.20/s)'],
          ['h3_max', 'MiniMax H3 Max ($0.05–0.08/s)'],
          ['gemini_omni_flash_1.2', 'Gemini Omni Flash ($0.02–0.21/s)'],
          ['veo3.1_fast', 'Veo 3.1 Fast ($0.10–0.15/s)'],
          ['veo3.1', 'Veo 3.1 ($0.20–0.40/s)'],
          ['gen4_turbo', 'Gen-4 Turbo, from a picture ($0.05/s)']
        ]),
        help: 'One Runway key reaches all of these. Seedance 2.5 ranks best at animating a picture, Wan 3 at a clip from a description. The Resolution below sets the price where there are several. Gemini Omni has no square shape.'
      },
      { key: 'klModel', type: 'select', label: 'Kling model', default: 'kling-2.6', advanced: true, showIf: show('kling'), options: opts([['kling-2.6', 'Kling 2.6'], ['kling-2.5-turbo', 'Kling 2.5 Turbo'], ['kling-3.0', 'Kling 3.0 (4K too)'], ['kling-3.0-turbo', 'Kling 3.0 Turbo'], ['kling-4.0', 'Kling 4.0 (4K and HDR too, with sound)'], ['kling-4.0-flash', 'Kling 4.0 Flash (720p, with sound)']]) },
      { key: 'hdr', type: 'toggle', label: 'HDR (Kling 4.0, 1080p or 4K)', default: false, advanced: true, showIf: show('kling'), help: 'Adds $0.047 a second at 1080p, $0.078 at 4K.' },
      { key: 'hfModel', type: 'select', label: 'Higgsfield model', default: 'kling-video/v3.0/pro/text-to-video', advanced: true, showIf: show('higgsfield'), options: opts([['kling-video/v3.0/pro/text-to-video', 'Kling 3.0 Pro (from a picture too)']]), help: 'Higgsfield prices each clip when it runs; Kea asks it first and stops if it’s over the spending limit. 3 to 15 seconds.' },
      { key: 'hfOther', type: 'text', label: 'Other Higgsfield model (its address from Higgsfield’s docs)', default: '', advanced: true, showIf: show('higgsfield'), placeholder: 'e.g. kling-video/v3.0/pro/image-to-video', help: 'Used instead of the model above. Kea sends the description, the length and the shape (and the picture that comes in, when “Start from the picture” is on).' },
      { key: 'resolution', type: 'select', label: 'Resolution', default: '720p', advanced: true, showIf: show(['kling', 'luma', 'runway']), options: opts([['720p', '720p'], ['1080p', '1080p'], ['4k', '4K (Kling 3.0 and 4.0; Seedance 2.5 and Omni on Runway)'], ['540p', '540p (Luma)'], ['480p', '480p (Runway’s Seedance, Wan, H3)'], ['360p', '360p draft (Luma; Omni on Runway)']]), help: 'A model without that resolution uses its nearest lower one.' },
      { key: 'audio', type: 'toggle', label: 'With sound', default: false, advanced: true, showIf: show(['kling', 'higgsfield', 'runway']), help: 'Kling 2.6 makes sound at 1080p; Kling 4.0 always has sound. On Runway: Seedance 2.5 and Wan 3 (Kling 4.0, Omni and Veo 3.1 always have sound).' },
      { key: 'creditPrice', type: 'number', label: 'Your price per Luma credit ($)', default: 0, min: 0, advanced: true, showIf: show('luma'), help: 'Luma bills in credits (100 for 5 s at 720p); what a credit costs depends on your plan. Kea needs it to keep to the spending limit.' },
      ...ADVANCED_COMMON('video')
    ],
    each: { key: 'each', iterate: true },
    check: (c) => (c.provider === 'luma' && !(Number(c.creditPrice) > 0) ? [{ level: 'error', text: 'needs your price per Luma credit (Advanced) so Kea can keep to the spending limit.' }] : []),
    cost: 'outside',
    timeout: 1800,
    summary: (c) => `${providerOf(c.provider)?.title || c.provider} · ${c.seconds || 5} s · ${clip(c.prompt, 30) || 'no description'}`
  },
  {
    type: 'gen-avatar',
    title: 'Talking avatar',
    what: 'A talking-head video: a face (a HeyGen avatar, or a photo that comes in) says the script or the voice-over that comes in. HeyGen or Hedra, on your own account. Only use a face you have the right to use.',
    icon: 'UserRound',
    category: 'generate',
    inputs: IN,
    outputs: OUT,
    fields: [
      providerField('avatar', 'heygen'),
      CONNECTION,
      { key: 'script', type: 'longtext', label: 'Script', default: '{{ $text }}', expressions: true, help: 'Used when no voice-over comes in (HeyGen). With a sound file coming in, the avatar says that instead.' },
      { key: 'avatarId', type: 'text', label: 'HeyGen avatar (look id)', default: '', showIf: show('heygen'), help: 'From your HeyGen avatars. Leave empty to use a photo that comes in.' },
      { key: 'voiceId', type: 'text', label: 'HeyGen voice id', default: '', showIf: show('heygen'), help: 'Needed for a photo with a script. A HeyGen avatar uses its own voice when this is empty.' },
      { key: 'consent', type: 'toggle', label: 'I have the right to use this face and voice', default: false, help: 'Required. A likeness of someone else needs their permission.' },
      ASPECT,
      EACH,
      { key: 'resolution', type: 'select', label: 'Resolution', default: '720p', advanced: true, options: opts([['720p', '720p'], ['1080p', '1080p'], ['540p', '540p (Hedra)']]) },
      { key: 'hdModel', type: 'select', label: 'Hedra model', default: 'hedra-character-3', advanced: true, showIf: show('hedra'), options: vopts([['hedra-character-3', 'Character-3'], ['hedra-avatar', 'Avatar (long videos)']]) },
      { key: 'motion', type: 'text', label: 'How they move', default: '', advanced: true, showIf: show('hedra'), placeholder: 'e.g. Talking warmly, small hand gestures' },
      { key: 'perMinute', type: 'number', label: 'Your HeyGen price per minute ($)', default: 0, min: 0, advanced: true, showIf: show('heygen'), help: 'From your HeyGen API pricing (it depends on the avatar engine). Kea needs it to keep to the spending limit.' },
      ...ADVANCED_COMMON('avatar')
    ],
    each: { key: 'each', iterate: true },
    check: (c) => [...(c.consent !== true ? [{ level: 'error' as const, text: 'needs you to confirm you have the right to use this face and voice.' }] : []), ...(c.provider === 'heygen' && !(Number(c.perMinute) > 0) ? [{ level: 'error' as const, text: 'needs your HeyGen price per minute (Advanced) so Kea can keep to the spending limit.' }] : [])],
    cost: 'outside',
    timeout: 3600,
    summary: (c) => `${providerOf(c.provider)?.title || c.provider} · ${c.avatarId ? `avatar ${clip(c.avatarId, 16)}` : 'photo that comes in'}`
  },
  // ---------- Kea 0.148: finishing steps (each a Generate step: a provider, its key, a price card, a spending limit) ----------
  {
    type: 'gen-lipsync',
    title: 'Lip-sync',
    what: 'Makes the face in a video say a voice-over: a video (a Video clip or Talking avatar step) and a sound file (a Voice-over step) come in; the mouth is redrawn to match. sync.so (sync-3, up to 4K, handles faces at an angle or partly hidden) or sync lipsync-2-pro on fal.ai, on your own account. Gives the video (role "avatar"). Only use a face you have the right to use.',
    icon: 'Speech',
    category: 'generate',
    inputs: IN,
    outputs: OUT,
    fields: [
      providerField('lipsync', 'sync'),
      CONNECTION,
      { key: 'consent', type: 'toggle', label: 'I have the right to use this face and voice', default: false, help: 'Required. A likeness or voice of someone else needs their permission.' },
      { key: 'syModel', type: 'select', label: 'Model', default: 'sync-3', showIf: show('sync'), options: opts([['sync-3', 'sync-3, the best ($0.133 a second)'], ['react-1', 'react-1, re-performs the expression too ($0.167)'], ['lipsync-2-pro', 'lipsync-2-pro ($0.083)'], ['lipsync-2', 'lipsync-2, cheapest ($0.05)']]) },
      EACH,
      { key: 'syncMode', type: 'select', label: 'When the video and voice differ in length', default: 'cut_off', advanced: true, options: opts([['cut_off', 'Cut to the shorter one'], ['loop', 'Loop the video'], ['bounce', 'Play the video back and forth'], ['silence', 'Pad the voice with silence'], ['remap', 'Stretch the video to the voice']]) },
      { key: 'seconds', type: 'number', label: 'Length for the estimate (seconds)', default: 30, min: 1, max: 1800, advanced: true, help: 'Used only when Kea can’t tell how long the voice is (a file from elsewhere). A voice from a Voice-over step is measured.' },
      ...ADVANCED_COMMON('lipsync')
    ],
    each: { key: 'each', iterate: true },
    check: (c) => (c.consent !== true ? [{ level: 'error', text: 'needs you to confirm you have the right to use this face and voice.' }] : []),
    cost: 'outside',
    timeout: 3600,
    summary: (c) => `${providerOf(c.provider)?.title || c.provider}${c.provider === 'sync' ? ` · ${c.syModel || 'sync-3'}` : ''}`
  },
  {
    type: 'gen-upscale',
    title: 'Upscale',
    what: 'Makes a picture or video that comes in bigger and sharper: Topaz (Starlight for video) or SeedVR2 on fal.ai, or Magnific on Runway (video), on your own account. Upscale before “Smoother motion”, not after. Gives the bigger file (role "image" or "clip").',
    icon: 'Maximize2',
    category: 'generate',
    inputs: IN,
    outputs: OUT,
    fields: [
      providerField('upscale', 'fal'),
      CONNECTION,
      { key: 'media', type: 'select', label: 'Upscale', default: 'auto', options: opts([['auto', 'Whatever comes in (a video first)'], ['video', 'The video that comes in'], ['image', 'The picture that comes in']]) },
      { key: 'falVideo', type: 'select', label: 'Video model', default: 'topaz/upscale/video/generative', showIf: show('fal'), options: opts([['topaz/upscale/video/generative', 'Topaz Starlight Precise, the best (up to $0.26 a second)'], ['fal-ai/seedvr/upscale/video', 'SeedVR2, cheap (about $0.06 a second to 1080p)']]) },
      { key: 'falImage', type: 'select', label: 'Picture model', default: 'fal-ai/topaz/upscale/image', showIf: show('fal'), options: opts([['fal-ai/topaz/upscale/image', 'Topaz, faithful ($0.08)'], ['fal-ai/seedvr/upscale/image', 'SeedVR2, cheap (about $0.02)']]), help: 'Never use a generative upscaler on a product that must stay exactly as it is.' },
      { key: 'factor', type: 'select', label: 'How much bigger', default: '2', showIf: show('fal'), options: opts([['2', '2×'], ['4', '4×']]) },
      { key: 'target', type: 'select', label: 'Size', default: '2k', showIf: show('runway'), options: opts([['1k', '1K'], ['2k', '2K'], ['4k', '4K']]), help: 'Magnific, on Runway: $0.007–0.012 a frame.' },
      { key: 'svTarget', type: 'select', label: 'SeedVR2 video size', default: '1080p', advanced: true, showIf: show('fal'), options: opts([['1080p', '1080p'], ['2160p', '4K (2160p)']]) },
      { key: 'creativity', type: 'number', label: 'Creativity (Magnific, 0–100)', default: 0, min: 0, max: 100, advanced: true, showIf: show('runway') },
      EACH,
      { key: 'seconds', type: 'number', label: 'Length for the estimate (seconds)', default: 10, min: 1, max: 300, advanced: true, help: 'Used only when Kea can’t tell how long the video is. Prices assume 30 frames a second.' },
      ...ADVANCED_COMMON('upscale')
    ],
    each: { key: 'each', iterate: true },
    check: (c) => (c.provider === 'runway' && c.media === 'image' ? [{ level: 'error', text: 'Runway upscales videos only. Choose fal.ai for a picture.' }] : []),
    cost: 'outside',
    timeout: 3600,
    summary: (c) => `${providerOf(c.provider)?.title || c.provider} · ${c.media === 'image' ? 'picture' : c.media === 'video' ? 'video' : 'what comes in'}${c.provider === 'fal' ? ` · ${c.factor || 2}×` : ''}`
  },
  {
    type: 'gen-interpolate',
    title: 'Smoother motion',
    what: 'Adds frames between the frames of a video that comes in, for smooth 30, 48 or 60 fps motion: Topaz on fal.ai, or Runway, on your own account. Run it after Upscale. Gives the video (role "clip").',
    icon: 'FastForward',
    category: 'generate',
    inputs: IN,
    outputs: OUT,
    fields: [
      providerField('interpolate', 'fal'),
      CONNECTION,
      { key: 'fps', type: 'select', label: 'Frames a second', default: '60', options: opts([['30', '30'], ['48', '48'], ['60', '60']]) },
      { key: 'tpModel', type: 'select', label: 'Topaz model', default: 'Apollo', advanced: true, showIf: show('fal'), options: opts([['Apollo', 'Apollo (up to $0.06 a second)'], ['Chronos', 'Chronos (up to $0.06)'], ['Aion', 'Aion (up to $0.17)']]) },
      EACH,
      { key: 'seconds', type: 'number', label: 'Length for the estimate (seconds)', default: 10, min: 1, max: 300, advanced: true, help: 'Used only when Kea can’t tell how long the video is.' },
      ...ADVANCED_COMMON('interpolate')
    ],
    each: { key: 'each', iterate: true },
    cost: 'outside',
    timeout: 3600,
    summary: (c) => `${providerOf(c.provider)?.title || c.provider} · ${c.fps || 60} fps`
  },
  {
    type: 'gen-cutout',
    title: 'Remove background',
    what: 'Cuts the subject out of a picture that comes in, on a transparent background: Bria RMBG on fal.ai (trained only on licensed pictures) or Recraft, on your own account. Gives a PNG (role "image").',
    icon: 'Scissors',
    category: 'generate',
    inputs: IN,
    outputs: OUT,
    fields: [providerField('cutout', 'fal'), CONNECTION, EACH, ...ADVANCED_COMMON('cutout')],
    each: { key: 'each', iterate: true },
    cost: 'outside',
    timeout: 600,
    summary: (c) => `${providerOf(c.provider)?.title || c.provider}`
  },
  {
    type: 'gen-foley',
    title: 'Sound for a video',
    what: 'Makes sound effects that match what happens in a video that comes in (footsteps, doors, traffic). MMAudio on fal.ai gives the video back with its new sound (role "clip"); Mirelo gives the sound on its own (role "sfx"). On your own account.',
    icon: 'AudioLines',
    category: 'generate',
    inputs: IN,
    outputs: OUT,
    fields: [
      providerField('foley', 'fal'),
      CONNECTION,
      { key: 'foModel', type: 'select', label: 'Model', default: 'fal-ai/mmaudio-v2', options: opts([['fal-ai/mmaudio-v2', 'MMAudio, the video with sound, up to 30 s ($0.001 a second)'], ['mirelo-ai/sfx2.0/video-to-audio', 'Mirelo SFX 2.0, the best, a sound file ($0.01–0.015 a second)']]) },
      { key: 'prompt', type: 'text', label: 'What it should sound like (optional)', default: '', expressions: true, placeholder: 'e.g. Rain on a tin roof, distant thunder' },
      EACH,
      { key: 'negative', type: 'text', label: 'Leave out', default: '', advanced: true, placeholder: 'e.g. music, speech' },
      { key: 'seconds', type: 'number', label: 'Length (seconds)', default: 10, min: 1, max: 600, advanced: true, help: 'Used when Kea can’t tell how long the video is; MMAudio makes at most 30 seconds.' },
      ...ADVANCED_COMMON('foley')
    ],
    each: { key: 'each', iterate: true },
    cost: 'outside',
    timeout: 1800,
    summary: (c) => `${c.foModel === 'mirelo-ai/sfx2.0/video-to-audio' ? 'Mirelo' : 'MMAudio'}${c.prompt ? ` · ${clip(c.prompt, 30)}` : ''}`
  },
  {
    type: 'gen-vedit',
    title: 'Edit a video',
    what: 'Changes a video that comes in from a description: restyle it, change the weather or the set, add or remove things, or show it from a new angle. Runway Aleph 2, or Kling 4.0 / Seedance 2.5 through Runway, on your own account. Gives the new video (role "clip").',
    icon: 'Wand2',
    category: 'generate',
    inputs: IN,
    outputs: OUT,
    fields: [
      providerField('vedit', 'runway'),
      CONNECTION,
      { key: 'prompt', type: 'longtext', label: 'What to change', default: '', required: true, expressions: true, placeholder: 'e.g. Make it a snowy night; keep the people and the camera move' },
      { key: 'veModel', type: 'select', label: 'Model', default: 'aleph2', options: opts([['aleph2', 'Aleph 2, edits and new angles ($0.28 a second)'], ['kling_4', 'Kling 4.0 edit ($0.19–0.28 a second)'], ['seedance2_5', 'Seedance 2.5 edit ($0.45–1.02 a second)']]), help: 'Up to 30 seconds of video.' },
      ASPECT,
      EACH,
      { key: 'resolution', type: 'select', label: 'Resolution (Kling, Seedance)', default: '720p', advanced: true, options: opts([['720p', '720p'], ['1080p', '1080p']]) },
      { key: 'audio', type: 'toggle', label: 'With sound (Seedance)', default: false, advanced: true },
      { key: 'seconds', type: 'number', label: 'Length for the estimate (seconds)', default: 10, min: 1, max: 30, advanced: true, help: 'Used only when Kea can’t tell how long the video is.' },
      ...ADVANCED_COMMON('vedit')
    ],
    each: { key: 'each', iterate: true },
    cost: 'outside',
    timeout: 1800,
    summary: (c) => `${({ aleph2: 'Aleph 2', kling_4: 'Kling 4.0', seedance2_5: 'Seedance 2.5' } as Record<string, string>)[c.veModel] || c.veModel} · ${clip(c.prompt, 30) || 'no change described'}`
  },
  {
    type: 'gen-perform',
    title: 'Drive a character',
    what: 'Makes a character (a picture or video of them that comes in) act out a performance video that comes in: the face, the expressions and the body follow the actor. Runway Act-Two, on your own account. Gives the video (role "clip"). Only use a face you have the right to use.',
    icon: 'PersonStanding',
    category: 'generate',
    inputs: IN,
    outputs: OUT,
    fields: [
      providerField('perform', 'runway'),
      CONNECTION,
      { key: 'consent', type: 'toggle', label: 'I have the right to use these faces', default: false, help: 'Required: the character’s and the actor’s.' },
      ASPECT,
      EACH,
      { key: 'body', type: 'toggle', label: 'Follow the body too', default: true, advanced: true },
      { key: 'intensity', type: 'number', label: 'Expression strength (1–5)', default: 3, min: 1, max: 5, advanced: true },
      { key: 'seconds', type: 'number', label: 'Length for the estimate (seconds)', default: 15, min: 3, max: 30, advanced: true, help: 'Used only when Kea can’t tell how long the performance video is ($0.05 a second).' },
      ...ADVANCED_COMMON('perform')
    ],
    each: { key: 'each', iterate: true },
    check: (c) => (c.consent !== true ? [{ level: 'error', text: 'needs you to confirm you have the right to use these faces.' }] : []),
    cost: 'outside',
    timeout: 1800,
    summary: () => 'Act-Two'
  },
  {
    type: 'gen-transcribe',
    title: 'Transcribe with timings',
    what: 'Writes down what’s said in a sound or video file that comes in, with the time of every word and who said it (up to 32 speakers): ElevenLabs Scribe v3, on your own account. For captions, cutting on words or lyric timing. Gives a transcript file (JSON with the timed words, SRT captions or plain text) and the text as {{ $text }}.',
    icon: 'Captions',
    category: 'generate',
    inputs: IN,
    outputs: OUT,
    fields: [
      providerField('transcribe', 'elevenlabs'),
      CONNECTION,
      { key: 'format', type: 'select', label: 'Transcript file', default: 'json', options: opts([['json', 'JSON: the text, each word’s time and speaker'], ['srt', 'SRT captions'], ['txt', 'Plain text']]) },
      { key: 'speakers', type: 'toggle', label: 'Tell the speakers apart', default: true },
      EACH,
      { key: 'numSpeakers', type: 'number', label: 'How many speakers (0: let it tell)', default: 0, min: 0, max: 32, advanced: true },
      { key: 'language', type: 'text', label: 'Language code', default: '', advanced: true, placeholder: 'Empty: detect it (e.g. en, es)' },
      { key: 'events', type: 'toggle', label: 'Mark sounds like (laughter)', default: false, advanced: true },
      { key: 'seconds', type: 'number', label: 'Length for the estimate (seconds)', default: 600, min: 1, max: 36000, advanced: true, help: 'Used only when Kea can’t tell how long the recording is ($0.20 an hour).' },
      ...ADVANCED_COMMON('transcribe').filter((f) => f.key !== 'seed')
    ],
    each: { key: 'each', iterate: true },
    cost: 'outside',
    timeout: 1800,
    summary: (c) => `Scribe · ${String(c.format || 'json').toUpperCase()}${c.speakers !== false ? ' · speakers' : ''}`
  },
  {
    type: 'gen-clone',
    title: 'Clone a voice',
    what: 'Makes an ElevenLabs voice from a sample recording that comes in (at least 10 seconds of one person speaking clearly; 1–2 minutes is best), on your own account (Starter plan or higher). Gives its voice id ({{ $json.voice_id }}) for a Voice-over step. Only clone a voice with the speaker’s consent: your own, or someone who agreed.',
    icon: 'AudioWaveform',
    category: 'generate',
    inputs: IN,
    outputs: OUT,
    fields: [
      providerField('clone', 'elevenlabs'),
      CONNECTION,
      { key: 'name', type: 'text', label: 'Name for the voice', default: '', required: true, expressions: true, placeholder: 'e.g. My narration voice' },
      { key: 'consent', type: 'toggle', label: 'I have the speaker’s consent to clone this voice', default: false, help: 'Required. Cloning someone’s voice without their consent can break the law and ElevenLabs’ terms.' },
      { key: 'denoise', type: 'toggle', label: 'Remove background noise', default: false, advanced: true, help: 'Only for noisy recordings: it can make a clean one worse.' },
      { key: 'description', type: 'text', label: 'Description', default: '', advanced: true, placeholder: 'e.g. Warm, calm, mid-40s' }
    ],
    check: (c) => (c.consent !== true ? [{ level: 'error', text: 'needs you to confirm you have the speaker’s consent.' }] : []),
    cost: 'outside',
    timeout: 600,
    summary: (c) => `ElevenLabs · ${clip(c.name, 30) || 'unnamed voice'}`
  },
  {
    type: 'gen-assemble',
    title: 'Assemble video',
    what: 'Builds a video project from what comes in, with no AI: the voice-over on Dialogue, clips and pictures on B-roll (pictures with a slow zoom, spread over the voice), music under it (ducked under speech), sound effects at the cuts, loudness evened out. Can export a video file too. Gives the project (or the exported video).',
    icon: 'Film',
    category: 'generate',
    inputs: IN,
    outputs: OUT,
    fields: [
      { key: 'name', type: 'text', label: 'Project name', default: '', expressions: true, placeholder: 'Default: the pipeline’s name' },
      ASPECT,
      { key: 'guidelines', type: 'longtext', label: 'Creative guidelines', default: '', expressions: true, placeholder: 'e.g. {{ $text }} from a research step, or: calm, warm, handwritten captions, no hard sell', help: 'How it should look and feel, in plain words, from you or an earlier step. Kea reads the pace, text, transitions, grade and music from them (no AI here).' },
      { key: 'formatNotes', type: 'longtext', label: 'Format / reference notes', default: '', expressions: true, placeholder: 'e.g. trending: lo-fi POV, slow push-ins, soft dissolves', help: 'What is working now, references to borrow from.' },
      { key: 'style', type: 'select', label: 'Edit style', default: 'free', options: [...STYLE_OPTIONS, { value: 'none', label: 'None (plain, as before)' }], help: 'Free: shaped by the guidelines and notes. A preset is a starting point they can change. The quality floor (clean type, nothing over the platform’s buttons, eased motion, no abrupt sound) always applies.' },
      { key: 'platforms', type: 'text', label: 'Made for', default: 'auto', advanced: true, expressions: true, placeholder: 'auto, or: tiktok, reels, shorts, youtube, linkedin, x', help: 'Text and the end card are kept clear of these platforms’ buttons and captions (auto: from the shape).' },
      { key: 'export', type: 'toggle', label: 'Also export a video file (MP4)', default: false, help: 'The next steps then get the video file instead of the project.' },
      // (Ad stress test 2026-12-09: radio and podcast ads had no way out but an MP4 with a black picture.)
      { key: 'exportAs', type: 'select', label: 'Export as', default: 'mp4', showIf: { key: 'export', equals: true }, options: opts([['mp4', 'Video (MP4)'], ['wav', 'Sound only (WAV): radio, podcasts'], ['m4a', 'Sound only (M4A, smaller)']]), help: 'Sound only: the voice, music and effects mixed into one sound file, for a radio spot or a podcast ad (set Loudness to -16 for podcasts).' },
      { key: 'kenBurns', type: 'toggle', label: 'Slow zoom on pictures', default: true, advanced: true },
      { key: 'imageSeconds', type: 'number', label: 'Seconds per picture', default: 0, min: 0, max: 60, advanced: true, help: '0: spread the pictures evenly over the voice-over (4 s each when there’s none).' },
      { key: 'musicDb', type: 'number', label: 'Music volume (dB)', default: -18, min: -40, max: 0, advanced: true },
      { key: 'duck', type: 'toggle', label: 'Lower the music under speech', default: true, advanced: true },
      { key: 'sfxDb', type: 'number', label: 'Sound-effect volume (dB)', default: -6, min: -40, max: 6, advanced: true },
      { key: 'loudness', type: 'number', label: 'Loudness target (LUFS)', default: -14, min: -36, max: 0, advanced: true, help: '-14 suits TikTok, YouTube and Instagram. 0: leave the levels as they are.' },
      { key: 'captions', type: 'toggle', label: 'Captions from the voice-over', default: false, advanced: true, help: 'Transcribes the voice on this PC first (the speech model downloads once).' },
      { key: 'fadeOut', type: 'number', label: 'Fade to black at the end (seconds)', default: 0.5, min: 0, max: 5, advanced: true },
      { key: 'brand', type: 'text', label: 'End card: brand', default: '', advanced: true, expressions: true, help: 'With an end card the video ends on it (brand, offer, call to action) instead of fading to black.' },
      { key: 'offer', type: 'text', label: 'End card: offer', default: '', advanced: true, expressions: true },
      { key: 'cta', type: 'text', label: 'End card: call to action', default: '', advanced: true, expressions: true, placeholder: 'e.g. Shop now' },
      ...STYLE_FIELDS
    ],
    check: (_c, ctx) => (ctx.inputs ? [] : [{ level: 'error', text: 'has nothing coming into it. Link the Voice-over, Image, Music or Video clip steps to it.' }]),
    timeout: 3600,
    summary: (c) => `${c.aspect || '9:16'}${c.style === 'none' ? '' : ` · ${isFreeStyle(c.style) ? (String(c.guidelines || c.formatNotes || '').trim() ? 'free, from the guidelines' : 'free style') : styleById(c.style)?.label || 'free style'}`}${c.export ? ' · exports MP4' : ' · a video project'}`
  }
];
// (Kea 0.152) Your own service: which one, in the steps that can use one.
const SERVICE_FIELD: FieldSpec = { key: 'service', type: 'picker', picker: 'genservice', label: 'Your service', default: '', showIf: show('custom'), help: 'A picture, video, voice, music or sound API you set up in Settings → Connections → Your own generation service. It’s used like a built-in provider: an estimate first, its price against the spending limit.' };
for (const s of SPECS) {
  if (!['gen-image', 'gen-video', 'gen-voice', 'gen-music', 'gen-sfx'].includes(s.type)) continue;
  const i = s.fields.findIndex((f) => f.key === 'provider');
  s.fields.splice(i + 1, 0, SERVICE_FIELD);
  const before = s.check;
  s.check = (c, ctx) => [...(c.provider === 'custom' && !String(c.service || '').trim() ? [{ level: 'error' as const, text: 'needs the name of your service (Settings → Connections → Your own generation service).' }] : []), ...(before ? before(c, ctx) : [])];
}
for (const s of SPECS) {
  if (s.type !== 'gen-assemble') s.spend = (c, times) => estimateStep(s.type, c, times);
  registerSpec(s);
}
export const KIND_OF_TYPE: Record<string, GenKind> = {
  'gen-voice': 'voice',
  'gen-music': 'music',
  'gen-sfx': 'sfx',
  'gen-image': 'image',
  'gen-video': 'video',
  'gen-avatar': 'avatar',
  'gen-lipsync': 'lipsync',
  'gen-upscale': 'upscale',
  'gen-interpolate': 'interpolate',
  'gen-cutout': 'cutout',
  'gen-foley': 'foley',
  'gen-vedit': 'vedit',
  'gen-perform': 'perform',
  'gen-transcribe': 'transcribe',
  'gen-clone': 'clone'
};
const ROLE: Record<GenKind, string> = { voice: 'voice', music: 'music', sfx: 'sfx', image: 'image', video: 'clip', avatar: 'avatar', lipsync: 'avatar', upscale: 'clip', interpolate: 'clip', cutout: 'image', foley: 'sfx', vedit: 'clip', perform: 'clip', transcribe: 'transcript', clone: 'voice-id' };
/** A file's role: the step's, except where it depends on what came back (an upscaled picture, MMAudio's video). */
export const roleOf = (kind: GenKind, fileKind?: string) => (fileKind === 'image' && (kind === 'upscale' || kind === 'cutout') ? 'image' : fileKind === 'video' && kind === 'foley' ? 'clip' : ROLE[kind]);
/** The kinds that work on a file that comes in, and what each needs (for the estimate when nothing has come in yet). */
const NEEDS_LENGTH: GenKind[] = ['lipsync', 'upscale', 'interpolate', 'foley', 'vedit', 'perform', 'transcribe'];

// ---------- Jobs: what one run of a step asks for ----------
export interface GenJob {
  kind: GenKind;
  provider: string;
  /** What's sent (provider-neutral; the adapter maps it). */
  params: Record<string, any>;
  /** What it's about, for the item and the run log. */
  label: string;
}

export const modelFor = (kind: GenKind, c: Record<string, any>, media?: string) => {
  if (kind === 'voice') return c.provider === 'local' ? c.localModel || 'tts/kokoro' : c.provider === 'openai' ? c.oaModel || 'gpt-4o-mini-tts' : c.provider === 'gemini' ? c.gmModel || 'gemini-3.8-flash-tts' : c.model || 'eleven_v4';
  if (kind === 'music') return c.provider === 'gemini' ? c.lyModel || 'lyria-3.5' : c.model || 'music_v2_5';
  if (c.provider === 'higgsfield') return String(c.hfOther || '').trim() || c.hfModel || (kind === 'image' ? 'higgsfield-ai/soul/standard' : 'kling-video/v3.0/pro/text-to-video');
  if (kind === 'image') return ({ openai: c.oaModel || openaiImageDefault(), stability: c.stModel || 'core', fal: c.falModel || 'fal-ai/flux-3-image', replicate: c.repModel || 'black-forest-labs/flux-schnell', gemini: c.gmModel || GEMINI_IMAGE_DEFAULT, ideogram: 'ideogram-4-6', recraft: c.rcModel || 'recraftv4_1' } as Record<string, string>)[c.provider];
  if (kind === 'video') return ({ runway: c.rwModel || 'gen4.5', kling: c.klModel || 'kling-2.6', luma: 'ray-3.2' } as Record<string, string>)[c.provider];
  if (kind === 'avatar') return c.provider === 'hedra' ? c.hdModel || 'hedra-character-3' : '';
  if (kind === 'lipsync') return c.provider === 'sync' ? c.syModel || 'sync-3' : 'fal-ai/sync-lipsync/v2/pro';
  if (kind === 'upscale') return c.provider === 'runway' ? 'magnific_video_upscaler_creative' : media === 'image' ? c.falImage || 'fal-ai/topaz/upscale/image' : c.falVideo || 'topaz/upscale/video/generative';
  if (kind === 'interpolate') return c.provider === 'runway' ? 'enhance_frame_rate' : 'topaz/interpolate/video';
  if (kind === 'cutout') return c.provider === 'recraft' ? 'removeBackground' : 'fal-ai/bria/background/remove';
  if (kind === 'foley') return c.foModel || 'fal-ai/mmaudio-v2';
  if (kind === 'vedit') return c.veModel || 'aleph2';
  if (kind === 'perform') return 'act_two';
  if (kind === 'transcribe') return 'scribe_v3';
  return '';
};

/** What came in, for the steps that work on files (Kea 0.148 adds videos and the lengths Kea measured). */
export interface InFiles {
  image?: string;
  audio?: string;
  imageUrl?: string;
  audioSeconds?: number;
  video?: string;
  videoSeconds?: number;
  /** Every video that came in, in order (Drive a character: the character's and the actor's). */
  videos?: string[];
}

/**
 * The jobs a step's settings (with {{ }} filled in) ask for, given the items that come in. Pure.
 * `inFiles`: the incoming files by kind (a first frame, a photo, a voice).
 */
export function planJobs(kind: GenKind, c: Record<string, any>, inFiles: InFiles = {}): GenJob[] {
  const provider = String(c.provider || '');
  const media = kind === 'upscale' ? (c.media === 'image' || c.media === 'video' ? c.media : inFiles.video || !inFiles.image ? 'video' : 'image') : undefined;
  const model = modelFor(kind, c, media);
  const seed = Number(c.seed) > 0 ? Math.round(Number(c.seed)) : undefined;
  // (Your own service, Kea 0.152: its name and its price go with every job, for the estimate and the limit.)
  const svc = provider === 'custom' ? customServiceOf(c.service) : null;
  const own = provider === 'custom' ? { service: String(c.service || '').trim(), ...(svc && typeof svc.price?.amount === 'number' ? { unitPrice: svc.price.amount, unit: svc.price.unit } : {}) } : {};
  const base = { model, ...(seed ? { seed } : {}), ...own };
  if (kind === 'voice') {
    const format = c.format === 'mp3' && provider !== 'local' && provider !== 'gemini' ? 'mp3' : 'wav';
    // A dialogue (Kea 0.148): "Name: line" turns, each name with its own voice, in requests of whole turns.
    if (c.dialogue && (provider === 'elevenlabs' || provider === 'gemini')) {
      const { lines } = parseDialogue(String(c.text || ''), String(c.speakers || ''));
      const groups = chunkDialogue(lines, provider === 'gemini' ? VOICE_MAX.gemini : VOICE_MAX.dialogue);
      return groups.map((g) => ({
        kind,
        provider,
        label: clip(g.map((l) => `${l.speaker}: ${l.text}`).join(' '), 60),
        params: { ...base, ...(provider === 'elevenlabs' && model !== 'eleven_v3' ? { model: 'eleven_v4' } : {}), dialogue: g, format, stability: c.stability ?? (c.natural !== false ? naturalVoice('elevenlabs').stability : 0.5), ...(provider === 'gemini' ? { instructions: c.instructions || (c.natural !== false ? naturalVoice('gemini').instructions : '') } : {}) }
      }));
    }
    const text = c.spokenOnly !== false ? spokenText(c.text) : String(c.text || '').trim();
    const max = provider === 'local' ? VOICE_MAX.local : provider === 'openai' ? VOICE_MAX.openai : provider === 'gemini' ? VOICE_MAX.gemini : VOICE_MAX[model] || VOICE_MAX.elevenlabs;
    const parts = c.byLine ? text.split(/\n+/).flatMap((p) => chunkText(p, max)) : chunkText(text, max);
    return parts.map((t) => ({
      kind,
      provider,
      label: clip(t, 60),
      params: {
        ...base,
        text: t,
        format,
        speed: Number(c.speed) || 1,
        // (Kea 0.151: natural defaults where the person set nothing: a conversational direction, a little more
        // variation on ElevenLabs. The person's own settings always win.)
        ...(provider === 'local' ? { voice: c.kVoice || 'af_heart' } : provider === 'openai' ? { voice: c.oaVoice || 'marin', instructions: c.instructions || (c.natural !== false ? naturalVoice('openai').instructions : '') } : provider === 'gemini' ? { voice: c.gmVoice || 'Kore', instructions: c.instructions || (c.natural !== false ? naturalVoice('gemini').instructions : '') } : { voice: c.voice || '', stability: c.stability ?? (c.natural !== false ? naturalVoice('elevenlabs').stability : 0.5), ...(c.natural !== false ? { similarity: naturalVoice('elevenlabs').similarity, styleExaggeration: naturalVoice('elevenlabs').styleExaggeration } : {}) })
      }
    }));
  }
  if (kind === 'music' || kind === 'sfx') {
    const raw = String(c.prompt || '').trim();
    if (!raw) return [];
    // (Kea 0.151: music asks for a real intro and ending, a human feel and its length; the person's words first.)
    const prompt = kind === 'music' && c.craft !== false ? craftMusicPrompt(raw, { seconds: Number(c.seconds) || 30, instrumental: c.instrumental !== false, bpm: Number(c.bpm) || null, underVoice: !!c.underVoice }) : raw;
    return [{ kind, provider, label: clip(prompt, 60), params: { ...base, prompt, seconds: Number(c.seconds) || (kind === 'music' ? 30 : 2), ...(kind === 'music' ? { instrumental: c.instrumental !== false } : { loop: !!c.loop, influence: c.influence ?? 0.3 }) } }];
  }
  if (kind === 'image') {
    const all = String(c.prompt || '').trim();
    let prompts = c.split === 'notes' ? notesIn(all) : c.split === 'lines' ? all.split(/\n+/).map((l) => l.replace(/^\s*([-*•]|\d+[.)])\s*/, '').trim()).filter(Boolean) : all ? [all] : [];
    if (c.split === 'notes' || c.split === 'lines') prompts = prompts.slice(0, Math.max(1, Number(c.maxImages) || 6));
    const style = String(c.style || '').trim();
    // The craft floor (Kea 0.151): natural-look cues and no lettering in the picture, except for the lettering
    // providers, cut-outs and when the person turns it off.
    const craft = c.craft !== false && !['ideogram', 'recraft'].includes(provider) && !c.transparent;
    return prompts.map((p) => ({
      kind,
      provider,
      label: clip(p, 60),
      params: {
        ...base,
        // (One full stop between the description and the style, not "light.. Warm": ads stress test 2026-12-10.)
        prompt: ((x: string) => (craft ? craftVisualPrompt(x, 'image').prompt : x))(style ? `${p.trim().replace(/\.+$/, '')}${/[!?]$/.test(p.trim()) ? '' : '.'} ${style}` : p),
        aspect: c.aspect || '9:16',
        ...(provider === 'openai' ? { quality: c.quality || 'medium', transparent: !!c.transparent } : {}),
        ...(provider === 'ideogram' ? { quality: c.idQuality || 'medium', magicPrompt: c.magicPrompt || 'off', transparent: !!c.transparent } : {}),
        ...(provider === 'fal' && c.transparent ? { transparent: true } : {}), ...(provider === 'stability' ? { negative: c.negative || '', style: c.stylePreset || '' } : {}), ...(provider === 'gemini' ? { size: c.gmSize || '1K', ...(c.reference && inFiles.image ? { reference: inFiles.image } : {}) } : {}), ...(provider === 'higgsfield' ? { resolution: c.hfRes || '720p' } : {})
      }
    }));
  }
  if (kind === 'video') {
    const raw = String(c.prompt || '').trim();
    if (!raw) return [];
    const prompt = c.craft !== false ? craftVisualPrompt(raw, c.firstFrame && (inFiles.image || inFiles.imageUrl) ? 'motion' : 'video').prompt : raw;
    return [{ kind, provider, label: clip(prompt, 60), params: { ...base, prompt, aspect: c.aspect || '16:9', seconds: Number(c.seconds) || 5, resolution: c.resolution || '720p', audio: !!c.audio, ...(provider === 'kling' && c.hdr ? { hdr: true } : {}), creditPrice: Number(c.creditPrice) || 0, ...(c.firstFrame && inFiles.image ? { firstFrame: inFiles.image } : {}), ...(c.firstFrame && inFiles.imageUrl ? { firstFrameUrl: inFiles.imageUrl } : {}) } }];
  }
  // ---------- Kea 0.148's kinds: they work on what comes in ----------
  const lengthOf = (s?: number) => Math.max(1, Math.round(Number(s) || Number(c.seconds) || 10));
  const videoIn = inFiles.video;
  if (kind === 'lipsync') {
    const seconds = lengthOf(inFiles.audioSeconds);
    return [{ kind, provider, label: 'the voice on the video', params: { ...base, seconds, syncMode: c.syncMode || 'cut_off', ...(videoIn ? { video: videoIn } : {}), ...(inFiles.audio ? { audio: inFiles.audio } : {}) } }];
  }
  if (kind === 'upscale') {
    const seconds = lengthOf(inFiles.videoSeconds);
    return [{ kind, provider, label: media === 'image' ? 'the picture, bigger' : 'the video, bigger', params: { ...base, media, ...(media === 'video' ? { seconds } : {}), factor: Number(c.factor) === 4 ? 4 : 2, target: provider === 'runway' ? c.target || '2k' : c.svTarget || '1080p', creativity: Number(c.creativity) || 0, ...(media === 'video' && videoIn ? { video: videoIn } : {}), ...(media === 'image' && inFiles.image ? { image: inFiles.image } : {}) } }];
  }
  if (kind === 'interpolate') return [{ kind, provider, label: `the video at ${c.fps || 60} fps`, params: { ...base, seconds: lengthOf(inFiles.videoSeconds), fps: Number(c.fps) || 60, tpModel: c.tpModel || 'Apollo', ...(videoIn ? { video: videoIn } : {}) } }];
  if (kind === 'cutout') return [{ kind, provider, label: 'the picture, cut out', params: { ...base, ...(inFiles.image ? { image: inFiles.image } : {}) } }];
  if (kind === 'foley') {
    const prompt = String(c.prompt || '').trim();
    return [{ kind, provider, label: prompt ? clip(prompt, 60) : 'sound for the video', params: { ...base, prompt, negative: c.negative || '', seconds: lengthOf(inFiles.videoSeconds), ...(videoIn ? { video: videoIn } : {}) } }];
  }
  if (kind === 'vedit') {
    const prompt = String(c.prompt || '').trim();
    if (!prompt) return [];
    return [{ kind, provider, label: clip(prompt, 60), params: { ...base, prompt, aspect: c.aspect || '9:16', resolution: c.resolution || '720p', audio: !!c.audio, seconds: Math.min(30, lengthOf(inFiles.videoSeconds)), ...(videoIn ? { video: videoIn } : {}) } }];
  }
  if (kind === 'perform') {
    // The character: a picture that comes in, else the first video; the performance: the last video.
    const vids = inFiles.videos || (videoIn ? [videoIn] : []);
    const character = inFiles.image || (vids.length > 1 ? vids[0] : undefined);
    const drive = vids.length ? vids[vids.length - 1] : undefined;
    return [{ kind, provider, label: 'the character acts it out', params: { ...base, aspect: c.aspect || '9:16', body: c.body !== false, intensity: Number(c.intensity) || 3, seconds: Math.min(30, lengthOf(inFiles.videoSeconds)), ...(character ? { character } : {}), ...(drive && drive !== character ? { video: drive } : {}) } }];
  }
  if (kind === 'transcribe') {
    const file = inFiles.audio || videoIn;
    return [{ kind, provider, label: 'the transcript', params: { ...base, format: c.format || 'json', speakers: c.speakers !== false, numSpeakers: Number(c.numSpeakers) || 0, language: String(c.language || '').trim(), events: !!c.events, seconds: lengthOf(inFiles.audio ? inFiles.audioSeconds : inFiles.videoSeconds), ...(file ? { audio: file } : {}) } }];
  }
  if (kind === 'clone') return [{ kind, provider, label: `the voice “${clip(c.name, 30)}”`, params: { model: 'ivc', name: String(c.name || '').trim(), consent: c.consent === true, denoise: !!c.denoise, description: String(c.description || ''), ...(inFiles.audio ? { audio: inFiles.audio } : {}) } }];
  // Talking avatar.
  const script = spokenText(c.script);
  const seconds = inFiles.audioSeconds || Math.max(5, Math.round(script.length / 15));
  return [{ kind, provider, label: clip(script || 'voice that comes in', 60), params: { ...base, script, seconds, aspect: c.aspect || '9:16', resolution: c.resolution || '720p', avatarId: c.avatarId || '', voiceId: c.voiceId || '', perMinute: Number(c.perMinute) || 0, prompt: c.motion || '', ...(inFiles.image ? { photo: inFiles.image } : {}), ...(inFiles.audio ? { audio: inFiles.audio } : {}) } }];
}

// ---------- The estimate before a run ----------
/** A typical script's length, when the text isn't known until the run ({{ }} from an earlier step). */
export const GUESS_CHARS = 600;
/**
 * What a step would spend in one run, before it runs: the most it could send (pictures up to “At most”), at the price
 * cards. `times`: how many times it runs (once per item). Pure.
 */
export function estimateStep(type: string, config: Record<string, any>, times = 1): { dollars: number | null; text: string; guessed: boolean; live?: boolean } {
  const kind = KIND_OF_TYPE[type];
  if (!kind) return { dollars: 0, text: '', guessed: false };
  const c = { ...defaultConfig(type), ...config };
  if (c.provider === 'local') {
    const m = localModel(String(c.localModel || ''));
    return { dollars: 0, text: `made on this PC, free${m ? ` (${m.label} downloads once if it isn’t here: ${sizeText(m.size)})` : ''}`, guessed: false };
  }
  const wired = (v: any) => /\{\{/.test(String(v || ''));
  let jobs: GenJob[];
  let guessed = false;
  if (kind === 'voice' && wired(c.text)) {
    guessed = true;
    jobs = [{ kind, provider: c.provider, label: '', params: { model: modelFor(kind, c), chars: GUESS_CHARS } }];
  } else if (kind === 'image' && (wired(c.prompt) || c.split !== 'one')) {
    guessed = c.split !== 'one';
    const n = c.split === 'one' ? 1 : Math.max(1, Number(c.maxImages) || 6);
    const one = planJobs(kind, { ...c, prompt: 'x', split: 'one' })[0];
    jobs = Array.from({ length: n }, () => one);
  } else if (kind === 'avatar') {
    guessed = wired(c.script);
    jobs = planJobs(kind, { ...c, script: wired(c.script) ? 'x'.repeat(GUESS_CHARS) : c.script });
  } else jobs = planJobs(kind, { ...c, prompt: wired(c.prompt) ? 'x' : c.prompt || 'x' });
  // (The steps that work on a file that comes in are priced by its length, known only when it comes in: until then,
  // by the step's "Length for the estimate".)
  if (NEEDS_LENGTH.includes(kind)) guessed = true;
  const prices: JobPrice[] = jobs.map((j) => priceJob(kind, j.provider, j.params));
  const live = prices.some((p) => p.live);
  const unknown = prices.find((p) => p.dollars === null && !p.live);
  const each = prices.reduce((a, p) => a + (p.dollars || 0), 0);
  const total = Math.round(each * Math.max(1, times) * 100) / 100;
  const cap = Number(c.maxSpend) || 0;
  const capped = cap > 0 ? Math.min(total, cap) : total;
  const who = c.provider === 'custom' && String(c.service || '').trim() ? String(c.service).trim() : providerOf(c.provider)?.title || c.provider;
  const n = jobs.length * Math.max(1, times);
  const what = { voice: 'voice-over', music: 'music track', sfx: 'sound effect', image: 'picture', video: 'video clip', avatar: 'avatar video', lipsync: 'lip-synced video', upscale: 'upscale', interpolate: 'smoothed video', cutout: 'cut-out', foley: 'sound for a video', vedit: 'video edit', perform: 'character video', transcribe: 'transcript', clone: 'cloned voice' }[kind];
  const text = unknown
    ? `${who}: ${unknown.how}`
    : live
    ? `${who} prices it when it runs (at most $${cap.toFixed(2)})`
    : `${guessed ? 'up to ' : ''}${n} ${what}${n === 1 ? '' : 's'} on ${who}, about ${money(capped)}${cap > 0 && total > cap ? ` (stops at the $${cap.toFixed(2)} limit)` : ''}`;
  return { dollars: unknown ? null : live ? cap || null : capped, text, guessed, ...(live ? { live } : {}) };
}

// ---------- Assemble video: the edit plan, built from code (no AI) ----------
export interface AsmMedia {
  id: string;
  path: string;
  kind: 'audio' | 'image' | 'video';
  /** voice | music | sfx | image | clip | avatar */
  role: string;
  duration: number;
  hasAudio?: boolean;
}
export interface AsmOptions {
  /** The edit style (stylePresets.ts): 'free' (default; 'auto' too), a preset id as a starting point, or 'none'. */
  style?: string;
  /** Creative guidelines and format notes in plain words (Kea 0.151): they shape the style (craft.ts editFromNotes). */
  guidelines?: string;
  formatNotes?: string;
  /** The platforms it's made for (overlays kept clear of their UI). */
  platforms?: string[];
  /** The step's Advanced settings (styleOverrides reads the st* fields). */
  styleConfig?: Record<string, any>;
  /** Music beats (timeline seconds) to cut the pictures on. */
  beats?: number[];
  endCard?: { brand?: string; offer?: string; cta?: string };
  aspect?: string;
  kenBurns?: boolean;
  imageSeconds?: number;
  musicDb?: number;
  duck?: boolean;
  sfxDb?: number;
  captions?: boolean;
  fadeOut?: number;
}
export const FRAME: Record<string, { width: number; height: number }> = { '9:16': { width: 1080, height: 1920 }, '16:9': { width: 1920, height: 1080 }, '1:1': { width: 1080, height: 1080 } };

/** The role of a file that came in, from what the step that made it said, else from its type. */
export function roleOfFile(path: string, json: Record<string, any> = {}): string {
  if (json.role && ['voice', 'music', 'sfx', 'image', 'clip', 'avatar'].includes(json.role)) return json.role;
  const ext = String(path).toLowerCase().split('.').pop() || '';
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'].includes(ext)) return 'image';
  if (['wav', 'mp3', 'm4a', 'ogg', 'flac', 'aac', 'opus'].includes(ext)) return /music|song|beat|bed/i.test(path) ? 'music' : /sfx|whoosh|effect/i.test(path) ? 'sfx' : 'voice';
  if (['mp4', 'mov', 'webm', 'mkv'].includes(ext)) return 'clip';
  return '';
}

/**
 * The edit_plan for Assemble video. Voice-overs and avatar videos make the storyline (Main + Dialogue), back to back;
 * clips and pictures cover it on B-roll in order (pictures spread evenly with a slow zoom, clips at their length);
 * music runs under everything (ducked under speech); sound effects land on the cuts. Pure.
 */
export function assemblePlan(media: AsmMedia[], o: AsmOptions = {}): { plan: Record<string, any>; summary: { voice: number; avatar: number; images: number; clips: number; music: number; sfx: number; duration: number } } {
  const story = media.filter((m) => (m.role === 'voice' && m.kind === 'audio') || (m.role === 'avatar' && m.kind === 'video'));
  const visuals = media.filter((m) => (m.role === 'image' && m.kind === 'image') || ((m.role === 'clip' || (m.role === 'avatar' && m.kind !== 'video')) && m.kind === 'video') || (m.kind === 'video' && !['avatar', 'clip'].includes(m.role) && m.role !== 'voice'));
  const music = media.filter((m) => m.role === 'music' && m.hasAudio !== false && m.kind !== 'image');
  const sfx = media.filter((m) => m.role === 'sfx' && m.hasAudio !== false && m.kind !== 'image');
  const storyLen = story.reduce((a, m) => a + Math.max(0, m.duration || 0), 0);
  const clipLen = visuals.filter((m) => m.kind === 'video').reduce((a, m) => a + Math.max(0.5, m.duration || 4), 0);
  const nImg = visuals.filter((m) => m.kind === 'image').length;
  const fixed = Number(o.imageSeconds) > 0 ? Number(o.imageSeconds) : 0;
  const imgLen = fixed || (storyLen > 0 && nImg ? Math.max(1.5, (storyLen - clipLen) / nImg) : 4);
  const avatarOnMain = story.some((m) => m.role === 'avatar');
  const plan: Record<string, any> = { replace: true, settings: FRAME[o.aspect || '9:16'] || FRAME['9:16'], main: story.map((m) => ({ media_id: m.id })) };
  const broll: any[] = [];
  const cuts: number[] = [];
  let at = 0;
  visuals.forEach((m, k) => {
    const len = m.kind === 'image' ? imgLen : Math.max(0.5, m.duration || 4);
    // Over an avatar, pictures are cutaways (the face stays on screen between them): 3 s each, spread out.
    const start = avatarOnMain ? Math.max(0, ((k + 1) * storyLen) / (visuals.length + 1) - 1.5) : at;
    const dur = avatarOnMain ? Math.min(3, len) : len;
    const e: any = { media_id: m.id, at: Math.round(start * 100) / 100, duration: Math.round(dur * 100) / 100 };
    if (m.kind === 'image' && o.kenBurns !== false) e.ken_burns = k % 2 === 0 ? { from: { scale: 100 }, to: { scale: 112 } } : { from: { scale: 112 }, to: { scale: 100 } };
    broll.push(e);
    if (k > 0) cuts.push(e.at);
    at = start + dur;
  });
  if (broll.length) plan.broll = broll;
  const total = Math.max(storyLen, at);
  if (music.length) {
    let t = 0;
    const hasCard = !!(o.endCard?.brand || o.endCard?.offer || o.endCard?.cta) && o.style !== 'none';
    plan.music = music.map((m) => {
      const e: Record<string, any> = { media_id: m.id, at: Math.round(t * 100) / 100, duration: Math.round(Math.max(1, Math.min(m.duration || total, total - t || m.duration || total)) * 100) / 100, volume_db: o.musicDb ?? -18 };
      // In over two beats, out over a bar ending with the video (guardrails musicShape); the end card adds its time.
      const ms = musicShape({ musicSeconds: m.duration || total, total: total + (hasCard ? 2.5 : 0), beats: o.beats, startsAt: t, cardSeconds: hasCard ? 2.5 : undefined });
      e.fade_in = ms.fadeIn;
      e.fade_out = ms.fadeOut;
      t += m.duration || total;
      return e;
    });
    if (o.duck === false) plan.duck = false;
  }
  if (sfx.length) {
    const spots = cuts.length ? cuts : [0];
    plan.sfx = spots.map((t, k) => ({ media_id: sfx[k % sfx.length].id, at: Math.max(0, Math.round((t - 0.15) * 100) / 100), volume_db: o.sfxDb ?? -6 }));
  }
  if (o.captions && story.length) plan.captions = { karaoke: true };
  // Kea 0.151: free by default (the guidelines and notes shape it); a preset only as a starting point the person picked.
  const styleId = o.style === 'none' ? null : isFreeStyle(o.style) ? 'free' : styleById(o.style)?.id || 'free';
  if (o.guidelines?.trim()) plan.guidelines = o.guidelines.trim();
  if (o.formatNotes?.trim()) plan.format_notes = o.formatNotes.trim();
  if (o.platforms?.length) plan.platforms = o.platforms;
  if (styleId) {
    // The style moves the pictures (alternating pushes), sets the transitions and finishes the edit (Kea 0.150).
    for (const e of broll) delete e.ken_burns;
    plan.style = { id: styleId, ...styleOverrides(o.styleConfig || {}) };
    if (o.styleConfig?.stSeed) plan.seed = Number(o.styleConfig.stSeed) || 1;
    if (o.beats?.length && o.styleConfig?.stBeats !== false) plan.beats = o.beats;
    if (o.styleConfig?.stSfx === false) plan.sfx_auto = false;
  }
  const ec = o.endCard || {};
  if (styleId && (ec.brand || ec.offer || ec.cta)) plan.end_card = { brand: ec.brand || '', offer: ec.offer || '', cta: ec.cta || '' };
  else if (o.fadeOut && broll.length) plan.fade_out = o.fadeOut;
  return { plan, summary: { voice: story.filter((m) => m.role === 'voice').length, avatar: story.filter((m) => m.role === 'avatar').length, images: nImg, clips: visuals.length - nImg, music: music.length, sfx: sfx.length, duration: Math.round(total * 100) / 100 } };
}

/** Where Assemble video exports, and as what: an MP4 beside the project, or the mix as a sound file (Ad stress test 2026-12-09). Pure. */
export function assembleExport(project: string, c: Record<string, any>): { path: string; format: 'mp4' | 'wav' | 'm4a'; what: 'video' | 'sound' } {
  const format = c.exportAs === 'wav' || c.exportAs === 'm4a' ? c.exportAs : 'mp4';
  return { path: project.replace(/\.keavideo$/i, '') + `.${format}`, format, what: format === 'mp4' ? 'video' : 'sound' };
}

/** The media bin from the video editor's description ("- media m1 "name" [audio] 12.30 s … · C:\path"). Pure. */
export function readBin(doc: string): { id: string; name: string; kind: 'audio' | 'image' | 'video'; duration: number; hasAudio: boolean; path: string }[] {
  const out: ReturnType<typeof readBin> = [];
  for (const line of String(doc || '').split('\n')) {
    const m = /^- media (\S+) "(.*)" \[(audio|image|video)\](?: ([\d.]+) s)?(.*?) · (.+)$/.exec(line.trim());
    if (!m) continue;
    out.push({ id: m[1], name: m[2], kind: m[3] as any, duration: Number(m[4] || 0), hasAudio: m[3] === 'audio' || /with sound/.test(m[5]), path: m[6].trim() });
  }
  return out;
}

// ---------- The creator starter ----------
const node = (id: string, type: string, title: string, x: number, y: number, config: Record<string, any>): FlowNode => ({ id, type, title, x, y, config: { ...defaultConfig(type), ...config } });
export const CREATOR_SCRIPT_PROMPT =
  // (Ads stress test 2026-12-10: the judge scored 70–74. Every run's notes described motion or two moments ("then"),
  // which one picture can't show, asked for prices or buttons on screen against the "no text" style, described the
  // product differently in each shot, made up options, and ended on a vague call to action.)
  'Write a 30-second TikTok voice-over script about: {{ $text }}\nAnswer with only the script, no title or headings: 5 or 6 short spoken lines, each on its own line, about 75 words in all. The first line is a hook that stops the scroll. Use only the facts given above (names, prices, numbers, features, options); never add claims, choices, reviews or dates that aren’t there. The last line is one clear call to action, naming where to get it only if that was given.\nAfter each line put one picture note in square brackets, like [B-roll: a close-up of a glass of iced coffee on a sunlit kitchen counter, shallow focus]. Each note is one still photo of a single moment: the subject, the setting, the light and the framing; no motion and no "then". Never words, prices, buttons, screens with text or logos in a picture: the voice says those. When it is about a product, describe the product the same way, word for word, in every note it is in.';
if (!TEMPLATES.some((t) => t.id === 'creator-tiktok'))
  TEMPLATES.push({
    id: 'creator-tiktok',
    name: 'Script → voice-over → B-roll → TikTok',
    what: 'The AI writes a short script with a picture note for each line; your ElevenLabs voice reads it, your image provider makes a picture for each note and ElevenLabs a music bed; Assemble video builds the 9:16 edit and exports it, and “Make it a TikTok” adds captions. Runs on your own provider keys (Settings → Connections), with an estimate first.',
    make: (): Flow => ({
      v: 1,
      name: 'Script → voice-over → B-roll → TikTok',
      nodes: [
        node('n1', 'input', 'What it’s about', 60, 220, { mode: 'text', text: '' }),
        node('n2', 'ai', 'Write the script', 320, 220, { prompt: CREATOR_SCRIPT_PROMPT }),
        node('n3', 'gen-voice', 'Voice-over', 600, 80, { provider: 'elevenlabs', text: '{{ $text }}' }),
        node('n4', 'gen-image', 'B-roll pictures', 600, 240, { provider: 'openai', prompt: '{{ $text }}', split: 'notes', aspect: '9:16', maxImages: 6, quality: 'low', style: 'vertical photo, natural light, no text' }),
        node('n5', 'gen-music', 'Music bed', 600, 400, { provider: 'elevenlabs', prompt: 'Upbeat modern lo-fi beat for a short social video, light and positive, no vocals', seconds: 35 }),
        node('n6', 'gen-assemble', 'Assemble the video', 880, 240, { aspect: '9:16', export: true }),
        node('n7', 'module', 'Make it a TikTok', 1140, 240, { module: 'video', tool: 'social_cut', input: { rough_cut: false, punch_ins: false, caption_style: 'karaoke' } }),
        node('n8', 'save', 'Save the TikTok', 1400, 240, {})
      ],
      edges: [
        { from: 'n1', to: 'n2' },
        { from: 'n2', to: 'n3' },
        { from: 'n2', to: 'n4' },
        { from: 'n1', to: 'n5' },
        { from: 'n3', to: 'n6' },
        { from: 'n4', to: 'n6' },
        { from: 'n5', to: 'n6' },
        { from: 'n6', to: 'n7' },
        { from: 'n7', to: 'n8' }
      ]
    })
  });

/** The items a Generate step gives: one per file. */
export function genItems(kind: GenKind, job: GenJob, files: { path: string; kind: string; bytes?: number; seconds?: number }[], cost: number | null, extra: Record<string, any> = {}, meta: Record<string, any> | null = null): Item[] {
  const round = (d: number | null, n: number) => (d === null ? null : Math.round((d / n) * 10000) / 10000);
  // (Clone a voice gives no file: one item with the new voice id. Kea 0.148.)
  if (kind === 'clone') return meta?.voice_id ? [{ json: { kind: 'voice-id', role: ROLE.clone, provider: job.provider, voice_id: meta.voice_id, name: meta.name || job.params.name, ...(meta.requires_verification ? { requires_verification: true } : {}), cost: round(cost, 1), ...extra } }] : [];
  // (A transcript: its text for the next steps, {{ $text }}.)
  const said = kind === 'transcribe' && meta ? { text: meta.text ?? '', language: meta.language ?? null, words: meta.words ?? 0, speakers: meta.speakers ?? 0 } : {};
  const what = kind === 'voice' ? { text: job.params.text ?? (Array.isArray(job.params.dialogue) ? job.params.dialogue.map((l: any) => `${l.speaker}: ${l.text}`).join('\n') : '') } : kind === 'avatar' ? { script: job.params.script } : kind === 'transcribe' ? {} : { prompt: job.params.prompt };
  return files.map((f) => ({
    json: { kind: f.kind, role: roleOf(kind, f.kind), provider: job.provider, ...(job.params.model ? { model: job.params.model } : {}), ...what, ...said, ...(f.seconds ? { seconds: f.seconds } : {}), cost: round(cost, files.length), file: f.path.split(/[\\/]/).pop(), ...extra },
    files: [f.path]
  }));
}
