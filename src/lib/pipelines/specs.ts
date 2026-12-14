// Pipelines: the node-type registry (Kea 0.131). Every kind of node is declared here once: its category, icon, ports and
// settings (type, label, default, Advanced or not, help). The editor's settings panel, the node picker, validation and
// the AI's pipeline tools are all generated from these declarations; what a node does at run time is in nodes/*.ts.
// Pure (no app imports), so tests load it directly.
//
// To add a node type: declare it in SPECS below (or call registerSpec from another module), then give it a run
// function in nodes/ (registerRun). Phase 2 adds IF/Switch/Merge/Loop, Schedule, Form, Webhook, HTTP and so on this way.
import type { CategorySpec, FieldSpec, NodeSpec, PortSpec } from './types';

export const CATEGORIES: CategorySpec[] = [
  { id: 'trigger', label: 'Start', color: '#81c995' },
  { id: 'ai', label: 'AI', color: '#c58af9' },
  { id: 'module', label: 'Kea modules', color: '#8ab4f8' },
  { id: 'human', label: 'You', color: '#fdd663' },
  { id: 'output', label: 'Save and send', color: '#fcad70' },
  // (Phase 2: 'logic' for IF / Switch / Merge / Loop, 'data' for HTTP and web reading.)
  { id: 'logic', label: 'Logic', color: '#78d9ec' },
  { id: 'data', label: 'Data', color: '#ff8bcb' }
];
export const categoryOf = (id: string) => CATEGORIES.find((c) => c.id === id) || CATEGORIES[1];

const IN = [{ id: 'in', label: 'In' }];
const OUT = [{ id: 'out', label: 'Out' }];

/** Settings every node has, under Advanced: retry and what happens when it fails. */
export const COMMON_FIELDS: FieldSpec[] = [
  { key: 'retries', type: 'number', label: 'Try again if it fails', default: 0, min: 0, max: 5, advanced: true, help: 'How many more times to try this step before it counts as failed.' },
  {
    key: 'onError',
    type: 'select',
    label: 'If it still fails',
    default: 'stop',
    advanced: true,
    options: [
      { value: 'stop', label: 'Stop the pipeline' },
      { value: 'continue', label: 'Carry on without it' },
      { value: 'items', label: 'Send the failed items out of a “Failed” output' }
    ],
    help: 'Carry on: the steps after it run with nothing from this step. “Failed” output: the step gets a second output; each item it couldn’t handle goes out of it (with the reason as “_error”), and the rest carry on as usual.'
  },
  { key: 'timeout', type: 'number', label: 'Time limit (seconds)', default: 0, min: 0, max: 86400, advanced: true, help: '0: the step’s usual limit. A step that takes longer is stopped and counts as failed.' },
  { key: 'notes', type: 'longtext', label: 'Notes', default: '', advanced: true, help: 'Your own notes on this step. The pipeline doesn’t use them.' }
];

const clip = (s: any, n = 70) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};
const fileName = (p: string) => String(p).split(/[\\/]/).pop() || p;

export const MODULE_CHOICES: { value: string; label: string }[] = [
  { value: 'doc', label: 'Document' },
  { value: 'sheet', label: 'Spreadsheet' },
  { value: 'slides', label: 'Presentation' },
  { value: 'pdf', label: 'PDF' },
  { value: 'image', label: 'Photo' },
  { value: 'video', label: 'Video' },
  { value: 'code', label: 'Text or code' }
];

