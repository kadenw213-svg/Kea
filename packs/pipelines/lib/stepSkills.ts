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
// The sources it names show in the Connections box when they need a key (core/connect/connPlan.ts reads them back: skillSources).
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
  /**
   * What counts as momentum, per source (prompt audit 2026-12-14 M4): the numbers were fixed in the skill, the same for
   * a tiny niche and a mass-market one. Missing ones keep the defaults (THRESHOLDS); the skill says to scale them.
   */
  thresholds?: Partial<Thresholds>;
  /** How big the niche is, in the person's or the builder's words ("small: a few thousand people care"), for scaling. */
  nicheSize?: string;
}
export interface Thresholds {
  tiktokPosts: number;
  youtubeViews: number;
  trendsSearches: number;
  redditUpvotes: number;
  redditComments: number;
  socialLikes: number;
}
/** The defaults: about right for a mid-sized niche. */
export const THRESHOLDS: Thresholds = { tiktokPosts: 10000, youtubeViews: 50000, trendsSearches: 20000, redditUpvotes: 200, redditComments: 50, socialLikes: 500 };
/** A brief's thresholds: its own positive numbers over the defaults. */
export function thresholdsOf(b: Pick<TrendBrief, 'thresholds'>): Thresholds {
  const out = { ...THRESHOLDS };
  for (const k of Object.keys(THRESHOLDS) as (keyof Thresholds)[]) {
    const v = Number((b.thresholds as any)?.[k]);
    if (Number.isFinite(v) && v > 0) out[k] = Math.round(v);
  }
  return out;
}
const num = (n: number) => n.toLocaleString('en-US');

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
  /**
   * It can't be read by the research step itself and Kea has no step that reads it (a site that needs a signed-in
   * account): said plainly in the skill and to the builder, never left for the AI to "search" and make up.
   */
  needsStep?: string;
}
export function trendSources(b: TrendBrief): TrendSource[] {
  const th = thresholdsOf(b);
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
      // (M4: the page is an app, not a document: a web search can't read its tables. The "TikTok Creative Center"
      // step, a web agent limited to that site, reads them and brings the rows in.)
      how: `The rows from the “TikTok Creative Center” step: rising hashtags and songs for ${region} in the last 7 days, each with its posts, views and whether its graph is rising. Keep those closest to “${niche}”. Songs count only when marked approved for business use. If that step brought nothing in, add it to "gaps"; never fill it from memory or a web search.`,
      step: {
        type: 'webagent',
        title: 'TikTok Creative Center',
        config: {
          goal: `Collect the rising hashtags and the breakout songs on TikTok Creative Center for country ${region}, last 7 days, in the industry closest to “${niche}”.`,
          guidelines: 'Read the Hashtags list and the Songs list (Breakout). One row per hashtag or song. Copy the numbers as the page shows them. Skip anything not marked approved for business use on the Songs list.',
          sites: 'ads.tiktok.com',
          startUrls: 'https://ads.tiktok.com/business/creativecenter/inspiration/popular/hashtag/pc/en\nhttps://ads.tiktok.com/business/creativecenter/inspiration/popular/music/pc/en',
          collectMode: 'rows',
          collect: [
            { field: 'name', type: 'text', about: 'The hashtag or the song and artist' },
            { field: 'kind', type: 'text', about: '"hashtag" or "song"' },
            { field: 'posts', type: 'text', about: 'Posts or videos, as shown' },
            { field: 'views', type: 'text', about: 'Views, as shown' },
            { field: 'rising', type: 'text', about: 'Rank change or "rising"/"breakout" if shown' }
          ],
          maxPages: 6,
          maxItems: 40,
          search: false
        }
      }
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
      // (M4: X and Threads show their search only to a signed-in account, which Kea's steps never use. Said plainly,
      // so the AI doesn't "search" them and invent posts and like counts.)
      needsStep: 'X and Threads show search results only to a signed-in account, and Kea has no step that reads them. Tell the person: either leave them out, or link a step that brings the posts in (an export, their own API access through an HTTP Request step, or an MCP server).',
      how: `Only from items a linked step brings in (posts about ${terms.slice(0, 3).map((t) => `“${t}”`).join(', ')} from the last ${Math.min(b.windowDays || 7, 3)} days, with their like and repost counts). X and Threads can’t be read by searching the web. If no linked step brought such posts in, write one line in "gaps" (“X/Threads: no source step linked”) and go on; never guess posts or counts.`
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
const MOMENTUM: Record<string, (days: number, t: Thresholds) => string> = {
  'tiktok-cc': (_d, t) => `TikTok Creative Center: a rising graph, or ${num(t.tiktokPosts)}+ posts with a rank that went up this week;`,
  youtube: (d, t) => `YouTube: ${num(t.youtubeViews)}+ views within ${d} days of publishing, or 3× the channel’s usual views; likes at least 3% of views;`,
  'google-trends': (_d, t) => `Google Trends: in “Trending now” with ${num(t.trendsSearches)}+ searches, or a related query marked Rising or Breakout;`,
  reddit: (_d, t) => `Reddit: ${num(t.redditUpvotes)}+ upvotes, or ${num(t.redditComments)}+ comments, within 48 hours;`,
  'x-threads': (_d, t) => `X or Threads (only from a linked step’s items): ${num(t.socialLikes)}+ likes or reposts within 3 days;`,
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
  const th = thresholdsOf(b);
  const size = String(b.nicheSize || '').trim();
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
    ...src.map((x) => `  - ${MOMENTUM[x.id]?.(days, th) || ''}`).filter((l) => l.trim() !== '-'),
    `- Scale the numbers to the niche${size ? ` (${size})` : ''}: they suit a mid-sized one. In a small niche a post with a tenth of these numbers can be the biggest of the week; in a mass-market one the bar is several times higher. Judge each item against what is usual for its account, subreddit or search term, and say in "why" which bar you used.`,
    '- Seen in two or more sources ranks higher than one strong source.',
    `- Fits the niche: a viewer who follows ${niche} would care. A general trend counts only if there’s a clear, natural ${niche} angle.`,
    `- Makeable: it can be made as ${format}.`,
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
    '- "hook": the opening line, spoken or on screen as the format has it (under 12 words);',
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

// ---------- A custom step skill (prompt audit 2026-12-14 H1) ----------
// pipeline_step_skill only knew "trends", so every other AI step the builder made (judge the samples, write the ad
// script, pick the products) got a one-line prompt, against the owner's rule that steps are specific, skill-like
// instruction sets. kind "custom": the builder gives each section, Kea lays them out as the same SKILL.md the trend
// skill has, and refuses a skill with an empty section. Saved beside the pipeline (<name>.keaskills\<slug>\SKILL.md,
// electron/pipelines/library.cjs), where the person can read and change it; a "Run a skill" step points at it.
export interface CustomSkillBrief {
  /** A short title for the step ("Judge the samples"). */
  title: string;
  /** Who the AI is for this step and what it's for, in a sentence or two. */
  role: string;
  /** Exactly where it gets what it works on: named steps' items, sites, feeds, APIs, accounts, files. */
  sources: string[];
  /** What counts as good, and what to leave out: specific, checkable lines. */
  criteria: string[];
  /** How to do it, step by step. */
  method: string[];
  /** The exact shape of the answer the next step needs (fields, how many, order). */
  outputSchema: string;
  /** What to do when a source fails, something is missing or too little passes. */
  onFailure: string[];
  /** Research reports it builds on (slugs): their digests are put in when the step runs. */
  research?: string[];
}
export const skillSlug = (title: string) =>
  String(title || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'step';

/** What's missing from a custom skill's brief (empty: it can be written). Each line names the section and what goes in it. */
export function customSkillProblems(b: Partial<CustomSkillBrief>): string[] {
  const out: string[] = [];
  const text = (v: unknown) => String(v ?? '').trim();
  const lines = (v: unknown) => (Array.isArray(v) ? v.map(text).filter(Boolean) : []);
  if (!text(b.title)) out.push('title: a short name for the step ("Judge the samples").');
  if (text(b.role).length < 20) out.push('role: who the AI is for this step and what the step is for, in a sentence or two.');
  if (!lines(b.sources).length) out.push('sources: where exactly it gets what it works on (the steps whose items come in, named sites, feeds, APIs, accounts or files).');
  if (lines(b.criteria).length < 2) out.push('criteria: at least two specific, checkable lines on what counts as good and what to leave out.');
  if (lines(b.method).length < 2) out.push('method: how to do it, at least two steps in order.');
  if (text(b.outputSchema).length < 10) out.push('output_schema: the exact shape of the answer the next step needs (fields, how many, in what order).');
  if (!lines(b.onFailure).length) out.push('on_failure: what to do when a source fails, something is missing or too little passes.');
  for (const s of Array.isArray(b.research) ? b.research : []) if (!/^[a-z0-9][a-z0-9-]{0,59}$/.test(String(s))) out.push(`research: “${s}” isn’t a report’s slug (research_status lists them).`);
  return out;
}

/** Whether a skill's output section asks for JSON (then the step reads its answer into values for the next step). */
export const wantsJson = (outputSchema: string) => /\bjson\b|^\s*[{[]/i.test(String(outputSchema || ''));

/** A custom step's instructions as a skill (SKILL.md), laid out like trendSkill. Throws when a section is empty. */
export function customSkill(b: CustomSkillBrief): string {
  const probs = customSkillProblems(b);
  if (probs.length) throw new Error(`The skill isn’t complete:\n${probs.map((p) => `- ${p}`).join('\n')}`);
  const lines = (v: string[]) => v.map((x) => String(x).trim()).filter(Boolean);
  const title = String(b.title).trim().slice(0, 80);
  const role = String(b.role).trim();
  const research = lines(b.research || []);
  const out = [
    '---',
    `name: ${skillSlug(title)}`,
    `description: ${role.replace(/\s+/g, ' ').slice(0, 300)}`,
    '---',
    `# ${title}`,
    '',
    role,
    '',
    '## Sources (in this order)',
    ...lines(b.sources).map((s, i) => `${i + 1}. ${s}`),
    'Use only what these sources show: never make up a fact, a number, a date or a link.',
    ...(research.length ? ['', '## What the research found', ...research.map((s) => `[[research:${s}]]`)] : []),
    '',
    '## What counts',
    ...lines(b.criteria).map((s) => `- ${s}`),
    '',
    '## How to do it',
    ...lines(b.method).map((s, i) => `${i + 1}. ${s}`),
    '',
    '## Output',
    String(b.outputSchema).trim(),
    '',
    '## When a source fails or there’s too little',
    ...lines(b.onFailure).map((s) => `- ${s}`)
  ];
  return out.join('\n');
}
