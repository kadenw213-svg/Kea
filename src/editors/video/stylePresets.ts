// Style presets (Kea 0.150): one choice that sets the whole edit (research/video-quality-2026-12-10.md §5): shot
// lengths, the transition policy, punch-ins and pushes, the caption look, the hook and end card, the grade, music and
// SFX, finishing effects and loudness. Pure data and pure planning functions, shared by the video editor (edit_plan
// `style`, restyle.ts), the director's cut (directorCore cutPlan) and Assemble video, so the tests load them directly.
// Every number is a [J] starting point from the report: tune with blind tests on the ads bench.
import type { AdjustFx, Colour, TransitionType, KaraokeMode } from './model';
import { COLOUR_PRESETS } from './model';

export type StyleId = 'free' | 'punchy_ad' | 'ugc' | 'cinematic' | 'product_demo' | 'podcast' | 'explainer' | 'music_video';
export type CaptionLook = 'clean' | 'karaoke' | 'pop' | 'highlight' | 'reveal' | 'boxed' | 'subtitle' | 'none';
/** The text treatment (Kea 0.151): typeface, case, weight and how it stands off the footage (guardrails.ts design system). */
export interface TextTreatment {
  font?: string;
  case?: 'sentence' | 'upper' | 'lower';
  treatment?: 'shadow' | 'pill' | 'outline' | 'plate';
  weight?: number;
  accent?: string;
}
export type CutsOn = 'beat' | 'halfbeat' | 'downbeat' | 'speech' | 'section';

export interface StylePreset {
  id: StyleId;
  label: string;
  hint: string;
  aspect: '9:16' | '16:9' | '1:1' | '4:5';
  /** Ad / story structure for the storyboard (research §1.3). */
  structure: string;
  /** Shot lengths, seconds. */
  shot: { min: number; median: number; max: number };
  /** The first cut comes by this time. */
  firstCutBy: number;
  /** The longest stretch with no visual change (a cut, punch-in, super…). */
  maxStatic: number;
  wordsPerSecond: [number, number];
  transitions: {
    /** The one stylised family allowed besides cuts (empty: cuts only). */
    allowed: TransitionType[];
    duration: number;
    /** At most this many stylised transitions per 30 s. */
    per30: number;
    /** At least this many seconds between two stylised transitions. */
    spacing: number;
    /** A whoosh SFX on each stylised transition. */
    whoosh: boolean;
    /** Close with a dip to black (brand film); ads end on the card instead. */
    endDip?: number;
    /** Direction for slide / cover (kept the same through the video). */
    dir?: 'left' | 'right' | 'up' | 'down';
  };
  /** Punch-ins on talking shots: scale range (%) and seconds between them. null: none. */
  punchIn: { scale: [number, number]; every: [number, number]; hold: number } | null;
  /** Slow push on static clips (100 → push %), Ken Burns on stills (100 → kenBurns %). 0: none. */
  push: number;
  kenBurns: number;
  /** A short shake on the reveal / CTA (adjustment layer). */
  shake: { amount: number; seconds: number; max: number } | null;
  /** The finishing adjustment layer over the whole cut. */
  finish: AdjustFx;
  /** Light leaks: at most one per this many seconds (0: none). */
  leakEvery: number;
  captions: { look: CaptionLook; words: number; maxWords: number; y: number; upper: boolean; size: number; accent: string; outline: number };
  hook: { seconds: number; preset: 'callout' | 'title' | 'subtitle'; anim: 'pop' | 'slideUp' | 'fade' | 'typewriter' } | null;
  supers: { max: number; anim: 'pop' | 'slideUp' | 'fade' | 'typewriter' };
  endCard: { seconds: number; background: string; dipIn: boolean };
  look: { id: string; amount: number };
  /** Added on top of the look. */
  contrast: number;
  saturation: number;
  music: { energy: string; bpm: [number, number]; bedDb: number; duckDb: number; cutsOn: CutsOn };
  /** SFX levels (dB); null: no SFX. */
  sfx: { whoosh: number; pop: number; hit: number } | null;
  loudness: number;
  /** Fade to black at the end (0: none; ads end on the card). */
  fadeOut: number;
  /** Typeface, case and treatment for supers, captions and the end card (default: Inter, sentence case, soft shadow). */
  text?: TextTreatment;
}