const SPECS: NodeSpec[] = [
  {
    type: 'manual',
    title: 'Manual start',
    what: 'Starts the pipeline when you press Run. Use it when the first real step needs nothing from you (for example an AI step that writes something new).',
    icon: 'Play',
    category: 'trigger',
    inputs: [],
    outputs: OUT,
    fields: [],
    summary: () => 'When you press Run'
  },
  {
    type: 'input',
    title: 'Start with a file or text',
    what: 'Starts the pipeline with files you pick (a video, a document) or text you type. Each file is one item.',
    icon: 'FolderInput',
    category: 'trigger',
    inputs: [],
    outputs: OUT,
    fields: [
      {
        key: 'mode',
        type: 'select',
        label: 'Start with',
        default: 'file',
        options: [
          { value: 'file', label: 'A file' },
          { value: 'text', label: 'Text I type' }
        ]
      },
      { key: 'paths', type: 'files', label: 'Files', default: [], showIf: { key: 'mode', equals: 'file' }, help: 'Leave empty to be asked for the file each time the pipeline runs.' },
      { key: 'text', type: 'longtext', label: 'Text', default: '', placeholder: 'e.g. Our new summer smoothie menu', showIf: { key: 'mode', equals: 'text' }, help: 'Leave empty to be asked each time the pipeline runs.' },
      { key: 'askEachRun', type: 'toggle', label: 'Ask for it every run', default: false, advanced: true, help: 'Even when files or text are set here, ask each time (what’s set here is offered first).' }
    ],
    summary: (c) => (c.mode === 'text' ? (c.text ? `“${clip(c.text, 50)}”` : 'Text (asked when it runs)') : c.paths?.length ? c.paths.map(fileName).join(', ') : 'A file (asked when it runs)')
  },
  {
    type: 'ai',
    title: 'AI step',
    what: 'The AI does a job you describe, using Kea’s editors (documents, sheets, slides, photos, video): write scripts, research, edit a video. It gets the items that come in: their text, and their files to open. It gives back the files it made or changed and its answer.',
    icon: 'Sparkles',
    category: 'ai',
    inputs: IN,
    outputs: OUT,
    fields: [
      { key: 'prompt', type: 'longtext', label: 'What the AI should do', default: '', required: true, expressions: true, placeholder: 'e.g. Write 3 TikTok scripts about…', help: 'Use {{ $node["Step name"].text }} to put another step’s answer here, or {{ $text }} for what comes in.' },
      { key: 'each', type: 'toggle', label: 'Do it once for each item that comes in', default: false, help: 'For example, edit each recording on its own. Off: the AI gets everything at once.' },
      { key: 'model', type: 'model', label: 'Which AI', default: 'default', help: 'Any connected AI can do this step with Kea’s editors: Kea’s AI, your own plan, or one of your own connections (Settings → Connections).' },
      // (Kea 0.150: outside tools the AI may call while it works, an allow-list: agentTools.ts. Each entry is
      // "mcp:<server address>#<tool>" or "api:<saved API name>#<operation>", with * for all of a server's or API's.)
      { key: 'tools', type: 'picker', picker: 'aitools', label: 'Outside tools it may use', default: [], help: 'MCP tools and your saved APIs the AI may call while it works (Settings → Connections). Only the ones ticked here; tools that change or send things ask you first.' },
      { key: 'toolsAskFirst', type: 'toggle', label: 'Ask me before a tool changes or sends something', default: true, advanced: true, help: 'Off: the AI calls tools that change things without asking. Tools that only read never ask.' },
      { key: 'toolTimeout', type: 'number', label: 'Time limit for each tool call (seconds)', default: 120, min: 5, max: 1800, advanced: true },
      { key: 'maxToolCalls', type: 'number', label: 'At most this many tool calls', default: 20, min: 1, max: 200, advanced: true, help: 'For the whole step (each item, when it runs once for each).' },
      { key: 'web', type: 'toggle', label: 'Let it search the web', default: false, advanced: true, help: 'For research: up to 5 searches each time the AI is asked, a small cost each. Works on Kea’s AI (when your Kea account offers it; the run log says if not), your own API key or your own AI plan.' },
      {
        key: 'effort',
        type: 'select',
        label: 'How hard it thinks',
        default: 'default',
        advanced: true,
        options: [
          { value: 'default', label: 'As in Settings' },
          { value: 'low', label: 'Low' },
          { value: 'medium', label: 'Medium' },
          { value: 'high', label: 'High' }
        ]
      },
      { key: 'saveChanged', type: 'toggle', label: 'Save the files it makes or changes', default: true, advanced: true, help: 'Off: they stay open with unsaved changes for you to look at first (the next steps only get files that are saved).' },
      { key: 'passInputs', type: 'toggle', label: 'Pass on the files that came in, even unchanged', default: false, advanced: true, help: 'Off: only the files the AI made or changed go on to the next steps (a file it only read stays where it is, so Save doesn’t copy it). On: the files that came in go on too.' },
      { key: 'maxItems', type: 'number', label: 'At most this many items, one at a time', default: 10, min: 1, max: 100, advanced: true, showIf: { key: 'each', equals: true } },
      // (Prompt audit 2026-12-14 M4: a research step answered with JSON, which went on only as text, so the next step
      // couldn't use {{ $json.trends }}.)
      { key: 'jsonOut', type: 'toggle', label: 'Read its JSON answer into values', default: false, advanced: true, help: 'When the AI answers with JSON, its fields become the item’s values for the next steps ({{ $json.field }}). The answer’s text goes on as well.' }
    ],
    each: { key: 'each' },
    cost: 'ai',
    timeout: 1800,
    summary: (c) => clip(c.prompt) || 'No instructions yet'
  },
  {
    type: 'module',
    title: 'Use a Kea editor',
    what: 'Does one thing in one of Kea’s editors (a document, spreadsheet, presentation, photo or video), without the AI, to each file that comes in: for example, index a video or add a table to a document. With nothing coming in, it works on a new, empty file. The editor itself lists what it can do.',
    icon: 'Blocks',
    category: 'module',
    inputs: IN,
    outputs: OUT,
    fields: [
      { key: 'module', type: 'module', label: 'Editor', default: 'video', options: MODULE_CHOICES, required: true },
      { key: 'tool', type: 'tool', label: 'Action', default: '', required: true, help: 'What the editor should do. Its settings appear below as a form.' },
      { key: 'input', type: 'json', label: 'Action settings', default: {}, expressions: true },
      { key: 'save', type: 'toggle', label: 'Save the file afterwards', default: true, advanced: true }
    ],
    timeout: 3600,
    check: (_c, ctx) => (ctx.inputs ? [] : [{ level: 'warning', text: 'has nothing coming into it, so it works on a new, empty file.' }]),
    summary: (c) => `${MODULE_CHOICES.find((m) => m.value === c.module)?.label || c.module} · ${c.tool || 'no action yet'}`
  },
  {
    type: 'checkpoint',
    title: 'Checkpoint',
    what: 'The pipeline stops and asks you to do something (record a video, check the scripts). You press Done and can attach files; each attached file is one item for the next steps.',
    icon: 'Hand',
    category: 'human',
    inputs: IN,
    outputs: OUT,
    fields: [
      { key: 'message', type: 'longtext', label: 'What you should do', default: '', expressions: true, placeholder: 'e.g. Read the scripts and record each one' },
      { key: 'attach', type: 'toggle', label: 'Let me attach files', default: true },
      { key: 'needFiles', type: 'toggle', label: 'Files are required', default: false, advanced: true, showIf: { key: 'attach', equals: true } },
      { key: 'passThrough', type: 'toggle', label: 'Also pass on what came in', default: false, advanced: true, help: 'Off: only the files you attach go on.' }
    ],
    check: (c) => (String(c.message || '').trim() ? [] : [{ level: 'warning', text: 'doesn’t say what you should do when it stops.' }]),
    summary: (c) => clip(c.message) || 'Waits for you'
  },
  {
    type: 'save',
    title: 'Save',
    what: 'Copies the files that come in into a folder (text without a file is saved as a Markdown file). Gives back the saved files.',
    icon: 'FolderOutput',
    category: 'output',
    inputs: IN,
    outputs: OUT,
    fields: [
      { key: 'folder', type: 'folder', label: 'Folder', default: '', help: 'Empty: the pipeline’s own folder (Pipeline settings).' },
      { key: 'runFolder', type: 'toggle', label: 'A new folder for each run', default: false, advanced: true, help: 'Named with the date and time, inside the folder above.' },
      { key: 'saveText', type: 'toggle', label: 'Save text that has no file as a document', default: true, advanced: true },
      { key: 'textName', type: 'text', label: 'Name for saved text', default: '', advanced: true, expressions: true, placeholder: 'Default: the step’s name' },
      { key: 'replace', type: 'toggle', label: 'Replace files with the same name', default: false, advanced: true, help: 'Off: a new copy is named “name (2)”.' }
    ],
    check: (_c, ctx) => (ctx.inputs ? [] : [{ level: 'error', text: 'has nothing coming into it. Link the step whose files it should save.' }]),
    summary: (c) => (c.folder ? `Into ${fileName(c.folder)}` : 'Into the pipeline’s folder')
  }
];

