// Pipelines, "On this PC (free)" (Kea 0.137): the steps that run on a model on this PC, nothing sent anywhere.
// - Transcribe: sound or video files to text with times (Whisper; the speech model downloads once).
// - AI step (on this PC): a small text model for simple jobs (sort, pull out fields, summarise). Clearly less capable
//   than the AI step, which stays the default for anything that matters.
// - Read text in pictures: OCR with the English reader that comes with Kea (no download).
// Voice-over "On this PC" is a provider of the Generate step (genSpecs.ts). The run functions are in nodes/local.ts;
// the models in localModels.ts. Declarations and pure helpers only, so the tests load this directly.
import type { NodeSpec } from './types';
import { registerSpec } from './specs';
import { localModel, localOptions, sizeText } from './localModels';

const IN = [{ id: 'in', label: 'In' }];
const OUT = [{ id: 'out', label: 'Out' }];
const clip = (s: any, n = 50) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};
const modelName = (key: string) => localModel(key)?.label || key;

export const AUDIO_VIDEO = /\.(wav|mp3|m4a|aac|ogg|oga|opus|flac|mp4|m4v|mov|webm|mkv)$/i;
export const PICTURE = /\.(png|jpe?g|webp|bmp|gif)$/i;

const SPECS: NodeSpec[] = [
  {
    type: 'transcribe',
    title: 'Transcribe (on this PC)',
    what: 'Turns sound and video files into text with times, on this PC with Whisper (free, nothing sent anywhere; the speech model downloads once). Gives one item per file: its text, the timed phrases (and every word, with a word-timing model), and a captions file (.srt) when asked.',
    icon: 'AudioLines',
    category: 'ai',
    inputs: IN,
    outputs: OUT,
    fields: [
      { key: 'localModel', type: 'localmodel', task: 'speech-to-text', label: 'Speech model on this PC', default: 'speech/base-words', options: localOptions('speech-to-text'), help: 'Downloads once, the first time (Kea asks first). The “times every word” models suit captions and cutting to a script.' },
      { key: 'timing', type: 'select', label: 'Times', default: 'phrases', options: [{ value: 'phrases', label: 'For each phrase' }, { value: 'words', label: 'For every word (needs a word-timing model)' }, { value: 'none', label: 'None, just the text' }] },
      { key: 'srt', type: 'toggle', label: 'Also save captions (.srt)', default: false, help: 'Next to the pipeline (or the folder below), one for each file.' },
      { key: 'files', type: 'files', label: 'Files to transcribe', default: [], advanced: true, help: 'Used as well as the sound and video files that come in.' },
      { key: 'folder', type: 'folder', label: 'Folder for captions', default: '', advanced: true, help: 'Empty: the pipeline’s folder.' },
      { key: 'maxFiles', type: 'number', label: 'At most this many files', default: 20, min: 1, max: 500, advanced: true }
    ],
    check: (c, ctx) => (ctx.inputs || (Array.isArray(c.files) && c.files.length) ? [] : [{ level: 'error', text: 'has nothing to transcribe. Link a step that gives sound or video files (a Voice-over, a recording), or choose files under Advanced.' }]),
    timeout: 3600,
    summary: (c) => `${modelName(String(c.localModel || ''))}${c.srt ? ' · saves captions' : ''}`
  },
  {
    type: 'ai-local',
    title: 'AI step (on this PC)',
    what: 'A small AI model on this PC does a simple text job: sort into groups, pull out fields, a short summary, a quick rewrite. Free and private (nothing leaves this PC; the model downloads once), but much less capable than the AI step: for writing, research, editing files and anything that matters, use the AI step (type "ai"). It reads the text of what comes in and gives back its answer as text (and fields, when asked for).',
    icon: 'Cpu',
    category: 'ai',
    inputs: IN,
    outputs: OUT,
    fields: [
      { key: 'prompt', type: 'longtext', label: 'What it should do', default: '', required: true, expressions: true, placeholder: 'e.g. Is this message a question, a complaint or praise? Answer with one word.', help: 'Keep it simple and specific. What comes in is added after your instructions (unless you place it yourself with {{ $text }}).' },
      { key: 'localModel', type: 'localmodel', task: 'text', label: 'Model on this PC', default: 'llm/light', options: localOptions('text'), help: 'Downloads once, the first time (Kea asks first). Bigger is better but slower.' },
      { key: 'each', type: 'toggle', label: 'Once for each item that comes in', default: true, help: 'Off: once, with everything that comes in.' },
      { key: 'fields', type: 'text', label: 'Answer as fields', default: '', advanced: true, placeholder: 'e.g. name, email, topic', help: 'Names separated by commas: the answer comes back as these fields (on the item’s json), always filled in.' },
      { key: 'system', type: 'longtext', label: 'Background for the model', default: '', advanced: true, help: 'Who it is and the rules it follows, e.g. “You sort customer emails for a bakery.”' },
      { key: 'maxTokens', type: 'number', label: 'Longest answer (words, about)', default: 300, min: 10, max: 2000, advanced: true },
      { key: 'temperature', type: 'number', label: 'Creativity (0–1)', default: 0.2, min: 0, max: 1, advanced: true, help: 'Low: the same answer each time, best for sorting and fields.' }
    ],
    each: { key: 'each', iterate: true },
    timeout: 900,
    summary: (c) => `${clip(c.prompt) || 'No instructions yet'} · ${modelName(String(c.localModel || ''))}`
  },
  {
    type: 'ocr',
    title: 'Read text in pictures (on this PC)',
    what: 'Reads the text in pictures (photos of pages, screenshots, receipts) on this PC, with the English text reader that comes with Kea: free, no download, nothing sent anywhere. Gives one item per picture with its text. For handwriting or other languages, an AI step reads better.',
    icon: 'ScanText',
    category: 'ai',
    inputs: IN,
    outputs: OUT,
    fields: [
      { key: 'files', type: 'files', label: 'Pictures to read', default: [], advanced: true, help: 'Used as well as the pictures that come in.' },
      { key: 'minConfidence', type: 'number', label: 'Leave out text it’s less sure of than (%)', default: 0, min: 0, max: 100, advanced: true, help: '0: keep everything it read.' }
    ],
    check: (c, ctx) => (ctx.inputs || (Array.isArray(c.files) && c.files.length) ? [] : [{ level: 'error', text: 'has no pictures to read. Link a step that gives pictures, or choose files under Advanced.' }]),
    timeout: 900,
    summary: () => 'English, on this PC'
  }
];
for (const s of SPECS) registerSpec(s);
export const LOCAL_TYPES = SPECS.map((s) => s.type);

