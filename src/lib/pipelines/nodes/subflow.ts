// Pipelines: pipelines inside pipelines (Kea 0.133). "Run a pipeline" runs another .keaflow with the items that come in
// and passes on what its last steps gave; the other pipeline starts with "When used by another pipeline", which hands
// it those items. Custom blocks ("My blocks") are pipelines like this with a block description (types.ts BlockInfo):
// their values become settings on the step. Pure: the engine loads and runs the other pipeline (ctx.runFlow).
import { registerSpec } from '../specs';
import { registerRun } from '../engine';
import { resolveDeep } from '../expr';
import type { Item } from '../types';

registerSpec({
  type: 'flowInput',
  title: 'When used by another pipeline',
  what: 'Starts this pipeline when another pipeline runs it as a step (or uses it as a block): it gives the items that pipeline sends. Run on its own, it gives the sample below, so you can test.',
  icon: 'LogIn',
  category: 'trigger',
  inputs: [],
  outputs: [{ id: 'out', label: 'Out' }],
  fields: [{ key: 'sample', type: 'json', label: 'Sample item for testing', default: {}, help: 'What one item looks like, for example {"topic": "smoothies"}. Used only when this pipeline runs on its own.' }],
  summary: (c) => (c.sample && Object.keys(c.sample).length ? `Sample: ${JSON.stringify(c.sample).slice(0, 50)}` : 'Gets items from the pipeline that runs it')
});
registerRun('flowInput', async (ctx) => [{ json: ctx.config.sample && typeof ctx.config.sample === 'object' ? ctx.config.sample : {} }], { dry: 'self' });

const fileName = (p: string) => String(p || '').split(/[\\/]/).pop() || p;
registerSpec({
  type: 'subflow',
  title: 'Run a pipeline',
  what: 'Runs another pipeline (a .keaflow file, or one of “My blocks”) with the items that come in, and passes on what its last steps gave. Its first step should be “When used by another pipeline”.',
  icon: 'Workflow',
  category: 'logic',
  inputs: [{ id: 'in', label: 'In' }],
  outputs: [{ id: 'out', label: 'Out' }],
  fields: [
    { key: 'file', type: 'file', label: 'Pipeline', default: '', required: true, help: 'A .keaflow file.' },
    { key: 'each', type: 'toggle', label: 'Run it once for each item', default: false, help: 'Off: once, with every item.' },
    { key: 'values', type: 'json', label: 'Values to send', default: {}, help: 'Added to each item before it’s sent. Values may use {{ }} references (filled in for each item). A block’s own values are set here.' }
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
    return ctx.runFlow(file, itemsToSend(ctx.items, ctx.node.config.values, ctx.expr));
  },
  { dry: 'self' }
);