const registry = new Map<string, NodeSpec>(SPECS.map((s) => [s.type, s]));

/** Add or replace a node type (phase 2 modules register theirs). */
export function registerSpec(spec: NodeSpec) {
  registry.set(spec.type, spec);
}
export const specOf = (type: string): NodeSpec | undefined => registry.get(type);
export const allSpecs = (): NodeSpec[] =>
  [...registry.values()].filter((s) => {
    try {
      return !s.hidden?.();
    } catch {
      return true;
    }
  });
export const isTrigger = (type: string) => specOf(type)?.category === 'trigger';

/** A step's ports with its settings (Route by has one output per rule; Merge 2–4 inputs). */
export function portsOf(type: string, config: Record<string, any> = {}): { inputs: PortSpec[]; outputs: PortSpec[] } {
  const spec = specOf(type);
  if (!spec) return { inputs: IN, outputs: OUT };
  let p: { inputs?: PortSpec[]; outputs?: PortSpec[] } = {};
  try {
    p = spec.portsFor?.(config || {}) || {};
  } catch {}
  const outputs = p.outputs || spec.outputs;
  // (Kea 0.138: "If it still fails → Send the failed items out of a “Failed” output" adds that output.)
  if (config?.onError === 'items' && spec.inputs.length && outputs.length && !outputs.some((o) => o.id === FAILED_PORT.id)) return { inputs: p.inputs || spec.inputs, outputs: [...outputs, FAILED_PORT] };
  return { inputs: p.inputs || spec.inputs, outputs };
}
/** The output a step's failed items go out of (its "If it still fails" setting). */
export const FAILED_PORT: PortSpec = { id: 'failed', label: 'Failed' };

