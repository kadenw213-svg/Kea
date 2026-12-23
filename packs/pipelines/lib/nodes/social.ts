// Pipelines: "Post to social media" and "Social stats" run here (declared in ../socialSpecs.ts). Posting only ever adds
// to the folder's post queue (electron/social/): each post waits there for the person's Approve, on the PC or the
// phone, and Kea's PC that owns the sign-in posts it at its time. Nothing here can approve or post.
import { api } from '../../../../src/core/packs/api/api';
import { registerRun } from '../runtime';
import { socialPlatform } from '../socialSpecs';
import type { Item } from '../types';
import { isVideoPath, isImagePath, socialItem, nextFreeSlot } from '../socialPure';

registerRun(
  'social-post',
  async (ctx) => {
    const c = ctx.config;
    const p = socialPlatform(c.platform);
    if (!p) throw new Error('Choose where to post (YouTube, Instagram, TikTok, Facebook, Threads, LinkedIn or X).');
    const folder = String(c.folder || '').trim() || ctx.folder;
    const src: Item[] = ctx.items.length ? ctx.items : [{ json: {} }];
    const out: Item[] = [];
    // ("At my next posting time": the times already in this platform's queue are skipped, including this run's.)
    const taken: string[] = [];
    if (c.when === 'slots' && !ctx.dry && api.social) {
      const q = await api.social.list(folder);
      if (q.ok) for (const g of q.value) for (const x of g.items || []) if (x.platform === p.id && x.scheduledAt && !['rejected', 'failed'].includes(x.status)) taken.push(x.scheduledAt);
    }
    for (const it of src) {
      const item = socialItem(c, it, { pipeline: ctx.flow.name || 'A pipeline', file: ctx.dry ? '' : ctx.file || '' });
      if (c.when === 'slots') {
        item.scheduledAt = nextFreeSlot(String(c.slots || ''), taken);
        taken.push(item.scheduledAt);
      }
      const media = item.media.length ? ` with ${item.media.length === 1 ? (isVideoPath(item.media[0]) ? 'a video' : isImagePath(item.media[0]) ? 'a picture' : 'a file') : `${item.media.length} files`}` : '';
      if (ctx.dry) {
        ctx.step(`Test run: would add a ${p.name} ${item.format} to the post queue${media}: “${item.caption.slice(0, 80)}” (nothing was queued or posted).`);
        out.push({ ...it, json: { ...it.json, platform: p.id, queued: false } });
        continue;
      }
      if (!api.social) throw new Error('This copy of Kea can’t queue posts yet. Restart Kea to finish its update.');
      const r = await api.social.add(folder, item);
      if (!r.ok) throw new Error(r.error || 'Kea couldn’t add it to the post queue.');
      ctx.step(`Added to the post queue${media}: ${p.name} ${item.format}, waiting for your Approve${r.value.problem ? ` (${r.value.problem})` : ''}.`);
      out.push({ ...it, json: { ...it.json, platform: p.id, queueId: r.value.id, status: r.value.status } });
    }
    return out;
  },
  { dry: 'self' }
);

registerRun(
  'social-stats',
  async (ctx) => {
    const c = ctx.config;
    const folder = String(c.folder || '').trim() || ctx.folder;
    if (!api.social) throw new Error('This copy of Kea can’t read post stats yet. Restart Kea to finish its update.');
    const [q, s] = await Promise.all([api.social.list(folder), api.social.stats(folder)]);
    if (!q.ok) throw new Error(q.error || 'Kea couldn’t read the post queue.');
    const stats = (s.ok && s.value?.posts) || {};
    const since = Date.now() - (Number(c.days) || 30) * 864e5;
    const out = (q.value[0]?.items || [])
      .filter((it) => it.status === 'posted' && Date.parse(it.result?.at || '') >= since)
      .map((it) => {
        const st = stats[it.id] || {};
        const comments = (st.comments || []) as { id: string; text: string; author?: string; new?: boolean }[];
        return { json: { platform: it.platform, format: it.format, caption: it.caption, url: it.result?.url || '', postedAt: it.result?.at || '', ...(st.stats || {}), newComments: comments.filter((x) => x.new).length, comments: comments.slice(0, 10) } };
      })
      .filter((x) => !c.comments || x.json.newComments > 0);
    ctx.step(`${out.length} posted item${out.length === 1 ? '' : 's'} from the last ${Number(c.days) || 30} days.`);
    return out;
  },
  { dry: 'self' }
);