const p = (x: StylePreset) => x;
/**
 * No preset (Kea 0.151, the default): the format is free. The AI decides structure, pace, look and graphics from the
 * brief and any guidelines from earlier steps (they arrive as overrides of this base); presets are optional starting
 * points. This base is deliberately neutral and keeps only the professional floor: hard cuts unless a transition is
 * asked for, gentle motion, clean sentence-case captions with a soft shadow, supers only where the storyboard put them,
 * no grade, no effects, music in and out over musical lengths (guardrails.ts), no fade to black.
 */
export const FREE_STYLE: StylePreset = {
  id: 'free',
  label: 'Free (the AI decides from the brief and guidelines)',
  hint: 'No fixed format: pace, structure, look and text come from the brief and any guidelines; the quality floor always applies.',
  aspect: '9:16',
  structure: 'Whatever structure fits the brief and the guidelines best.',
  shot: { min: 1, median: 2.6, max: 6 },
  firstCutBy: 2.5,
  maxStatic: 5,
  wordsPerSecond: [2.3, 2.7],
  transitions: { allowed: [], duration: 0.5, per30: 2, spacing: 6, whoosh: false },
  punchIn: null,
  push: 104,
  kenBurns: 106,
  shake: null,
  finish: {},
  leakEvery: 0,
  captions: { look: 'clean', words: 5, maxWords: 6, y: 0.1, upper: false, size: 58, accent: '#FFC94D', outline: 0 },
  hook: null,
  supers: { max: 3, anim: 'slideUp' },
  endCard: { seconds: 2.5, background: '#111111', dipIn: true },
  look: { id: 'none', amount: 0 },
  contrast: 0,
  saturation: 0,
  music: { energy: 'whatever fits the brief', bpm: [0, 0], bedDb: -18, duckDb: 12, cutsOn: 'speech' },
  sfx: null,
  loudness: -14,
  fadeOut: 0,
  text: { font: 'Inter', case: 'sentence', treatment: 'shadow' }
};
export const STYLE_PRESETS: StylePreset[] = [
  p({
    id: 'punchy_ad', label: 'Punchy social ad', hint: 'Fast cuts on the beat, bold karaoke captions, a hook super, whip and zoom moments with whooshes, an end card with the offer.',
    aspect: '9:16', structure: 'Problem → solution (or a demo): hook 10%, problem 25%, the product as the answer 35%, proof 15%, call to action 15%.',
    shot: { min: 0.8, median: 1.8, max: 3 }, firstCutBy: 1.2, maxStatic: 3, wordsPerSecond: [2.8, 3.2],
    transitions: { allowed: ['whip', 'zoom'], duration: 0.25, per30: 3, spacing: 8, whoosh: true },
    punchIn: { scale: [112, 118], every: [2, 3], hold: 1.2 }, push: 108, kenBurns: 108,
    shake: { amount: 45, seconds: 0.2, max: 2 }, finish: {}, leakEvery: 0,
    captions: { look: 'karaoke', words: 3, maxWords: 3, y: 0.1, upper: true, size: 72, accent: '#FFD400', outline: 7 },
    hook: { seconds: 2, preset: 'callout', anim: 'pop' }, supers: { max: 3, anim: 'pop' }, endCard: { seconds: 2.5, background: '#000000', dipIn: false },
    look: { id: 'punch', amount: 0.7 }, contrast: 10, saturation: 10,
    music: { energy: 'high-energy, driving, instrumental', bpm: [110, 128], bedDb: -16, duckDb: 12, cutsOn: 'halfbeat' },
    sfx: { whoosh: -14, pop: -18, hit: -10 }, loudness: -14, fadeOut: 0
  }),
  p({
    id: 'ugc', label: 'UGC testimonial', hint: 'A real person talking: jump cuts, punch-ins every few seconds, karaoke captions, a native phone look.',
    aspect: '9:16', structure: 'UGC testimonial: hook (the result or an opinion) 10%, "I was…" 20%, discovery 15%, demo and reaction 35%, call to action 20%.',
    shot: { min: 1, median: 2.5, max: 6 }, firstCutBy: 2, maxStatic: 4, wordsPerSecond: [2.6, 3],
    transitions: { allowed: [], duration: 0, per30: 0, spacing: 99, whoosh: false },
    punchIn: { scale: [110, 115], every: [3, 4], hold: 1.6 }, push: 0, kenBurns: 106,
    shake: null, finish: {}, leakEvery: 0,
    captions: { look: 'karaoke', words: 3, maxWords: 4, y: 0.1, upper: false, size: 64, accent: '#FFD400', outline: 6 },
    hook: { seconds: 2.5, preset: 'callout', anim: 'pop' }, supers: { max: 2, anim: 'pop' }, endCard: { seconds: 2, background: '#000000', dipIn: false },
    look: { id: 'warm', amount: 0.4 }, contrast: 0, saturation: 5,
    music: { energy: 'light, upbeat, low in the mix, instrumental', bpm: [90, 110], bedDb: -20, duckDb: 14, cutsOn: 'speech' },
    sfx: { whoosh: -16, pop: -18, hit: -14 }, loudness: -14, fadeOut: 0
  }),
  p({
    id: 'cinematic', label: 'Cinematic', hint: 'Longer shots, slow pushes, dissolves, a filmic grade with fine grain and letterbox-free framing, a logo card at the end.',
    aspect: '16:9', structure: 'Brand film: an image hook 10%, an emotional arc 70%, the brand reveal and line 20%.',
    shot: { min: 2, median: 3.5, max: 7 }, firstCutBy: 3, maxStatic: 7, wordsPerSecond: [2, 2.4],
    transitions: { allowed: ['dissolve'], duration: 0.8, per30: 2, spacing: 6, whoosh: false, endDip: 0.8 },
    punchIn: null, push: 105, kenBurns: 105,
    shake: null, finish: { grain: 18, grainSize: 1.6, vignette: 18, glow: 10 }, leakEvery: 0,
    captions: { look: 'subtitle', words: 8, maxWords: 10, y: 0.3, upper: false, size: 44, accent: '#FFFFFF', outline: 0 },
    hook: null, supers: { max: 1, anim: 'fade' }, endCard: { seconds: 3, background: '#000000', dipIn: true },
    look: { id: 'film', amount: 0.7 }, contrast: 5, saturation: -5,
    music: { energy: 'emotive build, piano or strings to full', bpm: [70, 100], bedDb: -14, duckDb: 10, cutsOn: 'downbeat' },
    sfx: { whoosh: -18, pop: -20, hit: -12 }, loudness: -16, fadeOut: 0.8
  }),
  p({
    id: 'product_demo', label: 'Clean product demo', hint: 'Clear feature beats with labels, slides in one direction, gentle pushes on the product, a crisp true-colour look.',
    aspect: '1:1', structure: 'Demo: the outcome 10%, three feature beats 60%, proof or price 15%, call to action 15%.',
    shot: { min: 1.5, median: 2.5, max: 4 }, firstCutBy: 1.5, maxStatic: 4, wordsPerSecond: [2.4, 2.7],
    transitions: { allowed: ['slide'], duration: 0.3, per30: 4, spacing: 4, whoosh: true, dir: 'left' },
    punchIn: { scale: [110, 110], every: [3, 4], hold: 1.2 }, push: 106, kenBurns: 106,
    shake: null, finish: { sharpen: 15 }, leakEvery: 0,
    captions: { look: 'boxed', words: 5, maxWords: 5, y: 0.1, upper: false, size: 56, accent: '#FFFFFF', outline: 0 },
    hook: { seconds: 2, preset: 'title', anim: 'slideUp' }, supers: { max: 4, anim: 'slideUp' }, endCard: { seconds: 2.5, background: '#101114', dipIn: false },
    look: { id: 'vivid', amount: 0.4 }, contrast: 5, saturation: 3,
    music: { energy: 'modern minimal, positive, instrumental', bpm: [100, 120], bedDb: -18, duckDb: 12, cutsOn: 'beat' },
    sfx: { whoosh: -16, pop: -18, hit: -14 }, loudness: -14, fadeOut: 0
  }),
  p({
    id: 'podcast', label: 'Podcast clip', hint: 'The speaker is the content: cuts only, punch-ins on emphasis every few seconds, big two-colour karaoke captions.',
    aspect: '9:16', structure: 'The hook moment, then context, then the payoff.',
    shot: { min: 2, median: 4, max: 8 }, firstCutBy: 2, maxStatic: 4, wordsPerSecond: [2.3, 3],
    transitions: { allowed: [], duration: 0, per30: 0, spacing: 99, whoosh: false },
    punchIn: { scale: [108, 115], every: [2, 4], hold: 1.6 }, push: 0, kenBurns: 104,
    shake: null, finish: {}, leakEvery: 0,
    captions: { look: 'karaoke', words: 3, maxWords: 4, y: 0.08, upper: false, size: 70, accent: '#7CE0FF', outline: 7 },
    hook: { seconds: 3, preset: 'title', anim: 'pop' }, supers: { max: 1, anim: 'slideUp' }, endCard: { seconds: 1.5, background: '#000000', dipIn: false },
    look: { id: 'none', amount: 0 }, contrast: 0, saturation: 0,
    music: { energy: 'none, or a short sting', bpm: [90, 110], bedDb: -24, duckDb: 14, cutsOn: 'speech' },
    sfx: null, loudness: -14, fadeOut: 0
  }),
  p({
    id: 'explainer', label: 'Explainer', hint: 'A question, three points, a recap: numbered point labels, slides between points, boxed captions, an unobtrusive bed.',
    aspect: '16:9', structure: 'Explainer: the question 10%, three points 70% (numbered on screen), a recap 10%, call to action 10%.',
    shot: { min: 1.5, median: 2.8, max: 5 }, firstCutBy: 2, maxStatic: 5, wordsPerSecond: [2.4, 2.6],
    transitions: { allowed: ['slide'], duration: 0.3, per30: 3, spacing: 5, whoosh: false, dir: 'left' },
    punchIn: { scale: [110, 110], every: [3, 5], hold: 1.4 }, push: 104, kenBurns: 104,
    shake: null, finish: {}, leakEvery: 0,
    captions: { look: 'boxed', words: 5, maxWords: 6, y: 0.12, upper: false, size: 54, accent: '#FFFFFF', outline: 0 },
    hook: { seconds: 2.5, preset: 'title', anim: 'slideUp' }, supers: { max: 4, anim: 'slideUp' }, endCard: { seconds: 2, background: '#101114', dipIn: false },
    look: { id: 'cool', amount: 0.4 }, contrast: 5, saturation: 0,
    music: { energy: 'light corporate, unobtrusive, instrumental', bpm: [95, 115], bedDb: -20, duckDb: 14, cutsOn: 'section' },
    sfx: { whoosh: -18, pop: -18, hit: -16 }, loudness: -14, fadeOut: 0
  }),
  p({
    id: 'music_video', label: 'Music video', hint: 'Cuts on the beat, blurs and dissolves on section changes, whips on drops, grain, glow and the odd light leak.',
    aspect: '9:16', structure: 'Follow the song’s sections: intro, verse, chorus (the strongest shots), bridge, final chorus.',
    shot: { min: 1, median: 2, max: 4 }, firstCutBy: 1.5, maxStatic: 4, wordsPerSecond: [2, 3],
    transitions: { allowed: ['blur', 'dissolve', 'whip'], duration: 0.4, per30: 6, spacing: 4, whoosh: false },
    punchIn: { scale: [115, 125], every: [4, 6], hold: 0.8 }, push: 108, kenBurns: 110,
    shake: { amount: 60, seconds: 0.25, max: 3 }, finish: { grain: 22, grainSize: 1.8, glow: 15, vignette: 12 }, leakEvery: 10,
    captions: { look: 'reveal', words: 6, maxWords: 8, y: 0.1, upper: false, size: 64, accent: '#FFFFFF', outline: 6 },
    hook: { seconds: 3, preset: 'title', anim: 'fade' }, supers: { max: 0, anim: 'fade' }, endCard: { seconds: 2, background: '#000000', dipIn: false },
    look: { id: 'film', amount: 0.8 }, contrast: 8, saturation: 5,
    music: { energy: 'the song', bpm: [90, 128], bedDb: -10, duckDb: 0, cutsOn: 'beat' },
    sfx: null, loudness: -14, fadeOut: 0
  })
];
export const STYLE_IDS = STYLE_PRESETS.map((x) => x.id);
/** A preset by id ('free' is the no-preset base). */
export const styleById = (id: string | undefined): StylePreset | undefined => (id === 'free' ? FREE_STYLE : STYLE_PRESETS.find((x) => x.id === id));
/** Whether a style choice means "no preset": empty, auto, free (the default since Kea 0.151). */
export const isFreeStyle = (id: string | undefined | null) => !id || id === 'auto' || id === 'free';

