// Pipelines: the flow steps (Kea 0.133): If, Route by (switch), Filter, Merge, Loop over items, Wait, Stop and error.
// Pure (the specs and what they do in one file, no app imports), so the tests run them directly. Port routing, loops
// and "nothing came down this branch" are the engine's (engine.ts); these steps only say which items go where.
import { registerSpec } from '../specs';
import { registerRun, StopRunError, batchesOf, type RunCtx } from '../engine';
import { CONDITION_COLUMNS, describeConditions, fieldOf, itemMatches, type Condition } from '../conditions';
import type { FieldSpec, Item, PortSpec } from '../types';

const IN = [{ id: 'in', label: 'In' }];
const COMBINE: FieldSpec = {
  key: 'combine',
  type: 'select',
  label: 'Items must match',
  default: 'all',
  options: [
    { value: 'all', label: 'All of the conditions' },
    { value: 'any', label: 'Any of the conditions' }
  ]
};
const CONDITIONS: FieldSpec = { key: 'conditions', type: 'rows', label: 'Conditions', default: [{ field: '', op: 'equals', value: '' }], columns: CONDITION_COLUMNS, help: 'A field of each item (a name like “status” or “answers.email”, or “text”), a check and a value. The value may use {{ }} references.' };
const hasConditions = (c: Record<string, any>) => (Array.isArray(c.conditions) ? c.conditions : []).some((r: Condition) => String(r?.field ?? '').trim());
const condCheck = (c: Record<string, any>) => (hasConditions(c) ? [] : [{ level: 'error' as const, text: 'has no conditions yet. Add one: a field, a check and a value.' }]);

/** Split items by conditions: [matching, not matching]. Problems with {{ }} in values are collected. */
export function splitByConditions(items: Item[], conditions: Condition[], combine: string, ctx?: Pick<RunCtx, 'expr'>): { yes: Item[]; no: Item[]; problems: string[] } {
  const yes: Item[] = [];
  const no: Item[] = [];
  const problems: string[] = [];
  items.forEach((it, i) => (itemMatches(it, conditions, combine, ctx ? { ...ctx.expr, index: i } : undefined, problems) ? yes : no).push(it));
  return { yes, no, problems: [...new Set(problems)] };
}

// ---------- If ----------
registerSpec({
  type: 'if',
  title: 'If… then',
  what: 'Sends each item one of two ways: “Yes” when it matches the conditions, “No” when it doesn’t. Link the steps for each case after each output.',
  icon: 'GitBranch',
  category: 'logic',
  inputs: IN,
  outputs: [
    { id: 'true', label: 'Yes' },
    { id: 'false', label: 'No' }
  ],
  fields: [CONDITIONS, COMBINE],
  timeout: 120,
  check: condCheck,
  summary: (c) => `If ${describeConditions(c.conditions, c.combine)}`
});
registerRun(
  'if',
  async (ctx) => {
    const r = splitByConditions(ctx.items, ctx.config.conditions, ctx.config.combine, ctx);
    if (r.problems.length) throw new Error(r.problems.join(' '));
    return { ports: { true: r.yes, false: r.no } };
  },
  { dry: 'self' }
);

