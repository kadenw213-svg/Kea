// Pipelines, AI presets (Kea biz2): four ready-made AI steps that need no prompt engineering and no Code step after
// them. Each is one AI request per item on the person's normal AI route (Kea's AI by default; their own API key or
// plan only when they connected one), with no editor tools:
//   - Write: writes what you describe (an email, a reply, a post), in a tone and length you pick.
//   - Summarize: a short summary, a paragraph or bullet points of what comes in.
//   - Extract fields: values you name in a small table (name, what it is, kind) become the item's fields.
//   - Classify: one output for each class you name (plus "Other"), so the next steps branch without a Route step.
// Extract and Classify ask for structured output (a tool with a JSON schema) where the route supports it, and fall back
// to reading JSON from the answer. The request itself is made by the app (nodes/presets.ts sets it with setPresetAsk),
// so this file stays pure and the tests give it a stand-in.
import { registerSpec } from './specs';
import { registerRun, type RunCtx } from './engine';
import type { ColumnSpec, FieldSpec, Item, NodeSpec } from './types';

const IN = [{ id: 'in', label: 'In' }];
const OUT = [{ id: 'out', label: 'Out' }];
const clip = (s: any, n = 50) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

export interface PresetRequest {
  system: string;
  prompt: string;
  /** For structured output: the JSON schema of the answer (one tool the AI fills in). */
  schema?: { type: 'object'; properties: Record<string, any>; required: string[] };
  model?: string;
}
export interface PresetAnswer {
  text: string;
  /** The structured answer, when the route gave one. */
  data?: Record<string, any> | null;
  /** Dollars at API prices, when known. */
  cost?: number;
  /** AI tokens it used (input and output), when known (usage.ts, Kea 0.143). */
  tokens?: number;
}
type PresetAsk = (req: PresetRequest, ctx: RunCtx) => Promise<PresetAnswer>;
let presetAsk: PresetAsk | null = null;
/** The app gives the AI request (nodes/presets.ts). */
export function setPresetAsk(fn: PresetAsk) {
  presetAsk = fn;
}

// ---------- What comes in ----------
/** The text an item gives a preset: its text, else its values (without file paths), else its files' names. */
export function sourceOf(it: Item): string {
  if ((it.text || '').trim()) return it.text!;
  const j = { ...(it.json || {}) };
  delete j.path;
  if (Object.keys(j).length) return JSON.stringify(j, null, 1);
  return (it.files || []).map((f) => f.split(/[\\/]/).pop()).join(', ');
}

