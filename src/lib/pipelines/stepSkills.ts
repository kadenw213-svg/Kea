// A step's "How this step works" (2026-12-11, the owner: Kea must not make steps "over generic to add simplicity").
// When the builder plans a step like "Find trends", the box keeps a short title, but what it does is a full instruction
// set the step's AI runs: which sources exactly (sites, feeds, APIs, accounts), what to look for and how to judge it
// (recency, thresholds, engagement, what to leave out), the output the next step needs (fields, how many, ranked), and
// what to do when a source fails or there's too little. It's written as a skill (SKILL.md: a header with its name and
// description, then sections), the format "From your guidelines or a Claude skill" reads (skillImport.ts), so the person
// can read and change it in the step, and save or reuse it as a skill.
//
// The builder fills a brief (the niche, the platforms, the accounts to watch…) from what the person said; what only the
// person knows and changes the research (which niche, which platforms) is asked first, never guessed (missingForTrends).
// The sources it names show in the Connections box when they need a key (connPlan.ts reads them back: skillSources).
// Pure, so the tests load it directly.

export type Platform = 'tiktok' | 'instagram' | 'youtube' | 'x' | 'threads' | 'reddit' | 'linkedin' | 'pinterest' | 'facebook';
export const PLATFORMS: { id: Platform; label: string }[] = [
  { id: 'tiktok', label: 'TikTok' },
  { id: 'instagram', label: 'Instagram' },
  { id: 'youtube', label: 'YouTube' },
  { id: 'x', label: 'X' },
  { id: 'threads', label: 'Threads' },
  { id: 'reddit', label: 'Reddit' },
  { id: 'linkedin', label: 'LinkedIn' },
  { id: 'pinterest', label: 'Pinterest' },
  { id: 'facebook', label: 'Facebook' }
];

export interface TrendBrief {
  /** What the pipeline is for, in the person's words. */
  goal?: string;
  /** The niche or topic ("budget home cooking"). Asked when missing. */
  niche?: string;
  /** Where the content goes. Asked when missing. */
  platforms?: Platform[];
  /** Two-letter country (default US). */
  region?: string;
  /** Accounts to watch, as the person gave them ("@budgetbytes", a channel address). */
  competitors?: string[];
  /** Subreddits without "r/" (default: none; the builder may suggest some for the niche). */
  subreddits?: string[];
  /** Search terms for Google Trends and searches (default: the niche). */
  terms?: string[];
  /** How recent a trend must be (days, default 7). */
  windowDays?: number;
  /** How many trends to give (default 5). */
  count?: number;
  /** Niche-specific things to look for and to leave out (the builder's own, from the goal). */
  lookFor?: string[];
  exclude?: string[];
  /** The format the content will take ("a 30-second vertical video with a talking host"). */
  format?: string;
}

/** What the builder must ask before writing the step (one short question each), or nothing. */
export function missingForTrends(b: Partial<TrendBrief>): { key: 'niche' | 'platforms'; question: string; choices?: string[] }[] {
  const out: { key: 'niche' | 'platforms'; question: string; choices?: string[] }[] = [];
  if (!String(b.niche || '').trim()) out.push({ key: 'niche', question: 'What niche or topic should it follow (for example budget cooking, fitness for beginners, indie games)?' });
  if (!b.platforms?.length) out.push({ key: 'platforms', question: 'Which platforms will it post to?', choices: ['TikTok', 'Instagram Reels', 'YouTube Shorts', 'TikTok + Instagram + YouTube'] });
  return out;
}

/** The niche as it reads mid-sentence ("Budget cooking" → "budget cooking"; "AI tools" stays). */
const nicheWords = (n: unknown) => {
  const t = String(n || '').trim();
  return /^[A-Z][a-z]/.test(t) ? t[0].toLowerCase() + t.slice(1) : t;
};
const list = (a: string[] | undefined) => (a || []).map((x) => String(x).trim()).filter(Boolean);
const lab = (p: Platform) => PLATFORMS.find((x) => x.id === p)?.label || p;
const enc = (s: string) => encodeURIComponent(s).replace(/%20/g, '+');