// ---------- Pure helpers ----------
/** Captions (.srt) from timed phrases. */
export function srtOf(segments: { text: string; start: number; end: number }[]): string {
  const ts = (s: number) => {
    const ms = Math.max(0, Math.round(s * 1000));
    const p = (n: number, w = 2) => String(n).padStart(w, '0');
    return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
  };
  return segments
    .filter((s) => s.text.trim())
    .map((s, i) => `${i + 1}\n${ts(s.start)} --> ${ts(Math.max(s.end, s.start + 0.3))}\n${s.text.trim()}\n`)
    .join('\n');
}

/** The prompt a local text model gets: the instructions, then what comes in (unless the prompt already places it). */
export function localPrompt(prompt: string, rawPrompt: string, input: string): string {
  const p = String(prompt || '').trim();
  if (/\{\{/.test(String(rawPrompt || '')) || !String(input || '').trim()) return p;
  return `${p}\n\nThe text:\n"""\n${String(input).trim().slice(0, 12000)}\n"""`;
}

/** "name, email" → a JSON schema whose answer always has those fields (strings). */
export function fieldsSchema(fields: string): { names: string[]; schema: Record<string, any> | null } {
  const names = [...new Set(String(fields || '').split(',').map((x) => x.trim()).filter(Boolean))].slice(0, 20);
  if (!names.length) return { names, schema: null };
  return { names, schema: { type: 'object', properties: Object.fromEntries(names.map((n) => [n, { type: 'string' }])), required: names } };
}

/** What a step's model download needs, for the estimate and the step card: "free · Kokoro downloads once (165 MB)". */
export function localNote(key: string, installed: boolean | null): string {
  const m = localModel(key);
  if (!m) return 'free, on this PC';
  return installed ? `free, on this PC (${m.label})` : `free, on this PC; ${m.label} downloads once (${sizeText(m.size)})`;
}