/** Overrides from a step's Advanced panel: any preset value, flat or nested. */
export type StyleOverrides = Partial<Omit<StylePreset, 'id' | 'label' | 'hint'>> & Record<string, any>;
export function withOverrides(base: StylePreset, o: StyleOverrides = {}): StylePreset {
  const out: any = structuredClone(base);
  for (const [k, v] of Object.entries(o || {})) {
    // (null switches a part off: punchIn: null, sfx: null.)
    if (v === undefined || v === '') continue;
    if (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])) out[k] = { ...out[k], ...v };
    else if (k in out || k === 'text') out[k] = v;
  }
  return out;
}

/**
 * The preset for a brief by default: the format first (ad, short film, podcast, music video, product), then words in
 * the brief and the style, then the shape (tall → social, wide → cinematic). Pure.
 */
export function pickStyle(o: { format?: string; brief?: string; style?: string; aspect?: string }): Exclude<StyleId, 'free'> {
  const t = `${o.brief || ''} ${o.style || ''}`.toLowerCase();
  const has = (re: RegExp) => re.test(t);
  if (o.format === 'music' || has(/\bmusic video\b|\blyric video\b/)) return 'music_video';
  if (o.format === 'podcast' || has(/\bpodcast\b|\binterview clip\b/)) return 'podcast';
  if (has(/\btestimonial\b|\bugc\b|\breview(s|ed)?\b|\bcustomer story\b|\bunboxing\b/)) return 'ugc';
  if (has(/\bexplain(er|s)?\b|\bhow (to|it works)\b|\btutorial\b|\bwalkthrough\b|\blesson\b/)) return 'explainer';
  if (o.format === 'product' || has(/\bdemo\b|\bfeatures?\b|\bproduct (tour|video)\b|\bsaas\b|\bapp (demo|tour)\b/)) return 'product_demo';
  if (o.format === 'short' || has(/\bcinematic\b|\bbrand film\b|\bshort film\b|\bdocumentary\b|\bstory of\b/)) return 'cinematic';
  if (o.format === 'ad') return 'punchy_ad';
  if (o.aspect && /^(16:9)$/.test(o.aspect)) return 'cinematic';
  return 'punchy_ad';
}