// ---------- The fields table of Extract ----------
export const FIELD_KINDS = [
  { value: 'text', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'date', label: 'Date' },
  { value: 'yesno', label: 'Yes / no' },
  { value: 'list', label: 'List of text' }
];
const EXTRACT_COLUMNS: ColumnSpec[] = [
  { key: 'name', label: 'Field', type: 'text', default: '', placeholder: 'e.g. total' },
  { key: 'what', label: 'What it is', type: 'text', default: '', placeholder: 'e.g. the amount due, with tax' },
  { key: 'kind', label: 'Kind', type: 'select', default: 'text', options: FIELD_KINDS }
];
const CLASS_COLUMNS: ColumnSpec[] = [
  { key: 'label', label: 'Class', type: 'text', default: '', placeholder: 'e.g. Urgent' },
  { key: 'what', label: 'When it’s this', type: 'text', default: '', placeholder: 'e.g. a complaint or a safety issue' }
];
const fieldRows = (c: any) => (Array.isArray(c?.fields) ? c.fields : []).filter((r: any) => String(r?.name ?? '').trim()).slice(0, 40);
const classRows = (c: any) => (Array.isArray(c?.classes) ? c.classes : []).filter((r: any) => String(r?.label ?? '').trim()).slice(0, 12);
/** A field name as a JSON key the schema can use (letters, digits, _). */
export const keyOf = (name: string) => String(name).trim().replace(/[^\w]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'field';
/** A class's output port id. */
export const portOf = (label: string, i: number) => `c${i + 1}`;

/** The JSON schema for Extract fields (every field required, null allowed when it isn't there). */
export function extractSchema(rows: any[]): PresetRequest['schema'] {
  const props: Record<string, any> = {};
  for (const r of rows) {
    const k = keyOf(r.name);
    const desc = String(r.what || r.name);
    props[k] =
      r.kind === 'number'
        ? { type: ['number', 'null'], description: desc }
        : r.kind === 'yesno'
        ? { type: ['boolean', 'null'], description: desc }
        : r.kind === 'list'
        ? { type: 'array', items: { type: 'string' }, description: desc }
        : r.kind === 'date'
        ? { type: ['string', 'null'], description: `${desc} (as YYYY-MM-DD)` }
        : { type: ['string', 'null'], description: desc };
  }
  return { type: 'object', properties: props, required: Object.keys(props) };
}
/** The JSON schema for Classify: one class out of the list (or Other). */
export function classSchema(rows: any[]): PresetRequest['schema'] {
  return { type: 'object', properties: { class: { type: 'string', enum: [...rows.map((r) => String(r.label).trim()), 'Other'] }, reason: { type: 'string', description: 'One short sentence on why.' } }, required: ['class', 'reason'] };
}

/** The first JSON object in a text answer, or null. */
export function jsonIn(text: string): Record<string, any> | null {
  const s = String(text || '');
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(s);
  const body = fenced ? fenced[1] : s;
  const start = body.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  for (let i = start; i < body.length; i++) {
    const ch = body[i];
    if (inStr) {
      if (ch === '\\') i++;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) {
      try {
        const v = JSON.parse(body.slice(start, i + 1));
        return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** Extracted values made to fit their kinds (a number from "$1,250.00", yes/no from "yes"). */
export function fitFields(rows: any[], data: Record<string, any> | null): Record<string, any> {
  const out: Record<string, any> = {};
  for (const r of rows) {
    const name = String(r.name).trim();
    const raw = data ? (data[keyOf(name)] ?? data[name]) : undefined;
    let v: any = raw === undefined ? null : raw;
    if (v !== null && r.kind === 'number' && typeof v !== 'number') {
      const n = Number(String(v).replace(/[^0-9.\-]/g, ''));
      v = String(v).match(/\d/) && Number.isFinite(n) ? n : null;
    } else if (v !== null && r.kind === 'yesno' && typeof v !== 'boolean') v = /^(y|yes|true|1)$/i.test(String(v).trim()) ? true : /^(n|no|false|0)$/i.test(String(v).trim()) ? false : null;
    else if (r.kind === 'list' && v !== null && !Array.isArray(v)) v = String(v).split(/\s*[,;\n]\s*/).filter(Boolean);
    else if (r.kind === 'date' && typeof v === 'string') {
      const d = /^(\d{4}-\d{2}-\d{2})/.exec(v) ? v.slice(0, 10) : Number.isFinite(Date.parse(v)) ? new Date(Date.parse(v)).toISOString().slice(0, 10) : v;
      v = d;
    }
    out[name] = v;
  }
  return out;
}
/** Which class an answer picked (case and punctuation don't matter); "Other" when none fits. */
export function pickClass(rows: any[], data: Record<string, any> | null, text: string): { label: string; index: number } {
  const labels = rows.map((r) => String(r.label).trim());
  const said = String(data?.class ?? '').trim() || String(text || '').trim().split(/\r?\n/)[0];
  const n = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  let i = labels.findIndex((l) => n(l) === n(said));
  if (i < 0) i = labels.findIndex((l) => n(said).includes(n(l)) && n(l));
  return i >= 0 ? { label: labels[i], index: i } : { label: 'Other', index: -1 };
}

// ---------- The prompts ----------
const TONES: Record<string, string> = { plain: '', friendly: 'Warm and friendly.', formal: 'Formal and polite.', direct: 'Short and direct.', upbeat: 'Upbeat and energetic.' };
const LENGTHS: Record<string, string> = { short: 'Keep it short: 2–4 sentences.', medium: 'About one or two paragraphs.', long: 'Thorough, several paragraphs if needed.' };
export function writePrompt(c: Record<string, any>, source: string): PresetRequest {
  return {
    system: 'You write for a small business or a busy person. Answer with the finished text only: no preamble, no notes, no quotation marks around it.',
    prompt: [`Write: ${String(c.instructions || '').trim()}`, TONES[c.tone] || '', LENGTHS[c.length] || '', source.trim() ? `\nWhat came in (use it):\n«${source.slice(0, 30000)}»` : ''].filter(Boolean).join('\n')
  };
}
export function summarizePrompt(c: Record<string, any>, source: string): PresetRequest {
  const how = c.style === 'bullets' ? 'as 3–7 short bullet points' : c.style === 'paragraph' ? 'as one paragraph' : 'in one or two sentences';
  return { system: 'You summarize accurately. Never add facts that are not in the text. Answer with the summary only.', prompt: `Summarize this ${how}.${String(c.focus || '').trim() ? ` Focus on: ${String(c.focus).trim()}.` : ''}\n\n«${source.slice(0, 60000)}»` };
}
export function extractPrompt(c: Record<string, any>, source: string): PresetRequest {
  const rows = fieldRows(c);
  return {
    system: 'You pull values out of text exactly as they appear. When a value is not in the text, use null. Never guess.',
    prompt: `Find these values in the text below:\n${rows.map((r: any) => `- ${keyOf(r.name)}: ${r.what || r.name} (${FIELD_KINDS.find((k) => k.value === r.kind)?.label || 'Text'})`).join('\n')}\n\nAnswer with one JSON object with exactly those keys.\n\n«${source.slice(0, 60000)}»`,
    schema: extractSchema(rows)
  };
}
export function classifyPrompt(c: Record<string, any>, source: string): PresetRequest {
  const rows = classRows(c);
  return {
    system: 'You sort messages into classes. Pick exactly one class; use Other only when none fits.',
    prompt: `Classes:\n${rows.map((r: any) => `- ${String(r.label).trim()}${r.what ? `: ${r.what}` : ''}`).join('\n')}\n- Other: none of the above\n${String(c.guide || '').trim() ? `\n${String(c.guide).trim()}\n` : ''}\nWhich class is this? Answer with JSON {"class": "…", "reason": "…"}.\n\n«${source.slice(0, 30000)}»`,
    schema: classSchema(rows)
  };
}

// ---------- The steps ----------
const each: FieldSpec = { key: 'each', type: 'toggle', label: 'Once for each item that comes in', default: true, advanced: true, help: 'Off: once, with everything that comes in together.' };
/** Kea 0.137: for each item, several at once (a big list finishes sooner; each item is still its own request). */
const atOnce: FieldSpec = { key: 'parallel', type: 'number', label: 'Items at once', default: 3, min: 1, max: 8, advanced: true, showIf: { key: 'each', equals: true }, help: 'Run once for each item: this many at the same time. 1: one after another. More finishes a long list sooner; your AI provider may slow down very fast requests.' };
const model: FieldSpec = { key: 'model', type: 'model', label: 'Model', default: 'default', advanced: true, help: 'Default: the one in Settings → Pipelines. A model from your own AI connections (Settings → AI → Your own AI) or on this PC runs there, on your own account; otherwise it runs on your usual AI (on Kea’s AI, Kea picks the model).' };
const source: FieldSpec = { key: 'source', type: 'longtext', label: 'Work on', default: '', expressions: true, advanced: true, placeholder: 'Empty: what comes in (its text, or its values)' };

const PRESETS: NodeSpec[] = [
  {
    type: 'ai-write',
    title: 'AI: Write',
    what: 'The AI writes what you describe for each item. A reply, an email, a post, a description, using the item’s values. Gives back the text.',
    icon: 'PenLine',
    category: 'ai',
    inputs: IN,
    outputs: OUT,
    fields: [
      { key: 'instructions', type: 'longtext', label: 'What to write', default: '', required: true, expressions: true, placeholder: 'e.g. A friendly reply to {{ $json.Name }} thanking them for their question' },
      { key: 'tone', type: 'select', label: 'Tone', default: 'friendly', options: [{ value: 'plain', label: 'As described' }, { value: 'friendly', label: 'Friendly' }, { value: 'formal', label: 'Formal' }, { value: 'direct', label: 'Short and direct' }, { value: 'upbeat', label: 'Upbeat' }] },
      { key: 'length', type: 'select', label: 'Length', default: 'short', options: [{ value: 'short', label: 'Short' }, { value: 'medium', label: 'Medium' }, { value: 'long', label: 'Long' }] },
      source,
      each,
      atOnce,
      model
    ],
    each: { key: 'each', iterate: true, parallel: true },
    cost: 'ai',
    timeout: 300,
    summary: (c) => clip(c.instructions) || 'Nothing to write yet'
  },
  {
    type: 'ai-summarize',
    title: 'AI: Summarize',
    what: 'The AI summarizes each item. Its text or values, in a sentence or two, a paragraph, or bullet points. Gives back the summary as text.',
    icon: 'ListCollapse',
    category: 'ai',
    inputs: IN,
    outputs: OUT,
    fields: [
      { key: 'style', type: 'select', label: 'As', default: 'short', options: [{ value: 'short', label: 'A sentence or two' }, { value: 'paragraph', label: 'A paragraph' }, { value: 'bullets', label: 'Bullet points' }] },
      { key: 'focus', type: 'text', label: 'Focus on', default: '', expressions: true, advanced: true, placeholder: 'e.g. what the customer wants' },
      source,
      each,
      atOnce,
      model
    ],
    each: { key: 'each', iterate: true, parallel: true },
    cost: 'ai',
    timeout: 300,
    summary: (c) => ({ short: 'Summary in a sentence or two', paragraph: 'Summary in a paragraph', bullets: 'Summary in bullet points' } as Record<string, string>)[c.style] || 'Summary'
  },
  {
    type: 'ai-extract',
    title: 'AI: Extract fields',
    what: 'The AI fills in the fields you list from each item. An email, an invoice’s text, a form answer: each becomes a value of the item, of its kind (number, date, yes/no, list), so the next steps use them directly. A value that isn’t there is empty.',
    icon: 'ScanText',
    category: 'ai',
    inputs: IN,
    outputs: OUT,
    fields: [
      { key: 'fields', type: 'rows', label: 'Fields', default: [{ name: '', what: '', kind: 'text' }], columns: EXTRACT_COLUMNS, required: true },
      { key: 'keep', type: 'toggle', label: 'Keep the item’s own values too', default: true, advanced: true },
      source,
      each,
      atOnce,
      model
    ],
    each: { key: 'each', iterate: true, parallel: true },
    cost: 'ai',
    timeout: 300,
    check: (c) => (fieldRows(c).length ? [] : [{ level: 'error', text: 'has no fields to fill in yet. Add a field name and what it is.' }]),
    summary: (c) => (fieldRows(c).length ? `Fields: ${fieldRows(c).map((r: any) => r.name).join(', ')}` : 'No fields yet')
  },
  {
    type: 'ai-classify',
    title: 'AI: Classify',
    what: 'The AI sorts each item into one of your classes. For example Urgent, Question, Spam; each class is its own output, plus Other, so the next steps branch. Each item gets class and reason values.',
    icon: 'Tags',
    category: 'ai',
    inputs: IN,
    outputs: [{ id: 'other', label: 'Other' }],
    fields: [
      { key: 'classes', type: 'rows', label: 'Classes', default: [{ label: 'Urgent', what: 'needs an answer today: a complaint, a safety issue, something time-sensitive' }, { label: 'Normal', what: 'everything else that needs an answer' }], columns: CLASS_COLUMNS, required: true },
      { key: 'guide', type: 'longtext', label: 'Extra guidance', default: '', expressions: true, advanced: true },
      source,
      each,
      atOnce,
      model
    ],
    each: { key: 'each', iterate: true, parallel: true },
    cost: 'ai',
    timeout: 300,
    portsFor: (c) => ({ outputs: [...classRows(c).map((r: any, i: number) => ({ id: portOf(r.label, i), label: String(r.label).trim() })), { id: 'other', label: 'Other' }] }),
    check: (c) => (classRows(c).length >= 1 ? [] : [{ level: 'error', text: 'has no classes yet. Add at least one.' }]),
    summary: (c) => (classRows(c).length ? classRows(c).map((r: any) => r.label).join(' / ') : 'No classes yet')
  }
];
for (const s of PRESETS) registerSpec(s);

/** One AI request on the preset route (also used by "Follow my guidelines", guidelineSpecs.ts, Kea 0.143). */
export async function askPreset(ctx: RunCtx, req: PresetRequest): Promise<PresetAnswer> {
  return ask(ctx, req);
}
async function ask(ctx: RunCtx, req: PresetRequest): Promise<PresetAnswer> {
  if (!presetAsk) throw new Error('This Kea can’t run AI presets here.');
  const c = ctx.config;
  const r = await presetAsk({ ...req, model: c.model && c.model !== 'default' ? c.model : undefined }, ctx);
  if (r.cost) ctx.spend?.(r.cost);
  if (r.tokens) ctx.track?.({ tokens: r.tokens });
  return r;
}
const sourceText = (ctx: RunCtx) => (String(ctx.config.source || '').trim() ? String(ctx.config.source) : ctx.items.map(sourceOf).join('\n\n---\n\n'));
const carry = (ctx: RunCtx): Item => (ctx.items.length === 1 ? ctx.items[0] : { json: {} });

registerRun('ai-write', async (ctx) => {
  if (!String(ctx.config.instructions || '').trim()) throw new Error('Say what the AI should write.');
  ctx.note('The AI is writing…');
  const r = await ask(ctx, writePrompt(ctx.config, sourceText(ctx)));
  if (!r.text.trim()) throw new Error('The AI gave back nothing. Try again.');
  const it = carry(ctx);
  return [{ json: { ...(it.json || {}) }, ...(it.files ? { files: it.files } : {}), text: r.text.trim() }];
});
registerRun('ai-summarize', async (ctx) => {
  const src = sourceText(ctx);
  if (!src.trim()) throw new Error('Nothing came in to summarize.');
  ctx.note('The AI is summarizing…');
  const r = await ask(ctx, summarizePrompt(ctx.config, src));
  const it = carry(ctx);
  return [{ json: { ...(it.json || {}), summary: r.text.trim() }, ...(it.files ? { files: it.files } : {}), text: r.text.trim() }];
});
registerRun('ai-extract', async (ctx) => {
  const rows = fieldRows(ctx.config);
  if (!rows.length) throw new Error('Add the fields to fill in.');
  const src = sourceText(ctx);
  if (!src.trim()) throw new Error('Nothing came in to read.');
  ctx.note('The AI is reading…');
  const r = await ask(ctx, extractPrompt(ctx.config, src));
  const data = r.data || jsonIn(r.text);
  if (!data) throw new Error('The AI didn’t give the fields back in a form Kea could read. Try again.');
  const it = carry(ctx);
  return [{ json: { ...(ctx.config.keep !== false ? it.json || {} : {}), ...fitFields(rows, data) }, ...(it.files ? { files: it.files } : {}), ...(it.text ? { text: it.text } : {}) }];
});
registerRun('ai-classify', async (ctx) => {
  const rows = classRows(ctx.config);
  if (!rows.length) throw new Error('Add the classes to sort into.');
  const src = sourceText(ctx);
  ctx.note('The AI is sorting…');
  const r = await ask(ctx, classifyPrompt(ctx.config, src));
  const data = r.data || jsonIn(r.text);
  const pick = pickClass(rows, data, r.text);
  const ports: Record<string, Item[]> = Object.fromEntries([...rows.map((row: any, i: number) => [portOf(row.label, i), [] as Item[]]), ['other', []]]);
  const port = pick.index >= 0 ? portOf(pick.label, pick.index) : 'other';
  for (const it of ctx.items.length ? ctx.items : [{ json: {} }]) ports[port].push({ ...it, json: { ...(it.json || {}), class: pick.label, reason: String(data?.reason || '').trim() } });
  return { ports };
});
