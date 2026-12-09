// Pipelines: {{ }} references in a node's settings (Kea 0.131), a small, safe subset of n8n's expressions. Nothing is
// evaluated as code: a reference is a path into the run's data.
//
//   {{ $text }}                       the text of the items coming in (joined by blank lines)
//   {{ $files }}                      their files, one per line
//   {{ $json.title }}                 a value from the first item coming in
//   {{ $node["Write scripts"].text }}  another step's output (by its name or id): .text, .files, .json.<path>, .count
//   {{ $now }}                        the date and time the step started (2026-12-04 15:30)
//
// Pure, so it's tested directly.
import type { Item } from './types';

export interface ExprContext {
  /** The items coming into this node. */
  items: Item[];
  /** Every finished node's output, by node id. */
  outputs: Record<string, Item[]>;
  /** Node ids by title, for $node["Title"]. */
  titles: Record<string, string>;
  now?: Date;
  /** The item's place when a step runs once for each item ({{ $index }}, from 0). */
  index?: number;
}

/**
 * The values a step's items offer, for the "Insert a value" chips: text, files, count and every json field (two
 * levels deep), each with a sample value from the first item that has it.
 */
export function fieldsOfItems(items: Item[], max = 40): { path: string; sample: string }[] {
  const out = new Map<string, string>();
  const clipV = (v: any) => {
    const s = show(v).replace(/\s+/g, ' ');
    return s.length > 60 ? `${s.slice(0, 60)}…` : s;
  };
  if (items.some((i) => (i.text || '').trim())) out.set('text', clipV(items.find((i) => (i.text || '').trim())!.text));
  if (items.some((i) => i.files?.length)) out.set('files', clipV(items.find((i) => i.files?.length)!.files!.join(', ')));
  for (const it of items.slice(0, 20))
    for (const [k, v] of Object.entries(it.json || {})) {
      if (!/^[\w$-]+$/.test(k)) continue;
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        for (const [k2, v2] of Object.entries(v)) if (/^[\w$-]+$/.test(k2) && !out.has(`json.${k}.${k2}`)) out.set(`json.${k}.${k2}`, clipV(v2));
      } else if (!out.has(`json.${k}`)) out.set(`json.${k}`, clipV(v));
    }
  if (items.length > 1) out.set('count', String(items.length));
  return [...out.entries()].slice(0, max).map(([path, sample]) => ({ path, sample }));
}

/** The reference for one value: `$json.x` from the items coming in, `$node["id"].json.x` from another step. */
export function refFor(path: string, nodeId?: string): string {
  const rest = path === 'text' ? 'text' : path === 'files' ? 'files' : path === 'count' ? 'count' : path;
  if (!nodeId) return `{{ $${rest} }}`;
  return `{{ $node["${nodeId}"].${rest} }}`;
}

const textOf = (items: Item[]) => items.map((i) => i.text || '').filter((t) => t.trim()).join('\n\n');
const filesOf = (items: Item[]) => items.flatMap((i) => i.files || []);
const path = (v: any, p: string[]) => p.reduce((o, k) => (o == null ? undefined : o[k]), v);
const show = (v: any) => (v == null ? '' : typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : JSON.stringify(v));