/** Is a step set to run once for each item (its "For each item" choice)? */
export const runsEach = (type: string, config: Record<string, any> = {}) => {
  const e = specOf(type)?.each;
  return !!e && config?.[e.key] === true;
};

/** Every setting of a type, its own first, then the common ones (retry, on error, notes). */
export const fieldsOf = (spec: NodeSpec): FieldSpec[] => [...spec.fields, ...COMMON_FIELDS.filter((c) => !spec.fields.some((f) => f.key === c.key))];

/** A type's starting settings. */
export function defaultConfig(type: string): Record<string, any> {
  const spec = specOf(type);
  if (!spec) return {};
  return Object.fromEntries(fieldsOf(spec).map((f) => [f.key, Array.isArray(f.default) ? [...f.default] : f.default && typeof f.default === 'object' ? { ...f.default } : f.default]));
}

/** Is this field showing, given the node's settings? */
export const fieldShown = (f: FieldSpec, config: Record<string, any>) => !f.showIf || (Array.isArray(f.showIf.equals) ? f.showIf.equals.includes(config[f.showIf.key]) : config[f.showIf.key] === f.showIf.equals);

/**
 * Check settings the AI (or a file) gives against a type's fields: unknown keys and wrong basic types are reported in
 * plain words; select values must be one of the options. Returns the cleaned settings and the problems.
 */
