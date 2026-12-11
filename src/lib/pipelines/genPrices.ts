// Pipelines, Generate steps (Kea 0.136): every provider's price card in one place, each with the date it was checked
// and where. Prices change often; the steps show these as estimates ("about $0.24"), and each step's spending limit is
// checked against them before anything is sent. Pure, so it's tested directly.
//
// Where a provider publishes no dollar price Kea could check (Luma bills in credits whose price depends on the plan;
// HeyGen's API rate card didn't load), the step asks the person for their own price and won't run without it. Hedra
// prices each job itself: Kea asks Hedra first and stops when it's over the limit.
//
// Kea 0.148 (checked 2026-12-09): Gemini voice and Lyria music, ElevenLabs v4, dialogue, Scribe and voice cloning,
// FLUX 3, Seedream 5.5, Nano Banana 3, Ideogram, Recraft, the video models Runway resells, Kling 4.0 Flash / 4K / HDR,
// and the new kinds: lip-sync, upscaling, smoother motion, background removal, sound for a video, video edit and
// character performance. A price that changes on a known date (Gemini voice doubles 2027-01-01, Mirelo rises
// 2026-12-14) is picked by the date the job is priced.

import { customJobPrice } from './genCustom';

export const PRICES_CHECKED = '2026-12-09';

export interface PriceSource {
  checked: string;
  url: string;
}
export const PRICE_SOURCES: Record<string, PriceSource> = {
  elevenlabs: { checked: '2026-12-09', url: 'https://elevenlabs.io/pricing/api' },
  openai: { checked: '2026-12-09', url: 'https://developers.openai.com/api/docs/pricing' },
  stability: { checked: '2026-12-04', url: 'https://docs.stability.ai/pricing' },
  fal: { checked: '2026-12-09', url: 'https://fal.ai/models (each model’s own page)' },
  replicate: { checked: '2026-12-09', url: 'https://replicate.com/pricing' },
  gemini: { checked: '2026-12-09', url: 'https://aistudio.google.com/docs/pricing' },
  runway: { checked: '2026-12-09', url: 'https://docs.dev.runwayml.com/guides/pricing/' },
  kling: { checked: '2026-12-09', url: 'https://kling.ai/document-api/pricing/base/video.md' },
  luma: { checked: '2026-12-04', url: 'https://docs.agents.lumalabs.ai/guides/pricing/' },
  heygen: { checked: '2026-12-04', url: 'https://help.heygen.com/en/articles/10060327-heygen-api-pricing-explained' },
  hedra: { checked: '2026-12-04', url: 'https://www.hedra.com/docs/api-reference/v3/models/estimate.md' },
  // (No published per-model prices: Higgsfield's estimate endpoint prices each job, in dollars, before it's made.)
  higgsfield: { checked: '2026-12-08', url: 'https://docs.higgsfield.ai/docs/concepts/billing-and-retention' },
  ideogram: { checked: '2026-12-09', url: 'https://ideogram.ai/features/api-pricing' },
  recraft: { checked: '2026-12-09', url: 'https://www.recraft.ai/docs/api-reference/pricing.md' },
  sync: { checked: '2026-12-09', url: 'https://sync.so/pricing' }
};

/** A price that changes on a date: the one in force at `now`. */
const byDate = (now: number, change: string, before: number, after: number) => (now >= Date.parse(`${change}T00:00:00Z`) ? after : before);

// ---------- Voice (dollars per 1,000 characters) ----------
export const VOICE_PER_1K: Record<string, Record<string, number>> = {
  elevenlabs: { eleven_v4: 0.08, eleven_v4_turbo: 0.04, eleven_multilingual_v2: 0.08, eleven_v3: 0.08, eleven_flash_v2_5: 0.04, eleven_flash_v2: 0.04 },
  // tts-1 $15 and tts-1-hd $30 per 1M characters. gpt-4o-mini-tts is billed by tokens ($0.60 per 1M text in, $12 per 1M
  // audio out); Kea counts it as $0.02 per 1,000 characters, a deliberately high guess. All three end 2027-01-06.
  openai: { 'tts-1': 0.015, 'tts-1-hd': 0.03, 'gpt-4o-mini-tts': 0.02 }
};
/**
 * Gemini voice is billed by tokens: $9 (Flash) or $6 (Flash-Lite) per 1M audio tokens out, 25 tokens a second of
 * sound, plus $0.50 per 1M text tokens in; both double on 2027-01-01. Google gives no characters-per-second figure, so
 * Kea counts a slow 12 characters a second (83 s of sound per 1,000 characters): a deliberately high guess.
 */
