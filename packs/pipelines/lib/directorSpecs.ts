// Direct a video (Kea 0.149): the declarations of the directed production steps and their templates. Each stage is its
// own step, so people build their own flows; the "Direct a video" template wires them together:
//   Storyboard → Consistency bible → Voice, music and mix → Keyframes → Shots → Pick the best take → Polish
//   → Edit the cut → Review the cut → Export.
// Every step works on one production folder (production.json plus the storyboard, the bible, the files), passed on as
// the item's `production`, so a step can be run again (Continue after a restart) without paying twice. The pure logic
// is in directorCore.ts; what the steps do at run time in nodes/director.ts.
import type { FieldSpec, Flow, FlowNode, NodeSpec } from './types';
import { CATEGORIES, defaultConfig, registerSpec } from './specs';
import { TEMPLATES } from './format';
import { GEMINI_IMAGE_DEFAULT, NOT_VERIFIED, PROVIDERS, flagged, providerOf } from './genSpecs';
import { EXPORT_PRESETS, FORMATS, LOOKS, MIX_PRESETS, STYLE_PRESETS, estimateProduction, normalizeStoryboard, styleOverrides, type StageSettings } from './directorCore';
export { styleOverrides };

import { STYLE_FIELDS, STYLE_OPTIONS } from './styleFields';
export { STYLE_FIELDS, STYLE_OPTIONS };


if (!CATEGORIES.some((c) => c.id === 'direct')) CATEGORIES.push({ id: 'direct', label: 'Directing', color: '#f6aea9' });

const IN = [{ id: 'in', label: 'In' }];
const OUT = [{ id: 'out', label: 'Out' }];
const opts = (list: [string, string][]) => list.map(([value, label]) => ({ value, label }));
// (Audit 2026-12-11 H2: "Your own service" is left out. These stages have no field to name the service, so picking it
// failed at run time, after the storyboard was paid for. A Generate step with provider "custom" is the way to use one.)
export const directorProviders = (kind: string) => PROVIDERS.filter((p) => p.kinds.includes(kind as any) && p.id !== 'local' && p.id !== 'custom' && !(kind === 'voice' && p.id === 'openai')).map((p) => ({ value: p.id, label: flagged(p.id, p.title) }));
const providers = directorProviders;
const CONN = (key: string, label: string): FieldSpec => ({ key, type: 'text', label, default: '', advanced: true, placeholder: 'Default: “<Provider> key”', help: 'The Connection that holds your key for this provider (Settings → Connections). Empty: the usual name.' });
const MODEL = (help: string): FieldSpec => ({ key: 'model', type: 'model', label: 'Which AI', default: 'default', help });

/** A nominal production for the estimate before the storyboard exists: 8 shots of 4 seconds, one of them speaking. */
const NOMINAL = normalizeStoryboard({ title: 'x', cast: [{ name: 'A', kind: 'character', description: 'x' }], shots: Array.from({ length: 8 }, (_, i) => ({ seconds: 4, framing: 'x', camera: 'x', action: 'x', visual: 'x', cast: ['A'], line: i === 1 ? { speaker: 'A', text: 'one two three four five six' } : i % 2 ? { speaker: 'VO', text: 'one two three four five six seven' } : null, sfx: i === 0 ? ['whoosh'] : [] })) }).storyboard;
/** One stage's share of the nominal estimate, as a step's own estimate. */
function stageSpend(ids: string[], s: StageSettings) {
  const e = estimateProduction(NOMINAL, s);
  const mine = e.stages.filter((x) => ids.includes(x.id));
  if (mine.some((x) => x.dollars === null)) return { dollars: null, text: mine.find((x) => x.dollars === null)?.how || 'priced when it runs', guessed: true };
  const d = Math.round(mine.reduce((a, x) => a + (x.dollars || 0), 0) * 100) / 100;
  return { dollars: d, text: `about $${d.toFixed(2)} for 8 shots (the storyboard decides how many), within the production’s budget`, guessed: true };
}

