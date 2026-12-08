// Pipelines, Generate steps (Kea 0.136): every provider's price card in one place, each with the date it was checked
// and where. Prices change often; the steps show these as estimates ("about $0.24"), and each step's spending limit is
// checked against them before anything is sent. Pure, so it's tested directly.
//
// Where a provider publishes no dollar price Kea could check (Luma bills in credits whose price depends on the plan;
// HeyGen's API rate card didn't load), the step asks the person for their own price and won't run without it. Hedra
// prices each job itself: Kea asks Hedra first and stops when it's over the limit.

export const PRICES_CHECKED = '2026-12-04';

export interface PriceSource {
  checked: string;
  url: string;
}
export const PRICE_SOURCES: Record<string, PriceSource> = {
  elevenlabs: { checked: '2026-12-04', url: 'https://elevenlabs.io/pricing/api' },
  openai: { checked: '2026-12-04', url: 'https://developers.openai.com/api/docs/pricing' },
  stability: { checked: '2026-12-04', url: 'https://docs.stability.ai/pricing' },
  fal: { checked: '2026-12-04', url: 'https://fal.ai/models/fal-ai/flux-2' },
  replicate: { checked: '2026-12-04', url: 'https://replicate.com/pricing' },
  gemini: { checked: '2026-12-04', url: 'https://aistudio.google.com/docs/pricing' },
  runway: { checked: '2026-12-04', url: 'https://docs.dev.runwayml.com/guides/pricing/' },
  kling: { checked: '2026-12-04', url: 'https://kling.ai/document-api/pricing/base/video.md' },
  luma: { checked: '2026-12-04', url: 'https://docs.agents.lumalabs.ai/guides/pricing/' },
  heygen: { checked: '2026-12-04', url: 'https://help.heygen.com/en/articles/10060327-heygen-api-pricing-explained' },
  hedra: { checked: '2026-12-04', url: 'https://www.hedra.com/docs/api-reference/v3/models/estimate.md' },
  // (No published per-model prices: Higgsfield's estimate endpoint prices each job, in dollars, before it's made.)
  higgsfield: { checked: '2026-12-08', url: 'https://docs.higgsfield.ai/docs/concepts/billing-and-retention' }
};

// ---------- Voice (dollars per 1,000 characters) ----------
export const VOICE_PER_1K: Record<string, Record<string, number>> = {
  elevenlabs: { eleven_multilingual_v2: 0.08, eleven_v3: 0.08, eleven_flash_v2_5: 0.04, eleven_flash_v2: 0.04 },
  // tts-1 $15 and tts-1-hd $30 per 1M characters. gpt-4o-mini-tts is billed by tokens ($0.60 per 1M text in, $12 per 1M
  // audio out); Kea counts it as $0.02 per 1,000 characters, a deliberately high guess.
  openai: { 'tts-1': 0.015, 'tts-1-hd': 0.03, 'gpt-4o-mini-tts': 0.02 }
};
// ---------- Music and sound effects (dollars per minute of output) ----------
export const MUSIC_PER_MIN = { elevenlabs: 0.15 };
export const SFX_PER_MIN = { elevenlabs: 0.12 };

// ---------- Images (dollars per picture, at about 1 megapixel) ----------
/** OpenAI gpt-image-2 at 1024×1024 by quality; 1536×1024 counts 1.5×. The 2.6 models bill the same $30 per 1M image tokens. */
export const OPENAI_IMAGE: Record<string, number> = { low: 0.006, medium: 0.053, high: 0.211 };
export const STABILITY_IMAGE: Record<string, number> = { ultra: 0.08, core: 0.03, 'sd3.5-large': 0.065, 'sd3.5-large-turbo': 0.04, 'sd3.5-medium': 0.035 };
/** fal.ai, per megapixel (rounded up); FLUX.2 [pro] $0.03 for the first megapixel and $0.015 for each after it. */
export const FAL_PER_MP: Record<string, number> = { 'fal-ai/flux/schnell': 0.003, 'fal-ai/flux/dev': 0.025, 'fal-ai/flux-2': 0.012, 'fal-ai/flux-2/flash': 0.005, 'fal-ai/flux-2-pro': 0.03 };
export const REPLICATE_IMAGE: Record<string, number> = { 'black-forest-labs/flux-schnell': 0.003, 'black-forest-labs/flux-dev': 0.025, 'black-forest-labs/flux-1.1-pro': 0.04 };
export const GEMINI_IMAGE: Record<string, Record<string, number>> = {
  'gemini-3.1-flash-image': { '1K': 0.067, '2K': 0.101, '4K': 0.151 },
  'gemini-nano-banana-2.1': { '1K': 0.0336, '2K': 0.0504, '4K': 0.113 },
  'gemini-3.1-flash-lite-image': { '1K': 0.0336 },
  'gemini-3-pro-image': { '1K': 0.134, '2K': 0.134, '4K': 0.24 }
};

