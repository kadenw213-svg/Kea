// Pipelines: the data steps (Kea 0.133): Set fields, Sort, Limit, Remove duplicates, Split out, Aggregate, Summarize,
// Date & time and Text tools. Pure (specs and logic in one file, no app imports), so the tests run them directly. Each
// works on items ({ json, files?, text? }); fields are named by path ("status", "answers.email", "text").
import { registerSpec } from '../specs';
import { registerRun, type RunCtx } from '../engine';
import { fieldOf, setField } from '../conditions';
import { resolveText } from '../expr';
import type { Item } from '../types';

const IN = [{ id: 'in', label: 'In' }];
const OUT = [{ id: 'out', label: 'Out' }];
const SAFE = { dry: 'self' as const };
const list = (s: any) => String(s ?? '').split(',').map((x) => x.trim()).filter(Boolean);
const asText = (v: any) => (v == null ? '' : typeof v === 'string' ? v : typeof v === 'object' ? JSON.stringify(v) : String(v));
const num = (v: any) => {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/,/g, '').trim());
  return Number.isFinite(n) && String(v ?? '').trim() !== '' ? n : null;
};
/** Fill {{ }} in a value for one item. */
const fill = (v: any, ctx: Pick<RunCtx, 'expr'> | undefined, item: Item, index: number, problems: string[]) => {
  if (typeof v !== 'string' || !v.includes('{{') || !ctx) return v;
  const r = resolveText(v, { ...ctx.expr, items: [item], index });
  problems.push(...r.problems);
  return r.text;
};

// ---------- Set fields ----------
const SET_TYPES = [
  { value: 'text', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'boolean', label: 'Yes / no' },
  { value: 'json', label: 'List or object (JSON)' },
  { value: 'remove', label: 'Remove this field' }
];
registerSpec({
  type: 'set',
  title: 'Change values',
  what: 'Adds, changes or removes values on each item (for example a “status” of “new”, or a name built from other fields with {{ }}). Names with dots make nested values (“customer.name”); “text” sets the item’s text.',
  icon: 'PencilLine',
  category: 'data',
  inputs: IN,
  outputs: OUT,
  fields: [
    {
      key: 'fields',
      type: 'rows',
      label: 'Fields',
      default: [{ name: '', value: '', type: 'text' }],
      columns: [
        { key: 'name', label: 'Name', type: 'text', default: '', placeholder: 'e.g. status' },
        { key: 'value', label: 'Value', type: 'text', default: '', expressions: true, hideIf: { key: 'type', in: ['remove'] } },
        { key: 'type', label: 'As', type: 'select', default: 'text', options: SET_TYPES }
      ]
    },
    { key: 'keepOnly', type: 'toggle', label: 'Keep only these fields', default: false, help: 'Off: every other value of the item stays.' }
  ],
  timeout: 120,
  check: (c) => ((Array.isArray(c.fields) ? c.fields : []).some((f: any) => String(f?.name ?? '').trim()) ? [] : [{ level: 'error', text: 'has no fields to set yet. Add a name and a value.' }]),
  summary: (c) => {
    const f = (Array.isArray(c.fields) ? c.fields : []).filter((x: any) => String(x?.name ?? '').trim());
    return f.length ? `${c.keepOnly ? 'Only ' : 'Set '}${f.map((x: any) => (x.type === 'remove' ? `remove ${x.name}` : x.name)).join(', ')}` : 'No fields yet';
  }
});
export function setFields(items: Item[], c: Record<string, any>, ctx?: Pick<RunCtx, 'expr'>): Item[] {
  const rows = (Array.isArray(c.fields) ? c.fields : []).filter((f: any) => String(f?.name ?? '').trim());
  const problems: string[] = [];
  const out = items.map((it, i) => {
    let next: Item = c.keepOnly ? { json: {}, ...(it.files ? { files: it.files } : {}) } : { ...it, json: { ...it.json } };
    for (const f of rows) {
      const name = String(f.name).trim();
      if (f.type === 'remove') {
        if (name === 'text') delete next.text;
        else {
          const parts = name.replace(/^json\./, '').split('.');
          const json = JSON.parse(JSON.stringify(next.json));
          let o = json;
          for (const p of parts.slice(0, -1)) o = o?.[p];
          if (o && typeof o === 'object') delete o[parts[parts.length - 1]];
          next = { ...next, json };
        }
        continue;
      }
      const before = problems.length;
      const raw = fill(f.value ?? '', ctx, it, i, problems);
      let v: any = raw;
      // (Audit 2026-12-09: a {{ }} Kea couldn't fill became empty, and the step said “isn’t a number (its value is
      // empty)”, hiding why. The reason comes first now.)
      if (problems.length > before && (f.type === 'number' || f.type === 'json')) throw new Error(`Item ${i + 1}: “${name}”: ${problems.slice(before).join(' ')}`);
      if (f.type === 'number') {
        v = num(raw);
        if (v === null) throw new Error(`Item ${i + 1}: “${name}” isn’t a number (its value is ${String(raw ?? '').trim() ? `“${String(raw).slice(0, 60)}”` : 'empty'}). Change its type to Text, or check the value it comes from.`);
      } else if (f.type === 'boolean') v = /^(true|yes|y|1|on)$/i.test(String(raw).trim());
      else if (f.type === 'json') {
        try {
          v = typeof raw === 'string' ? JSON.parse(raw || 'null') : raw;
        } catch {
          throw new Error(`“${name}”: the value isn’t valid JSON (a list like ["a","b"] or an object like {"a":1}).`);
        }
      }
      next = setField(next, name, v);
    }
    return next;
  });
  if (problems.length) throw new Error([...new Set(problems)].join(' '));
  return out;
}
registerRun('set', async (ctx) => setFields(ctx.items, ctx.config, ctx), SAFE);