export const GEMINI_VOICE_PER_1K: Record<string, [number, number]> = { 'gemini-3.8-flash-tts': [0.02, 0.04], 'gemini-3.8-flash-lite-tts': [0.0135, 0.027] };
export const GEMINI_VOICE_DOUBLES = '2027-01-01';
// ---------- Music and sound effects ----------
/** ElevenLabs, dollars per minute of output. */
export const MUSIC_PER_MIN = { elevenlabs: 0.15 };
export const SFX_PER_MIN = { elevenlabs: 0.12 };
/** Lyria on Gemini, dollars per song (lyria-3.5 a couple of minutes; the clip model always 30 s). */
export const LYRIA_PER_SONG: Record<string, number> = { 'lyria-3.5': 0.08, 'lyria-3-clip-preview': 0.04 };

// ---------- Images (dollars per picture, at about 1 megapixel) ----------
/**
 * OpenAI at 1024×1024 by quality; 1536×1024 counts 1.5×. These are gpt-image-2's figures; 2.5 and 2.6 bill the same
 * $30 per 1M image tokens but OpenAI publishes no per-picture price for them, so Kea estimates with these and counts
 * what OpenAI reports (its tokens) once the picture is made.
 */
export const OPENAI_IMAGE: Record<string, number> = { low: 0.006, medium: 0.053, high: 0.211 };
export const STABILITY_IMAGE: Record<string, number> = { ultra: 0.08, core: 0.03, 'sd3.5-large': 0.065, 'sd3.5-large-turbo': 0.04, 'sd3.5-medium': 0.035 };
/** fal.ai FLUX.1/.2, per megapixel (rounded up); FLUX.2 [pro] $0.03 for the first megapixel and $0.015 for each after it. */
export const FAL_PER_MP: Record<string, number> = { 'fal-ai/flux/schnell': 0.003, 'fal-ai/flux/dev': 0.025, 'fal-ai/flux-2': 0.012, 'fal-ai/flux-2/flash': 0.005, 'fal-ai/flux-2-pro': 0.03 };
/** fal.ai models priced per picture (at 1K; Seedream 5.5 at about 1 MP). */
export const FAL_PER_IMAGE: Record<string, number> = { 'fal-ai/flux-3-image': 0.048, 'fal-ai/flux-3.1-image': 0.03, 'bytedance/seedream/v5.5/text-to-image': 0.03 };
export const REPLICATE_IMAGE: Record<string, number> = { 'black-forest-labs/flux-schnell': 0.003, 'black-forest-labs/flux-dev': 0.025, 'black-forest-labs/flux-1.1-pro': 0.04, 'black-forest-labs/flux-3-image': 0.048 };
export const GEMINI_IMAGE: Record<string, Record<string, number>> = {
  'gemini-nano-banana-3': { '1K': 0.0336, '2K': 0.0504, '4K': 0.113 },
  'gemini-3.1-flash-image': { '1K': 0.067, '2K': 0.101, '4K': 0.151 },
  'gemini-nano-banana-2.1': { '1K': 0.0336, '2K': 0.0504, '4K': 0.113 },
  'gemini-3.1-flash-lite-image': { '1K': 0.0336 },
  'gemini-3-pro-image': { '1K': 0.134, '2K': 0.134, '4K': 0.24 }
};
/** Ideogram 4.6, per picture at 1K–2K by quality. */
export const IDEOGRAM_IMAGE: Record<string, number> = { very_low: 0.008, low: 0.03, medium: 0.06, high: 0.1 };
/** Recraft V4.1, per picture. */
export const RECRAFT_IMAGE: Record<string, number> = { recraftv4_1: 0.035, recraftv4_1_vector: 0.08, recraftv4_1_pro: 0.21, recraftv4_1_pro_vector: 0.3 };