// ---------- Video (dollars per second of output) ----------
/** Runway: $0.01 a credit. Veo 3.1 is counted with sound (the dearer rate). */
export const RUNWAY_PER_S: Record<string, number> = { 'gen4.5': 0.12, gen4_turbo: 0.05, 'veo3.1_fast': 0.15, 'veo3.1': 0.4 };
export const KLING_PER_S: Record<string, Record<string, number>> = {
  'kling-2.5-turbo': { '720p': 0.042, '1080p': 0.07 },
  'kling-2.6': { '720p': 0.042, '1080p': 0.07, audio: 0.14 },
  'kling-3.0': { '720p': 0.084, '1080p': 0.112, audio720: 0.126, audio1080: 0.168 },
  'kling-4.0': { '720p': 0.157, '1080p': 0.235 }
};
/** Luma Ray 3.2, credits per clip by resolution and length (dollars per credit: the person's own plan). */
export const LUMA_CREDITS: Record<string, Record<string, number>> = {
  '5s': { '360p': 20, '540p': 50, '720p': 100, '1080p': 400 },
  '10s': { '360p': 60, '540p': 150, '720p': 300, '1080p': 1200 }
};

const r2 = (n: number) => Math.round(n * 10000) / 10000;

/** What one job would cost: dollars, or null when Kea can't know (with why, in plain words). */
export interface JobPrice {
  dollars: number | null;
  /** How it was worked out ("1,200 characters × $0.08 per 1,000"). */
  how: string;
  /** Priced by the provider when it runs (Hedra). */
  live?: boolean;
}