// ---------- Sort ----------
registerSpec({
  type: 'sort',
  title: 'Sort',
  what: 'Puts the items in order by one or more fields (numbers as numbers, dates as dates, text A–Z), or in random order.',
  icon: 'ArrowUpDown',
  category: 'data',
  inputs: IN,
  outputs: OUT,
  fields: [
    {
      key: 'keys',
      type: 'rows',
      label: 'Sort by',
      default: [{ field: '', order: 'asc' }],
      columns: [
        { key: 'field', label: 'Field', type: 'text', default: '', placeholder: 'e.g. date' },
        { key: 'order', label: 'Order', type: 'select', default: 'asc', options: [{ value: 'asc', label: 'Lowest / A first' }, { value: 'desc', label: 'Highest / Z first' }] }
      ]
    },
    { key: 'random', type: 'toggle', label: 'Random order instead', default: false, advanced: true }
  ],
  timeout: 120,
  summary: (c) => (c.random ? 'Random order' : `By ${(Array.isArray(c.keys) ? c.keys : []).filter((k: any) => k?.field).map((k: any) => `${k.field}${k.order === 'desc' ? ' (high first)' : ''}`).join(', ') || '…'}`)
});
const cmp = (a: any, b: any) => {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  const na = num(a);
  const nb = num(b);
  if (na !== null && nb !== null) return na - nb;
  const da = typeof a === 'string' && /\d{4}-\d{2}-\d{2}/.test(a) ? Date.parse(a) : NaN;
  const db = typeof b === 'string' && /\d{4}-\d{2}-\d{2}/.test(b) ? Date.parse(b) : NaN;
  if (Number.isFinite(da) && Number.isFinite(db)) return da - db;
  return asText(a).localeCompare(asText(b), undefined, { sensitivity: 'base', numeric: true });
};
export function sortItems(items: Item[], c: Record<string, any>, random = Math.random): Item[] {
  if (c.random) {
    const a = [...items];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  const keys = (Array.isArray(c.keys) ? c.keys : []).filter((k: any) => String(k?.field ?? '').trim());
  return items
    .map((it, i) => ({ it, i }))
    .sort((x, y) => {
      for (const k of keys) {
        const r = cmp(fieldOf(x.it, k.field), fieldOf(y.it, k.field));
        if (r) return k.order === 'desc' ? -r : r;
      }
      return x.i - y.i;
    })
    .map((x) => x.it);
}
registerRun('sort', async (ctx) => sortItems(ctx.items, ctx.config), SAFE);

// ---------- Limit ----------
registerSpec({
  type: 'limit',
  title: 'Keep the first few',
  what: 'Keeps only the first (or last) few items.',
  icon: 'ListEnd',
  category: 'data',
  inputs: IN,
  outputs: OUT,
  fields: [
    { key: 'count', type: 'number', label: 'How many', default: 10, min: 0 },
    { key: 'from', type: 'select', label: 'Keep', default: 'first', options: [{ value: 'first', label: 'The first ones' }, { value: 'last', label: 'The last ones' }] }
  ],
  timeout: 120,
  summary: (c) => `Keep the ${c.from === 'last' ? 'last' : 'first'} ${c.count ?? 10}`
});
export const limitItems = (items: Item[], c: Record<string, any>) => {
  const n = Math.max(0, Math.floor(Number(c.count ?? 10)));
  return c.from === 'last' ? (n ? items.slice(-n) : []) : items.slice(0, n);
};
registerRun('limit', async (ctx) => limitItems(ctx.items, ctx.config), SAFE);

// ---------- Remove duplicates ----------
registerSpec({
  type: 'dedupe',
  title: 'Remove duplicates',
  what: 'Drops items that repeat an earlier one: the whole item, or just one field (for example the same email). Across runs, it remembers what it has seen, so the same form answer is never handled twice.',
  icon: 'CopyMinus',
  category: 'data',
  inputs: IN,
  outputs: OUT,
  fields: [
    { key: 'field', type: 'text', label: 'Compare by field', default: '', placeholder: 'Empty: the whole item' },
    { key: 'scope', type: 'select', label: 'Duplicates of', default: 'run', options: [{ value: 'run', label: 'Items in this run' }, { value: 'ever', label: 'Anything it has seen before (across runs)' }] },
    { key: 'remember', type: 'number', label: 'Remember this many values', default: 5000, min: 10, max: 100000, advanced: true, showIf: { key: 'scope', equals: 'ever' } }
  ],
  timeout: 120,
  summary: (c) => `${c.field ? `Same “${c.field}”` : 'Same item'}${c.scope === 'ever' ? ', across runs' : ''}`
});
// (Research stress test 2026-12-09: whole items from a web step never matched, because each carries when and where it
// was read; "across runs" let every job through again each day, and a product shown on two pages was kept twice.
// These stamps aren't part of what an item is.)
const STAMPS = new Set(['fetched_at', 'block_id', 'source_url', '_response']);
const unstamped = (json: Record<string, any>) => Object.fromEntries(Object.entries(json || {}).filter(([k]) => !STAMPS.has(k)));
export function dedupeItems(items: Item[], c: Record<string, any>, seenBefore: string[] = []): { items: Item[]; seen: string[] } {
  const key = (it: Item) => (String(c.field || '').trim() ? asText(fieldOf(it, c.field)).trim().toLowerCase() : JSON.stringify([unstamped(it.json), it.text || '', it.files || []]));
  const seen = new Set(seenBefore);
  const out: Item[] = [];
  for (const it of items) {
    const k = key(it);
    // (Office stress test 2026-12-09: with a field set, every item whose field was empty counted as a repeat of the
    // first: an invoice the AI found no number for, then every later one, dropped for good across runs. An item with no
    // value there can't be a duplicate: it's kept, and nothing is remembered for it.)
    if (String(c.field || '').trim() && !k) {
      out.push(it);
      continue;
    }
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(it);
  }
  const max = Math.max(10, Number(c.remember) || 5000);
  return { items: out, seen: [...seen].slice(-max) };
}
registerRun(
  'dedupe',
  async (ctx) => {
    const ever = ctx.config.scope === 'ever';
    const r = dedupeItems(ctx.items, ctx.config, ever ? ctx.memory.get('seen') || [] : []);
    if (ever && !ctx.dry) ctx.memory.set('seen', r.seen);
    ctx.step(`Kept ${r.items.length} of ${ctx.items.length}`);
    return r.items;
  },
  SAFE
);

// ---------- Split out ----------
registerSpec({
  type: 'splitOut',
  title: 'One item per entry',
  what: 'Turns one item holding a list (rows, links, files) into one item for each thing in the list, so the next steps handle each on its own.',
  icon: 'Ungroup',
  category: 'data',
  inputs: IN,
  outputs: OUT,
  fields: [
    { key: 'field', type: 'text', label: 'The list', default: '', required: true, placeholder: 'e.g. rows, or files, or text' },
    { key: 'keep', type: 'toggle', label: 'Keep the item’s other values on each one', default: false },
    { key: 'name', type: 'text', label: 'Name for each value', default: '', advanced: true, placeholder: 'Default: the list’s own name', help: 'When the list holds plain values (not objects), each new item gets the value under this name.' },
    { key: 'separator', type: 'text', label: 'Split text at', default: '\n', advanced: true, help: 'When the field is text, not a list: where to split it (a new line by default).' }
  ],
  timeout: 120,
  summary: (c) => `One item for each of “${c.field || '…'}”`
});
/** A JSON object written as text ("{"picture": "…"}"), parsed; null for anything else. */
export function objectText(v: any): Record<string, any> | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!s.startsWith('{') || !s.endsWith('}')) return null;
  try {
    const o = JSON.parse(s);
    return o && typeof o === 'object' && !Array.isArray(o) ? o : null;
  } catch {
    return null;
  }
}
export function splitOut(items: Item[], c: Record<string, any>): Item[] {
  const field = String(c.field || '').trim();
  const name = String(c.name || '').trim() || field.split('.').pop() || 'value';
  const out: Item[] = [];
  for (const it of items) {
    if (field === 'files') {
      for (const f of it.files || []) out.push({ json: { ...(c.keep ? it.json : {}), name: f.split(/[\\/]/).pop(), path: f }, files: [f] });
      continue;
    }
    let v = fieldOf(it, field);
    if (typeof v === 'string') v = v.split(c.separator === undefined || c.separator === '' ? '\n' : String(c.separator)).map((s) => s.trim()).filter(Boolean);
    if (!Array.isArray(v)) {
      if (v === undefined) continue;
      v = [v];
    }
    for (const raw of v) {
      const base = c.keep ? { ...it.json } : {};
      // (An entry that is a JSON object written as text, as an AI: Extract list field gives when each entry has
      // several values (picture, caption), becomes those fields. Ads stress test 2026-12-10.)
      const el = objectText(raw) || raw;
      if (el && typeof el === 'object' && !Array.isArray(el)) out.push({ json: { ...base, ...el } });
      else out.push(field === 'text' ? { json: base, text: asText(el) } : { json: { ...base, [name]: el } });
    }
  }
  return out;
}
registerRun('splitOut', async (ctx) => splitOut(ctx.items, ctx.config), SAFE);