export const DIRECTOR_SPECS: NodeSpec[] = [
  {
    type: 'dir-storyboard',
    title: 'Storyboard',
    what: 'Direct a video, step 1: the AI turns a brief into a treatment, cast, look and shot list (Storyboard.md), with the estimate; you check it first.',
    icon: 'Clapperboard',
    category: 'direct',
    inputs: IN,
    outputs: OUT,
    fields: [
      { key: 'brief', type: 'longtext', label: 'The brief', default: '{{ $text }}', required: true, expressions: true, placeholder: 'e.g. A 30-second ad for our cold brew: busy parent, calm first sip, warm morning light', help: 'What to make, for whom, and anything that must be in it. Products and people you have pictures of: name them (and give their pictures to the Consistency bible).' },
      { key: 'format', type: 'select', label: 'What to make', default: 'video', options: FORMATS.map((f) => ({ value: f.id, label: f.label })) },
      { key: 'aspect', type: 'select', label: 'Shape', default: '9:16', options: opts([['9:16', 'Tall 9:16 (TikTok, Reels, Shorts)'], ['16:9', 'Wide 16:9 (YouTube)'], ['1:1', 'Square 1:1'], ['4:5', 'Portrait 4:5 (Instagram and Facebook feed)']]) },
      { key: 'seconds', type: 'number', label: 'About how long (seconds)', default: 30, min: 5, max: 600 },
      { key: 'guidelines', type: 'longtext', label: 'Creative guidelines', default: '', expressions: true, placeholder: 'e.g. {{ $text }} from a research step, or: warm and unhurried, real people, no hard sell, handwritten captions', help: 'Rules for how it should look, sound and feel: from you, or from an earlier step (a research or AI step: use {{ }}). The AI follows them over its own defaults; nothing else fixes the format.' },
      { key: 'formatNotes', type: 'longtext', label: 'Format / reference notes', default: '', expressions: true, placeholder: 'e.g. trending: lo-fi POV morning routine, slow push-ins, handwritten captions', help: 'What is working now, references to borrow from (formats, pacing, transitions, text styles). Adapted to your brief, not copied.' },
      { key: 'preset', type: 'select', label: 'Edit style', default: 'free', options: STYLE_OPTIONS, help: 'Free: the AI decides the pace, transitions, captions, text, look and music from the brief and the guidelines. A preset is only a starting point the guidelines can change. The quality floor (clean type, nothing over the platform’s buttons, eased motion, no abrupt sound, natural script) always applies.' },
      { key: 'budget', type: 'number', label: 'Budget for the whole production ($)', default: 40, min: 0, max: 5000, help: 'Every paid step of this production together stops before going over it (on your own provider accounts). The estimate is shown before anything is made. 0: no limit (the pipeline’s daily limit still applies).' },
      { key: 'check', type: 'toggle', label: 'Let me check the storyboard first', default: true, help: 'The run waits while you read Storyboard.md; edit it in Kea if you like (shots, lines, the cast), save, then press Done. Nothing is paid for before that.' },
      MODEL('Default: Directing in Which AI does what (Settings → Pipelines), Claude unless you changed it.'),
      { key: 'shots', type: 'number', label: 'At most this many shots', default: '', min: 1, max: 40, advanced: true, placeholder: 'Default: the AI decides (at most 12)', help: 'More shots cut faster but each one is paid for in takes.' },
      { key: 'platforms', type: 'text', label: 'Made for', default: 'auto', advanced: true, expressions: true, placeholder: 'auto, or: tiktok, reels, shorts, youtube, linkedin, x', help: 'Text, captions and the end card are kept clear of these platforms’ buttons and captions (auto: from the shape: tall → TikTok, Reels, Shorts; wide → YouTube, LinkedIn, X).' },
      { key: 'scriptCheck', type: 'toggle', label: 'Check the script for AI-sounding lines', default: true, advanced: true, help: 'Contractions, plain words and no dash chains are fixed for free; lines that still sound written by an AI (hype words, stock phrases, lists of three, a robotic rhythm) are rewritten once by the AI, keeping every fact.' },
      { key: 'style', type: 'text', label: 'Look you want', default: '', advanced: true, expressions: true, placeholder: 'e.g. warm 35mm film, golden hour' },
      { key: 'audience', type: 'text', label: 'Who it’s for', default: '', advanced: true, expressions: true },
      { key: 'name', type: 'text', label: 'Production name', default: '', advanced: true, expressions: true, placeholder: 'Default: the storyboard’s title' },
      { key: 'folder', type: 'folder', label: 'Productions folder', default: '', advanced: true, help: 'Empty: a “Productions” folder inside the pipeline’s folder. Each production gets its own folder there.' }
    ],
    cost: 'ai',
    timeout: 1800,
    check: (c) => (Number(c.budget) > 0 && Number(c.budget) < 1 ? [{ level: 'warning', text: 'has a budget under $1: most productions need more.' }] : []),
    summary: (c) => `${FORMATS.find((f) => f.id === c.format)?.label || 'A video'} · ${c.aspect || '9:16'} · ~${c.seconds || 30} s${String(c.guidelines || '').trim() ? ' · with guidelines' : ''}${Number(c.budget) > 0 ? ` · budget $${Number(c.budget)}` : ''}`
  },
  {
    type: 'dir-bible',
    title: 'Consistency bible',
    what: 'Direct a video: the same people, product and look in every shot (descriptions, reference pictures, a seed).',
    icon: 'BookUser',
    category: 'direct',
    inputs: IN,
    outputs: OUT,
    fields: [
      { key: 'refs', type: 'files', label: 'Your reference pictures', default: [], help: 'Optional: pictures of your people and products, named after them as in the storyboard’s cast (“Mia.png”, “Bottle front.jpg”). Pictures that come in from the step before count too.' },
      { key: 'make', type: 'toggle', label: 'Make reference pictures for the rest', default: true, help: 'A character sheet (front, three-quarter, profile) for each person and a clean shot of each product without a picture of yours.' },
      { key: 'provider', type: 'select', label: 'Picture provider', default: 'openai', options: providers('image'), showIf: { key: 'make', equals: true } },
      { key: 'candidates', type: 'number', label: 'Pictures to choose from, each', default: 2, min: 1, max: 4, showIf: { key: 'make', equals: true } },
      { key: 'pick', type: 'select', label: 'Who picks', default: 'ai', options: opts([['ai', 'The AI picks the most faithful, clean one'], ['person', 'I pick'], ['first', 'Keep the first']]), showIf: { key: 'make', equals: true } },
      MODEL('The AI that picks (Judging & comparing in Which AI does what).'),
      { key: 'seed', type: 'number', label: 'Seed', default: 0, min: 0, advanced: true, help: '0: one made from the storyboard (the same production keeps the same seed).' },
      { key: 'quality', type: 'select', label: 'OpenAI quality', default: 'high', advanced: true, options: opts([['medium', 'Medium'], ['high', 'High']]), showIf: { key: 'provider', equals: 'openai' } },
      { key: 'gmModel', type: 'text', label: 'Gemini model', default: GEMINI_IMAGE_DEFAULT, advanced: true, showIf: { key: 'provider', equals: 'gemini' }, help: `Google’s model id. gemini-3.1-flash-image (Nano Banana 2) is verified; gemini-nano-banana-3 is ${NOT_VERIFIED}.` },
      { key: 'falModel', type: 'text', label: 'fal.ai model', default: 'bytedance/seedream/v5.5/text-to-image', advanced: true, showIf: { key: 'provider', equals: 'fal' } },
      CONN('connection', 'Connection (your key)')
    ],
    cost: 'outside',
    timeout: 3600,
    spend: (c) => (c.make === false ? { dollars: 0, text: 'your own pictures only', guessed: false } : stageSpend(['bible'], { refCandidates: Number(c.candidates) || 2, refProvider: c.provider, refConfig: { quality: c.quality, gmModel: c.gmModel, falModel: c.falModel } })),
    summary: (c) => (c.make === false ? 'Your reference pictures' : `${providerOf(c.provider)?.title || c.provider} · ${c.candidates || 2} each · ${c.pick === 'person' ? 'you pick' : c.pick === 'first' ? 'first' : 'the AI picks'}`)
  },
  {
    type: 'dir-sound',
    title: 'Voice, music and mix',
    what: 'Direct a video: the lines in each voice, music, sound effects, word-timed captions and the mix (−14 / −16 LUFS).',
    icon: 'AudioLines',
    category: 'direct',
    inputs: IN,
    outputs: OUT,
    fields: [
      { key: 'voiceProvider', type: 'select', label: 'Voices', default: 'elevenlabs', options: providers('voice') },
      { key: 'voice', type: 'text', label: 'Voice-over voice', default: '', placeholder: 'ElevenLabs voice id, or a Gemini voice (Kore)', help: 'The narrator. Empty: the provider’s default voice.' },
      { key: 'voices', type: 'longtext', label: 'Voices for the characters', default: '', placeholder: 'Mia = <voice id>\nSam = <voice id>', help: 'One line each, as named in the storyboard’s cast. A character without one uses the voice-over voice.' },
      { key: 'music', type: 'toggle', label: 'Music', default: true },
      { key: 'musicProvider', type: 'select', label: 'Music from', default: 'elevenlabs', options: providers('music'), showIf: { key: 'music', equals: true }, help: 'ElevenLabs music: commercial use on every plan except film, TV, radio and games (Enterprise); releasing on streaming services needs Creator or higher. Lyria (Google): about 2-minute songs.' },
      { key: 'sfx', type: 'toggle', label: 'Sound effects from the storyboard', default: true },
      { key: 'captions', type: 'toggle', label: 'Captions from the voice', default: true, help: 'ElevenLabs Scribe gives each word’s timing; the captions follow the voice exactly and an .srt is saved with the export.' },
      { key: 'mix', type: 'select', label: 'Mix for', default: 'social', options: MIX_PRESETS.map((m) => ({ value: m.id, label: m.label })) },
      { key: 'voiceModel', type: 'text', label: 'ElevenLabs voice model', default: 'eleven_v4', advanced: true },
      { key: 'natural', type: 'toggle', label: 'Natural voice settings', default: true, advanced: true, help: 'A relaxed, conversational read: a little more variation than the default (ElevenLabs), a plain-spoken direction (Gemini, OpenAI); dashes and shouting capitals evened out before reading.' },
      { key: 'musicDb', type: 'number', label: 'Music level where nobody speaks (dB)', default: '', advanced: true, placeholder: 'Default: the mix’s (−16 social, −22 podcast)' },
      { key: 'duckDepth', type: 'number', label: 'Music dips under the voice by (dB)', default: '', advanced: true, placeholder: 'Default: the mix’s (12)' },
      { key: 'attack', type: 'number', label: 'Dip starts this early (seconds)', default: '', advanced: true },
      { key: 'release', type: 'number', label: 'Music comes back over (seconds)', default: '', advanced: true },
      { key: 'target', type: 'number', label: 'Loudness target (LUFS)', default: '', advanced: true, placeholder: 'Default: the mix’s' },
      CONN('connection', 'ElevenLabs connection'),
      CONN('gmConnection', 'Google Gemini connection')
    ],
    cost: 'outside',
    timeout: 3600,
    spend: (c) => stageSpend(['voice', 'music', 'sfx', 'captions'], { voiceProvider: c.voiceProvider, music: c.music !== false, musicProvider: c.musicProvider, sfx: c.sfx !== false, captions: c.captions !== false }),
    summary: (c) => `${providerOf(c.voiceProvider)?.title || 'ElevenLabs'} voices${c.music !== false ? ' · music' : ''}${c.sfx !== false ? ' · sound effects' : ''} · ${MIX_PRESETS.find((m) => m.id === c.mix)?.label || ''}`
  },
  {
    type: 'dir-keyframes',
    title: 'Keyframes',
    what: 'Direct a video: the first frame of each shot from the bible, several to choose from, the best picked.',
    icon: 'Frame',
    category: 'direct',
    inputs: IN,
    outputs: OUT,
    fields: [
      { key: 'provider', type: 'select', label: 'Picture provider', default: 'openai', options: providers('image'), help: 'OpenAI (gpt-image-2.6) and Gemini (Nano Banana 3) take the bible’s reference pictures; Seedream 5.5 on fal.ai too.' },
      { key: 'candidates', type: 'number', label: 'Pictures per shot to choose from', default: 2, min: 1, max: 4 },
      { key: 'pick', type: 'select', label: 'Who picks', default: 'ai', options: opts([['ai', 'The AI picks'], ['person', 'I pick'], ['first', 'Keep the first']]) },
      MODEL('The AI that picks (Judging & comparing).'),
      { key: 'quality', type: 'select', label: 'OpenAI quality', default: 'high', advanced: true, options: opts([['medium', 'Medium'], ['high', 'High']]), showIf: { key: 'provider', equals: 'openai' } },
      { key: 'gmModel', type: 'text', label: 'Gemini model', default: GEMINI_IMAGE_DEFAULT, advanced: true, showIf: { key: 'provider', equals: 'gemini' }, help: `Google’s model id. gemini-3.1-flash-image (Nano Banana 2) is verified; gemini-nano-banana-3 is ${NOT_VERIFIED}.` },
      { key: 'gmSize', type: 'select', label: 'Gemini size', default: '2K', advanced: true, options: opts([['1K', '1K'], ['2K', '2K'], ['4K', '4K']]), showIf: { key: 'provider', equals: 'gemini' } },
      { key: 'falModel', type: 'text', label: 'fal.ai model', default: 'bytedance/seedream/v5.5/text-to-image', advanced: true, showIf: { key: 'provider', equals: 'fal' } },
      { key: 'frameSize', type: 'number', label: 'Picture size the AI judges at (pixels, long side)', default: 512, min: 128, max: 1568, advanced: true, help: 'Smaller uses less of your AI allowance; 512 shows faces, hands and text clearly enough to judge.' },
      CONN('connection', 'Connection (your key)')
    ],
    cost: 'outside',
    timeout: 3600,
    spend: (c) => stageSpend(['keyframes'], { keyCandidates: Number(c.candidates) || 2, keyProvider: c.provider, keyConfig: { quality: c.quality, gmModel: c.gmModel, gmSize: c.gmSize, falModel: c.falModel } }),
    summary: (c) => `${providerOf(c.provider)?.title || c.provider} · ${c.candidates || 2} per shot · ${c.pick === 'person' ? 'you pick' : c.pick === 'first' ? 'first' : 'the AI picks'}`
  },
  {
    type: 'dir-shots',
    title: 'Shots',
    what: 'Direct a video: each shot animated from its keyframe, several takes, long shots chained.',
    icon: 'Film',
    category: 'direct',
    inputs: IN,
    outputs: OUT,
    fields: [
      { key: 'provider', type: 'select', label: 'Video provider', default: 'runway', options: providers('video') },
      { key: 'rwModel', type: 'select', label: 'Runway model', default: 'seedance2_5', showIf: { key: 'provider', equals: 'runway' }, options: opts([['seedance2_5', 'Seedance 2.5 (best from a picture)'], ['kling_4', 'Kling 4.0'], ['gen4.5', 'Gen-4.5'], ['wan3', 'Wan 3'], ['h3_max', 'MiniMax H3 Max'], ['gemini_omni_flash_1.2', 'Gemini Omni Flash (cheapest)'], ['veo3.1', 'Veo 3.1'], ['seedance2_5_flash', 'Seedance 2.5 Flash']]) },
      { key: 'takes', type: 'number', label: 'Takes per shot', default: 1, min: 1, max: 4, help: 'One take: the judge checks it and asks for a retake only when it falls short. More takes give the judge a choice, at that many times the cost.' },
      { key: 'resolution', type: 'select', label: 'Resolution', default: '1080p', options: opts([['720p', '720p (then upscale)'], ['1080p', '1080p'], ['4k', '4K (Seedance, Kling 4.0, Omni)']]) },
      { key: 'audio', type: 'toggle', label: 'Sound from the video model', default: false, advanced: true, help: 'Off when there’s a voice-over or music (the sound step makes them). On: the model adds its own sound and the line (Seedance, Wan, Kling 4.0, Veo).' },
      { key: 'chain', type: 'toggle', label: 'Chain shots longer than the model allows', default: true, advanced: true },
      { key: 'klModel', type: 'text', label: 'Kling model', default: 'kling-4.0', advanced: true, showIf: { key: 'provider', equals: 'kling' } },
      { key: 'creditPrice', type: 'number', label: 'Your price per Luma credit ($)', default: 0, min: 0, advanced: true, showIf: { key: 'provider', equals: 'luma' } },
      { key: 'pollSeconds', type: 'number', label: 'Check for results every (seconds)', default: 10, min: 1, max: 120, advanced: true },
      CONN('connection', 'Connection (your key)')
    ],
    cost: 'outside',
    timeout: 7200,
    check: (c) => (c.provider === 'luma' && !(Number(c.creditPrice) > 0) ? [{ level: 'error', text: 'needs your price per Luma credit (Advanced).' }] : []),
    spend: (c) => stageSpend(['shots'], { takes: Number(c.takes) || 1, videoProvider: c.provider, videoConfig: { rwModel: c.rwModel, klModel: c.klModel, resolution: c.resolution, audio: !!c.audio, creditPrice: c.creditPrice } }),
    summary: (c) => `${providerOf(c.provider)?.title || c.provider}${c.provider === 'runway' ? ` ${c.rwModel || 'seedance2_5'}` : ''} · ${c.takes || 1} take${Number(c.takes || 1) === 1 ? '' : 's'} · ${c.resolution || '1080p'}`
  },
  {
    type: 'dir-pick',
    title: 'Pick the best take',
    what: 'Direct a video: an AI judge picks each shot’s best take; new takes when none clears the bar.',
    icon: 'Trophy',
    category: 'direct',
    inputs: IN,
    outputs: OUT,
    fields: [
      { key: 'pick', type: 'select', label: 'Who picks', default: 'ai', options: opts([['ai', 'The AI judge'], ['confirm', 'The AI suggests, I confirm (side by side)'], ['person', 'I pick (side by side)']]) },
      { key: 'bar', type: 'number', label: 'Quality bar (out of 10)', default: 6.5, min: 0, max: 10, help: 'A shot whose best take scores under this is made again (up to the retries). 0: always keep the best.' },
      { key: 'retries', type: 'number', label: 'Make new takes up to', default: 1, min: 0, max: 3, help: 'Times per shot. Each costs another set of takes and stays within the production budget.' },
      MODEL('The judge (Judging & comparing). Gemini watches whole clips; Claude looks at frames from each.'),
      { key: 'frames', type: 'number', label: 'Frames per take the judge sees', default: 3, min: 1, max: 6, advanced: true },
      { key: 'frameSize', type: 'number', label: 'Frame size (pixels, long side)', default: 512, min: 128, max: 1568, advanced: true, help: 'Smaller uses less of your AI allowance.' },
      { key: 'batch', type: 'number', label: 'Shots judged per request', default: 4, min: 1, max: 12, advanced: true, help: 'Several shots in one request: the bible and the rules are sent once. Lower it if your AI answers “too many pictures”.' },
      { key: 'judging', type: 'select', label: 'How the AI judges', default: 'scores', advanced: true, options: opts([['scores', 'Scores out of 10 (one request for several shots)'], ['pairwise', 'Art director: takes compared two at a time, both ways round (more reliable, more requests)']]), help: 'Art director: each comparison follows a checklist (composition, hierarchy, colour, type, motion, light, appeal, brand, platform, AI tells) and counts only what it says both ways round. When it wouldn’t sign off the best take, new takes get its note in their prompts (up to the retries). Its checklist weights are a first guess until they’re calibrated against your own ratings.' }
    ],
    cost: 'ai',
    timeout: 7200,
    spend: (c) => (Number(c.retries) > 0 ? { ...stageSpend(['retakes'], { retries: Number(c.retries) }), text: `up to ${stageSpend(['retakes'], { retries: Number(c.retries) }).text.replace(/^about /, '')} for retakes, only when no take clears the bar` } : { dollars: 0, text: 'no retakes', guessed: false }),
    summary: (c) => `${c.pick === 'person' ? 'You pick' : c.pick === 'confirm' ? 'The AI suggests, you confirm' : 'The AI judge'} · bar ${c.bar ?? 6.5}/10 · ${c.retries ?? 1} retr${Number(c.retries ?? 1) === 1 ? 'y' : 'ies'}`
  },
  {
    type: 'dir-polish',
    title: 'Polish',
    what: 'Direct a video: upscale, smoother motion and lip-sync, only where they help.',
    icon: 'Sparkles',
    category: 'direct',
    inputs: IN,
    outputs: OUT,
    fields: [
      { key: 'upscale', type: 'select', label: 'Upscale', default: 'auto', options: opts([['auto', 'Where the take is below the target'], ['all', 'Every shot'], ['off', 'Off']]) },
      { key: 'target', type: 'select', label: 'Target', default: '1080p', options: opts([['1080p', '1080p'], ['2160p', '4K']]), showIf: { key: 'upscale', equals: ['auto', 'all'] } },
      { key: 'smooth', type: 'select', label: 'Smoother motion', default: 'auto', options: opts([['auto', 'For tall and square videos (30 fps), not film'], ['on', 'Always (30 fps)'], ['off', 'Off (keep 24 fps)']]) },
      { key: 'lipsync', type: 'toggle', label: 'Lip-sync the shots where someone speaks', default: true },
      { key: 'consent', type: 'toggle', label: 'I have the right to use these faces and voices', default: false, showIf: { key: 'lipsync', equals: true }, help: 'Required for lip-sync. A likeness or voice of someone else needs their permission.' },
      { key: 'foley', type: 'toggle', label: 'Sound for each shot from its picture', default: false, advanced: true, help: 'fal.ai MMAudio: footsteps, pours, doors that match what happens on screen.' },
      { key: 'upProvider', type: 'select', label: 'Upscale with', default: 'fal', advanced: true, options: opts([['fal', 'Topaz on fal.ai'], ['runway', 'Magnific on Runway (video)']]) },
      { key: 'syModel', type: 'select', label: 'Lip-sync model', default: 'sync-3', advanced: true, options: opts([['sync-3', 'sync-3 (best)'], ['lipsync-2-pro', 'lipsync-2-pro'], ['react-1', 'react-1 (re-performs the expression)']]) },
      CONN('falConnection', 'fal.ai connection'),
      CONN('rwConnection', 'Runway connection'),
      CONN('syConnection', 'sync.so connection')
    ],
    cost: 'outside',
    timeout: 7200,
    check: (c) => (c.lipsync !== false && c.consent !== true ? [{ level: 'warning', text: 'will skip lip-sync until you confirm you have the right to use the faces and voices.' }] : []),
    spend: (c) => stageSpend([...(c.upscale !== 'off' ? ['upscale'] : []), ...(c.smooth !== 'off' ? ['smooth'] : []), ...(c.lipsync !== false ? ['lipsync'] : [])], { upscale: c.upscale !== 'off', smooth: c.smooth !== 'off', lipsync: c.lipsync !== false, polishConfig: { lipsync: { syModel: c.syModel } } }),
    summary: (c) => [c.upscale !== 'off' && `upscale to ${c.target === '2160p' ? '4K' : '1080p'}`, c.smooth !== 'off' && 'smoother motion', c.lipsync !== false && 'lip-sync'].filter(Boolean).join(' · ') || 'Nothing to do'
  },
  {
    type: 'dir-assemble',
    title: 'Edit the cut',
    what: 'Direct a video: the cut built in Kea’s video editor (order, transitions, one look, lines, ducked music, captions, loudness).',
    icon: 'Scissors',
    category: 'direct',
    inputs: IN,
    outputs: OUT,
    fields: [
      { key: 'style', type: 'select', label: 'Edit style', default: 'auto', options: [{ value: 'auto', label: 'The storyboard’s (free, or the preset picked there)' }, ...STYLE_PRESETS.map((x) => ({ value: x.id, label: `Start from: ${x.label}` })), { value: 'none', label: 'None (plain cut, as before)' }], help: 'Finishes the cut the way the storyboard’s edit and guidelines ask: pace, transitions, motion, captions, text, grade. The quality floor always applies.' },
      { key: 'look', type: 'select', label: 'Colour look', default: 'auto', options: [{ value: 'auto', label: 'The style’s (or the storyboard’s look)' }, ...LOOKS.map((l) => ({ value: l, label: l === 'none' ? 'None' : l === 'bw' ? 'Black and white' : l === 'teal' ? 'Teal and orange' : l[0].toUpperCase() + l.slice(1) }))] },
      { key: 'captions', type: 'select', label: 'Captions on the video', default: 'style', options: opts([['style', 'The style’s look'], ['boxed', 'White on a dark box'], ['none', 'None (the .srt is still saved)']]) },
      { key: 'open', type: 'toggle', label: 'Open it in the editor', default: false, help: 'Off: the cut is made in the background and saved; open it from the run log (or when you approve it).' },
      { key: 'fadeOut', type: 'number', label: 'Fade to black at the end (seconds)', default: 0.6, min: 0, max: 5, advanced: true },
      { key: 'transitions', type: 'toggle', label: 'Use the storyboard’s transitions', default: true, advanced: true },
      { key: 'leadTrim', type: 'number', label: 'Drop from the start of each clip (seconds)', default: 0.4, min: 0, max: 1, advanced: true, help: 'Video models often start on a still moment; the cut uses each clip from here, trimmed to its shot.' },
      ...STYLE_FIELDS
    ],
    timeout: 3600,
    summary: (c) => `${c.style && c.style !== 'auto' && c.style !== 'free' ? STYLE_PRESETS.find((x) => x.id === c.style)?.label || 'No style' : 'Style from the storyboard'}${c.look && c.look !== 'auto' ? ` · look: ${c.look}` : ''}${c.open === true ? ' · opens in the editor' : ''}`
  },
  {
    type: 'dir-review',
    title: 'Review the cut',
    what: 'Direct a video: the AI reviews the cut against the brief, the guidelines and the quality floor (platform UI, motion, type, transitions, sound, script, picture; Kea measures what it can), fixes flagged shots, then you approve.',
    icon: 'MessageSquareText',
    category: 'direct',
    inputs: IN,
    outputs: OUT,
    fields: [
      { key: 'rounds', type: 'number', label: 'Review rounds', default: 2, min: 0, max: 3, help: '0: no AI review, only your approval.' },
      { key: 'shots', type: 'number', label: 'Shots a round may make again', default: 2, min: 0, max: 6 },
      { key: 'approve', type: 'toggle', label: 'Ask me to approve the cut', default: true },
      MODEL('Default: Directing in Which AI does what. A Gemini connection watches the video itself.'),
      { key: 'sheetFrames', type: 'number', label: 'Frames per shot on the contact sheet', default: 2, min: 1, max: 4, advanced: true },
      { key: 'frameSize', type: 'number', label: 'Contact sheet size (pixels, long side)', default: 1280, min: 512, max: 1568, advanced: true }
    ],
    cost: 'ai',
    timeout: 7200,
    spend: (c) => (Number(c.rounds) > 0 && Number(c.shots) > 0 ? stageSpend(['review'], { reviewRounds: Number(c.rounds), reviewShots: Number(c.shots) }) : { dollars: 0, text: 'nothing made again', guessed: false }),
    summary: (c) => `${Number(c.rounds ?? 2) ? `${c.rounds ?? 2} round${Number(c.rounds ?? 2) === 1 ? '' : 's'}` : 'No AI review'}${c.approve !== false ? ' · then you approve' : ''}`
  },
  {
    type: 'dir-export',
    title: 'Export',
    what: 'Direct a video, last step: the cut exported per platform (size, frame rate, bitrate) with .srt captions.',
    icon: 'Upload',
    category: 'direct',
    inputs: IN,
    outputs: OUT,
    fields: [
      { key: 'platforms', type: 'text', label: 'Export for', default: 'auto', placeholder: 'auto, or: vertical, square, portrait, wide, wide4k, podcast', help: `auto: the cut’s own shape. Or a list from: ${EXPORT_PRESETS.map((p) => `${p.id} (${p.label})`).join('; ')}.` },
      { key: 'srt', type: 'toggle', label: 'Save the captions as .srt and .vtt', default: true },
      { key: 'quality', type: 'select', label: 'Quality', default: 'preset', advanced: true, options: opts([['preset', 'The platform’s bitrate'], ['high', 'Higher (×1.5)']]) }
    ],
    timeout: 3600,
    summary: (c) => `For ${String(c.platforms || 'auto') === 'auto' ? 'the cut’s shape' : c.platforms}${c.srt !== false ? ' · captions file' : ''}`
  }
];
for (const s of DIRECTOR_SPECS) registerSpec(s);

