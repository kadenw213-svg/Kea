// Pipelines, phase 7 (Kea 0.136): the Generate steps' declarations and the pure parts of what they do, so tests load
// them directly. The steps:
// - Voice-over (ElevenLabs, OpenAI), Music and Sound effect (ElevenLabs), Image (OpenAI, Stability AI, FLUX on fal.ai or
//   Replicate, Google Gemini), Video clip (Runway, Kling, Luma) and Talking avatar (HeyGen, Hedra): each calls the
//   person's own account with their own key (a Connection, by name), never Kea's AI credits;
// - Assemble video (no AI): voice, clips, pictures, music and sound effects into a video project.
// Each Generate step shows its estimate before a run and has a spending limit per run (genPrices.ts). Its files are
// items ({ json: { kind, role, provider, cost… }, files: [path] }), so they flow into Save, an AI step or video steps.
// What they do at run time is in nodes/generate.ts (window side) and electron/pipelines/generate/ (the providers).
// Not built (research 2026-12-04, Appendix B): Suno and Udio (no usable API), Sora 2 (shut down), Veo and Imagen in the
// Gemini API (shut down).
import type { FieldSpec, Flow, FlowNode, Item, NodeSpec } from './types';
import { CATEGORIES, defaultConfig, registerSpec } from './specs';
import { TEMPLATES } from './format';
import { money, priceJob, type JobPrice } from './genPrices';
import { KOKORO_VOICES, localModel, localOptions, sizeText } from './localModels';
// (The other "On this PC" steps register with the Generate ones, wherever those are loaded.)
import './localSpecs';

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
export type GenKind = 'voice' | 'music' | 'sfx' | 'image' | 'video' | 'avatar';
export const PROVIDERS: ProviderInfo[] = [
  // A model on this PC (Kea 0.137, localModels.ts): free and private, never the default (a weaker model doesn't replace
  // a stronger default without a blind test). Music and pictures have none yet: research/2026-12-05-local-models.md.
  { id: 'local', title: 'On this PC (free)', host: '', kinds: ['voice'] },
  { id: 'elevenlabs', title: 'ElevenLabs', host: 'api.elevenlabs.io', kinds: ['voice', 'music', 'sfx'] },
  { id: 'openai', title: 'OpenAI', host: 'api.openai.com', kinds: ['voice', 'image'] },
  { id: 'stability', title: 'Stability AI', host: 'api.stability.ai', kinds: ['image'] },
  { id: 'fal', title: 'fal.ai (FLUX)', host: 'queue.fal.run', kinds: ['image'] },
  { id: 'replicate', title: 'Replicate (FLUX)', host: 'api.replicate.com, *.replicate.delivery', kinds: ['image'] },
  { id: 'gemini', title: 'Google Gemini', host: 'generativelanguage.googleapis.com', kinds: ['image'] },
  { id: 'runway', title: 'Runway', host: 'api.dev.runwayml.com', kinds: ['video'] },
  { id: 'kling', title: 'Kling', host: 'api-singapore.klingai.com', kinds: ['video'] },
  { id: 'luma', title: 'Luma', host: 'agents.lumalabs.ai', kinds: ['video'] },
  { id: 'heygen', title: 'HeyGen', host: 'api.heygen.com', kinds: ['avatar'] },
  { id: 'hedra', title: 'Hedra', host: 'api.hedra.com', kinds: ['avatar'] },
  // (Kea 0.143: many models behind one key; each job is priced by Higgsfield's own estimate, like Hedra.)
  { id: 'higgsfield', title: 'Higgsfield', host: 'api.higgsfield.ai', kinds: ['image', 'video'] }
];
export const providerOf = (id: string) => PROVIDERS.find((p) => p.id === id);
/** The Connection a step uses: its own setting, else "<Provider> key". */
export const connectionOf = (c: Record<string, any>) => String(c.connection || '').trim() || `${(providerOf(c.provider)?.title || c.provider || '').replace(/ \(.*\)$/, '')} key`;

