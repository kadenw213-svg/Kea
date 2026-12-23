// Pipelines: pipelines inside pipelines (Kea 0.133). "Run a pipeline" runs another .keaflow with the items that come in
// and passes on what its last steps gave; the other pipeline starts with "When used by another pipeline", which hands
// it those items. Custom blocks ("My blocks") are pipelines like this with a block description (types.ts BlockInfo):
// their values become settings on the step. Pure: the engine loads and runs the other pipeline (ctx.runFlow).
//
// Kea 0.143, pipelines as functions: "When used by another pipeline" declares the values it takes (its inputs: each
// shows as a box on the calling step), "Give back to the calling pipeline" says what comes back (named values, like a
// function's return), and the calling step's run log shows the called pipeline's steps nested under it, with what it
// spent added to the caller's. Pipelines calling pipelines stop at 5 deep, and a pipeline can't call itself.
import { registerSpec } from '../specs';
import { registerRun } from '../engine';
import { rawValue, resolveDeep } from '../expr';
import type { Item } from '../types';

export { paramsOf, returnsOf, missingParams, type FlowParam } from '../params';
const rowsOf = (v: any): any[] => (Array.isArray(v) ? v.filter((r) => r && typeof r === 'object') : []);

registerSpec({
  type: 'flowInput',
  title: 'When used by another pipeline',
  what: 'Starts this pipeline when another pipeline runs it as a step (or uses it as a block): it gives the items that pipeline sends. Run on its own, it gives the sample below, so you can test.',
  icon: 'LogIn',
  category: 'trigger',
  inputs: [],
  outputs: [{ id: 'out', label: 'Out' }],
  fields: [
    {
      key: 'inputs',
      type: 'rows',
      label: 'Values it takes',
      default: [],
      columns: [
        { key: 'name', label: 'Name', placeholder: 'e.g. Subject' },
        { key: 'what', label: 'What it is', placeholder: 'e.g. the email’s subject' },
        { key: 'required', label: 'Needed', toggle: true, default: false }
      ],
      help: 'Like a function’s inputs: each one shows as a box on the “Run a pipeline” step that calls this pipeline. Here, use them as {{ $json.Subject }}.'
    },
    { key: 'sample', type: 'json', label: 'Sample item for testing', default: {}, advanced: true, help: 'What one item looks like, for example {"topic": "smoothies"}. Used only when this pipeline runs on its own.' }
  ],
  summary: (c) => {
    const names = rowsOf(c.inputs).map((r) => String(r.name || '').trim()).filter(Boolean);
    if (names.length) return `Takes ${names.slice(0, 4).join(', ')}${names.length > 4 ? '…' : ''}`;
    return c.sample && Object.keys(c.sample).length ? `Sample: ${JSON.stringify(c.sample).slice(0, 50)}` : 'Gets items from the pipeline that runs it';
  }
});
registerRun(
  'flowInput',
  async (ctx) => {
    // (Run on its own: the sample, with an empty value for each input it takes that the sample doesn't have.)
    const sample = ctx.config.sample && typeof ctx.config.sample === 'object' && !Array.isArray(ctx.config.sample) ? { ...ctx.config.sample } : {};
    for (const r of rowsOf(ctx.config.inputs)) {
      const n = String(r.name || '').trim();
      if (n && !(n in sample)) sample[n] = '';
    }
    return [{ json: sample }];
  },
  { dry: 'self' }
);

registerSpec({
  type: 'flowReturn',
  title: 'Give back to the calling pipeline',
  what: 'Ends this pipeline when another pipeline calls it, like return in a function: what comes in, or the values you name, go back to the “Run a pipeline” step that called it. Run on its own, it shows what it would give back.',
  icon: 'LogOut',
  category: 'logic',
  inputs: [{ id: 'in', label: 'In' }],
  outputs: [],
  fields: [
    {
      key: 'values',
      type: 'rows',
      label: 'Values to give back',
      default: [],
      expressions: true,
      columns: [
        { key: 'name', label: 'Name', placeholder: 'e.g. summary' },
        { key: 'value', label: 'Value', expressions: true, placeholder: 'e.g. {{ $text }}' }
      ],
      help: 'Empty: give back what comes in, as it is. With values: each item that comes in gives back one item with just these values.'
    },
    { key: 'keepText', type: 'toggle', label: 'Give back the text and files too', default: true, advanced: true, help: 'The text and files the items carry go back with the values.' },
    { key: 'each', type: 'toggle', label: 'Once for each item', default: true, advanced: true, help: 'Off: one item comes back, with the values filled in from the first item.' }
  ],
  each: { key: 'each', iterate: true },
  summary: (c) => {
    const names = rowsOf(c.values).map((r) => String(r.name || '').trim()).filter(Boolean);
    return names.length ? `Gives back ${names.slice(0, 4).join(', ')}${names.length > 4 ? '…' : ''}` : 'Gives back what comes in';
  }
});

