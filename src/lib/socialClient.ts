// The post queue and stats, as Kea's project tools and pipeline steps use them. The service itself (electron/social/*.cjs:
// the queue, posting at the scheduled time after a real Approve, stats coming back) is built on the `social` branch;
// its window API (preload: api.social) is
//   add(folder, item) → the queued item, always "waiting" (whatever status the item claims)
//   list(folder?)     → [{ folder, items }]
//   stats(folder)     → { posts: { [itemId]: { platform, stats, comments, at } }, notes }
//   platforms()       → [{ id, name, status: 'connected'|'missing'|'problem', … }]
// each answering { ok, value } or { ok: false, error }. It also has approve, approveDay, reject, editCaption,
// reschedule and retry: this adapter never calls them. Only the person approves, in Kea's Queue or on their phone.
// Until that branch is in, `api.social` is missing and every call says so in plain words (nothing is faked).
import { api } from './api';

export interface QueuedPost {
  id: string;
  status: string;
  platform: string;
  at?: string;
  caption?: string;
  media?: string[];
  folder?: string;
  error?: string;
}
export interface SocialStats {
  /** Per platform: followers, and totals for the period. */
  platforms?: Record<string, { followers?: number; posts?: number; views?: number; likes?: number; comments?: number; shares?: number }>;
  /** Per post, newest first. */
  posts?: { id: string; platform: string; at?: string; caption?: string; views?: number; likes?: number; comments?: number; shares?: number }[];
  period?: string;
}
export interface SocialApi {
  queueAdd(post: { folder: string; platform: string; caption: string; media?: string[]; at?: string; title?: string; source?: string }): Promise<QueuedPost>;
  queueList(filter?: { folder?: string; status?: string }): Promise<QueuedPost[]>;
  queueStatus(id: string): Promise<QueuedPost | null>;
  stats(folder: string): Promise<SocialStats>;
  platforms(): Promise<{ id: string; label: string; connected: boolean }[]>;
}

export const NOT_YET = 'Posting to social media isn’t in this copy of Kea yet, so the post queue and stats aren’t available. Everything else in the project works.';

/** Fields a post may carry into the queue: never a status or an approval. */
export const POST_FIELDS = ['folder', 'platform', 'caption', 'media', 'at', 'title', 'source'] as const;
export function cleanPost(p: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const k of POST_FIELDS) if (p[k] !== undefined) out[k] = p[k];
  return out;
}

type Res<T> = { ok: true; value: T } | { ok: false; error: string };
interface MainSocial {
  platforms(): Promise<Res<{ id: string; name: string; status: string }[]>>;
  list(folder?: string): Promise<Res<{ folder: string; items: any[] }[]>>;
  add(folder: string, item: Record<string, any>): Promise<Res<any>>;
  stats(folder: string): Promise<Res<any>>;
}
const val = async <T>(p: Promise<Res<T>>): Promise<T> => {
  const r = await p;
  if (!r || r.ok !== true) throw new Error((r as any)?.error || 'The post queue didn’t answer.');
  return r.value;
};
const asPost = (folder: string, x: any): QueuedPost => ({ id: String(x.id), status: String(x.status || ''), platform: String(x.platform || ''), at: x.scheduledAt || '', caption: x.caption || '', media: x.media || [], folder, error: x.problem || x.result?.error || undefined });

/** The post queue through Kea's main process (the `social` branch's api.social), or null when this Kea doesn't have it. */
export function socialApi(): SocialApi | null {
  const s = (api as any).social as MainSocial | undefined;
  if (!s || typeof s.add !== 'function' || typeof s.list !== 'function') return null;
  const all = async (folder?: string) => (await val(s.list(folder))).flatMap((g) => (g.items || []).map((x) => asPost(g.folder, x)));
  return {
    // (Only these fields go: never a status or an approval. The service makes every new item "waiting" anyway.)
    queueAdd: async (post) => {
      const p = cleanPost(post);
      return asPost(p.folder, await val(s.add(p.folder, { platform: p.platform, caption: p.caption, media: p.media || [], ...(p.at ? { scheduledAt: p.at } : {}), ...(p.title ? { title: p.title } : {}), format: 'short' })));
    },
    queueList: async (filter) => (await all(filter?.folder)).filter((x) => !filter?.status || x.status === filter.status),
    queueStatus: async (id) => (await all()).find((x) => x.id === id) || null,
    stats: async (folder) => {
      const r = await val(s.stats(folder));
      const posts = Object.entries(r?.posts || {}).map(([id, v]: [string, any]) => ({ id, platform: v.platform, at: v.at, views: v.stats?.views, likes: v.stats?.likes, comments: v.stats?.comments, shares: v.stats?.shares }));
      const platforms: NonNullable<SocialStats['platforms']> = {};
      for (const p of posts) {
        const t = (platforms[p.platform] ||= { posts: 0, views: 0, likes: 0, comments: 0, shares: 0 });
        t.posts! += 1;
        t.views! += Number(p.views) || 0;
        t.likes! += Number(p.likes) || 0;
        t.comments! += Number(p.comments) || 0;
        t.shares! += Number(p.shares) || 0;
      }
      return { platforms, posts, period: 'posts tracked' };
    },
    platforms: async () => (await val(s.platforms())).map((p) => ({ id: p.id, label: p.name, connected: p.status === 'connected' }))
  };
}