// ---------- Templates ----------
const node = (id: string, type: string, title: string, x: number, y: number, config: Record<string, any> = {}): FlowNode => ({ id, type, title, x, y, config: { ...defaultConfig(type), ...config } });
type Stage = [string, string, Record<string, any>];
function chainFlow(name: string, stages: Stage[]): Flow {
  const nodes = [node('n1', 'input', 'Your brief', 60, 240, { mode: 'text', text: '' }), ...stages.map(([type, title, config], i) => node(`n${i + 2}`, type, title, 300 + i * 240, i % 2 ? 320 : 160, config))];
  return { v: 1, name, nodes, edges: nodes.slice(1).map((n, i) => ({ from: nodes[i].id, to: n.id })) };
}
const FULL = (o: { format: string; aspect: string; seconds: number; budget: number; shots?: number; mix?: string; rwModel?: string; takes?: number; platforms?: string; lipsync?: boolean; smooth?: string; music?: boolean }): Stage[] => [
  ['dir-storyboard', 'Storyboard', { format: o.format, aspect: o.aspect, seconds: o.seconds, budget: o.budget, ...(o.shots ? { shots: o.shots } : {}) }],
  ['dir-bible', 'Consistency bible', {}],
  ['dir-sound', 'Voice, music and mix', { mix: o.mix || 'social', music: o.music !== false }],
  ['dir-keyframes', 'Keyframes', {}],
  ['dir-shots', 'Shots', { rwModel: o.rwModel || 'seedance2_5', takes: o.takes || 1 }],
  ['dir-pick', 'Pick the best take', {}],
  ['dir-polish', 'Polish', { lipsync: o.lipsync !== false, smooth: o.smooth || 'auto' }],
  ['dir-assemble', 'Edit the cut', {}],
  ['dir-review', 'Review the cut', {}],
  ['dir-export', 'Export', { platforms: o.platforms || 'auto' }]
];
export const DIRECTOR_TEMPLATES = [
  {
    id: 'director-from-research',
    name: 'From research to a video',
    what: 'Research notes in (what sells, what’s trending), an AI step turns them into creative guidelines, and Direct a video follows them: the format, pace, text and look come from the research, not a preset, with the quality floor always on (clean type, nothing under the platform’s buttons, eased motion, no abrupt sound, a natural script).',
    icon: 'Lightbulb',
    sample: 'Paste research notes, for example “trending: lo-fi POV morning routine, slow push-ins, handwritten captions; top products: simple, tactile, shown in real homes”, and write the brief in the Storyboard step.',
    make: () => {
      const f = chainFlow('From research to a video', [
        ['ai-write', 'Guidelines from the research', { instructions: 'From these research notes, write creative guidelines for a short video: 6–10 plain rules on what the best-performing products and videos share (look, pace, structure, on-screen text, sound, tone of voice). Rules only, no preamble.\n\nNotes:\n{{ $text }}', tone: 'plain', length: 'medium' }],
        ...FULL({ format: 'video', aspect: '9:16', seconds: 25, budget: 40 })
      ]);
      const sbNode = f.nodes.find((n) => n.type === 'dir-storyboard')!;
      sbNode.config = { ...sbNode.config, brief: '', guidelines: '{{ $text }}', formatNotes: `{{ $node["${f.nodes[0].id}"].text }}` };
      f.nodes[0].title = 'Research notes';
      return f;
    }
  },
  {
    id: 'director-video',
    name: 'Direct a video',
    what: 'From an idea to a finished video, with the AI directing: a storyboard you approve, a consistency bible so the same people and product appear in every shot, a keyframe and several takes per shot with an AI judge picking the best, upscaling and lip-sync, voice, music and a proper mix, the cut built in Kea’s video editor, a review that fixes weak shots, and exports for each platform. Runs on your own provider keys (Runway, OpenAI, ElevenLabs, fal.ai, sync.so), within a budget you set, with the estimate first.',
    icon: 'Clapperboard',
    sample: 'Type a brief, for example “A 30-second vertical video for our bakery’s new sourdough: early morning, flour dust, the first crusty slice”.',
    make: () => chainFlow('Direct a video', FULL({ format: 'video', aspect: '9:16', seconds: 30, budget: 40 }))
  },
  {
    id: 'director-ad',
    name: 'Direct an ad',
    what: 'A 15–60 second ad, directed: hook, problem, product, proof, call to action; the product exact in every shot (give it your product photos), Seedance 2.5 takes judged against the bible, a −14 LUFS mix with captions, exported tall and square.',
    icon: 'Megaphone',
    sample: 'Type the product and the offer, for example “Our cold brew concentrate, 20% off this week, for busy parents”.',
    make: () => chainFlow('Direct an ad', FULL({ format: 'ad', aspect: '9:16', seconds: 30, budget: 60, platforms: 'vertical, square' }))
  },
  {
    id: 'director-short',
    name: 'Direct a short film',
    what: 'A 1–5 minute short with dialogue: a script and shot list, a character sheet and a voice per character, every shot animated from an approved keyframe, lip-sync on the speaking shots, a film mix (−18 LUFS), a review of the whole cut, exported wide.',
    icon: 'Film',
    sample: 'Type the story, for example “Two old friends meet at a train station after 20 years; one of them is leaving for good”.',
    make: () => chainFlow('Direct a short film', FULL({ format: 'short', aspect: '16:9', seconds: 120, budget: 150, shots: 20, mix: 'film', smooth: 'off', platforms: 'wide' }))
  },
  {
    id: 'director-product',
    name: 'Product photos, directed',
    what: 'A set of product photos: your product cut out from your own photo, scenes written by the AI (hero, details, in use, lifestyle), four pictures per scene with the product as a reference, the AI picking for product fidelity (label, shape, colour), faithful upscaling, saved as PNGs.',
    icon: 'Camera',
    sample: 'Type the product and the mood, for example “Our ceramic pour-over coffee set, calm Scandinavian kitchen”. Give the bible step your product photo.',
    make: () =>
      chainFlow('Product photos, directed', [
        ['dir-storyboard', 'Storyboard', { format: 'product', aspect: '1:1', seconds: 18, budget: 15, shots: 6 }],
        ['dir-bible', 'Consistency bible', { make: true, candidates: 1 }],
        ['dir-keyframes', 'Photos', { candidates: 4, provider: 'openai' }],
        ['dir-polish', 'Upscale', { lipsync: false, smooth: 'off' }],
        ['dir-export', 'Save the photos', {}]
      ])
  },
  {
    id: 'director-podcast',
    name: 'Podcast or voice-over, directed',
    what: 'A podcast episode or voice-over: the AI writes the script in segments, each host in their own voice, a music bed and stings, ducked under the voices, mixed to −16 LUFS (Apple Podcasts), reviewed, exported as M4A with a transcript.',
    icon: 'Podcast',
    sample: 'Type the topic and hosts, for example “A 3-minute episode: Ana and Ben on why sourdough needs a starter”. Give each host a voice in the sound step.',
    make: () =>
      chainFlow('Podcast or voice-over, directed', [
        ['dir-storyboard', 'Script', { format: 'podcast', aspect: '16:9', seconds: 180, budget: 10, shots: 12 }],
        ['dir-sound', 'Voices, music and mix', { mix: 'podcast', sfx: false }],
        ['dir-assemble', 'Edit the episode', { captions: 'none' }],
        ['dir-review', 'Review the episode', { shots: 0 }],
        ['dir-export', 'Export', { platforms: 'podcast' }]
      ])
  },
  {
    id: 'director-music',
    name: 'Direct a music video',
    what: 'A music video: the song first (ElevenLabs music with sections, or Lyria), then a shot list mapped to its sections, a performer bible, shots cut on the beat, lyric captions from the song’s word timings, mastered at −14 LUFS.',
    icon: 'Music',
    sample: 'Type the song idea, for example “An upbeat indie-pop song about the first warm day of spring, with a female vocal”.',
    make: () =>
      chainFlow('Direct a music video', [
        ['dir-storyboard', 'Storyboard', { format: 'music', aspect: '16:9', seconds: 90, budget: 80, shots: 14 }],
        ['dir-bible', 'Consistency bible', {}],
        ['dir-sound', 'The song', { music: true, sfx: false }],
        ['dir-keyframes', 'Keyframes', {}],
        ['dir-shots', 'Shots', {}],
        ['dir-pick', 'Pick the best take', {}],
        ['dir-polish', 'Polish', { lipsync: true }],
        ['dir-assemble', 'Edit the cut', {}],
        ['dir-review', 'Review the cut', {}],
        ['dir-export', 'Export', { platforms: 'wide, vertical' }]
      ])
  }
];
for (const t of DIRECTOR_TEMPLATES) if (!TEMPLATES.some((x) => x.id === t.id)) TEMPLATES.push({ ...t, audience: 'creator' } as any);