// ---------- Route by (switch) ----------
const RULE_COLUMNS = [{ key: 'name', label: 'Output name', type: 'text' as const, default: '', placeholder: 'e.g. Urgent' }, ...CONDITION_COLUMNS];
export const ruleOutputs = (c: Record<string, any>): PortSpec[] => [
  ...(Array.isArray(c.rules) ? c.rules : []).map((r: any, i: number) => ({ id: `r${i + 1}`, label: String(r?.name || '').trim() || `Rule ${i + 1}` })),
  ...(c.fallback !== false ? [{ id: 'other', label: 'Other' }] : [])
];
registerSpec({
  type: 'switch',
  title: 'Choose a path',
  what: 'Sends each item to one of several outputs by rules (for example by topic or priority): one output per rule, plus “Other” for items no rule matches.',
  icon: 'Split',
  category: 'logic',
  inputs: IN,
  outputs: [
    { id: 'r1', label: 'Rule 1' },
    { id: 'r2', label: 'Rule 2' },
    { id: 'other', label: 'Other' }
  ],
  fields: [
    {
      key: 'rules',
      type: 'rows',
      label: 'Rules',
      default: [
        { name: '', field: '', op: 'equals', value: '' },
        { name: '', field: '', op: 'equals', value: '' }
      ],
      columns: RULE_COLUMNS,
      help: 'Each rule is one output, in this order. Give it a name to see on the canvas.'
    },
    { key: 'fallback', type: 'toggle', label: 'Send items no rule matches to “Other”', default: true, help: 'Off: those items are dropped.' },
    { key: 'all', type: 'toggle', label: 'An item can go to every rule it matches', default: false, advanced: true, help: 'Off: it goes to the first rule it matches only.' }
  ],
  portsFor: (c) => ({ outputs: ruleOutputs(c) }),
  timeout: 120,
  check: (c) => {
    const rules = Array.isArray(c.rules) ? c.rules : [];
    if (!rules.length) return [{ level: 'error', text: 'has no rules yet. Add one rule for each way items can go.' }];
    const empty = rules.findIndex((r: any) => !String(r?.field ?? '').trim());
    return empty >= 0 ? [{ level: 'error', text: `rule ${empty + 1} has no field to check. Fill it in or remove the rule.` }] : [];
  },
  summary: (c) => {
    const outs = ruleOutputs(c);
    return `${outs.length} way${outs.length === 1 ? '' : 's'}: ${outs.map((o) => o.label).join(', ')}`;
  }
});
/** Route items by rules: { r1: [...], r2: [...], other: [...] }. */
export function routeItems(items: Item[], c: Record<string, any>, ctx?: Pick<RunCtx, 'expr'>): Record<string, Item[]> {
  const rules: any[] = Array.isArray(c.rules) ? c.rules : [];
  const out: Record<string, Item[]> = Object.fromEntries(ruleOutputs(c).map((p) => [p.id, [] as Item[]]));
  items.forEach((it, i) => {
    let hit = false;
    for (let k = 0; k < rules.length; k++) {
      if (!itemMatches(it, [rules[k]], 'all', ctx ? { ...ctx.expr, index: i } : undefined)) continue;
      out[`r${k + 1}`].push(it);
      hit = true;
      if (!c.all) break;
    }
    if (!hit && c.fallback !== false) out.other.push(it);
  });
  return out;
}
registerRun('switch', async (ctx) => ({ ports: routeItems(ctx.items, ctx.config, ctx) }), { dry: 'self' });

// ---------- Filter ----------
registerSpec({
  type: 'filter',
  title: 'Filter',
  what: 'Keeps only the items that match the conditions. The rest can go out of “Left out” if you link it.',
  icon: 'Filter',
  category: 'logic',
  inputs: IN,
  outputs: [
    { id: 'out', label: 'Kept' },
    { id: 'discarded', label: 'Left out' }
  ],
  fields: [CONDITIONS, COMBINE],
  timeout: 120,
  check: condCheck,
  summary: (c) => `Keep where ${describeConditions(c.conditions, c.combine)}`
});
registerRun(
  'filter',
  async (ctx) => {
    const r = splitByConditions(ctx.items, ctx.config.conditions, ctx.config.combine, ctx);
    if (r.problems.length) throw new Error(r.problems.join(' '));
    ctx.step(`Kept ${r.yes.length} of ${ctx.items.length}`);
    return { ports: { out: r.yes, discarded: r.no } };
  },
  { dry: 'self' }
);