// ---------- Aggregate ----------
registerSpec({
  type: 'aggregate',
  title: 'Combine into one list',
  what: 'The opposite of Split out: gathers every item into one, with a list of each field you name (or a list of the whole items). Text is joined and every file is kept, so the next step gets everything at once.',
  icon: 'Group',
  category: 'data',
  inputs: IN,
  outputs: OUT,
  fields: [
    { key: 'fields', type: 'text', label: 'Fields to collect', default: '', placeholder: 'e.g. email, name (empty: whole items)' },
    { key: 'into', type: 'text', label: 'Name for the list of items', default: 'items', advanced: true, showIf: { key: 'fields', equals: '' } },
    { key: 'joiner', type: 'text', label: 'Join texts with', default: '\n\n', advanced: true }
  ],
  timeout: 120,
  summary: (c) => (list(c.fields).length ? `Lists of ${list(c.fields).join(', ')}` : 'All items into one')
});
export function aggregate(items: Item[], c: Record<string, any>): Item[] {
  const names = list(c.fields);
  const json: Record<string, any> = {};
  if (names.length) for (const n of names) json[n.split('.').pop()!] = items.map((it) => fieldOf(it, n)).filter((v) => v !== undefined);
  else json[String(c.into || 'items').trim() || 'items'] = items.map((it) => it.json);
  json.count = items.length;
  const files = [...new Set(items.flatMap((it) => it.files || []))];
  const text = items.map((it) => it.text || '').filter((t) => t.trim()).join(c.joiner === undefined ? '\n\n' : String(c.joiner));
  return [{ json, ...(files.length ? { files } : {}), ...(text ? { text } : {}) }];
}
registerRun('aggregate', async (ctx) => aggregate(ctx.items, ctx.config), SAFE);

