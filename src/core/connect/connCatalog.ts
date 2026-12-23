// The services a pipeline can connect, by what they do (connection planning, 2026-12-11): for each capability a
// pipeline may need (video clips, voice-overs, pictures, posting, trend research…), the concrete services Kea can
// connect, known presets first. Each entry says how it connects (a key in Settings → Connections, a sign-in preset, an
// MCP server, or built into Kea), which Generate provider it is (so switching to it rewires the steps), and its price
// with where the price came from and the day it was checked.
//
// Prices: the Generate providers' prices are read from genPrices.ts (one price card for the whole app, each with its
// source and date). Others were read from the service's own pricing page on the date given. Where Kea has no price it
// could check, `amount` is null and the box says so: never a guess shown as a fact. A price older than
// PRICE_MAX_AGE_DAYS is shown as old, and the AI builder may refresh it from the service's pricing page (connPlan.ts).
// Pure (data and genPrices only), so the tests load it directly.
import { FAL_PER_IMAGE, GEMINI_IMAGE, GEMINI_VOICE_PER_1K, IDEOGRAM_IMAGE, KLING_PER_S, LIPSYNC_PER_S, LYRIA_PER_SONG, MUSIC_PER_MIN, OPENAI_IMAGE, PRICE_SOURCES, RECRAFT_IMAGE, REPLICATE_IMAGE, RUNWAY_VIDEO, STABILITY_IMAGE, VOICE_PER_1K } from './genPrices';

export type Capability = 'video' | 'avatar' | 'voice' | 'music' | 'image' | 'lipsync' | 'touchup' | 'post' | 'research' | 'notify';

export const CAPABILITIES: { id: Capability; label: string; what: string }[] = [
  { id: 'research', label: 'Trend research', what: 'finding what’s popular and what to make' },
  { id: 'image', label: 'Pictures', what: 'pictures, thumbnails and first frames' },
  { id: 'video', label: 'Video clips', what: 'short clips from a picture or a description' },
  { id: 'avatar', label: 'Talking avatar', what: 'a presenter who says the script' },
  { id: 'voice', label: 'Voice-over', what: 'a voice that reads the script' },
  { id: 'music', label: 'Music and sound', what: 'background music and sound effects' },
  { id: 'lipsync', label: 'Lip-sync', what: 'a face video that says a voice-over' },
  { id: 'touchup', label: 'Touch-ups', what: 'upscaling, smoother motion, cut-outs' },
  { id: 'post', label: 'Posting to social media', what: 'sending finished posts to Instagram, TikTok, YouTube and others' },
  { id: 'notify', label: 'Messages to you', what: 'a note in your chat app when something is ready' }
];
export const capLabel = (c: string) => CAPABILITIES.find((x) => x.id === c)?.label || c;

/** Where a price came from: the catalog (a page read on `checked`), a web search the AI did, or nowhere. */
export interface CatalogPrice {
  /** Dollars per `unit`, or per month for a plan; null: Kea has no price it could check. */
  amount: number | null;
  /** "second of video", "1,000 characters", "picture"; for a plan, the plan's name ("Professional, 750 tasks"). */
  unit: string;
  /** 'unit': per use; 'plan': a monthly plan, whatever the pipeline does. */
  per: 'unit' | 'plan';
  /** The page the price is from. */
  source: string;
  /** The day it was read (YYYY-MM-DD); '' when there's no price. */
  checked: string;
  /** Plain words shown with it ("Google bills by tokens: Kea’s estimate is deliberately high"). */
  note?: string;
  /** 'catalog' (this file), 'web' (refreshed by the AI from a pricing page), 'none'. */
  from?: 'catalog' | 'web' | 'none';
}

export type ConnectHow =
  | { kind: 'key'; service: string }
  | { kind: 'oauth'; preset: string }
  | { kind: 'mcp'; url: string }
  /** A key for one site, sent the way the step needs (SiteConnect). */
  | { kind: 'site'; url: string; authType: 'bearer' | 'header' | 'query'; paramName?: string }
  | { kind: 'builtin' };