// $json.a.b, $json.list[0], and (Kea 0.146, the pipeline builder audit) $json["Product name"] for a field whose name
// has spaces or other signs, as a form's answers do ("Product name", "Who it's for").
export const JSON_REF = /^\$json((?:\.[\w$-]+|\[\d+\]|\[\s*"[^"]*"\s*\]|\[\s*'[^']*'\s*\])*)$/;
/** The keys of a $json path ("…" or '…' keys kept whole). */
export const jsonPath = (p: string): string[] => [...p.matchAll(/\.([\w$-]+)|\[(\d+)\]|\[\s*"([^"]*)"\s*\]|\[\s*'([^']*)'\s*\]/g)].map((x) => x[1] ?? x[2] ?? x[3] ?? x[4]);

/** One reference's value, or throws with what's wrong in plain words. */
function value(expr: string, ctx: ExprContext): string {
  const e = expr.trim();
  const pad = (n: number) => String(n).padStart(2, '0');
  if (e === '$index') return String(ctx.index ?? 0);
  if (e === '$today') {
    const d = ctx.now || new Date();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  if (e === '$now') {
    const d = ctx.now || new Date();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  let items = ctx.items;
  let rest = e;
  const node = /^\$node\[\s*(["'])(.*?)\1\s*\]/.exec(e);
  if (node) {
    const ref = node[2];
    const id = ctx.outputs[ref] ? ref : ctx.titles[ref] ?? Object.entries(ctx.titles).find(([t]) => t.toLowerCase() === ref.toLowerCase())?.[1];
    if (!id) throw new Error(`There’s no step called “${ref}”.`);
    if (!ctx.outputs[id]) throw new Error(`“${ref}” hasn’t run before this step. Link it in before this one.`);
    items = ctx.outputs[id];
    rest = `$${e.slice(node[0].length).replace(/^\./, '')}`;
    if (rest === '$') rest = '$text';
  }
  if (rest === '$text') return textOf(items);
  if (rest === '$files') return filesOf(items).join('\n');
  if (rest === '$count') return String(items.length);
  const m = JSON_REF.exec(rest);
  if (m) return show(path(items[0]?.json, jsonPath(m[1])));
  // (Audit 2026-12-09: {{ Math.round($json.total) }} looks like it should work; say that {{ }} doesn't do sums or code.)
  const code = /[()+*/<>?|&=!]|\bMath\.|\s-\s/.test(e.replace(/\[\s*(["']).*?\1\s*\]/g, ''));
  throw new Error(`Kea doesn’t understand {{ ${e} }}. Use $text, $files, $json.<name> or $node["Step"].text.${code ? ' {{ }} holds a value, not a sum or code: use a Code step for maths and changes.' : ''}`);
}

/**
 * The value a setting that is exactly one {{ $json… }} reference (or {{ $node["…"].json… }}) points at, kept as it is:
 * a number stays a number, a list a list. undefined when the setting is anything else, or the value isn't there (the
 * caller then uses the filled-in text). For "Give back" values (audit 2026-12-09: a pipeline giving back a total gave
 * the text "110.75").
 */
export function rawValue(template: any, ctx: ExprContext): any {
  const m = /^\s*\{\{([\s\S]*?)\}\}\s*$/.exec(typeof template === 'string' ? template : '');
  if (!m || m[1].includes('{{')) return undefined;
  let e = m[1].trim();
  let items = ctx.items;
  const node = /^\$node\[\s*(["'])(.*?)\1\s*\]\.?/.exec(e);
  if (node) {
    const ref = node[2];
    const id = ctx.outputs[ref] ? ref : ctx.titles[ref] ?? Object.entries(ctx.titles).find(([t]) => t.toLowerCase() === ref.toLowerCase())?.[1];
    if (!id || !ctx.outputs[id]) return undefined;
    items = ctx.outputs[id];
    e = `$${e.slice(node[0].length)}`;
  }
  const j = JSON_REF.exec(e);
  if (!j || !jsonPath(j[1]).length) return undefined;
  const v = path(items[0]?.json, jsonPath(j[1]));
  return v === undefined || v === null || typeof v === 'string' ? undefined : v;
}

/** Fill in every {{ }} in a string. Problems are collected (the reference becomes empty) rather than thrown. */
export function resolveText(template: string, ctx: ExprContext): { text: string; problems: string[] } {
  const problems: string[] = [];
  const text = String(template ?? '').replace(/\{\{([\s\S]*?)\}\}/g, (_m, inner) => {
    try {
      return value(inner, ctx);
    } catch (err: any) {
      problems.push(String(err?.message || err));
      return '';
    }
  });
  return { text, problems };
}

/** Fill in references in every string inside a value (a node's settings, a tool's input). */
export function resolveDeep<T>(v: T, ctx: ExprContext, problems: string[] = []): T {
  if (typeof v === 'string') {
    if (!v.includes('{{')) return v;
    const r = resolveText(v, ctx);
    problems.push(...r.problems);
    return r.text as any;
  }
  if (Array.isArray(v)) return v.map((x) => resolveDeep(x, ctx, problems)) as any;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolveDeep(x, ctx, problems)])) as any;
  return v;
}

/** Does a string use any reference? */
export const hasRefs = (s: unknown) => typeof s === 'string' && /\{\{[\s\S]*?\}\}/.test(s);