/** The sources a brief researches, each with what it gives and the step or key it needs. */
export interface TrendSource {
  id: string;
  name: string;
  how: string;
  /** The Connections catalog id it needs ('' when nothing to connect). */
  service: string;
  /** A step that brings its items in (the builder links it into the research step). */
  step?: { type: string; title: string; config: Record<string, any> };
}
export function trendSources(b: TrendBrief): TrendSource[] {
  const niche = nicheWords(b.niche);
  const terms = list(b.terms).length ? list(b.terms) : [niche];
  const region = String(b.region || 'US').toUpperCase().slice(0, 2);
  const p = new Set(b.platforms || []);
  const out: TrendSource[] = [];
  if (p.has('tiktok') || p.has('instagram'))
    out.push({
      id: 'tiktok-cc',
      name: 'TikTok Creative Center',
      service: 'tiktok-cc',
      how: `Read https://ads.tiktok.com/business/creativecenter/inspiration/popular/hashtag/pc/en (Trends → Hashtags, country ${region}, last 7 days, the industry closest to “${niche}”) and the Songs tab (…/popular/music/pc/en, “Breakout” and rising songs, approved for business use). Note each hashtag’s posts and views and whether its graph is rising.`
    });
  if (p.has('youtube') || p.has('tiktok') || p.has('instagram'))
    out.push({
      id: 'youtube',
      name: 'YouTube Data API',
      service: 'youtube',
      how: `The most-viewed videos about “${terms[0]}” published in the last ${b.windowDays || 7} days (region ${region}), from the “YouTube: most viewed” step: title, channel, views, likes, comments, published.${terms.length > 1 ? ` Check ${terms.slice(1).map((t) => `“${t}”`).join(', ')} the same way with a web search of youtube.com (sorted by views, this week).` : ''} Shorts and long videos both count; note which.`,
      step: { type: 'ideas-youtube', title: 'YouTube: most viewed', config: { mode: 'search', query: terms[0], region, count: 25, order: 'viewCount' } }
    });
  out.push({
    id: 'google-trends',
    name: 'Google Trends',
    service: 'google-trends',
    how: `Today’s “Trending now” searches for ${region} from the “Google Trends” step; keep those about the niche. Also compare ${terms.slice(0, 5).map((t) => `“${t}”`).join(', ')} at https://trends.google.com/trends/explore?date=now%207-d&geo=${region}&q=${terms.slice(0, 5).map(enc).join(',')} and note “Rising” related queries.`,
    step: { type: 'ideas-trends', title: 'Google Trends', config: { geo: region, count: 20 } }
  });
  const subs = list(b.subreddits).map((s) => s.replace(/^\/?r\//i, ''));
  if (subs.length)
    out.push({
      id: 'reddit',
      name: 'Reddit',
      service: 'reddit',
      how: `Top posts of the week in ${subs.map((s) => `r/${s}`).join(', ')} (https://www.reddit.com/r/${subs[0]}/top/?t=week and the same for the others), from the “Reddit: top this week” step: what people ask, complain about and share.`,
      step: { type: 'ideas-reddit', title: 'Reddit: top this week', config: { subreddits: subs.join('\n'), count: 15 } }
    });
  if (p.has('x') || p.has('threads'))
    out.push({
      id: 'x-threads',
      name: 'X and Threads searches',
      service: 'kea-search',
      how: `Search the web for ${terms.slice(0, 3).map((t) => `“${t}”`).join(', ')} on x.com and threads.net from the last ${Math.min(b.windowDays || 7, 3)} days (https://x.com/search?q=${enc(terms[0])}&f=live), and note posts with 500+ likes or reposts.`
    });
  const comps = list(b.competitors);
  if (comps.length)
    out.push({
      id: 'competitors',
      name: 'Accounts you named',
      service: 'kea-search',
      how: `The last ${b.windowDays || 7} days of posts from ${comps.join(', ')} (their public profile pages, or a web search for the handle). A post counts when it got at least twice the account’s usual views or likes; note its format, hook (first line or first 2 seconds) and sound.`
    });
  return out;
}

/** What counts as momentum, for each source the brief uses. */
const MOMENTUM: Record<string, (days: number) => string> = {
  'tiktok-cc': () => 'TikTok Creative Center: a rising graph, or 10,000+ posts with a rank that went up this week;',
  youtube: (d) => `YouTube: 50,000+ views within ${d} days of publishing, or 3× the channel’s usual views; likes at least 3% of views;`,
  'google-trends': () => 'Google Trends: in “Trending now” with 20,000+ searches, or a related query marked Rising or Breakout;',
  reddit: () => 'Reddit: 200+ upvotes, or 50+ comments, within 48 hours;',
  'x-threads': () => 'X or Threads: 500+ likes or reposts within 3 days;',
  competitors: () => 'a named account: 2× its usual views or likes.'
};

/** The research step's instructions, as a skill (SKILL.md). */
export function trendSkill(b: TrendBrief): string {
  const niche = nicheWords(b.niche);
  const plats = (b.platforms || []).map(lab);
  const n = Math.max(1, Math.min(20, Number(b.count) || 5));
  const days = Math.max(1, Math.min(60, Number(b.windowDays) || 7));
  const region = String(b.region || 'US').toUpperCase().slice(0, 2);
  const format = String(b.format || 'a short vertical video (9:16, 15–45 seconds)');
  const src = trendSources(b);
  const slug = `${niche || 'niche'}-trend-scout`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const lines = [
    '---',
    `name: ${slug}`,
    `description: Finds the ${n} best rising trends for ${niche} on ${plats.join(', ')} (${region}, last ${days} days), each with evidence, ranked, for ${format}.`,
    '---',
    `# Find trends: ${niche}`,
    '',
    b.goal ? `Goal: ${String(b.goal).trim()}` : '',
    `You are the trend scout for a ${plats.join(' / ')} account about **${niche}**. Find what is rising right now that this account can make ${format} about, and prove it with numbers from the sources below. Use only what the sources show: never make up a trend, a number, a date or a link.`,
    '',
    '## Sources (in this order)',
    ...src.map((s, i) => `${i + 1}. **${s.name}**: ${s.how}`),
    '',
    '## What counts as a trend',
    `- Recent: it started or clearly grew in the last ${days} days. Anything older than ${days * 2} days that isn’t still climbing is left out.`,
    '- Momentum, at least one of:',
    ...src.map((x) => `  - ${MOMENTUM[x.id]?.(days) || ''}`).filter((l) => l.trim() !== '-'),
    '- Seen in two or more sources ranks higher than one strong source.',
    `- Fits the niche: a viewer who follows ${niche} would care. A general trend counts only if there’s a clear, natural ${niche} angle.`,
    `- Makeable: it can be made as ${format} with a talking host, pictures and short clips, without filming real people or places.`,
    ...list(b.lookFor).map((x) => `- Also look for: ${x}`),
    '',
    '## Leave out',
    '- Tragedies, disasters, politics, elections, crime and anything about a real private person.',
    '- Medical, money or legal claims that need a professional; unsafe challenges.',
    src.some((x) => x.id === 'tiktok-cc') ? '- Songs or sounds not cleared for business use (TikTok’s Commercial Music Library only), and brand names or characters the account has no right to use.' : '- Music, brand names or characters the account has no right to use.',
    '- Engagement bait (giveaways, “follow for part 2”), bots and paid promotions.',
    '- Anything the account already posted about in the last 30 days, and duplicates (the same trend under two names is one).',
    ...list(b.exclude).map((x) => `- ${x}`),
    '',
    '## How to score (0–100)',
    '- Fit with the niche: 40. Momentum (how fast it’s rising, from the numbers above): 30. How well it suits the format: 20. Room to stand out (few big accounts on it yet): 10.',
    '',
    '## Output',
    `Return JSON only: { "trends": [ … ], "gaps": [ … ], "too_few": false }, with the ${n} best trends, highest score first. Each trend:`,
    '- "trend": a short name (the hashtag, sound or topic);',
    '- "kind": "hashtag", "sound", "format", "topic" or "question";',
    `- "platform": where it’s rising (${plats.join(', ')}, or "search");`,
    '- "evidence": 1–3 of { "source", "url", "metric", "value", "date" } (a real link and the number you saw; date as YYYY-MM-DD);',
    `- "angle": one sentence: the ${niche} take on it;`,
    '- "hook": the first line the host says (under 12 words);',
    '- "score": 0–100, and "why": one short line on the score;',
    `- "expires": your best estimate of when it fades (YYYY-MM-DD).`,
    '',
    '## When a source fails or there’s too little',
    '- A source that doesn’t answer, refuses, or gives nothing: skip it, add one line to "gaps" (which source and what happened), and go on with the others. Never fill its part from memory.',
    `- Fewer than ${n} trends pass: return only those that pass, with "too_few": true. Don’t lower the bar or pad the list.`,
    '- No source works at all: return { "trends": [], "gaps": [ … ], "too_few": true }.',
    '- A number you can’t read exactly: leave that evidence out rather than guess it.'
  ];
  return lines.filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n');
}

/** The Connections catalog ids a step's instructions name as sources (for the Connections box). */
export function skillSources(text: string): string[] {
  const t = String(text || '');
  const out: string[] = [];
  if (/YouTube Data API/i.test(t)) out.push('youtube');
  if (/TikTok Creative Center|creativecenter/i.test(t)) out.push('tiktok-cc');
  if (/Google Trends/i.test(t)) out.push('google-trends');
  if (/reddit\.com\/r\/|\br\/[A-Za-z0-9_]{3,}/.test(t)) out.push('reddit');
  return out;
}