// ---------- Video (dollars per second of output) ----------
/**
 * Runway: $0.01 a credit, rounded up to whole credits; some models have a minimum per clip. Per second by resolution
 * ("any": one rate). Veo 3.1 is counted with sound (the dearer rate). Kling 4.0 on Runway is priced at 720p and 1080p
 * only (its 4K isn't on Runway's price page, so Kea doesn't offer it there).
 */
export const RUNWAY_VIDEO: Record<string, { rates: Record<string, number>; min?: number }> = {
  'gen4.5': { rates: { any: 0.12 } },
  gen4_turbo: { rates: { any: 0.05 } },
  'veo3.1_fast': { rates: { any: 0.15 } },
  'veo3.1': { rates: { any: 0.4 } },
  seedance2_5: { rates: { '480p': 0.2, '720p': 0.3, '1080p': 0.68, '4k': 1.1 }, min: 0.8 },
  seedance2_5_flash: { rates: { '480p': 0.13, '720p': 0.2 }, min: 0.52 },
  kling_4: { rates: { '720p': 0.157, '1080p': 0.235 } },
  kling_4_flash: { rates: { '720p': 0.094 }, min: 0.29 },
  wan3: { rates: { '480p': 0.05, '720p': 0.1, '1080p': 0.2 } },
  h3_max: { rates: { '480p': 0.05, '768p': 0.08 } },
  'gemini_omni_flash_1.2': { rates: { '360p': 0.02, '720p': 0.07, '1080p': 0.1, '4k': 0.21 }, min: 0.06 }
};
/** @deprecated (Kea 0.136's flat table; kept for anything that read it.) */
export const RUNWAY_PER_S: Record<string, number> = { 'gen4.5': 0.12, gen4_turbo: 0.05, 'veo3.1_fast': 0.15, 'veo3.1': 0.4 };
export const KLING_PER_S: Record<string, Record<string, number>> = {
  'kling-2.5-turbo': { '720p': 0.042, '1080p': 0.07 },
  'kling-2.6': { '720p': 0.042, '1080p': 0.07, audio: 0.14 },
  'kling-3.0': { '720p': 0.084, '1080p': 0.112, '4k': 0.42, audio720: 0.126, audio1080: 0.168, audio4k: 0.42 },
  'kling-3.0-turbo': { '720p': 0.112, '1080p': 0.14 },
  'kling-4.0': { '720p': 0.157, '1080p': 0.235, '4k': 0.549, hdr1080p: 0.047, hdr4k: 0.078 },
  'kling-4.0-flash': { '720p': 0.094 }
};
/** Luma Ray 3.2, credits per clip by resolution and length (dollars per credit: the person's own plan). */
export const LUMA_CREDITS: Record<string, Record<string, number>> = {
  '5s': { '360p': 20, '540p': 50, '720p': 100, '1080p': 400 },
  '10s': { '360p': 60, '540p': 150, '720p': 300, '1080p': 1200 }
};
const RES_ORDER = ['360p', '480p', '540p', '720p', '768p', '1080p', '2k', '4k'];
/** A model's nearest resolution at or below the one asked for (else its lowest); the adapters pick the same way. */
export function nearestRes(have: string[], want: string): string {
  const sorted = [...have].sort((a, b) => RES_ORDER.indexOf(a) - RES_ORDER.indexOf(b));
  const w = RES_ORDER.indexOf(String(want || '720p').toLowerCase());
  return [...sorted].reverse().find((r) => RES_ORDER.indexOf(r) <= w) || sorted[0];
}