// ---------- Merge ----------
export const mergeInputs = (c: Record<string, any>): PortSpec[] => Array.from({ length: Math.max(2, Math.min(4, Number(c.inputs) || 2)) }, (_, i) => ({ id: `in${i + 1}`, label: `Input ${i + 1}` }));
const MERGE_MODES = [
  { value: 'append', label: 'One after another (all items)' },
  { value: 'position', label: 'Combine by position (1st with 1st…)' },
  { value: 'field', label: 'Combine where a field matches' },
  { value: 'wait', label: 'Wait for all, pass on Input 1' }
];
registerSpec({
  type: 'merge',
  title: 'Bring branches together',
  what: 'Brings branches back together once the steps before it have finished: all items one after another, combined by position, combined where a field matches (like a lookup), or just wait for every branch and pass Input 1 on.',
  icon: 'Merge',
  category: 'logic',
  inputs: [
    { id: 'in1', label: 'Input 1' },
    { id: 'in2', label: 'Input 2' }
  ],
  outputs: [{ id: 'out', label: 'Out' }],
  fields: [
    { key: 'mode', type: 'select', label: 'How', default: 'append', options: MERGE_MODES },
    { key: 'field', type: 'text', label: 'Field to match', default: '', placeholder: 'e.g. email', showIf: { key: 'mode', equals: 'field' }, help: 'Items from Input 1 and Input 2 with the same value here are combined into one.' },
    {
      key: 'keep',
      type: 'select',
      label: 'Keep',
      default: 'matches',
      showIf: { key: 'mode', equals: 'field' },
      options: [
        { value: 'matches', label: 'Only items that match' },
        { value: 'input1', label: 'Every item of Input 1' },
        { value: 'all', label: 'Every item of both' }
      ]
    },
    { key: 'inputs', type: 'number', label: 'Inputs', default: 2, min: 2, max: 4, advanced: true },
    { key: 'clash', type: 'select', label: 'When both have a value with the same name', default: 'input2', advanced: true, options: [{ value: 'input2', label: 'Use the later input’s' }, { value: 'input1', label: 'Keep Input 1’s' }] }
  ],
  portsFor: (c) => ({ inputs: mergeInputs(c) }),
  timeout: 120,
  check: (c, ctx) => [...(ctx.inputs < 2 ? [{ level: 'warning' as const, text: 'has fewer than 2 links into it, so there’s nothing to merge.' }] : []), ...(c.mode === 'field' && !String(c.field || '').trim() ? [{ level: 'error' as const, text: 'needs the field to match (for example “email”).' }] : [])],
  summary: (c) => (c.mode === 'field' ? `Combine where “${c.field || '?'}” matches` : MERGE_MODES.find((m) => m.value === c.mode)?.label || 'Merge')
});
/** Two items as one: values together (a clash goes to `prefer`), files and text joined. */
export function combineItems(a: Item | undefined, b: Item | undefined, prefer: 'input1' | 'input2' = 'input2'): Item {
  const json = prefer === 'input1' ? { ...(b?.json || {}), ...(a?.json || {}) } : { ...(a?.json || {}), ...(b?.json || {}) };
  const files = [...(a?.files || []), ...(b?.files || [])];
  const text = [a?.text, b?.text].filter((t) => t && t.trim()).join('\n\n');
  return { json, ...(files.length ? { files } : {}), ...(text ? { text } : {}) };
}
export function mergeItems(inputs: Item[][], c: Record<string, any>): Item[] {
  const [one = [], ...rest] = inputs;
  const prefer = c.clash === 'input1' ? 'input1' : 'input2';
  switch (c.mode) {
    case 'wait':
      return one;
    case 'position': {
      const n = Math.max(0, ...inputs.map((l) => l.length));
      return Array.from({ length: n }, (_, i) => inputs.reduce<Item | undefined>((acc, l) => (l[i] ? combineItems(acc, l[i], prefer) : acc), undefined)!).filter(Boolean);
    }
    case 'field': {
      const key = String(c.field || '').trim();
      const val = (it: Item) => String(fieldOf(it, key) ?? '').trim().toLowerCase();
      const two = rest.flat();
      const used = new Set<Item>();
      const out: Item[] = [];
      for (const a of one) {
        const matches = two.filter((b) => val(b) !== '' && val(b) === val(a));
        if (matches.length) for (const b of matches) (out.push(combineItems(a, b, prefer)), used.add(b));
        else if (c.keep === 'input1' || c.keep === 'all') out.push(a);
      }
      if (c.keep === 'all') out.push(...two.filter((b) => !used.has(b)));
      return out;
    }
    default:
      return inputs.flat();
  }
}
registerRun('merge', async (ctx) => mergeItems(mergeInputs(ctx.config).map((p) => ctx.inputs[p.id] || []), ctx.config), { dry: 'self' });

