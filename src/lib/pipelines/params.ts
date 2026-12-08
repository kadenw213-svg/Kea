// Pipelines as functions (Kea 0.143): the values a pipeline takes when another one calls it, and the values it gives
// back. Pure (no registry), so the engine and the editor both use it.
import type { Flow, Item } from './types';

/** One value a called pipeline takes (its "When used by another pipeline" step's list). */
export interface FlowParam {
  name: string;
  what: string;
  required: boolean;
}
export const rowsOf = (v: any): any[] => (Array.isArray(v) ? v.filter((r) => r && typeof r === 'object') : []);
/** The values a pipeline takes when another one calls it: its "When used by another pipeline" step's, or its block's. */
export function paramsOf(flow: Flow | null | undefined): FlowParam[] {
  if (!flow) return [];
  const out: FlowParam[] = [];
  const seen = new Set<string>();
  const add = (name: any, what: any, required: any) => {
    const n = String(name ?? '').trim();
    if (!n || seen.has(n.toLowerCase())) return;
    seen.add(n.toLowerCase());
    out.push({ name: n.slice(0, 80), what: String(what ?? '').trim().slice(0, 200), required: !!required });
  };
  for (const n of flow.nodes || []) if (n.type === 'flowInput') for (const r of rowsOf(n.config?.inputs)) add(r.name, r.what, r.required);
  for (const i of flow.block?.inputs || []) add(i.key, i.label, false);
  return out;
}
/** The named values a pipeline gives back (its "Give back" steps'), or [] when it gives back whatever its last steps gave. */
export function returnsOf(flow: Flow | null | undefined): string[] {
  if (!flow) return [];
  const out: string[] = [];
  for (const n of flow.nodes || []) if (n.type === 'flowReturn') for (const r of rowsOf(n.config?.values)) if (String(r.name ?? '').trim() && !out.includes(String(r.name).trim())) out.push(String(r.name).trim());
  for (const o of flow.block?.outputs || []) if (!out.includes(o.key)) out.push(o.key);
  return out;
}
/** Values a call leaves empty that the called pipeline needs, in plain words ('' when none). */
export function missingParams(flow: Flow, items: Item[]): string {
  const need = paramsOf(flow).filter((p) => p.required);
  if (!need.length) return '';
  const list = items.length ? items : [{ json: {} }];
  for (let i = 0; i < list.length; i++) {
    const gone = need.filter((p) => {
      const v = list[i]?.json?.[p.name];
      return v === undefined || v === null || (typeof v === 'string' && !v.trim());
    });
    if (gone.length) return `“${flow.name}” needs ${gone.map((p) => `“${p.name}”`).join(' and ')}${list.length > 1 ? ` (item ${i + 1} has none)` : ''}. Fill ${gone.length === 1 ? 'it' : 'them'} in on the step that calls it.`;
  }
  return '';
}

