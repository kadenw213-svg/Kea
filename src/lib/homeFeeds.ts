// What pipelines show on Home (Kea 0.137): a pipeline's "Show on Home" step sends a number, some text, a list, a table
// or a bar chart to a named Pipeline result widget. Kept in settings as `home.feeds` ({ [name, lower case]: Feed }), so
// they stay after Kea restarts and a widget shows the last one straight away. Pure, so the tests run it directly; the
// step is pipelines/nodes/home.ts and the widget components/home/widgets.tsx.
import type { Item } from '../../packs/pipelines/lib/types';
import { fieldOf } from '../../packs/pipelines/lib/conditions';

export type FeedKind = 'number' | 'count' | 'text' | 'list' | 'table' | 'chart';
export const FEED_KINDS: { value: FeedKind; label: string }[] = [
  { value: 'number', label: 'A number or short value' },
  { value: 'count', label: 'How many items came in' },
  { value: 'text', label: 'Text' },
  { value: 'list', label: 'A list (one line per item)' },
  { value: 'table', label: 'A table (one row per item)' },
  { value: 'chart', label: 'A bar chart (one bar per item)' }
];
export const LIMITS = { feeds: 40, rows: 50, columns: 8, text: 4000, cell: 200, name: 60 };

export interface FeedRow {
  title: string;
  detail?: string;
  /** A file, folder or web address opened when the line is clicked. */
  link?: string;
}
export interface Feed {
  name: string;
  kind: FeedKind;
  /** When it was sent (ms). */
  at: number;
  /** The pipeline that sent it (its file, and its name). */
  path?: string;
  pipeline?: string;
  /** Sent by a test run. */
  test?: boolean;
  /** Opened when the widget's title is clicked (blank: the pipeline). */
  link?: string;
  value?: string;
  caption?: string;
  text?: string;
  rows?: FeedRow[];
  columns?: string[];
  cells?: string[][];
  bars?: { label: string; value: number }[];
}

export const feedKey = (name: string) => String(name || '').trim().toLowerCase().slice(0, LIMITS.name);
const str = (v: any, max: number = LIMITS.cell) => (v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)).slice(0, max);
const numOf = (v: any): number | null => {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/[,$€£%\s]/g, ''));
  return Number.isFinite(n) && String(v ?? '').trim() !== '' ? n : null;
};
const fieldList = (s: any) => String(s ?? '').split(',').map((x) => x.trim()).filter(Boolean);

/**
 * The step's settings (with {{ }} already filled in for value, caption and text) and the items that came in → what to
 * show. Throws in plain words when a setting is missing.
 */
export function buildFeed(c: Record<string, any>, items: Item[], from: { path?: string; pipeline?: string; test?: boolean; now?: number } = {}): Feed {
  const name = String(c.widget ?? '').trim().slice(0, LIMITS.name);
  if (!name) throw new Error('Give the widget a name in this step’s settings (the Pipeline result widget on Home shows the one with that name).');
  const kind: FeedKind = FEED_KINDS.some((k) => k.value === c.show) ? c.show : 'number';
  const f: Feed = { name, kind, at: from.now ?? Date.now() };
  if (from.path) f.path = from.path;
  if (from.pipeline) f.pipeline = str(from.pipeline, 120);
  if (from.test) f.test = true;
  if (String(c.link ?? '').trim()) f.link = str(c.link, 1000).trim();
  const max = Math.max(1, Math.min(LIMITS.rows, Number(c.maxRows) || 20));
  const its = items.slice(0, max);
  if (kind === 'number') {
    f.value = str(c.value, 40).trim();
    if (!f.value) throw new Error('Say what number to show (for example {{ $json.total }}).');
    if (String(c.caption ?? '').trim()) f.caption = str(c.caption, 120).trim();
  } else if (kind === 'count') {
    f.value = String(items.length);
    f.caption = String(c.caption ?? '').trim() ? str(c.caption, 120).trim() : items.length === 1 ? 'item' : 'items';
  } else if (kind === 'text') {
    f.text = str(c.text, LIMITS.text);
  } else if (kind === 'list') {
    const tf = String(c.titleField ?? '').trim() || 'title';
    f.rows = its.map((it, i) => {
      const t = fieldOf(it, tf);
      const row: FeedRow = { title: str(t ?? (it.text || `Item ${i + 1}`)) };
      if (String(c.detailField ?? '').trim()) {
        const d = fieldOf(it, c.detailField);
        if (d != null && d !== '') row.detail = str(d);
      }
      if (String(c.linkField ?? '').trim()) {
        const l = fieldOf(it, c.linkField);
        if (l) row.link = str(l, 1000);
      }
      return row;
    });
  } else if (kind === 'table') {
    let cols = fieldList(c.columns);
    if (!cols.length) cols = Object.keys(its[0]?.json || {});
    cols = cols.slice(0, LIMITS.columns);
    f.columns = cols;
    f.cells = its.map((it) => cols.map((k) => str(fieldOf(it, k))));
  } else {
    const lf = String(c.labelField ?? '').trim();
    const vf = String(c.valueField ?? '').trim();
    if (!vf) throw new Error('Say which field holds each bar’s number (for example “total”).');
    f.bars = [];
    its.forEach((it, i) => {
      const n = numOf(fieldOf(it, vf));
      if (n === null) return;
      f.bars!.push({ label: lf ? str(fieldOf(it, lf), 40) : new Date(f.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + (its.length > 1 ? ` ${i + 1}` : ''), value: n });
    });
  }
  return f;
}

/**
 * "Add to what's there" (lists, tables, charts): the new rows go after the old ones, keeping the last `keep`. Anything
 * else, or a different kind than before, replaces it.
 */
export function mergeFeed(old: Feed | undefined, next: Feed, mode: 'replace' | 'add', keep = 30): Feed {
  const n = Math.max(1, Math.min(LIMITS.rows, keep));
  if (mode !== 'add' || !old || old.kind !== next.kind) return next;
  if (next.rows) return { ...next, rows: [...(old.rows || []), ...next.rows].slice(-n) };
  if (next.bars) return { ...next, bars: [...(old.bars || []), ...next.bars].slice(-n) };
  if (next.cells && old.columns && old.columns.join('\u0000') === (next.columns || []).join('\u0000')) return { ...next, cells: [...(old.cells || []), ...next.cells].slice(-n) };
  return next;
}

/** Put one in the saved set: replaces the one with that name; the oldest goes when there are too many. */
export function withFeed(all: Record<string, Feed> | null | undefined, f: Feed): Record<string, Feed> {
  const out: Record<string, Feed> = { ...(all && typeof all === 'object' ? all : {}), [feedKey(f.name)]: f };
  const keys = Object.keys(out).sort((a, b) => (out[b]?.at || 0) - (out[a]?.at || 0));
  for (const k of keys.slice(LIMITS.feeds)) delete out[k];
  return out;
}

/** The saved set as a list, newest first (for the widget's "Which result" menu). */
export function feedList(all: any): Feed[] {
  if (!all || typeof all !== 'object') return [];
  return Object.values(all as Record<string, Feed>)
    .filter((f) => f && typeof f === 'object' && typeof f.name === 'string')
    .sort((a, b) => (b.at || 0) - (a.at || 0));
}

/** The tallest bar's value (at least 1), for scaling a chart. */
export const chartMax = (bars: { value: number }[]) => Math.max(1, ...bars.map((b) => Math.abs(b.value)));