// ---------- The new kinds (Kea 0.148) ----------
/** Lip-sync, dollars per second of output (sync.so: its Hobbyist/Creator rate at 25 fps; fal: $5 a minute). */
export const LIPSYNC_PER_S: Record<string, Record<string, number>> = {
  sync: { 'sync-3': 0.13325, 'lipsync-2-pro': 0.08325, 'lipsync-2': 0.05, 'react-1': 0.16675 },
  fal: { 'fal-ai/sync-lipsync/v2/pro': 5 / 60 }
};
/** ElevenLabs Scribe, dollars per hour of sound in. */
export const SCRIBE_PER_HOUR: Record<string, number> = { scribe_v3: 0.2 };
/** Background removal, per picture. */
export const CUTOUT_IMAGE: Record<string, number> = { fal: 0.018, recraft: 0.01 };
/** Upscaling and smoother motion: see priceJob (they're priced by length, frames or pixels). Kea assumes 30 fps. */
export const ASSUMED_FPS = 30;

const r2 = (n: number) => Math.round(n * 10000) / 10000;

/** What one job would cost: dollars, or null when Kea can't know (with why, in plain words). */
export interface JobPrice {
  dollars: number | null;
  /** How it was worked out ("1,200 characters × $0.08 per 1,000"). */
  how: string;
  /** Priced by the provider when it runs (Hedra). */
  live?: boolean;
}

/** Credits for Runway: rounded up to a whole credit ($0.01), at least the model's minimum. */
const runwayDollars = (d: number, min = 0) => Math.max(min, Math.ceil(r2(d) * 100 - 1e-6) / 100);