export function priceJob(kind: string, provider: string, p: Record<string, any>): JobPrice {
  const n = (v: any, d = 0) => (Number.isFinite(Number(v)) && v !== '' && v !== null ? Number(v) : d);
  // A model on this PC (Kea 0.137) costs nothing to run.
  if (provider === 'local') return { dollars: 0, how: 'made on this PC, free' };
  // Higgsfield (Kea 0.143) prices every job itself, like Hedra.
  if (provider === 'higgsfield') return { dollars: null, how: 'Higgsfield prices each job when it runs; Kea asks it first and stops if it’s over the limit.', live: true };
  if (kind === 'voice') {
    const model = p.model || (provider === 'openai' ? 'gpt-4o-mini-tts' : 'eleven_multilingual_v2');
    const rate = VOICE_PER_1K[provider]?.[model];
    const chars = String(p.text || '').length || n(p.chars);
    if (rate === undefined) return { dollars: null, how: `Kea has no price for ${model}.` };
    return { dollars: r2((chars / 1000) * rate), how: `${chars.toLocaleString('en-US')} characters × $${rate} per 1,000` };
  }
  if (kind === 'music' || kind === 'sfx') {
    const rate = (kind === 'music' ? MUSIC_PER_MIN : SFX_PER_MIN)[provider as 'elevenlabs'];
    const secs = n(p.seconds) || (kind === 'music' ? 60 : 10);
    if (rate === undefined) return { dollars: null, how: 'No price card.' };
    return { dollars: r2((secs / 60) * rate), how: `${secs} s × $${rate} per minute` };
  }
  if (kind === 'image') {
    if (provider === 'openai') {
      const q = OPENAI_IMAGE[p.quality || 'medium'] ?? OPENAI_IMAGE.medium;
      const big = p.aspect === '16:9' || p.aspect === '9:16' ? 1.5 : 1;
      return { dollars: r2(q * big), how: `$${q} a picture (${p.quality || 'medium'} quality${big > 1 ? ', ×1.5 for the wider size' : ''})` };
    }
    if (provider === 'stability') {
      const v = STABILITY_IMAGE[p.model || 'core'];
      return v === undefined ? { dollars: null, how: 'No price card.' } : { dollars: v, how: `$${v} a picture` };
    }
    if (provider === 'fal') {
      const model = p.model || 'fal-ai/flux-2';
      const rate = FAL_PER_MP[model];
      if (rate === undefined) return { dollars: null, how: `Kea has no price for ${model}.` };
      // square_hd 1024×1024 is just over 1 MP, so fal counts 2; the 16:9 presets (1024×576) count 1.
      const mp = p.aspect === '16:9' || p.aspect === '9:16' ? 1 : 2;
      const d = model === 'fal-ai/flux-2-pro' ? rate + (mp - 1) * 0.015 : rate * mp;
      return { dollars: r2(d), how: `${mp} MP × $${rate} per MP` };
    }
    if (provider === 'replicate') {
      const v = REPLICATE_IMAGE[p.model || 'black-forest-labs/flux-schnell'];
      return v === undefined ? { dollars: null, how: 'No price card for that model.' } : { dollars: v, how: `$${v} a picture` };
    }
    if (provider === 'gemini') {
      const card = GEMINI_IMAGE[p.model || 'gemini-3.1-flash-image'];
      const v = card?.[p.size || '1K'] ?? card?.['1K'];
      return v === undefined ? { dollars: null, how: 'No price card for that model.' } : { dollars: v, how: `$${v} a picture (${p.size || '1K'})` };
    }
  }
  if (kind === 'video') {
    const secs = Math.max(1, n(p.seconds, 5));
    if (provider === 'runway') {
      const rate = RUNWAY_PER_S[p.model || 'gen4.5'];
      return rate === undefined ? { dollars: null, how: 'No price card for that model.' } : { dollars: r2(secs * rate), how: `${secs} s × $${rate} a second` };
    }
    if (provider === 'kling') {
      const model = p.model || 'kling-2.6';
      const card = KLING_PER_S[model];
      if (!card) return { dollars: null, how: 'No price card for that model.' };
      const res = p.resolution === '1080p' ? '1080p' : '720p';
      const rate = p.audio ? card.audio ?? (res === '1080p' ? card.audio1080 : card.audio720) ?? card[res] : card[res];
      return { dollars: r2(secs * rate), how: `${secs} s × $${rate} a second (${res}${p.audio ? ', with sound' : ''})` };
    }
    if (provider === 'luma') {
      const credits = LUMA_CREDITS[secs > 7 ? '10s' : '5s'][p.resolution || '720p'] ?? 100;
      const per = n(p.creditPrice);
      if (!per) return { dollars: null, how: `${credits} Luma credits; set your plan’s price per credit (Advanced) so Kea can keep to the spending limit.` };
      return { dollars: r2(credits * per), how: `${credits} credits × $${per}` };
    }
  }
  if (kind === 'avatar') {
    const secs = Math.max(1, n(p.seconds, 30));
    if (provider === 'heygen') {
      const per = n(p.perMinute);
      if (!per) return { dollars: null, how: 'Set your HeyGen price per minute (Advanced) so Kea can keep to the spending limit.' };
      return { dollars: r2((secs / 60) * per), how: `${secs} s × $${per} a minute` };
    }
    if (provider === 'hedra') return { dollars: null, how: 'Hedra prices each video when it runs; Kea asks first and stops if it’s over the limit.', live: true };
  }
  return { dollars: null, how: 'No price card.' };
}

/** Before a job is sent: may this step still spend `price`? Returns the refusal in plain words, or ''. */
export function overCap(spent: number, price: JobPrice, cap: number): string {
  if (price.live) return '';
  if (price.dollars === null) return `Kea can’t tell what this would cost (${price.how}), so it didn’t send it.`;
  if (cap > 0 && spent + price.dollars > cap + 1e-9)
    return `This would bring the step to about $${(spent + price.dollars).toFixed(2)}, over its spending limit of $${cap.toFixed(2)} for a run. Nothing more was sent. Raise Advanced → Spending limit, or ask for less.`;
  return '';
}

export const money = (d: number | null) => (d === null ? '?' : d < 0.01 && d > 0 ? '<$0.01' : `$${d.toFixed(2)}`);