// ---------- Summarize ----------
const OPS = [
  { value: 'count', label: 'Count' },
  { value: 'sum', label: 'Sum' },
  { value: 'avg', label: 'Average' },
  { value: 'min', label: 'Smallest' },
  { value: 'max', label: 'Largest' },
  { value: 'unique', label: 'Count different values' },
  { value: 'join', label: 'Join as text' }
];
registerSpec({
  type: 'summarize',
  title: 'Count and total',
  what: 'Totals like a pivot table: count, sum, average, smallest or largest of a field, for all items or for each group (for example the total per customer). Gives one item per group. When nothing comes down its link (an empty branch), it doesn’t run, so it gives nothing rather than a count of 0.',
  icon: 'Sigma',
  category: 'data',
  inputs: IN,
  outputs: OUT,
  fields: [
    {
      key: 'ops',
      type: 'rows',
      label: 'Work out',
      default: [{ op: 'count', field: '' }],
      columns: [
        { key: 'op', label: 'What', type: 'select', default: 'count', options: OPS },
        { key: 'field', label: 'Of field', type: 'text', default: '', placeholder: 'e.g. amount (empty for Count)' }
      ]
    },
    { key: 'groupBy', type: 'text', label: 'For each', default: '', placeholder: 'e.g. customer (empty: all items together)' }
  ],
  timeout: 120,
  summary: (c) => `${(Array.isArray(c.ops) ? c.ops : []).map((o: any) => `${OPS.find((x) => x.value === o?.op)?.label.toLowerCase() || o?.op}${o?.field ? ` of ${o.field}` : ''}`).join(', ') || 'Nothing yet'}${list(c.groupBy).length ? ` per ${list(c.groupBy).join(', ')}` : ''}`
});
export function summarize(items: Item[], c: Record<string, any>): Item[] {
  const by = list(c.groupBy);
  const ops = (Array.isArray(c.ops) ? c.ops : []).filter((o: any) => o && o.op);
  const groups = new Map<string, Item[]>();
  for (const it of items) {
    const k = JSON.stringify(by.map((b) => asText(fieldOf(it, b))));
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(it);
  }
  if (!items.length && !by.length) groups.set('[]', []);
  return [...groups.values()].map((g) => {
    const json: Record<string, any> = {};
    by.forEach((b) => (json[b.split('.').pop()!] = g.length ? fieldOf(g[0], b) : undefined));
    for (const o of ops) {
      const f = String(o.field || '').trim();
      const vals = f ? g.map((it) => fieldOf(it, f)).filter((v) => v !== undefined && v !== null && v !== '') : [];
      const nums = vals.map(num).filter((v): v is number => v !== null);
      const name = `${o.op}${f ? `_${f.split('.').pop()}` : ''}`;
      json[name] =
        o.op === 'count' ? (f ? vals.length : g.length)
        : o.op === 'sum' ? nums.reduce((a, b) => a + b, 0)
        : o.op === 'avg' ? (nums.length ? Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 1e6) / 1e6 : null)
        : o.op === 'min' ? (nums.length ? Math.min(...nums) : null)
        : o.op === 'max' ? (nums.length ? Math.max(...nums) : null)
        : o.op === 'unique' ? new Set(vals.map((v) => asText(v).toLowerCase())).size
        : vals.map(asText).join(', ');
    }
    return { json };
  });
}
registerRun('summarize', async (ctx) => summarize(ctx.items, ctx.config), SAFE);

