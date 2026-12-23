// Pipelines: what "Post to social media" puts in the post queue for one item (pure, so the tests load it directly).
// The queue itself (electron/core/tools/outbox/queueCore.cjs) decides the rest: every new item waits for the person's Approve.
import { socialPlatform } from './socialSpecs';
import type { Item } from './types';

export const isVideoPath = (p: string) => /\.(mp4|mov|m4v|webm|avi|mkv)$/i.test(p);
export const isImagePath = (p: string) => /\.(jpe?g|png|webp|gif|heic)$/i.test(p);

/** "2026-12-14 18:00" (the person's own time) or an ISO time → ISO; empty or unreadable → '' (as soon as approved). */
export function whenOf(s: any): string {
  const t = String(s ?? '').trim();
  if (!t || t.includes('{{')) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?$/.exec(t);
  const d = m ? new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 9), +(m[5] || 0)) : new Date(t);
  return Number.isFinite(d.getTime()) ? d.toISOString() : '';
}

/**
 * "At my next posting time" (2026-12-11, from the project folders' social template): the posting times "Mon, Wed, Fri
 * 18:00" (this PC's time) → the next `n` of them after `from`. "daily" or no days: every day; no time: 18:00.
 */
export function nextSlots(spec: string, n: number, from = new Date()): Date[] {
  const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const s = String(spec || '').toLowerCase();
  const tm = /(\d{1,2}):(\d{2})/.exec(s);
  const h = tm ? Math.min(23, Number(tm[1])) : 18;
  const m = tm ? Math.min(59, Number(tm[2])) : 0;
  let days = DAYS.map((d, i) => (new RegExp(`\\b${d}`).test(s) ? i : -1)).filter((i) => i >= 0);
  if (/\b(daily|every ?day)\b/.test(s) || !days.length) days = [0, 1, 2, 3, 4, 5, 6];
  const out: Date[] = [];
  for (let i = 0; i < 400 && out.length < n; i++) {
    const c = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i, h, m, 0, 0);
    if (c > from && days.includes(c.getDay())) out.push(c);
  }
  return out;
}
/** The first posting time not already taken in the queue (times compared to the minute). */
export function nextFreeSlot(spec: string, taken: string[], from = new Date()): string {
  const used = new Set(taken.map((t) => Math.floor(Date.parse(t) / 60000)).filter(Number.isFinite));
  return nextSlots(spec, 60, from).find((d) => !used.has(Math.floor(d.getTime() / 60000)))?.toISOString() || '';
}

/** The queue item for one pipeline item, from the step's (already filled-in) settings. */
export function socialItem(c: Record<string, any>, it: Item, made: { pipeline: string; file?: string }) {
  const p = socialPlatform(c.platform);
  const format = p && p.formats.some((f) => f.id === c.format) ? String(c.format) : p?.formats[0].id || 'post';
  const files = c.media === 'none' ? [] : (it.files || []).filter((f) => isVideoPath(f) || isImagePath(f));
  const urls = String(c.mediaUrls || '')
    .split(/[\s,]+/)
    .map((u) => u.trim())
    .filter((u) => /^https:\/\//i.test(u));
  const clean = (v: any) => (String(v ?? '').includes('{{') ? '' : String(v ?? '').trim());
  return {
    platform: p?.id || String(c.platform || ''),
    format,
    account: clean(c.account),
    caption: clean(c.caption) || clean(it.text),
    title: clean(c.title),
    media: files,
    mediaUrls: c.media === 'none' ? [] : urls,
    scheduledAt: c.when === 'at' ? whenOf(c.at) : '',
    options: { privacy: String(c.privacy || 'public'), aiGenerated: !!c.aiGenerated },
    // (Its file too, Kea 0.167.1: "post without asking" belongs to one pipeline file, never to every pipeline of that name.)
    madeBy: { kind: 'pipeline', name: made.pipeline, ...(made.file ? { file: made.file } : {}) }
  };
}
