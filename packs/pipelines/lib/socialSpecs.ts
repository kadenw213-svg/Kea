// Pipelines: social media (2026-12-11). "Post to social media" puts each item in the folder's post queue, where it waits
// for the person's Approve (on the PC or the phone) and is posted at its time by the PC that owns the sign-in
// (electron/social/). The step never posts by itself: there is no setting to skip the approval. "Social stats" reads
// back what the posts did. Declared here; what they do is in nodes/social.ts. Pure: the tests load it directly.
import { registerSpec } from './specs';
import type { NodeSpec } from './types';

/** The platforms and their formats (the same ids as electron/core/tools/builtin/social/platforms.cjs; a test keeps them in step). */
export const SOCIAL_PLATFORMS: { id: string; name: string; formats: { id: string; label: string }[]; needsUrl?: boolean; video?: boolean }[] = [
  { id: 'youtube', name: 'YouTube', video: true, formats: [{ id: 'short', label: 'Short (vertical, up to 3 minutes)' }, { id: 'video', label: 'Video' }] },
  { id: 'instagram', name: 'Instagram', needsUrl: true, formats: [{ id: 'reel', label: 'Reel' }, { id: 'post', label: 'Picture post' }, { id: 'carousel', label: 'Carousel (2-20)' }, { id: 'story', label: 'Story' }] },
  { id: 'tiktok', name: 'TikTok', video: true, formats: [{ id: 'video', label: 'Video' }, { id: 'draft', label: 'Send to my TikTok drafts (finish in the app)' }] },
  { id: 'facebook', name: 'Facebook Page', formats: [{ id: 'reel', label: 'Reel or video' }, { id: 'post', label: 'Post (text or picture)' }] },
  { id: 'threads', name: 'Threads', needsUrl: true, formats: [{ id: 'post', label: 'Post (text, picture or video)' }] },
  { id: 'linkedin', name: 'LinkedIn', formats: [{ id: 'post', label: 'Post (text, picture or video)' }] },
  { id: 'x', name: 'X', formats: [{ id: 'post', label: 'Post (text, up to 4 pictures or a video)' }] }
];
export const socialPlatform = (id: string) => SOCIAL_PLATFORMS.find((p) => p.id === id) || null;

const IN = [{ id: 'in', label: 'In' }];
const OUT = [{ id: 'out', label: 'Out' }];
const ALL_FORMATS = [...new Map(SOCIAL_PLATFORMS.flatMap((p) => p.formats.map((f) => [f.id, { value: f.id, label: f.label.split(' (')[0] }]))).values()];