/** What a "Give back" step gives back for its items (its values already filled in for them). */
export function giveBack(items: Item[], values: any, keepText = true): Item[] {
  const rows = rowsOf(values).filter((r) => String(r.name ?? '').trim());
  if (!rows.length) return items;
  const one = (it: Item | undefined): Item => {
    const json: Record<string, any> = {};
    for (const r of rows) json[String(r.name).trim()] = r.value ?? '';
    return { json, ...(keepText && it?.text ? { text: it.text } : {}), ...(keepText && it?.files?.length ? { files: it.files } : {}) };
  };
  return items.length ? items.map(one) : [one(undefined)];
}
registerRun(
  'flowReturn',
  async (ctx) => {
    // (A value that is exactly one reference keeps its kind: a number stays a number. Audit 2026-12-09.)
    const raw = rowsOf(ctx.node.config?.values);
    const values = rowsOf(ctx.config.values).map((r, k) => {
      const v = rawValue(raw[k]?.value, ctx.expr);
      return v === undefined ? r : { ...r, value: v };
    });
    return giveBack(ctx.items, values, ctx.config.keepText !== false);
  },
  { dry: 'self' }
);

const fileName = (p: string) => String(p || '').split(/[\\/]/).pop() || p;
registerSpec({
  type: 'subflow',
  title: 'Run a pipeline',
  what: 'Runs another of your pipelines like calling a function: the values it takes are set here, and what it gives back (its “Give back” step, else its last steps) comes out of this step. Its first step should be “When used by another pipeline”. Its run shows under this step in the run log, and what it spends counts here.',
  icon: 'Workflow',
  category: 'logic',
  inputs: [{ id: 'in', label: 'In' }],
  outputs: [{ id: 'out', label: 'Out' }],
  fields: [
    { key: 'file', type: 'file', label: 'Pipeline', default: '', required: true, help: 'Pick one of your pipelines. The values it takes show below; what it gives back comes out of this step.' },
    { key: 'each', type: 'toggle', label: 'Run it once for each item', default: false, help: 'Off: once, with every item.' },
    { key: 'keep', type: 'toggle', label: 'Keep each item’s own values too', default: false, advanced: true, showIf: { key: 'each', equals: true }, help: 'What comes back is added to the item that was sent, instead of replacing it.' },
    { key: 'values', type: 'json', label: 'Values to send', default: {}, advanced: true, help: 'Added to each item before it’s sent (the boxes above are kept here too). Values may use {{ }} references (filled in for each item).' }
  ],
  each: { key: 'each', iterate: true },
  check: (c) => (String(c.file || '').trim() && !/\.keaflow$/i.test(String(c.file).trim()) ? [{ level: 'error', text: 'must name a pipeline file (.keaflow).' }] : []),
  summary: (c) => `${c.each ? 'For each item: ' : ''}${c.file ? fileName(c.file).replace(/\.keaflow$/i, '') : 'No pipeline chosen'}`
});

/** The items sent to the other pipeline: each with the step's values added ({{ }} filled in for that item). */
export function itemsToSend(items: Item[], values: Record<string, any>, expr: any): Item[] {
  const v = values && typeof values === 'object' && !Array.isArray(values) ? values : {};
  if (!Object.keys(v).length) return items;
  return (items.length ? items : [{ json: {} }]).map((it, i) => {
    const problems: string[] = [];
    const filled = resolveDeep(v, { ...expr, items: [it], index: i }, problems);
    if (problems.length) throw new Error(problems.join(' '));
    return { ...it, json: { ...it.json, ...filled } };
  });
}

registerRun(
  'subflow',
  async (ctx) => {
    const file = String(ctx.config.file || '').trim();
    if (!file) throw new Error('Choose the pipeline to run.');
    ctx.note(`Running ${fileName(file).replace(/\.keaflow$/i, '')}…`);
    const back = await ctx.runFlow(file, itemsToSend(ctx.items, ctx.node.config.values, ctx.expr));
    // ("Keep each item's own values too", for each item: what came back is added to the item sent.)
    if (ctx.config.keep && ctx.config.each && ctx.items.length === 1) {
      const it = ctx.items[0];
      return (back.length ? back : [{ json: {} }]).map((b) => ({ ...it, ...b, json: { ...(it.json || {}), ...(b.json || {}) } }));
    }
    return back;
  },
  { dry: 'self' }
);