/** A colour look at a share of its strength, plus the preset's contrast and saturation. Pure. */
export function lookColour(preset: StylePreset): Partial<Colour> {
  const base = COLOUR_PRESETS.find((x) => x.id === preset.look.id)?.c || {};
  const out: Partial<Colour> = {};
  for (const [k, v] of Object.entries(base) as [keyof Colour, number][]) out[k] = Math.round(v * preset.look.amount * 100) / 100;
  if (preset.contrast) out.contrast = Math.round(((out.contrast || 0) + preset.contrast) * 100) / 100;
  if (preset.saturation) out.saturation = Math.round(((out.saturation || 0) + preset.saturation) * 100) / 100;
  return out;
}

/* ---------- The transition policy ---------- */

export interface CutPoint {
  /** Timeline time of the cut. */
  t: number;
  /** Lengths of the shots either side. */
  before: number;
  after: number;
  /** A transition someone asked for here (the storyboard's), mapped onto the policy. */
  asked?: string;
  /** The video's last cut (into the end card). */
  last?: boolean;
}
export interface TrChoice {
  type: TransitionType;
  duration: number;
  dir?: 'left' | 'right' | 'up' | 'down';
}

/** Small deterministic random numbers (the same edit every time for the same seed). */
export function rng(seed: number) {
  let s = (Math.abs(Math.floor(seed)) % 2147483646) + 1;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/**
 * Which cuts get a stylised transition, and which one (research §2.1): hard cuts by default; only the preset's one
 * family; never in the first 1.5 s; at most per30 per 30 s of runtime and at least `spacing` s apart; never the same
 * type twice in a row (when the family has more than one); at most 25% of the shorter neighbouring shot. A transition
 * the storyboard asked for is honoured when it fits the policy (wipe and iris become cuts); otherwise the busiest
 * stretches (the longest shots) get them first. Returns one entry per cut: a transition, or null for a hard cut. Pure.
 */
export function transitionPlan(cuts: CutPoint[], preset: StylePreset, total: number, seed = 1): (TrChoice | null)[] {
  const tp = preset.transitions;
  const out: (TrChoice | null)[] = cuts.map(() => null);
  if (!tp.allowed.length || !cuts.length) return out;
  const budget = Math.max(0, Math.round((tp.per30 * Math.max(total, 1)) / 30));
  if (!budget) return out;
  const r = rng(seed);
  // Candidates: asked-for transitions in the family first, then the cuts between the longest shots.
  const ok = (c: CutPoint) => c.t >= 1.5 && !c.last && Math.min(c.before, c.after) * 0.25 >= Math.min(0.15, tp.duration);
  const mapped = (a?: string): TransitionType | null => {
    if (!a || a === 'cut' || a === 'wipe' || a === 'iris') return null;
    if (tp.allowed.includes(a as TransitionType)) return a as TransitionType;
    // Another stylised pick: the family's own instead (one family per video).
    return tp.allowed[0];
  };
  const order = cuts
    .map((c, i) => ({ c, i, w: (mapped(c.asked) ? 10 : 0) + Math.min(c.before, c.after) + r() * 0.5 }))
    .filter((x) => ok(x.c))
    .sort((a, b) => b.w - a.w);
  const chosen: number[] = [];
  for (const x of order) {
    if (chosen.length >= budget) break;
    if (chosen.some((j) => Math.abs(cuts[j].t - x.c.t) < tp.spacing)) continue;
    chosen.push(x.i);
  }
  chosen.sort((a, b) => a - b);
  let last: TransitionType | null = null;
  for (const i of chosen) {
    const c = cuts[i];
    let type = mapped(c.asked) || tp.allowed[Math.floor(r() * tp.allowed.length)];
    if (type === last && tp.allowed.length > 1) type = tp.allowed[(tp.allowed.indexOf(type) + 1) % tp.allowed.length];
    last = type;
    const duration = Math.round(Math.min(tp.duration, Math.min(c.before, c.after) * 0.25) * 1000) / 1000;
    out[i] = { type, duration, ...(tp.dir && (type === 'slide' || type === 'cover' || type === 'whip') ? { dir: tp.dir } : {}) };
  }
  return out;
}

/** Stylised transitions in each one-second window: the most (flash, dip to white and light leaks count). Pure. */
export function flashesPerSecond(events: { t: number; type: string }[]): number {
  const fl = events.filter((e) => e.type === 'flash' || e.type === 'dipWhite' || e.type === 'leak').map((e) => e.t).sort((a, b) => a - b);
  let most = 0;
  for (let i = 0; i < fl.length; i++) {
    let n = 0;
    for (let j = i; j < fl.length && fl[j] < fl[i] + 1; j++) n++;
    most = Math.max(most, n);
  }
  return most;
}

/* ---------- Punch-ins and pushes ---------- */

/**
 * Cut-style punch-ins through a talking shot (research §2.3): every `every` s (alternating within the range), held
 * `hold` s, never two in a row at the same scale, none in the shot's first 0.6 s or last 0.5 s. `emphasis`: times
 * (seconds from the shot start) of stressed words; a punch-in goes on the nearest one when it's close. Pure.
 */
export function punchPlan(len: number, preset: StylePreset, emphasis: number[] = [], seed = 1): { at: number; duration: number; scale: number; style: 'cut' }[] {
  const pi = preset.punchIn;
  if (!pi || len < 2) return [];
  const r = rng(seed);
  const out: { at: number; duration: number; scale: number; style: 'cut' }[] = [];
  let t = 0.6 + r() * 0.4;
  let k = 0;
  while (t < len - 0.5 - 0.3) {
    const near = emphasis.filter((e) => Math.abs(e - t) < 0.8 && e > 0.6 && e < len - 0.8).sort((a, b) => Math.abs(a - t) - Math.abs(b - t))[0];
    const at = Math.round((near ?? t) * 100) / 100;
    const hold = Math.min(pi.hold, len - 0.5 - at);
    if (hold < 0.4) break;
    const lo = pi.scale[0];
    const hi = pi.scale[1];
    const scale = Math.round(k % 2 === 0 ? hi : lo + (hi - lo) * 0.5);
    if (!out.length || out[out.length - 1].scale !== scale || lo === hi) out.push({ at, duration: Math.round(hold * 100) / 100, scale, style: 'cut' });
    k++;
    t = at + hold + pi.every[0] + r() * (pi.every[1] - pi.every[0]);
  }
  return out;
}

/* ---------- Beats ---------- */

/**
 * Move cut times onto beats (research §1.9): each to the nearest grid time (every beat, every other beat for
 * 'downbeat' bars of 4 beats, or the beats plus the half-beats) within `tol` seconds, keeping the order and a
 * minimum shot length. Times with no grid time near stay where they are. Pure.
 */
export function snapToBeats(times: number[], beats: number[], o: { tol?: number; minShot?: number; cutsOn?: CutsOn } = {}): number[] {
  if (!beats.length) return [...times];
  const tol = o.tol ?? 0.25;
  const min = o.minShot ?? 0.5;
  let grid = [...beats].sort((a, b) => a - b);
  if (o.cutsOn === 'downbeat') grid = grid.filter((_, i) => i % 4 === 0);
  if (o.cutsOn === 'halfbeat') grid = grid.flatMap((b, i) => (i + 1 < grid.length ? [b, (b + grid[i + 1]) / 2] : [b]));
  const out: number[] = [];
  let prev = -Infinity;
  for (const t of times) {
    let best = t;
    let d = tol + 1e-9;
    for (const g of grid) {
      const e = Math.abs(g - t);
      if (e < d && g - prev >= min) {
        d = e;
        best = g;
      }
    }
    const v = Math.max(best, prev + min);
    out.push(Math.round(v * 1000) / 1000);
    prev = v;
  }
  return out;
}

/* ---------- Captions ---------- */

export interface CaptionStyleOut {
  style: Record<string, any>;
  /** Offset of the caption's centre from the frame centre (project px). */
  y: number;
  karaoke: { mode: KaraokeMode; pop: boolean; color: string } | null;
  maxWords: number;
  upper: boolean;
}

/** The caption text style for a look on a W×H frame (sizes scale with the frame's width, as the report gives them). */
export function captionStyle(look: CaptionLook, W: number, H: number, o: { accent?: string; size?: number; y?: number; outline?: number; maxWords?: number; upper?: boolean; text?: TextTreatment } = {}): CaptionStyleOut {
  const k = Math.min(W, H) / 1080;
  const size = Math.round((o.size ?? 64) * k);
  const outline = Math.max(2, Math.round((o.outline ?? 6) * k));
  const tall = H > W * 1.2;
  // (On a tall frame captions stay in the safe band, +0.08H to +0.13H, whatever the look asks: research §1.11.)
  const yOf = (v: number) => Math.round(H * (tall ? Math.min(0.13, Math.max(0.06, v)) : v));
  const y = yOf(o.y ?? (tall ? 0.1 : 0.3));
  const accent = o.accent || o.text?.accent || '#FFD400';
  const tx = o.text || {};
  const font = tx.font || 'Inter';
  const weight = tx.weight;
  const upperOf = (d: boolean) => (tx.case === 'upper' ? true : tx.case === 'lower' || tx.case === 'sentence' ? false : (o.upper ?? d));
  // (Every caption block fades in and out, eased: nothing pops. Chunks that follow each other without a gap get a
  // shorter hand-over fade from guardrails.fixQuality.)
  const base = { font, ...(weight ? { weight } : {}), bold: weight ? weight >= 600 : true, align: 'center', color: '#ffffff', size, box: '', outline: '#000000', outlineWidth: outline, shadow: '#000000', shadowBlur: Math.round(8 * k), shadowY: Math.round(3 * k), animIn: 'fade', animOut: 'fade', animDuration: 0.1, lineHeight: 1.15, role: 'caption' };
  const softShadow = { outline: '', outlineWidth: 0, shadow: '#000000B3', shadowBlur: Math.round(size * 0.35), shadowY: Math.round(size * 0.06) };
  const treat = tx.treatment === 'shadow' ? softShadow : tx.treatment === 'plate' || tx.treatment === 'pill' ? { outline: '', outlineWidth: 0, box: '#111111', boxOpacity: 70, boxPadding: Math.round(size * 0.4), boxRadius: Math.round(size * (tx.treatment === 'pill' ? 1 : 0.4)) } : {};
  switch (look) {
    case 'clean':
      // Kea 0.151's default: sentence case, the type scale's caption size, a soft shadow (no box, no heavy outline).
      return { style: { ...base, ...softShadow, ...treat, animDuration: 0.12, lineHeight: 1.16 }, y, karaoke: null, maxWords: o.maxWords ?? 6, upper: upperOf(false) };
    case 'karaoke':
      return { style: { ...base, ...treat }, y, karaoke: { mode: 'current', pop: false, color: accent }, maxWords: o.maxWords ?? 3, upper: upperOf(true) };
    case 'pop':
      return { style: { ...base, ...treat, animIn: 'pop', animDuration: 0.15 }, y, karaoke: { mode: 'current', pop: true, color: accent }, maxWords: o.maxWords ?? 3, upper: upperOf(true) };
    case 'highlight':
      return { style: { ...base, outlineWidth: 0, shadowBlur: Math.round(10 * k) }, y, karaoke: { mode: 'box', pop: true, color: accent === '#FFFFFF' ? '#7c4dff' : accent }, maxWords: o.maxWords ?? 3, upper: upperOf(true) };
    case 'reveal':
      return { style: { ...base, ...treat }, y, karaoke: { mode: 'reveal', pop: true, color: '' }, maxWords: o.maxWords ?? 6, upper: upperOf(false) };
    case 'subtitle':
      return { style: { ...base, bold: false, size: Math.round((o.size ?? 44) * k), outline: '', outlineWidth: 0, animIn: 'fade', animOut: 'fade', animDuration: 0.15, ...treat }, y: yOf(o.y ?? (tall ? 0.12 : 0.36)), karaoke: null, maxWords: o.maxWords ?? 10, upper: upperOf(false) };
    case 'boxed':
    default:
      // (A soft, rounded, translucent plate: never a hard rectangle.)
      return { style: { ...base, size: Math.round((o.size ?? 56) * k), outline: '', outlineWidth: 0, box: '#000000', boxOpacity: 55, boxPadding: Math.round(18 * k), boxRadius: Math.round(22 * k) }, y, karaoke: null, maxWords: o.maxWords ?? 5, upper: upperOf(false) };
  }
}

/** Word start times (s from the caption's start) spread over a caption by word length, for captions with no word timings. Pure. */
export function estimateWordTimes(text: string, seconds: number): number[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const w = words.map((x) => 1 + x.replace(/[^\p{L}\p{N}]/gu, '').length);
  const sum = w.reduce((a, b) => a + b, 0);
  const out: number[] = [];
  let acc = 0;
  for (const x of w) {
    out.push(Math.round(((acc / sum) * seconds) * 1000) / 1000);
    acc += x;
  }
  return out;
}

/** Split a caption into cues of at most `maxWords` words, each with its share of the time (for re-styling SRT cues). Pure. */
export function splitCue(cue: { start: number; end: number; text: string }, maxWords: number): { start: number; end: number; text: string; words: number[] }[] {
  const words = cue.text.replace(/\n/g, ' ').split(/\s+/).filter(Boolean);
  const len = Math.max(0.1, cue.end - cue.start);
  const times = estimateWordTimes(words.join(' '), len).map((t) => cue.start + t);
  const out: { start: number; end: number; text: string; words: number[] }[] = [];
  for (let i = 0; i < words.length; i += Math.max(1, maxWords)) {
    const part = words.slice(i, i + maxWords);
    const a = times[i];
    const b = i + maxWords < words.length ? times[i + maxWords] : cue.end;
    out.push({ start: Math.round(a * 1000) / 1000, end: Math.round(b * 1000) / 1000, text: part.join(' '), words: times.slice(i, i + part.length).map((t) => Math.round((t - a) * 1000) / 1000) });
  }
  return out;
}

/**
 * Reading load (research §1.5, §4 F2): lines over 42 characters, more than 2 lines, less than 0.3 s a word on screen,
 * more words than the preset allows. Returns one plain problem per failing cue (empty: all fine). Pure.
 */
export function readingProblems(cues: { start: number; end: number; text: string }[], maxWords = 4): string[] {
  const out: string[] = [];
  cues.forEach((c, i) => {
    const lines = c.text.split('\n');
    const words = c.text.split(/\s+/).filter(Boolean).length;
    const secs = c.end - c.start;
    const why: string[] = [];
    if (lines.some((l) => l.length > 42)) why.push('a line over 42 characters');
    if (lines.length > 2) why.push('more than 2 lines');
    if (words > maxWords) why.push(`${words} words (at most ${maxWords})`);
    if (words && secs / words < 0.3 - 1e-6) why.push(`${(secs / words).toFixed(2)} s a word (at least 0.3)`);
    if (why.length) out.push(`Caption ${i + 1} (“${c.text.replace(/\n/g, ' ').slice(0, 30)}”): ${why.join(', ')}.`);
  });
  return out;
}

/** How long a super of n words stays up at least (research §1.6: 0.3 s a word + 0.5 s). Pure. */
export const superSeconds = (text: string) => Math.round((0.3 * text.split(/\s+/).filter(Boolean).length + 0.5) * 100) / 100;