// ---------- Loop over items ----------
registerSpec({
  type: 'loop',
  title: 'Do in batches',
  what: 'Repeats the steps after “Each batch” for a few items at a time (for example to stay under a site’s limits), then “Done” gives what the last of those steps made, all together. Most steps don’t need it: they can already run once for each item.',
  icon: 'Repeat',
  category: 'logic',
  inputs: IN,
  outputs: [
    { id: 'loop', label: 'Each batch' },
    { id: 'done', label: 'Done' }
  ],
  fields: [{ key: 'batchSize', type: 'number', label: 'Items in each batch', default: 1, min: 1, max: 1000 }],
  summary: (c) => `${Number(c.batchSize) > 1 ? `${c.batchSize} items` : 'One item'} at a time`
});
// (The engine runs a loop itself; this is what a pinned or partial Loop gives.)
registerRun('loop', async (ctx) => ({ ports: { loop: batchesOf(ctx.items, ctx.config.batchSize)[0] || [], done: ctx.items } }), { dry: 'self' });

// ---------- Wait ----------
const UNITS = { seconds: 1000, minutes: 60_000, hours: 3_600_000, days: 86_400_000 } as Record<string, number>;
registerSpec({
  type: 'wait',
  title: 'Wait',
  what: 'Pauses the pipeline for a while, or until a date and time, then passes on what came in. Kea has to stay open while it waits.',
  icon: 'Clock',
  category: 'logic',
  inputs: IN,
  outputs: [{ id: 'out', label: 'Out' }],
  fields: [
    {
      key: 'mode',
      type: 'select',
      label: 'Wait',
      default: 'for',
      options: [
        { value: 'for', label: 'For a while' },
        { value: 'until', label: 'Until a date and time' }
      ]
    },
    { key: 'amount', type: 'number', label: 'How long', default: 5, min: 0, showIf: { key: 'mode', equals: 'for' } },
    {
      key: 'unit',
      type: 'select',
      label: 'Unit',
      default: 'minutes',
      showIf: { key: 'mode', equals: 'for' },
      options: [
        { value: 'seconds', label: 'Seconds' },
        { value: 'minutes', label: 'Minutes' },
        { value: 'hours', label: 'Hours' },
        { value: 'days', label: 'Days' }
      ]
    },
    { key: 'until', type: 'text', label: 'Until', default: '', placeholder: 'e.g. 2026-12-24 09:00', expressions: true, showIf: { key: 'mode', equals: 'until' }, help: 'A date and time. A time already past doesn’t wait.' }
  ],
  check: (c) => (c.mode === 'until' && !String(c.until || '').trim() ? [{ level: 'error', text: 'needs the date and time to wait until.' }] : []),
  summary: (c) => (c.mode === 'until' ? `Until ${c.until || '…'}` : `For ${c.amount ?? 0} ${c.unit || 'minutes'}`)
});
/** How long a Wait waits, in ms (never negative). */
export function waitMs(c: Record<string, any>, now = Date.now()): number {
  if (c.mode === 'until') {
    const t = Date.parse(String(c.until || '').trim().replace(' ', 'T'));
    if (!Number.isFinite(t)) throw new Error(`“${c.until}” isn’t a date and time Kea can read. Write it like 2026-12-24 09:00.`);
    return Math.max(0, t - now);
  }
  return Math.max(0, Number(c.amount) || 0) * (UNITS[c.unit] || UNITS.minutes);
}
registerRun(
  'wait',
  async (ctx) => {
    const ms = waitMs(ctx.config);
    if (ctx.dry) {
      ctx.step(`Test run: it would wait ${Math.round(ms / 1000)} s.`);
      return ctx.items;
    }
    if (ms > 0) {
      ctx.note(`Waiting until ${new Date(Date.now() + ms).toLocaleString()}…`);
      await ctx.sleep(ms);
    }
    return ctx.items;
  },
  { dry: 'self' }
);

// ---------- Stop and error ----------
registerSpec({
  type: 'stop',
  title: 'Stop with an error',
  what: 'Stops the run on purpose with your message, as a failed run (for example after an If, when something is wrong).',
  icon: 'OctagonX',
  category: 'logic',
  inputs: IN,
  outputs: [],
  fields: [{ key: 'message', type: 'text', label: 'Message', default: 'Something is wrong.', expressions: true }],
  summary: (c) => `Stop: “${String(c.message || '').slice(0, 60)}”`
});
registerRun(
  'stop',
  async (ctx) => {
    throw new StopRunError(String(ctx.config.message || 'The pipeline was stopped on purpose.'));
  },
  { dry: 'self' }
);