const opts = (list: [string, string][]) => list.map(([value, label]) => ({ value, label }));
const providerField = (kind: GenKind, def: string): FieldSpec => ({
  key: 'provider',
  type: 'select',
  label: 'Provider',
  default: def,
  options: PROVIDERS.filter((p) => p.kinds.includes(kind)).map((p) => ({ value: p.id, label: p.title })),
  help: PROVIDERS.some((p) => p.id === 'local' && p.kinds.includes(kind))
    ? 'Runs on your own account with that provider, with your own key (Kea’s AI credits are never used for this), or “On this PC (free)”: a model that downloads once and runs here, nothing sent anywhere; good, but not as good as the best paid voices.'
    : 'Runs on your own account with that provider, with your own key. Kea’s AI credits are never used for this.'
});
const CONNECTION: FieldSpec = {
  key: 'connection',
  type: 'text',
  label: 'Connection (your key)',
  default: '',
  placeholder: 'e.g. ElevenLabs key',
  help: 'Leave it empty: the step uses “<Provider> key”, the name Kea gives a key you paste here or in Settings → Connections. Type another name only to use a second key. The key never goes into the pipeline file or to anyone else. Higgsfield gives a key id and a key secret: paste them as one, joined by a colon (id:secret).'
};
const EACH: FieldSpec = { key: 'each', type: 'toggle', label: 'Once for each item that comes in', default: false, help: 'For example, one voice-over for each script. Off: once, with everything that comes in.' };
const ASPECT: FieldSpec = { key: 'aspect', type: 'select', label: 'Shape', default: '9:16', options: opts([['9:16', 'Tall 9:16 (TikTok, Reels, Shorts)'], ['16:9', 'Wide 16:9 (YouTube)'], ['1:1', 'Square 1:1']]) };
const ADVANCED_COMMON = (kind: GenKind): FieldSpec[] => [
  { key: 'maxSpend', type: 'number', label: 'Spending limit for a run ($)', default: kind === 'video' || kind === 'avatar' ? 5 : 2, min: 0, max: 500, advanced: true, help: 'This step stops before sending anything that would take it over this, on your provider account, in one run. 0: no limit.' },
  { key: 'fileName', type: 'text', label: 'File names', default: '', advanced: true, expressions: true, placeholder: 'Default: the step’s name', help: 'Files are numbered when there are several: “Voice-over 2.wav”.' },
  { key: 'folder', type: 'folder', label: 'Folder', default: '', advanced: true, help: 'Empty: a “Generated” folder inside the pipeline’s folder.' },
  { key: 'pollSeconds', type: 'number', label: 'Check for the result every (seconds)', default: kind === 'video' || kind === 'avatar' ? 10 : 5, min: 1, max: 120, advanced: true },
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
/** The most characters one request takes. */
export const VOICE_MAX: Record<string, number> = { openai: 4000, eleven_v3: 5000, elevenlabs: 9500, local: 20000 };

// ---------- The steps ----------
const SPECS: NodeSpec[] = [
  {
    type: 'gen-voice',
    title: 'Voice-over',
    what: 'Turns text into spoken audio with ElevenLabs or OpenAI, on your own account (your key), or free on this PC with a local voice model (provider "local": Kokoro, English; it downloads once). Gives one sound file per piece of text (an item with kind "audio", role "voice"), ready for Assemble video or the video editor.',
    icon: 'Mic',
    category: 'generate',
    inputs: IN,
    outputs: OUT,
    fields: [
      providerField('voice', 'elevenlabs'),
      { ...CONNECTION, showIf: show(['elevenlabs', 'openai']) },
      { key: 'localModel', type: 'localmodel', task: 'text-to-speech', label: 'Voice model on this PC', default: 'tts/kokoro', options: localOptions('text-to-speech'), showIf: show('local'), help: 'Downloads once, the first time (Kea asks first), then works offline. English only.' },
      { key: 'kVoice', type: 'select', label: 'Voice', default: 'af_heart', showIf: show('local'), options: KOKORO_VOICES.map((v) => ({ value: v.id, label: v.label })) },
      { key: 'text', type: 'longtext', label: 'Text to say', default: '{{ $text }}', required: true, expressions: true, help: '{{ $text }}: the text that comes in (a script from an AI step).' },
      { key: 'spokenOnly', type: 'toggle', label: 'Leave out [notes] and headings', default: true, help: 'Picture notes like [B-roll: …], headings and “Hook:” labels aren’t read out.' },
      { key: 'voice', type: 'text', label: 'Voice (ElevenLabs voice id)', default: '6WwXjDDEMyNmFG95zycZ', showIf: show('elevenlabs'), help: 'Copy a voice id from your ElevenLabs voice library. The default is “Eldrin”, a crisp British voice.' },
      { key: 'oaVoice', type: 'select', label: 'Voice', default: 'marin', showIf: show('openai'), options: opts(['alloy', 'ash', 'ballad', 'cedar', 'coral', 'echo', 'fable', 'marin', 'nova', 'onyx', 'sage', 'shimmer', 'verse'].map((v) => [v, v[0].toUpperCase() + v.slice(1)])), help: 'OpenAI asks that listeners are told the voice is AI.' },
      EACH,
      { key: 'model', type: 'select', label: 'ElevenLabs model', default: 'eleven_multilingual_v2', advanced: true, showIf: show('elevenlabs'), options: opts([['eleven_multilingual_v2', 'Multilingual v2 ($0.08 / 1,000 characters)'], ['eleven_v3', 'Eleven v3, most expressive ($0.08)'], ['eleven_flash_v2_5', 'Flash v2.5, fast ($0.04)']]) },
      { key: 'oaModel', type: 'select', label: 'OpenAI model', default: 'gpt-4o-mini-tts', advanced: true, showIf: show('openai'), options: opts([['gpt-4o-mini-tts', 'gpt-4o-mini-tts (follows a speaking style)'], ['tts-1-hd', 'tts-1-hd'], ['tts-1', 'tts-1 (cheapest)']]), help: 'OpenAI retires these on 2027-01-06.' },
      { key: 'instructions', type: 'text', label: 'Speaking style', default: '', advanced: true, expressions: true, showIf: show('openai'), placeholder: 'e.g. Upbeat and warm, like a friendly creator', help: 'gpt-4o-mini-tts only.' },
      { key: 'speed', type: 'number', label: 'Speed', default: 1, min: 0.7, max: 1.5, advanced: true },
      { key: 'stability', type: 'number', label: 'Steadiness (0–1)', default: 0.5, min: 0, max: 1, advanced: true, showIf: show('elevenlabs'), help: 'Lower: more emotional range; higher: steadier.' },
      { key: 'format', type: 'select', label: 'File type', default: 'wav', advanced: true, options: opts([['wav', 'WAV (best for editing)'], ['mp3', 'MP3 (smaller)']]), help: 'On this PC: always WAV.' },
      { key: 'byLine', type: 'toggle', label: 'One file for each paragraph', default: false, advanced: true, help: 'So each line can be placed on its own in the video editor.' },
      ...ADVANCED_COMMON('voice')
    ],
    each: { key: 'each', iterate: true },
    cost: 'outside',
    timeout: 900,
    summary: (c) => `${providerOf(c.provider)?.title || c.provider} · ${clip(c.text, 40) || 'no text'}`
  },
  {
    type: 'gen-music',
    title: 'Music',
    what: 'Makes a music track from a description with ElevenLabs Music, on your own account. Gives a sound file (role "music") that Assemble video puts under the voice, ducked.',
    icon: 'Music',
    category: 'generate',
    inputs: IN,
    outputs: OUT,
    fields: [
      providerField('music', 'elevenlabs'),
      CONNECTION,
      { key: 'prompt', type: 'longtext', label: 'Describe the music', default: '', required: true, expressions: true, placeholder: 'e.g. Upbeat lo-fi beat with soft keys, 90 BPM, no vocals' },
      { key: 'seconds', type: 'number', label: 'Length (seconds)', default: 30, min: 3, max: 600 },
      { key: 'instrumental', type: 'toggle', label: 'Instrumental (no singing)', default: true },
      EACH,
      { key: 'model', type: 'select', label: 'Model', default: 'music_v2_5', advanced: true, options: opts([['music_v2_5', 'Music v2.5 (recommended)'], ['music_v2', 'Music v2']]) },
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
    what: 'Makes pictures from a description with OpenAI, Stability AI, FLUX (fal.ai or Replicate), Google Gemini or Higgsfield, on your own account. It can make one picture for each [B-roll: …] note in a script. Gives one image file per item (role "image").',
    icon: 'ImagePlus',
    category: 'generate',
    inputs: IN,
    outputs: OUT,
    fields: [
      providerField('image', 'openai'),
      CONNECTION,
      { key: 'prompt', type: 'longtext', label: 'Describe the picture', default: '', required: true, expressions: true, placeholder: 'e.g. A sunlit café table with an iced latte, photo' },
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
      { key: 'oaModel', type: 'select', label: 'OpenAI model', default: 'gpt-image-2', advanced: true, showIf: show('openai'), options: opts([['gpt-image-2', 'gpt-image-2'], ['gpt-image-2.6-flare', 'gpt-image-2.6 Flare (fast)'], ['gpt-image-2.6-sunburst', 'gpt-image-2.6 Sunburst (precise)']]) },
      { key: 'quality', type: 'select', label: 'Quality', default: 'medium', advanced: true, showIf: show('openai'), options: opts([['low', 'Low (about $0.006)'], ['medium', 'Medium (about $0.05)'], ['high', 'High (about $0.21)']]) },
      { key: 'transparent', type: 'toggle', label: 'Transparent background', default: false, advanced: true, showIf: show('openai') },
      { key: 'stModel', type: 'select', label: 'Stability model', default: 'core', advanced: true, showIf: show('stability'), options: opts([['core', 'Stable Image Core ($0.03)'], ['ultra', 'Stable Image Ultra ($0.08)'], ['sd3.5-large', 'SD 3.5 Large ($0.065)'], ['sd3.5-large-turbo', 'SD 3.5 Large Turbo ($0.04)'], ['sd3.5-medium', 'SD 3.5 Medium ($0.035)']]) },
      { key: 'negative', type: 'text', label: 'Leave out', default: '', advanced: true, showIf: show('stability'), placeholder: 'e.g. text, watermark, blurry' },
      { key: 'stylePreset', type: 'select', label: 'Style', default: '', advanced: true, showIf: show('stability'), options: opts([['', 'None'], ['photographic', 'Photographic'], ['cinematic', 'Cinematic'], ['digital-art', 'Digital art'], ['anime', 'Anime'], ['comic-book', 'Comic book'], ['3d-model', '3D model'], ['line-art', 'Line art']]) },
      { key: 'falModel', type: 'select', label: 'FLUX model', default: 'fal-ai/flux-2', advanced: true, showIf: show('fal'), options: opts([['fal-ai/flux-2', 'FLUX.2 [dev]'], ['fal-ai/flux-2/flash', 'FLUX.2 Flash (cheapest)'], ['fal-ai/flux-2-pro', 'FLUX.2 [pro]'], ['fal-ai/flux/schnell', 'FLUX.1 [schnell]'], ['fal-ai/flux/dev', 'FLUX.1 [dev]']]) },
      { key: 'repModel', type: 'select', label: 'FLUX model', default: 'black-forest-labs/flux-schnell', advanced: true, showIf: show('replicate'), options: opts([['black-forest-labs/flux-schnell', 'FLUX schnell ($0.003)'], ['black-forest-labs/flux-dev', 'FLUX dev ($0.025)'], ['black-forest-labs/flux-1.1-pro', 'FLUX 1.1 pro ($0.04)']]) },
      { key: 'gmModel', type: 'select', label: 'Gemini model', default: 'gemini-3.1-flash-image', advanced: true, showIf: show('gemini'), options: opts([['gemini-3.1-flash-image', 'Nano Banana 2 (3.1 Flash Image)'], ['gemini-nano-banana-2.1', 'Nano Banana 2.1'], ['gemini-3.1-flash-lite-image', 'Nano Banana 2 Lite'], ['gemini-3-pro-image', 'Nano Banana Pro']]) },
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
      ASPECT,
      { key: 'seconds', type: 'number', label: 'Length (seconds)', default: 5, min: 2, max: 30 },
      { key: 'firstFrame', type: 'toggle', label: 'Start from the picture that comes in', default: false, help: 'Animates the first image that comes in (Runway, Luma, Higgsfield).' },
      EACH,
      { key: 'rwModel', type: 'select', label: 'Runway model', default: 'gen4.5', advanced: true, showIf: show('runway'), options: opts([['gen4.5', 'Gen-4.5 ($0.12 a second)'], ['gen4_turbo', 'Gen-4 Turbo, from a picture ($0.05)'], ['veo3.1_fast', 'Veo 3.1 Fast ($0.10–0.15)'], ['veo3.1', 'Veo 3.1 ($0.20–0.40)']]) },
      { key: 'klModel', type: 'select', label: 'Kling model', default: 'kling-2.6', advanced: true, showIf: show('kling'), options: opts([['kling-2.6', 'Kling 2.6'], ['kling-2.5-turbo', 'Kling 2.5 Turbo'], ['kling-3.0', 'Kling 3.0'], ['kling-4.0', 'Kling 4.0']]) },
      { key: 'hfModel', type: 'select', label: 'Higgsfield model', default: 'kling-video/v3.0/pro/text-to-video', advanced: true, showIf: show('higgsfield'), options: opts([['kling-video/v3.0/pro/text-to-video', 'Kling 3.0 Pro (from a picture too)']]), help: 'Higgsfield prices each clip when it runs; Kea asks it first and stops if it’s over the spending limit. 3 to 15 seconds.' },
      { key: 'hfOther', type: 'text', label: 'Other Higgsfield model (its address from Higgsfield’s docs)', default: '', advanced: true, showIf: show('higgsfield'), placeholder: 'e.g. kling-video/v3.0/pro/image-to-video', help: 'Used instead of the model above. Kea sends the description, the length and the shape (and the picture that comes in, when “Start from the picture” is on).' },
      { key: 'resolution', type: 'select', label: 'Resolution', default: '720p', advanced: true, showIf: show(['kling', 'luma']), options: opts([['720p', '720p'], ['1080p', '1080p'], ['540p', '540p (Luma)'], ['360p', '360p draft (Luma)']]) },
      { key: 'audio', type: 'toggle', label: 'With sound', default: false, advanced: true, showIf: show(['kling', 'higgsfield']), help: 'Kling 2.6 makes sound at 1080p.' },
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
      { key: 'hdModel', type: 'select', label: 'Hedra model', default: 'hedra-character-3', advanced: true, showIf: show('hedra'), options: opts([['hedra-character-3', 'Character-3'], ['hedra-avatar', 'Avatar (long videos)']]) },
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
      { key: 'export', type: 'toggle', label: 'Also export a video file (MP4)', default: false, help: 'The next steps then get the video file instead of the project.' },
      { key: 'kenBurns', type: 'toggle', label: 'Slow zoom on pictures', default: true, advanced: true },
      { key: 'imageSeconds', type: 'number', label: 'Seconds per picture', default: 0, min: 0, max: 60, advanced: true, help: '0: spread the pictures evenly over the voice-over (4 s each when there’s none).' },
      { key: 'musicDb', type: 'number', label: 'Music volume (dB)', default: -18, min: -40, max: 0, advanced: true },
      { key: 'duck', type: 'toggle', label: 'Lower the music under speech', default: true, advanced: true },
      { key: 'sfxDb', type: 'number', label: 'Sound-effect volume (dB)', default: -6, min: -40, max: 6, advanced: true },
      { key: 'loudness', type: 'number', label: 'Loudness target (LUFS)', default: -14, min: -36, max: 0, advanced: true, help: '-14 suits TikTok, YouTube and Instagram. 0: leave the levels as they are.' },
      { key: 'captions', type: 'toggle', label: 'Captions from the voice-over', default: false, advanced: true, help: 'Transcribes the voice on this PC first (the speech model downloads once).' },
      { key: 'fadeOut', type: 'number', label: 'Fade to black at the end (seconds)', default: 0.5, min: 0, max: 5, advanced: true }
    ],
    check: (_c, ctx) => (ctx.inputs ? [] : [{ level: 'error', text: 'has nothing coming into it. Link the Voice-over, Image, Music or Video clip steps to it.' }]),
    timeout: 3600,
    summary: (c) => `${c.aspect || '9:16'}${c.export ? ' · exports MP4' : ' · a video project'}`
  }
];
for (const s of SPECS) {
  if (s.type !== 'gen-assemble') s.spend = (c, times) => estimateStep(s.type, c, times);
  registerSpec(s);
}
export const GEN_TYPES = SPECS.map((s) => s.type);
export const KIND_OF_TYPE: Record<string, GenKind> = { 'gen-voice': 'voice', 'gen-music': 'music', 'gen-sfx': 'sfx', 'gen-image': 'image', 'gen-video': 'video', 'gen-avatar': 'avatar' };
const ROLE: Record<GenKind, string> = { voice: 'voice', music: 'music', sfx: 'sfx', image: 'image', video: 'clip', avatar: 'avatar' };
export const roleOf = (kind: GenKind) => ROLE[kind];

// ---------- Jobs: what one run of a step asks for ----------
export interface GenJob {
  kind: GenKind;
  provider: string;
  /** What's sent (provider-neutral; the adapter maps it). */
  params: Record<string, any>;
  /** What it's about, for the item and the run log. */
  label: string;
}

const modelFor = (kind: GenKind, c: Record<string, any>) => {
  if (kind === 'voice') return c.provider === 'local' ? c.localModel || 'tts/kokoro' : c.provider === 'openai' ? c.oaModel || 'gpt-4o-mini-tts' : c.model || 'eleven_multilingual_v2';
  if (kind === 'music') return c.model || 'music_v2_5';
  if (c.provider === 'higgsfield') return String(c.hfOther || '').trim() || c.hfModel || (kind === 'image' ? 'higgsfield-ai/soul/standard' : 'kling-video/v3.0/pro/text-to-video');
  if (kind === 'image') return ({ openai: c.oaModel || 'gpt-image-2', stability: c.stModel || 'core', fal: c.falModel || 'fal-ai/flux-2', replicate: c.repModel || 'black-forest-labs/flux-schnell', gemini: c.gmModel || 'gemini-3.1-flash-image' } as Record<string, string>)[c.provider];
  if (kind === 'video') return ({ runway: c.rwModel || 'gen4.5', kling: c.klModel || 'kling-2.6', luma: 'ray-3.2' } as Record<string, string>)[c.provider];
  if (kind === 'avatar') return c.provider === 'hedra' ? c.hdModel || 'hedra-character-3' : '';
  return '';
};

/**
 * The jobs a step's settings (with {{ }} filled in) ask for, given the items that come in. Pure.
 * `inFiles`: the incoming files by kind (a first frame, a photo, a voice).
 */
export function planJobs(kind: GenKind, c: Record<string, any>, inFiles: { image?: string; audio?: string; imageUrl?: string; audioSeconds?: number } = {}): GenJob[] {
  const provider = String(c.provider || '');
  const model = modelFor(kind, c);
  const seed = Number(c.seed) > 0 ? Math.round(Number(c.seed)) : undefined;
  const base = { model, ...(seed ? { seed } : {}) };
  if (kind === 'voice') {
    const text = c.spokenOnly !== false ? spokenText(c.text) : String(c.text || '').trim();
    const max = provider === 'local' ? VOICE_MAX.local : provider === 'openai' ? VOICE_MAX.openai : model === 'eleven_v3' ? VOICE_MAX.eleven_v3 : VOICE_MAX.elevenlabs;
    const parts = c.byLine ? text.split(/\n+/).flatMap((p) => chunkText(p, max)) : chunkText(text, max);
    return parts.map((t) => ({
      kind,
      provider,
      label: clip(t, 60),
      params: { ...base, text: t, format: c.format === 'mp3' && provider !== 'local' ? 'mp3' : 'wav', speed: Number(c.speed) || 1, ...(provider === 'local' ? { voice: c.kVoice || 'af_heart' } : provider === 'openai' ? { voice: c.oaVoice || 'marin', instructions: c.instructions || '' } : { voice: c.voice || '', stability: c.stability ?? 0.5 }) }
    }));
  }
  if (kind === 'music' || kind === 'sfx') {
    const prompt = String(c.prompt || '').trim();
    if (!prompt) return [];
    return [{ kind, provider, label: clip(prompt, 60), params: { ...base, prompt, seconds: Number(c.seconds) || (kind === 'music' ? 30 : 2), ...(kind === 'music' ? { instrumental: c.instrumental !== false } : { loop: !!c.loop, influence: c.influence ?? 0.3 }) } }];
  }
  if (kind === 'image') {
    const all = String(c.prompt || '').trim();
    let prompts = c.split === 'notes' ? notesIn(all) : c.split === 'lines' ? all.split(/\n+/).map((l) => l.replace(/^\s*([-*•]|\d+[.)])\s*/, '').trim()).filter(Boolean) : all ? [all] : [];
    if (c.split === 'notes' || c.split === 'lines') prompts = prompts.slice(0, Math.max(1, Number(c.maxImages) || 6));
    const style = String(c.style || '').trim();
    return prompts.map((p) => ({
      kind,
      provider,
      label: clip(p, 60),
      params: { ...base, prompt: style ? `${p}. ${style}` : p, aspect: c.aspect || '9:16', ...(provider === 'openai' ? { quality: c.quality || 'medium', transparent: !!c.transparent } : {}), ...(provider === 'stability' ? { negative: c.negative || '', style: c.stylePreset || '' } : {}), ...(provider === 'gemini' ? { size: c.gmSize || '1K', ...(c.reference && inFiles.image ? { reference: inFiles.image } : {}) } : {}), ...(provider === 'higgsfield' ? { resolution: c.hfRes || '720p' } : {}) }
    }));
  }
  if (kind === 'video') {
    const prompt = String(c.prompt || '').trim();
    if (!prompt) return [];
    return [{ kind, provider, label: clip(prompt, 60), params: { ...base, prompt, aspect: c.aspect || '16:9', seconds: Number(c.seconds) || 5, resolution: c.resolution || '720p', audio: !!c.audio, creditPrice: Number(c.creditPrice) || 0, ...(c.firstFrame && inFiles.image ? { firstFrame: inFiles.image } : {}), ...(c.firstFrame && inFiles.imageUrl ? { firstFrameUrl: inFiles.imageUrl } : {}) } }];
  }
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
  const prices: JobPrice[] = jobs.map((j) => priceJob(kind, j.provider, j.params));
  const live = prices.some((p) => p.live);
  const unknown = prices.find((p) => p.dollars === null && !p.live);
  const each = prices.reduce((a, p) => a + (p.dollars || 0), 0);
  const total = Math.round(each * Math.max(1, times) * 100) / 100;
  const cap = Number(c.maxSpend) || 0;
  const capped = cap > 0 ? Math.min(total, cap) : total;
  const who = providerOf(c.provider)?.title || c.provider;
  const n = jobs.length * Math.max(1, times);
  const what = { voice: 'voice-over', music: 'music track', sfx: 'sound effect', image: 'picture', video: 'video clip', avatar: 'avatar video' }[kind];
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
    plan.music = music.map((m) => {
      const e = { media_id: m.id, at: Math.round(t * 100) / 100, duration: Math.round(Math.max(1, Math.min(m.duration || total, total - t || m.duration || total)) * 100) / 100, volume_db: o.musicDb ?? -18 };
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
  if (o.fadeOut && broll.length) plan.fade_out = o.fadeOut;
  return { plan, summary: { voice: story.filter((m) => m.role === 'voice').length, avatar: story.filter((m) => m.role === 'avatar').length, images: nImg, clips: visuals.length - nImg, music: music.length, sfx: sfx.length, duration: Math.round(total * 100) / 100 } };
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
  'Write a 30-second TikTok voice-over script about: {{ $text }}\nAnswer with only the script, no title or headings: 5 or 6 short spoken lines, each on its own line, the first one a hook. After each line put a note in square brackets saying what picture goes with it, like [B-roll: a close-up of iced coffee being poured].';
if (!TEMPLATES.some((t) => t.id === 'creator-tiktok'))
  TEMPLATES.push({
    id: 'creator-tiktok',
    name: 'Script → voice-over → B-roll → TikTok',
    what: 'The AI writes a short script with a picture note for each line; your ElevenLabs voice reads it, your image provider makes a picture for each note and ElevenLabs a music bed; Assemble video builds the 9:16 edit and exports it, and “Make it a TikTok” adds captions. Runs on your own provider keys (Settings → Pipelines → Connections), with an estimate first.',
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
export function genItems(kind: GenKind, job: GenJob, files: { path: string; kind: string; bytes?: number }[], cost: number | null, extra: Record<string, any> = {}): Item[] {
  return files.map((f) => ({
    json: { kind: f.kind, role: ROLE[kind], provider: job.provider, ...(job.params.model ? { model: job.params.model } : {}), [kind === 'voice' ? 'text' : kind === 'avatar' ? 'script' : 'prompt']: kind === 'voice' ? job.params.text : kind === 'avatar' ? job.params.script : job.params.prompt, cost: cost === null ? null : Math.round((cost / files.length) * 10000) / 10000, file: f.path.split(/[\\/]/).pop(), ...extra },
    files: [f.path]
  }));
}
