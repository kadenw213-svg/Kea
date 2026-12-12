// Pipelines: what "Post to social media" puts in the post queue for one item (pure, so the tests load it directly).
// The queue itself (electron/social/queueCore.cjs) decides the rest: every new item waits for the person's Approve.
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

/** The queue item for one pipeline item, from the step's (already filled-in) settings. */
export function socialItem(c: Record<string, any>, it: Item, made: { pipeline: string }) {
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
    madeBy: { kind: 'pipeline', name: made.pipeline }
  };
}