export function cleanConfig(type: string, patch: Record<string, any>): { config: Record<string, any>; problems: string[] } {
  const spec = specOf(type);
  if (!spec) return { config: {}, problems: [`There’s no node type “${type}”.`] };
  const fields = fieldsOf(spec);
  const out: Record<string, any> = {};
  const problems: string[] = [];
  for (const [k, v] of Object.entries(patch || {})) {
    // (Any step can try versions: Variants, variants.ts. null switches them off.)
    if (k === 'variants') {
      if (v === null || (v && typeof v === 'object' && !Array.isArray(v) && (v.count === undefined || typeof v.count === 'number') && (v.rows === undefined || Array.isArray(v.rows)))) out[k] = v;
      else problems.push('“variants” should be { count: 2–6, vary: ["prompt"], rows: [{ label, set: { prompt: "…" } }], parallel?: 3, cap?: 2 }, or null.');
      continue;
    }
    const f = fields.find((x) => x.key === k);
    if (!f) {
      problems.push(`“${k}” isn’t a setting of ${spec.title} (its settings: ${fields.map((x) => x.key).join(', ')}).`);
      continue;
    }
    if (f.type === 'action') continue;
    const want = f.type === 'toggle' ? 'boolean' : f.type === 'number' ? 'number' : f.type === 'files' || f.type === 'rows' ? 'array' : f.type === 'json' ? 'object' : 'string';
    const is = want === 'array' ? Array.isArray(v) : want === 'object' ? !!v && typeof v === 'object' && !Array.isArray(v) : typeof v === want;
    if (!is) {
      problems.push(`“${k}” should be ${want === 'array' ? (f.type === 'rows' ? `a list of rows like ${JSON.stringify(Object.fromEntries((f.columns || []).map((c) => [c.key, c.default ?? c.options?.[0]?.value ?? ''])))}` : 'a list of file paths') : want === 'object' ? 'an object' : `a ${want}`}.`);
      continue;
    }
    if (f.type === 'rows' && f.columns) {
      const bad = (v as any[]).map((row, i) => {
        if (!row || typeof row !== 'object' || Array.isArray(row)) return `row ${i + 1} should be an object`;
        const unknown = Object.keys(row).filter((c) => !f.columns!.some((x) => x.key === c));
        if (unknown.length) return `row ${i + 1} has ${unknown.map((u) => `“${u}”`).join(', ')} (its columns: ${f.columns!.map((c) => c.key).join(', ')})`;
        const off = f.columns!.find((c) => c.options && !c.toggle && row[c.key] !== undefined && !c.options.some((o) => o.value === row[c.key]));
        return off ? `row ${i + 1}: “${off.key}” must be one of ${off.options!.map((o) => JSON.stringify(o.value)).join(', ')}` : '';
      }).filter(Boolean);
      if (bad.length) {
        problems.push(`“${k}”: ${bad.join('; ')}.`);
        continue;
      }
    }
    if (f.options && (f.type === 'select' || f.type === 'localmodel') && !f.options.some((o) => o.value === v)) {
      problems.push(`“${k}” must be one of: ${f.options.map((o) => JSON.stringify(o.value)).join(', ')}.`);
      continue;
    }
    out[k] = v;
  }
  return { config: out, problems };
}

/** A type described for the AI (list_node_types): what it does, its ports and every setting. */
export function describeSpec(spec: NodeSpec): string {
  const f = fieldsOf(spec)
    .filter((x) => x.type !== 'action')
    .map((x) => `    - ${x.key} (${x.type}${x.options ? `: ${x.options.map((o) => JSON.stringify(o.value)).join(' | ')}` : ''}; default ${JSON.stringify(x.default)}${x.required ? '; required' : ''}${x.advanced ? '; advanced' : ''}${x.showIf ? `; only when ${x.showIf.key} = ${JSON.stringify(x.showIf.equals)}` : ''}${x.expressions ? '; {{ }} references allowed' : ''}${x.columns ? `; a list of rows { ${x.columns.map((c) => `${c.key}${c.options ? `: ${c.options.map((o) => JSON.stringify(o.value)).join(' | ')}` : c.toggle ? ': true | false' : ''}`).join(', ')} }` : ''}): ${x.label}${x.help ? `. ${x.help}` : ''}`)
    .join('\n');
  const dyn = spec.portsFor ? ' (they change with the settings: see the step’s ports in pipeline_read)' : '';
  const extra = [spec.each ? `“${spec.each.key}”: true runs it once for each item; false once with all items` : '', spec.cost === 'ai' ? 'uses AI requests (costs)' : spec.cost === 'outside' ? 'reaches outside Kea' : ''].filter(Boolean).join('; ');
  return `- ${spec.type}: ${spec.title} [${categoryOf(spec.category).label}]. ${spec.what}\n  inputs: ${spec.inputs.map((p) => p.id).join(', ') || 'none (a trigger)'}; outputs: ${spec.outputs.map((p) => p.id).join(', ') || 'none'}${dyn}${extra ? `\n  ${extra}` : ''}\n  settings:\n${f}`;
}

/** One line per type, for the AI's short list (pipeline_list_node_types). */
export const briefSpec = (spec: NodeSpec) => `${spec.type}: ${spec.title} [${categoryOf(spec.category).label}]${spec.cost === 'ai' ? ' (AI)' : spec.cost === 'outside' ? ' (outside Kea)' : ''}. ${spec.what.split(/(?<=\.)\s/)[0]}`;