export interface CatalogService {
  id: string;
  name: string;
  caps: Capability[];
  connect: ConnectHow;
  /** The Generate provider id (genSpecs PROVIDERS), so switching to it rewires the steps' Provider. */
  provider?: string;
  /** The step type that does this, for services that are their own step (Post to Slack, Send to a webhook). */
  stepType?: string;
  /** "Post to social media" (social-post): the platform its step posts to. */
  socialPlatform?: string;
  /** The connection name steps look for by default ("Runway key"). */
  connName?: string;
  /** Price by capability (a service that does several things has a price for each). */
  prices: Partial<Record<Capability, CatalogPrice>>;
  /** The provider's pricing page. */
  pricing: string;
  /** Where the person makes a key (keyServices.cjs getKey), when it's a key. */
  keyPage?: string;
  /** Kea has made a real call to it (genSpecs UNVERIFIED_PROVIDERS). */
  verified: boolean;
  /** One line: what it's good for. */
  what: string;
}

const gp = (id: keyof typeof PRICE_SOURCES, amount: number | null, unit: string, note?: string): CatalogPrice => ({ amount, unit, per: 'unit', source: PRICE_SOURCES[id].url, checked: PRICE_SOURCES[id].checked, from: 'catalog', ...(note ? { note } : {}) });
const none = (source: string, note: string): CatalogPrice => ({ amount: null, unit: '', per: 'unit', source, checked: '', note, from: 'none' });