export function priceJob(kind: string, provider: string, p: Record<string, any>, now = Date.now()): JobPrice {
  const n = (v: any, d = 0) => (Number.isFinite(Number(v)) && v !== '' && v !== null ? Number(v) : d);
  // A model on this PC (Kea 0.137) costs nothing to run.
  if (provider === 'local') return { dollars: 0, how: 'made on this PC, free' };
  // Your own service (Kea 0.152): at the price the person gave it.
  if (provider === 'custom') return customJobPrice(p);
  // Higgsfield (Kea 0.143) prices every job itself, like Hedra.
  if (provider === 'higgsfield') return { dollars: null, how: 'Higgsfield prices each job when it runs; Kea asks it first and stops if it’s over the limit.', live: true };
  if (kind === 'voice') {
    const chars = String(p.text || '').length || (Array.isArray(p.dialogue) ? p.dialogue.reduce((a: number, l: any) => a + String(l?.text || '').length, 0) : 0) || n(p.chars);
    if (provider === 'gemini') {
      const model = p.model || 'gemini-3.8-flash-tts';
      const card = GEMINI_VOICE_PER_1K[model];
      if (!card) return { dollars: null, how: `Kea has no price for ${model}.` };
      const rate = byDate(now, GEMINI_VOICE_DOUBLES, card[0], card[1]);
      return { dollars: r2((chars / 1000) * rate), how: `${chars.toLocaleString('en-US')} characters × about $${rate} per 1,000 (a high guess: Google bills by tokens)` };
    }
    const model = p.model || (provider === 'openai' ? 'gpt-4o-mini-tts' : 'eleven_multilingual_v2');
    const rate = VOICE_PER_1K[provider]?.[model];
    if (rate === undefined) return { dollars: null, how: `Kea has no price for ${model}.` };
    return { dollars: r2((chars / 1000) * rate), how: `${chars.toLocaleString('en-US')} characters × $${rate} per 1,000` };
  }
  if (kind === 'music' && provider === 'gemini') {
    const v = LYRIA_PER_SONG[p.model || 'lyria-3.5'];
    return v === undefined ? { dollars: null, how: 'No price card for that model.' } : { dollars: v, how: `$${v} a song` };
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
      return { dollars: r2(q * big), how: `about $${q} a picture (${p.quality || 'medium'} quality${big > 1 ? ', ×1.5 for the wider size' : ''}); what OpenAI reports is counted after` };
    }
    if (provider === 'stability') {
      const v = STABILITY_IMAGE[p.model || 'core'];
      return v === undefined ? { dollars: null, how: 'No price card.' } : { dollars: v, how: `$${v} a picture` };
    }
    if (provider === 'fal') {
      const model = p.model || 'fal-ai/flux-3-image';
      const each = FAL_PER_IMAGE[model];
      if (each !== undefined) return { dollars: each, how: `$${each} a picture` };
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
    if (provider === 'ideogram') {
      const v = IDEOGRAM_IMAGE[p.quality || 'medium'];
      return v === undefined ? { dollars: null, how: 'No price card for that quality.' } : { dollars: v, how: `$${v} a picture (${p.quality || 'medium'} quality)` };
    }
    if (provider === 'recraft') {
      const v = RECRAFT_IMAGE[p.model || 'recraftv4_1'];
      return v === undefined ? { dollars: null, how: 'No price card for that model.' } : { dollars: v, how: `$${v} a picture` };
    }
  }
  if (kind === 'video') {
    const secs = Math.max(1, n(p.seconds, 5));
    if (provider === 'runway') {
      const card = RUNWAY_VIDEO[p.model || 'gen4.5'];
      if (!card) return { dollars: null, how: 'No price card for that model.' };
      const res = card.rates.any !== undefined ? 'any' : nearestRes(Object.keys(card.rates), p.resolution || '720p');
      const rate = card.rates[res];
      const d = runwayDollars(secs * rate, card.min);
      return { dollars: d, how: `${secs} s × $${rate} a second${res === 'any' ? '' : ` (${res})`}${card.min && d === card.min ? `, the $${card.min} minimum` : ''}` };
    }
    if (provider === 'kling') {
      const model = p.model || 'kling-2.6';
      const card = KLING_PER_S[model];
      if (!card) return { dollars: null, how: 'No price card for that model.' };
      const res = model === 'kling-4.0-flash' ? '720p' : p.resolution === '4k' && card['4k'] ? '4k' : p.resolution === '1080p' || p.resolution === '4k' ? '1080p' : '720p';
      const hdr = model === 'kling-4.0' && p.hdr && res !== '720p' ? card[`hdr${res}`] || 0 : 0;
      const hasAudio = model === 'kling-2.6' || model === 'kling-3.0';
      const base = hasAudio && p.audio ? card.audio ?? card[`audio${res.replace('p', '')}`] ?? card[`audio${res}`] ?? card[res] : card[res];
      const rate = r2(base + hdr);
      return { dollars: r2(secs * rate), how: `${secs} s × $${rate} a second (${res}${hasAudio && p.audio ? ', with sound' : ''}${hdr ? ', HDR' : ''})` };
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
  // ---------- Kea 0.148's kinds ----------
  const secs = Math.max(1, n(p.seconds, 10));
  if (kind === 'lipsync') {
    const model = provider === 'fal' ? 'fal-ai/sync-lipsync/v2/pro' : p.model || 'sync-3';
    const rate = LIPSYNC_PER_S[provider]?.[model];
    if (rate === undefined) return { dollars: null, how: 'No price card for that model.' };
    return { dollars: r2(secs * rate), how: `${secs} s × $${r2(rate)} a second` };
  }
  if (kind === 'transcribe' && provider === 'elevenlabs') {
    const rate = SCRIBE_PER_HOUR[p.model || 'scribe_v3'] ?? SCRIBE_PER_HOUR.scribe_v3;
    return { dollars: r2((secs / 3600) * rate), how: `${secs} s × $${rate} an hour` };
  }
  if (kind === 'clone' && provider === 'elevenlabs') return { dollars: 0, how: 'included in your ElevenLabs plan (Starter or higher)' };
  if (kind === 'cutout') {
    const v = CUTOUT_IMAGE[provider];
    return v === undefined ? { dollars: null, how: 'No price card.' } : { dollars: v, how: `$${v} a picture` };
  }
  if (kind === 'foley' && provider === 'fal') {
    if ((p.model || 'fal-ai/mmaudio-v2') === 'fal-ai/mmaudio-v2') {
      const s = Math.min(30, secs);
      return { dollars: r2(s * 0.001), how: `${s} s × $0.001 a second` };
    }
    const rate = byDate(now, '2026-12-14', 0.01, 0.015);
    return { dollars: r2(secs * rate), how: `${secs} s × $${rate} a second (one sample)` };
  }
  if (kind === 'upscale') {
    if (provider === 'runway') {
      // Magnific: per output frame, by resolution.
      const per = { '720p': 0.007, '1k': 0.007, '2k': 0.009, '4k': 0.012 }[String(p.target || '2k')] ?? 0.009;
      return { dollars: runwayDollars(per * ASSUMED_FPS * secs, 0.01), how: `${secs} s × ${ASSUMED_FPS} frames × $${per} a frame` };
    }
    if (provider === 'fal') {
      const model = p.model || (p.media === 'video' ? 'topaz/upscale/video/generative' : 'fal-ai/topaz/upscale/image');
      const big = Number(p.factor) === 4;
      if (model === 'topaz/upscale/video/generative') return { dollars: r2(secs * 0.26), how: `${secs} s × $0.26 a second (Topaz’s 4K rate, the most it can be, at up to 30 fps)` };
      if (model === 'fal-ai/seedvr/upscale/video') {
        const mp = p.target === '2160p' ? 3840 * 2160 : 1920 * 1080;
        const d = (mp / 1e6) * ASSUMED_FPS * secs * 0.001;
        return { dollars: r2(d), how: `${secs} s × ${ASSUMED_FPS} frames × ${(mp / 1e6).toFixed(1)} MP × $0.001` };
      }
      if (model === 'fal-ai/topaz/upscale/image') return { dollars: big ? 0.32 : 0.08, how: big ? '$0.32 a picture (up to 96 MP out)' : '$0.08 a picture (up to 24 MP out)' };
      if (model === 'fal-ai/seedvr/upscale/image') return { dollars: big ? 0.064 : 0.016, how: `about ${big ? 64 : 16} MP out × $0.001` };
      return { dollars: null, how: `Kea has no price for ${model}.` };
    }
  }
  if (kind === 'interpolate') {
    if (provider === 'runway') return { dollars: runwayDollars(Math.ceil(secs / 2) * 0.01, 0.01), how: `${secs} s × $0.01 per 2 seconds` };
    // Topaz Apollo/Chronos: $0.30 (1080p) or $0.60 (4K) per 10 s, 30→60 fps; Aion $0.50 / $1.70. Kea counts the 4K rate.
    if (provider === 'fal') {
      const rate = p.tpModel === 'Aion' ? 0.17 : 0.06;
      return { dollars: r2(secs * rate), how: `${secs} s × $${rate} a second (Topaz’s 4K rate)` };
    }
  }
  if (kind === 'vedit' && provider === 'runway') {
    const model = p.model || 'aleph2';
    const res = nearestRes(['720p', '1080p'], p.resolution || '720p');
    if (model === 'aleph2') return { dollars: runwayDollars(secs * 0.28, 0.56), how: `${secs} s × $0.28 a second` };
    // Output about as long as the video in: Kling 4.0 bills output + max(input, output); Seedance output + input.
    if (model === 'kling_4') {
      const rate = res === '1080p' ? 0.141 : 0.094;
      return { dollars: runwayDollars(secs * rate * 2), how: `${secs} s out + ${secs} s in × $${rate} a second` };
    }
    if (model === 'seedance2_5') {
      const [o, i] = res === '1080p' ? [0.68, 0.34] : [0.3, 0.15];
      return { dollars: runwayDollars(secs * (o + i), 0.8), how: `${secs} s × ($${o} out + $${i} in) a second` };
    }
    return { dollars: null, how: 'No price card for that model.' };
  }
  if (kind === 'perform' && provider === 'runway') return { dollars: runwayDollars(secs * 0.05), how: `${secs} s × $0.05 a second` };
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