// ---------- Date & time ----------
const pad = (n: number, w = 2) => String(n).padStart(w, '0');
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** Format a date: YYYY, MM, M, MMMM, MMM, DD, D, dddd, ddd, HH, H, hh, h, mm, ss, A; or "iso". */
export function formatDate(d: Date, pattern: string): string {
  if (pattern === 'iso') return d.toISOString();
  const h12 = d.getHours() % 12 || 12;
  const map: Record<string, string> = {
    YYYY: String(d.getFullYear()),
    YY: pad(d.getFullYear() % 100),
    MMMM: MONTHS[d.getMonth()],
    MMM: MONTHS[d.getMonth()].slice(0, 3),
    MM: pad(d.getMonth() + 1),
    M: String(d.getMonth() + 1),
    dddd: DAYS[d.getDay()],
    ddd: DAYS[d.getDay()].slice(0, 3),
    DD: pad(d.getDate()),
    D: String(d.getDate()),
    HH: pad(d.getHours()),
    H: String(d.getHours()),
    hh: pad(h12),
    h: String(h12),
    mm: pad(d.getMinutes()),
    ss: pad(d.getSeconds()),
    A: d.getHours() < 12 ? 'AM' : 'PM'
  };
  return pattern.replace(/YYYY|YY|MMMM|MMM|MM|M|dddd|ddd|DD|D|HH|H|hh|h|mm|ss|A/g, (t) => map[t]);
}
const UNIT_MS: Record<string, number> = { minutes: 60_000, hours: 3_600_000, days: 86_400_000, weeks: 7 * 86_400_000 };
/** Read a date from a value: a Date, ms, ISO text, or "2026-12-04 09:00". */
export function readDate(v: any): Date | null {
  if (v instanceof Date) return v;
  if (typeof v === 'number') return new Date(v);
  const s = String(v ?? '').trim();
  if (!s) return null;
  const t = Date.parse(/^\d{4}-\d{2}-\d{2} \d/.test(s) ? s.replace(' ', 'T') : s);
  return Number.isFinite(t) ? new Date(t) : null;
}
registerSpec({
  type: 'datetime',
  title: 'Date & time',
  what: 'Works with dates: adds today’s date, formats a date (“Friday, December 4”), adds or takes away time, or works out how long between two dates.',
  icon: 'CalendarClock',
  category: 'data',
  inputs: IN,
  outputs: OUT,
  fields: [
    {
      key: 'op',
      type: 'select',
      label: 'Do',
      default: 'now',
      options: [
        { value: 'now', label: 'Add the date and time now' },
        { value: 'format', label: 'Format a date' },
        { value: 'add', label: 'Add time to a date' },
        { value: 'subtract', label: 'Take time away from a date' },
        { value: 'diff', label: 'Time between two dates' }
      ]
    },
    { key: 'field', type: 'text', label: 'Date field', default: '', placeholder: 'e.g. due', help: 'Empty: now.' },
    { key: 'field2', type: 'text', label: 'Second date field', default: '', placeholder: 'e.g. submitted (empty: now)', showIf: { key: 'op', equals: 'diff' } },
    { key: 'amount', type: 'number', label: 'Amount', default: 1, showIf: { key: 'op', equals: ['add', 'subtract'] } },
    { key: 'unit', type: 'select', label: 'Unit', default: 'days', options: ['minutes', 'hours', 'days', 'weeks', 'months'].map((u) => ({ value: u, label: u[0].toUpperCase() + u.slice(1) })) },
    { key: 'format', type: 'text', label: 'Format', default: 'YYYY-MM-DD HH:mm', help: 'YYYY year, MM month (MMMM its name), DD day (dddd the weekday), HH:mm time (hh:mm A for 2:30 PM); “iso” for 2026-12-04T09:00:00Z.' },
    { key: 'into', type: 'text', label: 'Put the result in', default: 'date', placeholder: 'A field name' }
  ],
  timeout: 120,
  summary: (c) => (c.op === 'diff' ? `${c.unit || 'days'} between ${c.field || 'now'} and ${c.field2 || 'now'}` : c.op === 'format' ? `Format ${c.field || 'now'} as ${c.format}` : c.op === 'add' ? `${c.field || 'Now'} + ${c.amount} ${c.unit}` : c.op === 'subtract' ? `${c.field || 'Now'} − ${c.amount} ${c.unit}` : `Now into “${c.into || 'date'}”`)
});
export function dateTime(items: Item[], c: Record<string, any>, now = new Date()): Item[] {
  const into = String(c.into || 'date').trim() || 'date';
  return items.map((it, i) => {
    const raw = String(c.field || '').trim() ? fieldOf(it, c.field) : now;
    const d = readDate(raw);
    if (!d) throw new Error(`Item ${i + 1}: “${c.field}” ${asText(raw).trim() ? `isn’t a date Kea can read (“${asText(raw).slice(0, 60)}”)` : 'is empty'}. Use a date like 2026-12-09 or 2026-12-09 14:30, or check the step before.`);
    const unit = String(c.unit || 'days');
    let v: any;
    if (c.op === 'diff') {
      const d2 = String(c.field2 || '').trim() ? readDate(fieldOf(it, c.field2)) : now;
      if (!d2) throw new Error(`Item ${i + 1}: “${c.field2}” isn’t a date Kea can read. Use a date like 2026-12-09, or check the step before.`);
      const ms = d.getTime() - d2.getTime();
      v = unit === 'months' ? (d.getFullYear() - d2.getFullYear()) * 12 + d.getMonth() - d2.getMonth() : Math.round((ms / UNIT_MS[unit]) * 100) / 100;
    } else if (c.op === 'add' || c.op === 'subtract') {
      const n = (Number(c.amount) || 0) * (c.op === 'add' ? 1 : -1);
      const out = new Date(d.getTime());
      if (unit === 'months') out.setMonth(out.getMonth() + n);
      else out.setTime(out.getTime() + n * UNIT_MS[unit]);
      v = formatDate(out, String(c.format || 'YYYY-MM-DD HH:mm'));
    } else v = formatDate(d, String(c.format || 'YYYY-MM-DD HH:mm'));
    return setField(it, into, v);
  });
}
registerRun('datetime', async (ctx) => dateTime(ctx.items, ctx.config), SAFE);