/** In order of preference within each capability: the first is what Kea proposes; the others are the alternatives. */
export const SERVICE_CATALOG: CatalogService[] = [
  // ---------- Video ----------
  { id: 'runway', name: 'Runway', caps: ['video', 'touchup'], connect: { kind: 'key', service: 'runway' }, provider: 'runway', connName: 'Runway key', pricing: 'https://docs.dev.runwayml.com/guides/pricing/', keyPage: 'https://dev.runwayml.com', verified: true, what: 'Gen-4.5, Seedance, Kling and Veo clips behind one key.', prices: { video: gp('runway', RUNWAY_VIDEO['gen4.5'].rates.any, 'second of video (Gen-4.5)', 'Other models from $0.05 to $0.40 a second.'), touchup: gp('runway', 0.009 * 30, 'second upscaled to 2K (Magnific, 30 fps)') } },
  { id: 'kling', name: 'Kling', caps: ['video'], connect: { kind: 'key', service: 'kling' }, provider: 'kling', connName: 'Kling key', pricing: 'https://kling.ai/document-api/pricing/base/video.md', keyPage: 'https://kling.ai/dev/api-key', verified: true, what: 'Kling’s own API: cheapest per second at 720p.', prices: { video: gp('kling', KLING_PER_S['kling-2.6']['720p'], 'second of video (Kling 2.6, 720p)') } },
  { id: 'higgsfield', name: 'Higgsfield', caps: ['video', 'image'], connect: { kind: 'key', service: 'higgsfield' }, provider: 'higgsfield', connName: 'Higgsfield key', pricing: 'https://docs.higgsfield.ai/docs/concepts/billing-and-retention', keyPage: 'https://cloud.higgsfield.ai/api-keys', verified: true, what: 'Many video and picture models behind one key.', prices: { video: { ...none(PRICE_SOURCES.higgsfield.url, 'Higgsfield prices each job before it’s made; Kea asks it first and keeps to the step’s limit.'), checked: PRICE_SOURCES.higgsfield.checked }, image: { ...none(PRICE_SOURCES.higgsfield.url, 'Priced by Higgsfield for each job.'), checked: PRICE_SOURCES.higgsfield.checked } } },
  { id: 'luma', name: 'Luma', caps: ['video'], connect: { kind: 'key', service: 'luma' }, provider: 'luma', connName: 'Luma key', pricing: 'https://docs.agents.lumalabs.ai/guides/pricing/', keyPage: 'https://platform.lumalabs.ai', verified: false, what: 'Ray clips; billed in credits.', prices: { video: { ...none(PRICE_SOURCES.luma.url, 'Billed in Luma credits; a credit’s price depends on your plan.'), checked: PRICE_SOURCES.luma.checked } } },
  // ---------- Talking avatar ----------
  { id: 'heygen', name: 'HeyGen', caps: ['avatar'], connect: { kind: 'key', service: 'heygen' }, provider: 'heygen', connName: 'HeyGen key', pricing: 'https://help.heygen.com/en/articles/10060327-heygen-api-pricing-explained', keyPage: 'https://app.heygen.com/settings?nav=API', verified: true, what: 'Your own avatar (or a stock one) reads the script.', prices: { avatar: { ...none(PRICE_SOURCES.heygen.url, 'HeyGen’s API price per minute depends on your plan: set it in the step (Advanced) so Kea can keep to the limit.'), checked: PRICE_SOURCES.heygen.checked } } },
  { id: 'hedra', name: 'Hedra', caps: ['avatar'], connect: { kind: 'key', service: 'hedra' }, provider: 'hedra', connName: 'Hedra key', pricing: 'https://www.hedra.com/docs/api-reference/v3/models/estimate.md', keyPage: 'https://www.hedra.com/develop/api-keys', verified: true, what: 'A talking character from one photo.', prices: { avatar: { ...none(PRICE_SOURCES.hedra.url, 'Hedra prices each video when it runs; Kea asks first.'), checked: PRICE_SOURCES.hedra.checked } } },
  // ---------- Voice and music ----------
  { id: 'elevenlabs', name: 'ElevenLabs', caps: ['voice', 'music'], connect: { kind: 'key', service: 'elevenlabs' }, provider: 'elevenlabs', connName: 'ElevenLabs key', pricing: 'https://elevenlabs.io/pricing/api', keyPage: 'https://elevenlabs.io/app/developers/api-keys', verified: true, what: 'Natural voices, dialogue, music and sound effects.', prices: { voice: gp('elevenlabs', VOICE_PER_1K.elevenlabs.eleven_v4, '1,000 characters (Eleven v4)'), music: gp('elevenlabs', MUSIC_PER_MIN.elevenlabs, 'minute of music') } },
  { id: 'gemini', name: 'Google Gemini', caps: ['voice', 'music', 'image'], connect: { kind: 'key', service: 'gemini' }, provider: 'gemini', connName: 'Google Gemini key', pricing: 'https://aistudio.google.com/docs/pricing', keyPage: 'https://aistudio.google.com/apikey', verified: true, what: 'Voices in 130 languages, Lyria music and Nano Banana pictures.', prices: { voice: gp('gemini', GEMINI_VOICE_PER_1K['gemini-3.8-flash-tts'][0], '1,000 characters (Flash TTS)', 'Google bills by tokens; this is Kea’s deliberately high estimate, and it doubles on 1 January 2027.'), music: gp('gemini', LYRIA_PER_SONG['lyria-3.5'], 'song (Lyria 3.5)'), image: gp('gemini', GEMINI_IMAGE['gemini-3.1-flash-image']['1K'], 'picture (Nano Banana 2, 1K)') } },
  { id: 'local-voice', name: 'On this PC (free)', caps: ['voice'], connect: { kind: 'builtin' }, provider: 'local', pricing: '', verified: true, what: 'A small voice model that runs on this PC. English only; less natural.', prices: { voice: { amount: 0, unit: 'use', per: 'unit', source: '', checked: '', from: 'catalog', note: 'Runs on this PC: free after a one-time download.' } } },
  // ---------- Pictures ----------
  { id: 'openai', name: 'OpenAI', caps: ['image'], connect: { kind: 'key', service: 'openai' }, provider: 'openai', connName: 'OpenAI key', pricing: 'https://developers.openai.com/api/docs/pricing', keyPage: 'https://platform.openai.com/api-keys', verified: true, what: 'gpt-image pictures; good with text and reference pictures.', prices: { image: gp('openai', OPENAI_IMAGE.medium, 'picture (medium quality, 1024×1024)') } },
  { id: 'fal', name: 'fal.ai', caps: ['image', 'lipsync', 'touchup'], connect: { kind: 'key', service: 'fal' }, provider: 'fal', connName: 'fal.ai key', pricing: 'https://fal.ai/models', keyPage: 'https://fal.ai/dashboard/keys', verified: true, what: 'FLUX and Seedream pictures, Topaz upscaling, lip-sync.', prices: { image: gp('fal', FAL_PER_IMAGE['fal-ai/flux-3-image'], 'picture (FLUX 3)'), lipsync: gp('fal', LIPSYNC_PER_S.fal['fal-ai/sync-lipsync/v2/pro'], 'second of video'), touchup: gp('fal', 0.08, 'picture upscaled (Topaz)') } },
  { id: 'ideogram', name: 'Ideogram', caps: ['image'], connect: { kind: 'key', service: 'ideogram' }, provider: 'ideogram', connName: 'Ideogram key', pricing: 'https://ideogram.ai/features/api-pricing', keyPage: 'https://ideogram.ai/platform', verified: true, what: 'Pictures with clean lettering (posters, thumbnails).', prices: { image: gp('ideogram', IDEOGRAM_IMAGE.medium, 'picture (medium quality)') } },
  { id: 'recraft', name: 'Recraft', caps: ['image'], connect: { kind: 'key', service: 'recraft' }, provider: 'recraft', connName: 'Recraft key', pricing: 'https://www.recraft.ai/docs/api-reference/pricing.md', keyPage: 'https://www.recraft.ai/app/api/api-keys', verified: true, what: 'Illustrations and vector art.', prices: { image: gp('recraft', RECRAFT_IMAGE.recraftv4_1, 'picture (V4.1)') } },
  { id: 'replicate', name: 'Replicate', caps: ['image'], connect: { kind: 'key', service: 'replicate' }, provider: 'replicate', connName: 'Replicate key', pricing: 'https://replicate.com/pricing', keyPage: 'https://replicate.com/account/api-tokens', verified: true, what: 'FLUX schnell: the cheapest pictures.', prices: { image: gp('replicate', REPLICATE_IMAGE['black-forest-labs/flux-schnell'], 'picture (FLUX schnell)') } },
  { id: 'stability', name: 'Stability AI', caps: ['image'], connect: { kind: 'key', service: 'stability' }, provider: 'stability', connName: 'Stability AI key', pricing: 'https://docs.stability.ai/pricing', keyPage: 'https://platform.stability.ai/account/keys', verified: true, what: 'Stable Image pictures.', prices: { image: gp('stability', STABILITY_IMAGE.core, 'picture (Core)') } },
  // ---------- Lip-sync ----------
  { id: 'sync', name: 'sync.so', caps: ['lipsync'], connect: { kind: 'key', service: 'sync' }, provider: 'sync', connName: 'sync.so key', pricing: 'https://sync.so/pricing', keyPage: 'https://sync.so/settings/api-keys', verified: false, what: 'Lip-sync made for talking heads.', prices: { lipsync: gp('sync', LIPSYNC_PER_S.sync['sync-3'], 'second of video (sync-3)') } },
  // ---------- Posting ----------
  // (Kea's own posting, 2026-12-11: the "Post to social media" step adds to the folder's post queue and Kea posts each
  // one after the person approves it, signed in with the person's own account (electron/core/tools/builtin/social/platforms.cjs). The
  // platforms' APIs cost nothing except X's; their limits are in the notes. Read from each platform's docs on 2026-12-11.)
  { id: 'post-youtube', name: 'YouTube', caps: ['post'], connect: { kind: 'oauth', preset: 'youtube' }, stepType: 'social-post', socialPlatform: 'youtube', connName: 'YouTube', pricing: 'https://developers.google.com/youtube/v3/determine_quota_cost', verified: false, what: 'Shorts and videos on your channel, signed in with Google (Kea’s own sign-in).', prices: { post: { amount: 0, unit: 'upload', per: 'unit', source: 'https://developers.google.com/youtube/v3/determine_quota_cost', checked: '2026-12-11', from: 'catalog', note: 'Free. Google’s daily allowance: about 100 uploads a day per project (a separate upload allowance since June 2026); more needs Google’s quota form.' } } },
  { id: 'post-instagram', name: 'Instagram', caps: ['post'], connect: { kind: 'oauth', preset: 'instagram' }, stepType: 'social-post', socialPlatform: 'instagram', connName: 'Instagram', pricing: 'https://developers.facebook.com/docs/instagram-platform/content-publishing', verified: false, what: 'Reels, posts, carousels and stories on a Business or Creator account.', prices: { post: { amount: 0, unit: 'post', per: 'unit', source: 'https://developers.facebook.com/docs/instagram-platform/content-publishing', checked: '2026-12-11', from: 'catalog', note: 'Free. 100 posts in 24 hours; a Business or Creator account; your own Meta app (Kea shows how); media from a public link.' } } },
  { id: 'post-tiktok', name: 'TikTok', caps: ['post'], connect: { kind: 'oauth', preset: 'tiktok' }, stepType: 'social-post', socialPlatform: 'tiktok', connName: 'TikTok', pricing: 'https://developers.tiktok.com/doc/content-sharing-guidelines', verified: false, what: 'Videos to your TikTok, or to your TikTok drafts to finish in the app.', prices: { post: { amount: 0, unit: 'post', per: 'unit', source: 'https://developers.tiktok.com/doc/content-posting-api-get-started', checked: '2026-12-11', from: 'catalog', note: 'Free. Your own TikTok app; until TikTok audits it, posts can only be “Only me” on a private account. About 15 posts a day per creator.' } } },
  { id: 'post-facebook', name: 'Facebook Page', caps: ['post'], connect: { kind: 'oauth', preset: 'facebook' }, stepType: 'social-post', socialPlatform: 'facebook', connName: 'Facebook', pricing: 'https://developers.facebook.com/docs/pages-api', verified: false, what: 'Reels, videos and posts on a Facebook Page you manage.', prices: { post: { amount: 0, unit: 'post', per: 'unit', source: 'https://developers.facebook.com/docs/video-api/guides/reels-publishing', checked: '2026-12-11', from: 'catalog', note: 'Free. A Page (not a personal profile) and your own Meta app.' } } },
  { id: 'post-threads', name: 'Threads', caps: ['post'], connect: { kind: 'oauth', preset: 'threads' }, stepType: 'social-post', socialPlatform: 'threads', connName: 'Threads', pricing: 'https://developers.facebook.com/docs/threads/overview', verified: false, what: 'Text, picture and video posts on Threads.', prices: { post: { amount: 0, unit: 'post', per: 'unit', source: 'https://developers.facebook.com/docs/threads/troubleshooting', checked: '2026-12-11', from: 'catalog', note: 'Free. 250 posts and 1,000 replies in 24 hours; your own Meta app; media from a public link.' } } },
  { id: 'post-linkedin', name: 'LinkedIn', caps: ['post'], connect: { kind: 'oauth', preset: 'linkedin' }, stepType: 'social-post', socialPlatform: 'linkedin', connName: 'LinkedIn', pricing: 'https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/share-on-linkedin', verified: false, what: 'Posts on your own LinkedIn profile.', prices: { post: { amount: 0, unit: 'post', per: 'unit', source: 'https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/share-on-linkedin', checked: '2026-12-11', from: 'catalog', note: 'Free with “Share on LinkedIn” on your own LinkedIn app. Stats and comments need LinkedIn’s Community Management approval.' } } },
  { id: 'post-x', name: 'X', caps: ['post'], connect: { kind: 'oauth', preset: 'x' }, stepType: 'social-post', socialPlatform: 'x', connName: 'X', pricing: 'https://docs.x.com/x-api/getting-started/pricing', verified: false, what: 'Posts on X, with pictures or a video.', prices: { post: { amount: 0.015, unit: 'post', per: 'unit', source: 'https://docs.x.com/x-api/getting-started/pricing', checked: '2026-12-11', from: 'catalog', note: 'Pay per use on your own X developer account: $0.015 a post, $0.20 for a post with a link.' } } },
  // (Or a Zapier or Make scenario does the posting, started by Kea's "Send to a webhook" step. Prices read from each
  // pricing page on 2026-12-11.)
  { id: 'zapier', name: 'Zapier', caps: ['post'], connect: { kind: 'key', service: 'zapier' }, stepType: 'hookout', connName: 'Zapier webhook', pricing: 'https://zapier.com/pricing', keyPage: 'https://help.zapier.com/hc/en-us/articles/8496288690317', verified: true, what: 'A Zap posts what Kea sends to Instagram, TikTok, YouTube, LinkedIn, X and more.', prices: { post: { amount: 29.99, unit: 'Professional plan, 750 tasks a month', per: 'plan', source: 'https://zapier.com/pricing', checked: '2026-12-11', from: 'catalog', note: '$19.99 a month if paid yearly. Webhooks need a paid plan; each post uses tasks.' } } },
  { id: 'make', name: 'Make', caps: ['post'], connect: { kind: 'key', service: 'zapier' }, stepType: 'hookout', connName: 'Make webhook', pricing: 'https://www.make.com/en/pricing', verified: true, what: 'A Make scenario posts what Kea sends; cheaper for many posts.', prices: { post: { amount: 12, unit: 'Core plan, 10,000 credits a month', per: 'plan', source: 'https://www.make.com/en/pricing', checked: '2026-12-11', from: 'catalog', note: 'The free plan has 1,000 credits a month; each post uses a few.' } } },
  // ---------- Research ----------
  { id: 'kea-search', name: 'Search the web (Kea)', caps: ['research'], connect: { kind: 'builtin' }, stepType: 'search', pricing: '', verified: true, what: 'Kea’s own web search step: no account to connect.', prices: { research: { amount: null, unit: '', per: 'unit', source: '', checked: '', from: 'none', note: 'Uses Kea’s AI (or your own AI key), like any AI step.' } } },
  { id: 'google-trends', name: 'Google Trends (Kea)', caps: ['research'], connect: { kind: 'builtin' }, stepType: 'ideas-trends', pricing: '', verified: true, what: 'What people search for today, from Google Trends’ public feed.', prices: { research: { amount: 0, unit: 'use', per: 'unit', source: '', checked: '', from: 'catalog', note: 'A public feed: no account and no charge.' } } },
  { id: 'youtube', name: 'YouTube trending', caps: ['research'], connect: { kind: 'site', url: 'https://www.googleapis.com/youtube/v3', authType: 'query', paramName: 'key' }, stepType: 'ideas-youtube', connName: 'YouTube API key', pricing: 'https://developers.google.com/youtube/v3/getting-started#quota', keyPage: 'https://console.cloud.google.com/apis/library/youtube.googleapis.com', verified: true, what: 'Trending and most-viewed videos, through YouTube’s own API.', prices: { research: none('https://developers.google.com/youtube/v3/getting-started#quota', 'Google gives each key a daily allowance; Kea hasn’t checked a dollar price.') } },
  { id: 'reddit', name: 'Reddit (Kea)', caps: ['research'], connect: { kind: 'builtin' }, stepType: 'ideas-reddit', pricing: '', verified: true, what: 'Top posts in the subreddits you name, from Reddit’s public feeds.', prices: { research: { amount: 0, unit: 'use', per: 'unit', source: '', checked: '', from: 'catalog', note: 'Public feeds: no account and no charge. Reddit’s terms allow its data for personal use; a business needs Reddit’s commercial agreement.' } } },
  { id: 'tiktok-cc', name: 'TikTok Creative Center', caps: ['research'], connect: { kind: 'builtin' }, pricing: '', verified: true, what: 'TikTok’s own public lists of trending hashtags and songs, read by the step’s web search.', prices: { research: { amount: null, unit: '', per: 'unit', source: '', checked: '', from: 'none', note: 'Public pages, no account; reading them uses the step’s web search (Kea’s AI or your own AI key).' } } },
  { id: 'exa', name: 'Exa search (MCP)', caps: ['research'], connect: { kind: 'mcp', url: 'https://mcp.exa.ai/mcp' }, pricing: 'https://exa.ai/pricing', verified: true, what: 'Web search and page reading made for research, as an MCP server.', prices: { research: none('https://exa.ai/pricing', 'Kea hasn’t checked Exa’s price.') } },
  // ---------- Messages to you ----------
  { id: 'slack', name: 'Slack', caps: ['notify'], connect: { kind: 'key', service: 'slack' }, stepType: 'slack', connName: 'Slack channel', pricing: '', keyPage: 'https://api.slack.com/apps', verified: true, what: 'A message in a Slack channel.', prices: { notify: none('', 'An incoming webhook in your own workspace; Kea charges nothing.') } },
  { id: 'discord', name: 'Discord', caps: ['notify'], connect: { kind: 'key', service: 'discord' }, stepType: 'discord', connName: 'Discord channel', pricing: '', keyPage: 'https://support.discord.com/hc/en-us/articles/228383668', verified: true, what: 'A message in a Discord channel.', prices: { notify: none('', 'A channel webhook; Kea charges nothing.') } },
  { id: 'teams', name: 'Microsoft Teams', caps: ['notify'], connect: { kind: 'key', service: 'teams' }, stepType: 'teams', connName: 'Teams channel', pricing: '', verified: true, what: 'A card in a Teams channel.', prices: { notify: none('', 'A Workflows webhook in your own team; Kea charges nothing.') } }
];