export const SOCIAL_SPECS: NodeSpec[] = [
  {
    type: 'social-post',
    title: 'Post to social media',
    what: 'Queues each item as a post to YouTube, Instagram, TikTok, a Facebook Page, Threads, LinkedIn or X. Each waits for your Approve (in Kea or on your phone), then posts at its time.',
    icon: 'Send',
    category: 'output',
    inputs: IN,
    outputs: OUT,
    each: { key: 'each', iterate: true },
    cost: 'outside',
    fields: [
      { key: 'platform', type: 'select', label: 'Where', default: 'youtube', options: SOCIAL_PLATFORMS.map((p) => ({ value: p.id, label: p.name })) },
      { key: 'format', type: 'select', label: 'As', default: 'short', options: ALL_FORMATS, help: 'YouTube: Short or Video. Instagram: Reel, Picture post, Carousel or Story. TikTok: Video or Send to my TikTok drafts. Facebook: Reel or Post. Threads, LinkedIn and X: Post.' },
      { key: 'caption', type: 'longtext', label: 'Caption', default: '{{ $json.caption }}', expressions: true, help: 'The text that goes with the post (for YouTube, the description). Hashtags go here too.' },
      { key: 'title', type: 'text', label: 'Title', default: '{{ $json.title }}', expressions: true, help: 'YouTube’s video title (up to 100 characters). Other platforms don’t use it.' },
      { key: 'media', type: 'select', label: 'Video or pictures', default: 'files', options: [{ value: 'files', label: 'The files that come in with the item' }, { value: 'none', label: 'None (text only)' }] },
      {
        key: 'when',
        type: 'select',
        label: 'When',
        default: 'approve',
        options: [
          { value: 'approve', label: 'As soon as I approve it' },
          { value: 'at', label: 'At a date and time' },
          { value: 'slots', label: 'At my next posting time' }
        ]
      },
      { key: 'slots', type: 'text', label: 'My posting times', default: 'Mon, Wed, Fri 18:00', showIf: { key: 'when', equals: 'slots' }, placeholder: 'Mon, Wed, Fri 18:00', help: 'Days and a time (yours). Each post takes the next time not already taken in the queue for that platform; it still waits for your Approve.' },
      { key: 'at', type: 'text', label: 'Date and time', default: '{{ $json.postAt }}', expressions: true, showIf: { key: 'when', equals: 'at' }, placeholder: '2026-12-14 18:00', help: 'A date and time (yours). If it has passed by the time you approve, it posts straight away.' },
      { key: 'account', type: 'text', label: 'Account', default: '', advanced: true, placeholder: 'Empty: the first sign-in for that platform', help: 'The name of the sign-in in Settings → Connections, when you have more than one account on a platform.' },
      { key: 'mediaUrls', type: 'text', label: 'Public links to the media', default: '', advanced: true, expressions: true, placeholder: 'https://…', help: 'Instagram and Threads fetch pictures and videos from a public web address, not from this PC. Give one link per line (a shared link from your storage).' },
      {
        key: 'privacy',
        type: 'select',
        label: 'Who sees it',
        default: 'public',
        advanced: true,
        options: [
          { value: 'public', label: 'Everyone' },
          { value: 'unlisted', label: 'Anyone with the link (YouTube)' },
          { value: 'followers', label: 'Followers (TikTok)' },
          { value: 'private', label: 'Only me' }
        ],
        help: 'TikTok: until TikTok audits your app, only “Only me” works, on a private account.'
      },
      { key: 'aiGenerated', type: 'toggle', label: 'Label it as made with AI', default: false, advanced: true, help: 'TikTok’s AI-generated content label.' },
      { key: 'each', type: 'toggle', label: 'One post for each item', default: true, advanced: true },
      { key: 'folder', type: 'folder', label: 'Queue in this folder', default: '', advanced: true, help: 'Empty: the pipeline’s own folder. The queue is a small file in it, so it travels with the folder.' }
    ],
    // (What posting costs on the person's own developer account: only X charges, read 2026-12-11.)
    spend: (c, times) =>
      c.platform === 'x'
        ? { dollars: Math.round(0.015 * times * 1000) / 1000, text: `$0.015 a post on X ($0.20 with a link in it)` }
        : { dollars: 0, text: `${socialPlatform(c.platform)?.name || 'This platform'} charges nothing to post` },
    check: (c, ctx) => {
      const out: { level: 'error' | 'warning'; text: string }[] = [];
      const p = socialPlatform(c.platform);
      if (!p) out.push({ level: 'error', text: 'needs a platform.' });
      else if (!p.formats.some((f) => f.id === c.format)) out.push({ level: 'warning', text: `${p.name} doesn’t post a “${c.format}”: it uses ${p.formats[0].label.split(' (')[0]} instead.` });
      if (p?.needsUrl && c.media !== 'none' && !String(c.mediaUrls || '').trim()) out.push({ level: 'warning', text: `${p.name} fetches media from a public link: set “Public links to the media” (Advanced).` });
      if (!ctx.inputs) out.push({ level: 'warning', text: 'has nothing coming in, so it queues one post.' });
      return out;
    },
    summary: (c) => {
      const p = socialPlatform(c.platform);
      const f = p?.formats.find((x) => x.id === c.format);
      return `${p ? p.name : 'Choose where'}${f ? ` ${f.label.split(' (')[0].toLowerCase()}` : ''} · waits for your Approve`;
    }
  },
  {
    type: 'social-stats',
    title: 'Social stats',
    what: 'One item per posted post: its link, views, likes, comments, shares, watch time and newest comments (read in the background).',
    icon: 'BarChart3',
    category: 'data',
    // (Something can start it: a weekly Schedule before it, as the project folders' weekly review does. 2026-12-11.)
    inputs: IN,
    outputs: OUT,
    fields: [
      { key: 'folder', type: 'folder', label: 'Folder', default: '', help: 'Empty: the pipeline’s own folder.' },
      { key: 'days', type: 'number', label: 'Posted in the last (days)', default: 30, min: 1, max: 365 },
      { key: 'comments', type: 'toggle', label: 'Only posts with new comments', default: false, advanced: true }
    ],
    summary: (c) => `Posts from the last ${c.days || 30} days`
  }
];
for (const s of SOCIAL_SPECS) registerSpec(s);