// ---------- Text tools ----------
registerSpec({
  type: 'text',
  title: 'Text tools',
  what: 'Works on text: pull out the parts that match a pattern (emails, prices, links), find and replace, split into a list, join every item’s text into one, change case, or count words.',
  icon: 'Type',
  category: 'data',
  inputs: IN,
  outputs: OUT,
  fields: [
    {
      key: 'op',
      type: 'select',
      label: 'Do',
      default: 'replace',
      options: [
        { value: 'replace', label: 'Find and replace' },
        { value: 'extract', label: 'Pull out what matches a pattern' },
        { value: 'split', label: 'Split into a list' },
        { value: 'join', label: 'Join every item’s text into one' },
        { value: 'case', label: 'Change case' },
        { value: 'count', label: 'Count words and characters' }
      ]
    },
    { key: 'field', type: 'text', label: 'Text from', default: 'text', help: '“text” is the item’s text; or a field name.' },
    { key: 'find', type: 'text', label: 'Find', default: '', expressions: true, showIf: { key: 'op', equals: 'replace' } },
    { key: 'replace', type: 'text', label: 'Replace with', default: '', expressions: true, showIf: { key: 'op', equals: 'replace' } },
    {
      key: 'pattern',
      type: 'select',
      label: 'Pull out',
      default: 'email',
      showIf: { key: 'op', equals: 'extract' },
      options: [
        { value: 'email', label: 'Email addresses' },
        { value: 'url', label: 'Links' },
        { value: 'number', label: 'Numbers' },
        { value: 'money', label: 'Prices ($12.50)' },
        { value: 'hashtag', label: 'Hashtags' },
        { value: 'custom', label: 'My own pattern' }
      ]
    },
    { key: 'regex', type: 'text', label: 'Pattern (regular expression)', default: '', advanced: true, help: 'For “My own pattern” (and “Find” when “Find is a pattern” is on). A group in ( ) pulls out just that part.' },
    { key: 'useRegex', type: 'toggle', label: 'Find is a pattern', default: false, advanced: true, showIf: { key: 'op', equals: 'replace' } },
    { key: 'separator', type: 'text', label: 'Split or join at', default: '\n', help: '\\n is a new line.' },
    {
      key: 'case',
      type: 'select',
      label: 'Case',
      default: 'lower',
      showIf: { key: 'op', equals: 'case' },
      options: [
        { value: 'lower', label: 'lower case' },
        { value: 'upper', label: 'UPPER CASE' },
        { value: 'title', label: 'Title Case' },
        { value: 'sentence', label: 'Sentence case' }
      ]
    },
    { key: 'into', type: 'text', label: 'Put the result in', default: '', placeholder: 'Default: back where it came from (or “matches”, “parts”)', advanced: true }
  ],
  timeout: 120,
  summary: (c) => (c.op === 'replace' ? `Replace “${c.find || '…'}” with “${c.replace}”` : c.op === 'extract' ? `Pull out ${c.pattern === 'custom' ? c.regex || 'a pattern' : c.pattern}` : c.op === 'split' ? `Split ${c.field || 'text'} into a list` : c.op === 'join' ? 'Join every item’s text' : c.op === 'case' ? `Make ${c.case} case` : `Count words in ${c.field || 'text'}`)
});
const PATTERNS: Record<string, string> = {
  email: '[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+',
  url: 'https?://[^\\s<>"\')]+',
  number: '-?\\d+(?:[.,]\\d+)*',
  money: '[$€£]\\s?\\d+(?:[.,]\\d+)*',
  hashtag: '#[\\p{L}\\d_]+'
};
const unescape = (s: string) => s.replace(/\\n/g, '\n').replace(/\\t/g, '\t');
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function textTool(items: Item[], c: Record<string, any>): Item[] {
  const field = String(c.field || 'text').trim() || 'text';
  const get = (it: Item) => asText(fieldOf(it, field));
  const sep = unescape(c.separator === undefined ? '\n' : String(c.separator));
  const put = (it: Item, name: string, v: any) => setField(it, String(c.into || '').trim() || name, v);
  const re = (src: string, flags: string) => {
    try {
      return new RegExp(src, flags);
    } catch (e: any) {
      throw new Error(`The pattern “${src}” isn’t a valid regular expression (${String(e?.message || e)}).`);
    }
  };
  switch (c.op) {
    case 'join': {
      const text = items.map(get).filter((t) => t.trim()).join(sep);
      return [{ json: { count: items.length }, text, files: [...new Set(items.flatMap((i) => i.files || []))] }].map((x) => (x.files.length ? x : { json: x.json, text: x.text }));
    }
    case 'extract': {
      const src = c.pattern === 'custom' ? String(c.regex || '') : PATTERNS[c.pattern] || PATTERNS.email;
      if (!src) throw new Error('Write the pattern to pull out (Advanced → Pattern).');
      const r = re(src, 'giu');
      return items.map((it) => {
        const found = [...get(it).matchAll(r)].map((m) => (m[1] !== undefined ? m[1] : m[0]));
        return put(it, 'matches', [...new Set(found)]);
      });
    }
    case 'split':
      return items.map((it) => put(it, field === 'text' ? 'parts' : field, get(it).split(sep).map((s) => s.trim()).filter(Boolean)));
    case 'case':
      return items.map((it) => {
        const t = get(it);
        const v = c.case === 'upper' ? t.toUpperCase() : c.case === 'title' ? t.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_m, a, b) => a + b.toUpperCase()) : c.case === 'sentence' ? t.toLowerCase().replace(/(^\s*|[.!?]\s+)(\p{L})/gu, (_m, a, b) => a + b.toUpperCase()) : t.toLowerCase();
        return put(it, field, v);
      });
    case 'count':
      return items.map((it) => {
        const t = get(it);
        const json = { ...it.json, words: (t.match(/\S+/g) || []).length, characters: t.length };
        return { ...it, json };
      });
    default: {
      const find = String(c.find ?? '');
      if (!find) throw new Error('Write what to find.');
      const r = re(c.useRegex ? find : escapeRe(find), 'g');
      return items.map((it) => put(it, field, get(it).replace(r, unescape(String(c.replace ?? '')))));
    }
  }
}
registerRun('text', async (ctx) => textTool(ctx.items, ctx.config), SAFE);