export const catalogService = (id: string) => SERVICE_CATALOG.find((s) => s.id === id) || null;
/** The services that do a capability, in the catalog's order. */
/**
 * What Kea proposes first for each capability when no step chooses: the Generate steps' own default providers (the
 * builder keeps those unless the person names one), Kea's own YouTube posting, Kea's own web search for research.
 */
export const CAP_DEFAULT: Record<Capability, string> = { video: 'runway', avatar: 'heygen', voice: 'elevenlabs', music: 'elevenlabs', image: 'openai', lipsync: 'sync', touchup: 'fal', post: 'post-youtube', research: 'kea-search', notify: 'slack' };
export const servicesFor = (cap: Capability) => {
  const list = SERVICE_CATALOG.filter((s) => s.caps.includes(cap));
  const first = list.find((s) => s.id === CAP_DEFAULT[cap]);
  return first ? [first, ...list.filter((s) => s !== first)] : list;
};
/** A Generate provider's service for a capability. */
export const serviceForProvider = (provider: string, cap?: Capability) => SERVICE_CATALOG.find((s) => s.provider === provider && (!cap || s.caps.includes(cap))) || null;

/** A price older than this (days) is shown as old, and the AI may refresh it. */
export const PRICE_MAX_AGE_DAYS = 30;
/** How many days old a price is (null: no date). */
export function priceAgeDays(p: Pick<CatalogPrice, 'checked'> | null | undefined, now = Date.now()): number | null {
  if (!p?.checked) return null;
  const t = Date.parse(`${p.checked}T00:00:00Z`);
  return Number.isFinite(t) ? Math.max(0, Math.floor((now - t) / 86400000)) : null;
}
