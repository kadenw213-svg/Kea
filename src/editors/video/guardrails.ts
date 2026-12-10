// Quality guardrails (Kea 0.151): the professional floor every video keeps, whatever its format. Owner, 2026-12-10:
// "no matter what inputs i do, we hit certain quality thresholds to make sure it looks good": not blocking a
// platform's buttons, visuals introduced "the right ways and things dont just pop up", "no abrupt audio cuts, no
// abrupt or low quality transitions", and none of the "extremely geometric" look. Format and style stay free (the
// brief, the guidelines, a preset if the person picks one); these hold under all of them.
//
// Measured in code here (pure, on the project or on decoded samples), and enforced by fixQuality, which edit_plan runs
// after every build and the director runs again for each export shape:
// - platform UI: each platform's buttons, captions and bars as zones per frame shape; overlays (text, cards, stickers,
//   picture-in-picture) are moved clear of them;
// - design: a type scale, line length, leading and tracking, contrast, soft rounded plates instead of hard boxes, a
//   restrained palette, consistency across the video;
// - introductions: every overlay animates in and out, eased; nothing lands within 0.3 s of a hard cut unless it is
//   motivated (speech, the video's start, the end card); elements that arrive together are staggered;
// - transitions: clean and motivated ones only, lengths within each kind's range, never stacked;
// - audio: a short fade at every audio edit (the mixer adds one where a clip has none), and sample-level checks for
//   clicks and abrupt level jumps at edit points, envelope smoothness, LUFS and true peak.
import type { Clip, Project, TextStyle, TransitionType } from './model';
import { clipDuration, clipEnd, mediaOf, neighbours, projectDuration, trackClips } from './model';

const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/* ====================================================================================================================
 * 1. Platform UI: where each app draws its own buttons, captions and bars over the video
 * ================================================================================================================== */

export type Platform = 'tiktok' | 'reels' | 'shorts' | 'youtube' | 'linkedin' | 'x';
export const PLATFORMS: { id: Platform; label: string }[] = [
  { id: 'tiktok', label: 'TikTok' },
  { id: 'reels', label: 'Instagram Reels and feed' },
  { id: 'shorts', label: 'YouTube Shorts' },
  { id: 'youtube', label: 'YouTube' },
  { id: 'linkedin', label: 'LinkedIn feed' },
  { id: 'x', label: 'X feed' }
];
export type Shape = 'tall' | 'portrait' | 'square' | 'wide';
export const shapeOf = (W: number, H: number): Shape => (H / W >= 1.6 ? 'tall' : H / W >= 1.12 ? 'portrait' : H / W >= 0.88 ? 'square' : 'wide');

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Zone extends Rect {
  platform: Platform;
  name: string;
}
/** [name, x0, y0, x1, y1] as shares of the frame. */
type Z = [string, number, number, number, number];
/**
 * Each platform's interface over the video, per frame shape, as shares of the frame (2026 apps). [S/J]: read from the
 * platforms' safe-zone templates and current app screenshots, rounded outwards; third-party pixel numbers disagree by a
 * few percent, so these err on the side of more room. A full-screen vertical player looks the same on every app: tabs
 * on top, the action rail down the right, the name, caption and sound across the bottom.
 */
const UI: Record<Platform, Partial<Record<Shape, Z[]>>> = {
  tiktok: {
    tall: [['top tabs and search', 0, 0, 1, 0.085], ['action buttons (like, comment, share)', 0.86, 0.36, 1, 0.87], ['name, caption and sound', 0, 0.78, 0.86, 0.935], ['bottom bar and progress', 0, 0.935, 1, 1]],
    portrait: [['action buttons', 0.84, 0.3, 1, 0.86], ['name and caption', 0, 0.8, 0.84, 1]],
    square: [['action buttons', 0.84, 0.25, 1, 0.85], ['name and caption', 0, 0.8, 0.84, 1]],
    wide: [['player controls', 0, 0.84, 1, 1]]
  },
  reels: {
    tall: [['Reels title and camera', 0, 0, 1, 0.075], ['action buttons (like, comment, share)', 0.86, 0.48, 1, 0.885], ['name, caption and audio', 0, 0.8, 0.86, 1]],
    portrait: [['tags and mute buttons', 0, 0.9, 1, 1]],
    square: [['tags and mute buttons', 0, 0.88, 1, 1]],
    wide: [['tags and mute buttons', 0, 0.86, 1, 1]]
  },
  shorts: {
    tall: [['search and menu', 0, 0, 1, 0.075], ['action buttons (like, dislike, comment, share, remix)', 0.85, 0.44, 1, 0.885], ['channel, subscribe and title', 0, 0.78, 0.85, 0.94], ['progress and nav bar', 0, 0.94, 1, 1]]
  },
  youtube: {
    tall: [['player controls', 0, 0.9, 1, 1], ['title on hover', 0, 0, 1, 0.07]],
    portrait: [['player controls', 0, 0.88, 1, 1], ['title on hover', 0, 0, 1, 0.08]],
    square: [['player controls', 0, 0.87, 1, 1], ['title on hover', 0, 0, 1, 0.09]],
    wide: [['player controls and progress', 0, 0.86, 1, 1], ['title and share on hover', 0, 0, 1, 0.1], ['info cards', 0.9, 0, 1, 0.14]]
  },
  linkedin: {
    tall: [['action buttons', 0.86, 0.5, 1, 0.9], ['name and post text', 0, 0.8, 0.86, 1], ['close and menu', 0, 0, 1, 0.07]],
    portrait: [['player controls (play, captions, mute)', 0, 0.88, 1, 1]],
    square: [['player controls (play, captions, mute)', 0, 0.87, 1, 1]],
    wide: [['player controls (play, captions, mute)', 0, 0.85, 1, 1]]
  },
  x: {
    tall: [['name and post text', 0, 0.8, 0.86, 1], ['action buttons', 0.86, 0.5, 1, 0.9], ['back and menu', 0, 0, 1, 0.07]],
    portrait: [['time and mute badges', 0, 0.9, 1, 1]],
    square: [['time and mute badges', 0, 0.88, 1, 1]],
    wide: [['time and mute badges', 0, 0.86, 1, 1]]
  }
};
/** The platforms a frame shape is usually made for (when none were named). */
export function platformsFor(W: number, H: number, named?: (string | Platform)[] | null): Platform[] {
  const known = (named || []).map((x) => String(x).toLowerCase().replace(/[^a-z]/g, '')).map((x) => (x === 'instagram' || x === 'ig' || x === 'facebook' || x === 'meta' ? 'reels' : x === 'twitter' ? 'x' : x === 'youtubeshorts' ? 'shorts' : x)).filter((x): x is Platform => PLATFORMS.some((p) => p.id === x));
  if (known.length) return [...new Set(known)];
  const s = shapeOf(W, H);
  return s === 'tall' ? ['tiktok', 'reels', 'shorts'] : s === 'wide' ? ['youtube', 'linkedin', 'x'] : ['reels', 'linkedin', 'x'];
}
/** The UI zones of the given platforms on a W×H frame, in project pixels (left/top origin). */
export function uiZones(platforms: Platform[], W: number, H: number): Zone[] {
  const s = shapeOf(W, H);
  const out: Zone[] = [];
  for (const p of platforms) for (const [name, x0, y0, x1, y1] of UI[p]?.[s] || UI[p]?.wide || []) out.push({ platform: p, name, x: x0 * W, y: y0 * H, w: (x1 - x0) * W, h: (y1 - y0) * H });
  return out;
}
/**
 * The safe box: the frame inside every zone that spans an edge (top bars, bottom blocks, the right rail), with a
 * small breathing margin (3% of the short side). Text and important content belong inside it.
 */
export function safeBox(platforms: Platform[], W: number, H: number): Rect {
  const z = uiZones(platforms, W, H);
  const m = Math.min(W, H) * 0.03;
  let top = 0;
  let bottom = H;
  let left = 0;
  let right = W;
  for (const r of z) {
    // A band across the frame limits the top or the bottom (by which half it sits in); a narrow rail, a side.
    const wide = r.w >= W * 0.5;
    if (wide && r.y + r.h / 2 < H / 2) top = Math.max(top, r.y + r.h);
    else if (wide) bottom = Math.min(bottom, r.y);
    else if (r.x + r.w / 2 > W / 2) right = Math.min(right, r.x);
    else left = Math.max(left, r.x + r.w);
  }
  // (Also the title-safe 5% of any frame.)
  top = Math.max(top, H * 0.05) + m;
  bottom = Math.min(bottom, H * 0.95) - m;
  left = Math.max(left, W * 0.05) + m;
  right = Math.min(right, W * 0.95) - m;
  return { x: left, y: top, w: Math.max(1, right - left), h: Math.max(1, bottom - top) };
}
const inter = (a: Rect, b: Rect) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
export interface Overlap {
  id: string;
  what: string;
  platform: Platform;
  zone: string;
  /** Share of the element's area under the zone. */
  share: number;
}
/** Elements (boxes in project pixels) that sit under a platform's UI: more than `tol` of their area. Pure. */
export function uiOverlaps(boxes: { id: string; what: string; rect: Rect }[], zones: Zone[], tol = 0.02): Overlap[] {
  const out: Overlap[] = [];
  for (const b of boxes) {
    const area = Math.max(1, b.rect.w * b.rect.h);
    for (const z of zones) {
      const share = inter(b.rect, z) / area;
      if (share > tol) out.push({ id: b.id, what: b.what, platform: z.platform, zone: z.name, share: r2(share) });
    }
  }
  return out;
}
/**
 * The smallest move (and, if no move is enough, the smallest shrink) that takes a box clear of every zone and keeps it
 * inside the frame's 4% margin: moves toward the frame's centre are tried first, a step at a time. `near`: first look
 * only within that share of the frame (a caption stays in its band; it shrinks a little before it jumps far). Pure.
 */
export function clearOfZones(rect: Rect, zones: Zone[], W: number, H: number, near = 0): { dx: number; dy: number; scale: number } | null {
  const free = (r: Rect) => zones.every((z) => inter(r, z) <= r.w * r.h * 0.005) && r.x >= W * 0.04 - 0.5 && r.y >= H * 0.04 - 0.5 && r.x + r.w <= W * 0.96 + 0.5 && r.y + r.h <= H * 0.96 + 0.5;
  if (free(rect)) return { dx: 0, dy: 0, scale: 1 };
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  const tries: [number, number][] = near > 0 ? [[1, near], [0.92, near], [0.84, near], [1, 1], [0.92, 1], [0.84, 1], [0.76, 1], [0.68, 1], [0.6, 1]] : [1, 0.92, 0.84, 0.76, 0.68, 0.6].map((s) => [s, 1]);
  for (const [scale, reach] of tries) {
    const w = rect.w * scale;
    const h = rect.h * scale;
    let best: { dx: number; dy: number; d: number } | null = null;
    const sx = W * 0.01;
    const sy = H * 0.01;
    const ri = Math.round(45 * reach);
    const rj = Math.round(30 * reach);
    for (let i = -ri; i <= ri; i++)
      for (let j = -rj; j <= rj; j++) {
        const dy = i * sy;
        const dx = j * sx;
        const d = Math.hypot(dx / W, dy / H) + (Math.sign(dy) === Math.sign(H / 2 - cy) ? 0 : 0.002) + (Math.sign(dx) === Math.sign(W / 2 - cx) ? 0 : 0.002);
        if (best && d >= best.d) continue;
        if (free({ x: cx + dx - w / 2, y: cy + dy - h / 2, w, h })) best = { dx, dy, d };
      }
    if (best) return { dx: Math.round(best.dx), dy: Math.round(best.dy), scale };
  }
  return null;
}

/* ====================================================================================================================
 * 2. Design: a real type system for overlays, so text never looks default or "geometric"
 * ================================================================================================================== */

export type TypeRole = 'display' | 'title' | 'body' | 'caption' | 'label' | 'cta';
export type Treatment = 'shadow' | 'pill' | 'outline' | 'plate';
export interface DesignSystem {
  W: number;
  H: number;
  font: string;
  /** Sizes (px) on a modular scale (1.25, a major third) from a body size tied to the frame's short side. */
  size: Record<TypeRole, number>;
  leading: Record<TypeRole, number>;
  /** Letter spacing in em: tighter for big type, open for small capitals. */
  tracking: Record<TypeRole, number>;
  weight: Record<TypeRole, number>;
  /** The most characters on a line before it's wrapped (balanced). */
  measure: Record<TypeRole, number>;
  textCase: 'sentence' | 'upper' | 'lower';
  treatment: Treatment;
  /** Text colour, the one accent, and the plate colour (soft, translucent). */
  ink: string;
  accent: string;
  plate: string;
  /** Inside the platforms' safe box. */
  safe: Rect;
}
const RATIO = 1.25;
export function designSystem(W: number, H: number, o: { font?: string; accent?: string; palette?: string[]; treatment?: Treatment; textCase?: DesignSystem['textCase']; weight?: number; platforms?: Platform[] } = {}): DesignSystem {
  const k = Math.min(W, H) / 1080;
  const body = 46 * k;
  const step = (n: number) => Math.round(body * Math.pow(RATIO, n));
  const narrow = W < H;
  const w0 = o.weight || 0;
  const pal = (o.palette || []).filter((c) => /^#[0-9a-f]{6}$/i.test(c));
  // The accent: the person's, else the palette colour that reads best on dark footage (and isn't grey), else warm amber.
  const accent = o.accent && /^#[0-9a-f]{6}$/i.test(o.accent) ? o.accent : pal.filter((c) => saturation(c) > 0.25).sort((a, b) => contrastRatio(b, '#151515') - contrastRatio(a, '#151515'))[0] || '#FFC94D';
  return {
    W,
    H,
    font: o.font || 'Inter',
    size: { label: step(-1), body: step(0), caption: step(1), cta: step(1), title: step(2), display: step(3) },
    leading: { display: 1.04, title: 1.1, caption: 1.16, cta: 1.1, body: 1.3, label: 1.2 },
    tracking: { display: -0.015, title: -0.01, caption: 0, cta: 0.01, body: 0, label: 0.06 },
    weight: { display: w0 || 800, title: w0 || 700, caption: w0 || 700, cta: w0 || 700, body: w0 ? Math.min(w0, 500) : 500, label: w0 || 600 },
    measure: { display: narrow ? 16 : 24, title: narrow ? 20 : 30, caption: narrow ? 26 : 38, cta: 18, body: narrow ? 30 : 44, label: 24 },
    textCase: o.textCase || 'sentence',
    treatment: o.treatment || 'shadow',
    ink: '#FFFFFF',
    accent,
    plate: '#111111',
    safe: safeBox(o.platforms || platformsFor(W, H), W, H)
  };
}
/** The motion system: how each kind of element comes in and goes out (eased; see compositor textAnim). */
export const MOTION: Record<TypeRole | 'card', { in: TextStyle['animIn']; out: TextStyle['animOut']; seconds: number }> = {
  display: { in: 'slideUp', out: 'fade', seconds: 0.45 },
  title: { in: 'slideUp', out: 'fade', seconds: 0.35 },
  body: { in: 'fade', out: 'fade', seconds: 0.3 },
  caption: { in: 'fade', out: 'fade', seconds: 0.12 },
  label: { in: 'slideLeft', out: 'fade', seconds: 0.3 },
  cta: { in: 'slideUp', out: 'fade', seconds: 0.4 },
  card: { in: 'fade', out: 'fade', seconds: 0.5 }
};
/** Words cased the way the design asks (sentence case leaves the writer's capitals). */
export const caseText = (t: string, c: DesignSystem['textCase']) => (c === 'upper' ? t.toUpperCase() : c === 'lower' ? t.toLowerCase() : t);

/** The text style for an element of a role in a design system: size, weight, leading, tracking, colour, treatment, motion. */
export function roleStyle(role: TypeRole, ds: DesignSystem, o: { treatment?: Treatment; accent?: boolean } = {}): Partial<TextStyle> {
  const k = Math.min(ds.W, ds.H) / 1080;
  const size = ds.size[role];
  const weight = ds.weight[role];
  const tr = o.treatment || (role === 'cta' ? 'pill' : ds.treatment);
  const base: Partial<TextStyle> = { font: ds.font, size, bold: weight >= 600, weight, lineHeight: ds.leading[role], letterSpacing: ds.tracking[role], color: o.accent ? ds.accent : ds.ink, align: role === 'label' ? 'left' : 'center', role, animIn: MOTION[role].in, animOut: MOTION[role].out, animDuration: MOTION[role].seconds };
  // A soft shadow (wide, low, translucent) reads on any footage without a box; outlines stay thin; plates are
  // rounded and translucent; a pill for the call to action. Never a hard-cornered opaque rectangle.
  const shadow = { shadow: '#000000B3', shadowBlur: Math.round(size * 0.35), shadowY: Math.round(size * 0.06), box: '', outline: '', outlineWidth: 0 };
  if (tr === 'outline') return { ...base, ...shadow, outline: '#000000', outlineWidth: Math.max(2, Math.round(size * 0.07)), shadowBlur: Math.round(size * 0.2) };
  if (tr === 'plate' || tr === 'pill') {
    const pad = Math.round(size * (tr === 'pill' ? 0.55 : 0.45));
    const lineH = size * (base.lineHeight || 1.15) + pad * 2;
    const bg = role === 'cta' ? ds.accent : ds.plate;
    return { ...base, box: bg, boxOpacity: role === 'cta' ? 100 : 72, boxPadding: pad, boxRadius: Math.round(tr === 'pill' ? lineH / 2 : Math.max(14 * k, lineH * 0.28)), outline: '', outlineWidth: 0, shadow: '#00000066', shadowBlur: Math.round(size * 0.3), shadowY: Math.round(size * 0.05), color: role === 'cta' ? readableOn(bg) : ds.ink };
  }
  return { ...base, ...shadow };
}

/** Lines balanced to a measure (the most characters a line), at most `maxLines`; the last line never a lone word. Pure. */
export function wrapBalanced(text: string, measure: number, maxLines = 3): string {
  const flat = String(text || '').replace(/\s*\n\s*/g, ' ').trim();
  if (flat.length <= measure) return flat;
  const ws = flat.split(/\s+/);
  const lines = Math.min(maxLines, Math.max(2, Math.ceil(flat.length / measure)));
  // Every way to break into `lines` lines; the one whose longest line is shortest, then with the least raggedness.
  let best: { cost: number; br: number[] } | null = null;
  const len = (a: number, b: number) => ws.slice(a, b).join(' ').length;
  const go = (from: number, left: number, br: number[]) => {
    if (left === 1) {
      const all = [...br, ws.length];
      const ls = all.map((b, i) => len(i ? all[i - 1] : 0, b));
      const widow = ws.length - (br[br.length - 1] ?? 0) === 1 ? measure : 0;
      const cost = Math.max(...ls) * 10 + ls.reduce((a, l) => a + (Math.max(...ls) - l) ** 2, 0) / 10 + widow + Math.max(0, Math.max(...ls) - measure) * 100;
      if (!best || cost < best.cost) best = { cost, br: all };
      return;
    }
    for (let b = from + 1; b <= ws.length - left + 1; b++) go(b, left - 1, [...br, b]);
  };
  if (ws.length > 18) return ws.reduce((acc, w) => (acc.split('\n').pop()!.length + w.length + 1 > measure && acc ? `${acc}\n${w}` : acc ? `${acc} ${w}` : w), '');
  go(0, lines, []);
  const br = (best as { cost: number; br: number[] } | null)?.br || [ws.length];
  return br.map((b, i) => ws.slice(i ? br[i - 1] : 0, b).join(' ')).join('\n');
}

/* ---------- Colour ---------- */
const hexRgb = (h: string): [number, number, number] => {
  const x = h.replace('#', '');
  const v = x.length === 3 ? x.split('').map((c) => c + c).join('') : x.slice(0, 6);
  return [parseInt(v.slice(0, 2), 16) || 0, parseInt(v.slice(2, 4), 16) || 0, parseInt(v.slice(4, 6), 16) || 0];
};
const lum = (h: string) => {
  const [r, g, b] = hexRgb(h).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** WCAG contrast ratio of two colours (1–21). */
export function contrastRatio(a: string, b: string): number {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return r2((x + 0.05) / (y + 0.05));
}
export const readableOn = (bg: string) => (contrastRatio('#FFFFFF', bg) >= contrastRatio('#111111', bg) ? '#FFFFFF' : '#111111');
function saturation(h: string) {
  const [r, g, b] = hexRgb(h).map((v) => v / 255);
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  return mx === 0 ? 0 : (mx - mn) / mx;
}
/** Colour words to colours, for a palette written in words ("amber, cream, deep green"). */
const NAMED: Record<string, string> = { amber: '#FFB000', gold: '#E8B23A', golden: '#E8B23A', cream: '#F3E9D2', ivory: '#F6F1E3', beige: '#D8C3A5', sand: '#D9C49A', tan: '#C9A27E', brown: '#7A4E2D', coffee: '#6F4E37', terracotta: '#C8643B', rust: '#B7472A', orange: '#F28C28', coral: '#FF7F61', peach: '#FFB38A', pink: '#F49AC2', blush: '#E8B4B8', rose: '#E26D84', red: '#D7263D', burgundy: '#7B1E3A', wine: '#722F37', magenta: '#C2185B', purple: '#7E57C2', lavender: '#B8A1E3', lilac: '#C8A2C8', violet: '#8F5BD8', navy: '#1F2A44', blue: '#2F6BD8', 'sky blue': '#87C4F0', teal: '#1F8A8A', turquoise: '#33C1B1', mint: '#9FE2BF', sage: '#9CAF88', olive: '#7A7F3A', green: '#2E8B57', 'deep green': '#1E4D3A', forest: '#22543D', emerald: '#2ECC71', lime: '#A4D65E', yellow: '#FFD23F', mustard: '#D9A52B', black: '#111111', charcoal: '#2B2B2B', grey: '#8A8A8A', gray: '#8A8A8A', silver: '#C0C0C0', white: '#FFFFFF', 'off-white': '#F4F1EA', pastel: '#F7D6E0' };
/** Colours from a palette in words or hex codes (in order, at most 5). Pure. */
export function paletteFrom(text: string): string[] {
  const t = String(text || '').toLowerCase();
  const found: { at: number; c: string }[] = [...t.matchAll(/#[0-9a-f]{6}\b/g)].map((m) => ({ at: m.index || 0, c: m[0].toUpperCase() }));
  // (Longest names first, so "deep green" isn't read as "green"; then in the order they're written.)
  let rest = t;
  for (const n of Object.keys(NAMED).sort((a, b) => b.length - a.length)) {
    const i = rest.indexOf(n);
    if (i < 0 || /[a-z]/.test(rest[i - 1] || '') || /[a-z]/.test(rest[i + n.length] || '')) continue;
    found.push({ at: i, c: NAMED[n] });
    rest = rest.slice(0, i) + ' '.repeat(n.length) + rest.slice(i + n.length);
  }
  return [...new Set(found.sort((a, b) => a.at - b.at).map((x) => x.c))].slice(0, 5);
}

/* ---------- Text boxes ---------- */
/** Average glyph width as a share of the size (for estimating a text's box without a canvas). */
const GLYPH: Record<string, number> = { Inter: 0.55, 'Segoe UI': 0.53, Arial: 0.53, Georgia: 0.56, 'Times New Roman': 0.48, Impact: 0.46, 'Courier New': 0.6, Verdana: 0.62, 'Trebuchet MS': 0.52, 'Comic Sans MS': 0.56, Bahnschrift: 0.5, 'Segoe Print': 0.66, 'Ink Free': 0.55, 'Cascadia Mono': 0.6 };
export type MeasureFn = (line: string, st: TextStyle) => number;
export const estimateWidth: MeasureFn = (line, st) => {
  const upper = line.length > 0 && line === line.toUpperCase() && /[A-Z]/.test(line);
  const g = (GLYPH[st.font] ?? 0.55) * (st.bold ? 1.05 : 1) * (upper ? 1.18 : 1);
  return line.length * st.size * (g + (st.letterSpacing || 0));
};
/** A text clip's box on the frame (left/top origin, project pixels), at its own position and scale. */
export function textRect(p: Project, c: Clip, measure: MeasureFn = estimateWidth): Rect | null {
  const st = c.text;
  if (!st) return null;
  const W = p.settings.width;
  const H = p.settings.height;
  const lines = st.text.split('\n');
  const pad = st.box ? st.boxPadding : 0;
  const w = Math.max(...lines.map((l) => measure(l, st))) + pad * 2 + (st.outline ? st.outlineWidth * 2 : 0);
  const h = lines.length * st.size * st.lineHeight + pad * 2;
  const s = Math.abs(c.props.scale) / 100;
  return { x: W / 2 + c.props.x - (w * s) / 2, y: H / 2 + c.props.y - (h * s) / 2, w: w * s, h: h * s };
}
/** A picture or shape overlay's box (stickers, picture-in-picture, logos), when it doesn't fill the frame. */
function overlayRect(p: Project, c: Clip): Rect | null {
  const W = p.settings.width;
  const H = p.settings.height;
  const s = Math.abs(c.props.scale) / 100;
  if (c.kind === 'shape' && c.shape) {
    if (c.shape.shape === 'matte') return null;
    return { x: W / 2 + c.props.x - (c.shape.w * s) / 2, y: H / 2 + c.props.y - (c.shape.h * s) / 2, w: c.shape.w * s, h: c.shape.h * s };
  }
  const m = mediaOf(p, c);
  if (!m || (m.kind !== 'image' && m.kind !== 'video')) return null;
  const fit = Math.min(W / (m.width || W), H / (m.height || H));
  const w = (m.width || W) * fit * s * (1 - (c.crop.left + c.crop.right) / 100);
  const h = (m.height || H) * fit * s * (1 - (c.crop.top + c.crop.bottom) / 100);
  // (A full frame, or a split-screen or grid panel, is picture, not an overlay: a fifth of the frame or more.)
  if ((w >= W * 0.9 && h >= H * 0.9) || Math.min(w, W) * Math.min(h, H) >= W * H * 0.2) return null;
  return { x: W / 2 + c.props.x - w / 2, y: H / 2 + c.props.y - h / 2, w, h };
}

/* ====================================================================================================================
 * 3. The project's overlays, cuts and audio edits
 * ================================================================================================================== */

const TEXT_LANES = new Set(['titles', 'captions', 'overlay', 'stickers', 'progress']);
const PICTURE_SKIP = new Set(['titles', 'captions', 'finish', 'fx', 'stickers', 'progress', 'overlay']);
const trackName = (p: Project, c: Clip) => (p.tracks.find((t) => t.id === c.trackId)?.name || '').toLowerCase();
const isCardLane = (n: string) => /^card \d+$/.test(n);
export interface Element {
  id: string;
  what: string;
  role: TypeRole | 'card' | 'sticker' | 'pip';
  start: number;
  end: number;
  clip: Clip;
  rect: Rect | null;
  /** Speech-synced captions, the video's first frame and the end card's own entrance need no distance from a cut. */
  motivated: boolean;
}
/** The overlays a viewer sees come and go: text, the end card's parts, stickers and picture-in-picture. */
export function overlayElements(p: Project, measure: MeasureFn = estimateWidth): Element[] {
  const out: Element[] = [];
  const mattes = p.clips.filter((c) => c.kind === 'shape' && c.shape?.shape === 'matte');
  const total = projectDuration(p);
  for (const c of p.clips) {
    const tn = trackName(p, c);
    const track = p.tracks.find((t) => t.id === c.trackId);
    if (!track || track.kind !== 'video' || track.hidden) continue;
    const card = mattes.some((m) => Math.abs(m.start - c.start) < 0.8 && c.start >= m.start - 0.01 && c.start < clipEnd(m));
    if (c.kind === 'text' && c.text) {
      const caption = tn === 'captions';
      const role = (c.text.role as TypeRole) || (caption ? 'caption' : card && c.text.box && c.text.boxOpacity >= 90 ? 'cta' : c.text.size >= Math.min(p.settings.width, p.settings.height) * 0.08 ? 'display' : 'title');
      out.push({ id: c.id, what: `${caption ? 'caption' : card ? 'end card' : 'text'} “${c.text.text.replace(/\n/g, ' ').slice(0, 30)}”`, role, start: c.start, end: clipEnd(c), clip: c, rect: textRect(p, c, measure), motivated: caption || c.start < 0.05 || card || clipEnd(c) >= total - 0.05 });
    } else if (c.kind === 'shape' && c.shape && c.shape.shape !== 'matte' && c.shape.shape !== 'progress') {
      out.push({ id: c.id, what: `shape “${c.name}”`, role: 'sticker', start: c.start, end: clipEnd(c), clip: c, rect: overlayRect(p, c), motivated: card });
    } else if (c.kind === 'media' && (TEXT_LANES.has(tn) || isCardLane(tn) || tn === 'overlay')) {
      const rect = overlayRect(p, c);
      if (rect) out.push({ id: c.id, what: `${card ? 'logo' : 'overlay'} “${c.name}”`, role: card ? 'card' : 'pip', start: c.start, end: clipEnd(c), clip: c, rect, motivated: card });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}
/** Hard cuts in the picture (a new shot with no transition), timeline seconds. */
export function hardCuts(p: Project): number[] {
  const out: number[] = [];
  for (const t of p.tracks) {
    if (t.kind !== 'video' || t.hidden || PICTURE_SKIP.has(t.name.toLowerCase()) || isCardLane(t.name.toLowerCase())) continue;
    for (const c of trackClips(p, t.id)) {
      if (c.kind !== 'media' || c.start < 0.05) continue;
      if (c.trIn && c.trIn.duration > 0.05) continue;
      out.push(r3(c.start));
    }
  }
  // (A matte card comes in on a cut of its own.)
  for (const c of p.clips) if (c.kind === 'shape' && c.shape?.shape === 'matte' && c.start > 0.05 && !(c.trIn && c.trIn.duration > 0.05)) out.push(r3(c.start));
  return [...new Set(out)].sort((a, b) => a - b);
}

/* ====================================================================================================================
 * 4. The checks: each returns plain problems; fixQuality fixes what can be fixed
 * ================================================================================================================== */

export interface Problem {
  check: 'ui' | 'design' | 'intro' | 'transition' | 'audio';
  id?: string;
  at?: number;
  problem: string;
}

/** Design problems across the video's text: too many typefaces or sizes, long lines, tight or loose leading, low
 * contrast, no contrast aid, hard-cornered boxes, boxes everywhere, text too small. Pure. */
export function designProblems(p: Project, els: Element[] = overlayElements(p)): Problem[] {
  const out: Problem[] = [];
  const texts = els.filter((e) => e.clip.kind === 'text' && e.clip.text);
  const k = Math.min(p.settings.width, p.settings.height) / 1080;
  const fonts = new Set(texts.map((e) => e.clip.text!.font));
  if (fonts.size > 2) out.push({ check: 'design', problem: `${fonts.size} typefaces (${[...fonts].join(', ')}); keep to one or two.` });
  const sizes = [...new Set(texts.filter((e) => e.role !== 'caption').map((e) => Math.round(e.clip.text!.size / 4) * 4))];
  if (sizes.length > 4) out.push({ check: 'design', problem: `${sizes.length} different text sizes: put them on a scale.` });
  let boxed = 0;
  let others = 0;
  for (const e of texts) {
    const st = e.clip.text!;
    const role = (e.role === 'card' || e.role === 'sticker' || e.role === 'pip' ? 'title' : e.role) as TypeRole;
    const lines = st.text.split('\n');
    const longest = Math.max(...lines.map((l) => l.length));
    const measure = { display: 24, title: 30, caption: 42, cta: 24, body: 46, label: 30 }[role] ?? 42;
    if (longest > measure) out.push({ check: 'design', id: e.id, at: e.start, problem: `${e.what}: a line of ${longest} characters (at most ${measure}).` });
    if (lines.length > (role === 'caption' ? 2 : 3)) out.push({ check: 'design', id: e.id, at: e.start, problem: `${e.what}: ${lines.length} lines.` });
    if (lines.length > 1 && (st.lineHeight < 0.98 || st.lineHeight > 1.5)) out.push({ check: 'design', id: e.id, at: e.start, problem: `${e.what}: leading ${st.lineHeight} (keep 1.0–1.4).` });
    if (st.size < 30 * k) out.push({ check: 'design', id: e.id, at: e.start, problem: `${e.what}: ${st.size} px is too small to read on a phone.` });
    const aid = st.box && st.boxOpacity >= 55 ? contrastRatio(st.color, st.box) : st.outline && st.outlineWidth >= 2 ? contrastRatio(st.color, st.outline) : st.shadow && st.shadowBlur > 0 ? contrastRatio(st.color, st.shadow.slice(0, 7)) : 0;
    if (!aid) out.push({ check: 'design', id: e.id, at: e.start, problem: `${e.what}: no outline, shadow or plate, so it won’t read over bright footage.` });
    else if (aid < 4.5) out.push({ check: 'design', id: e.id, at: e.start, problem: `${e.what}: contrast ${aid}:1 (at least 4.5:1).` });
    if (st.box && st.boxOpacity > 0) {
      const lh = st.size * st.lineHeight + st.boxPadding * 2;
      if (st.boxRadius < lh * 0.18) out.push({ check: 'design', id: e.id, at: e.start, problem: `${e.what}: a hard-cornered box (round it, or use a soft shadow instead).` });
      if (e.role !== 'caption' && e.role !== 'cta') boxed++;
    }
    if (e.role !== 'caption' && e.role !== 'cta') others++;
  }
  if (others >= 3 && boxed / others > 0.5) out.push({ check: 'design', problem: `${boxed} of ${others} text elements sit in boxes: use boxes for one job (a label or the button), shadows for the rest.` });
  return out;
}

/** Elements that pop in or out, animate too fast or too slow, land just off a hard cut, or arrive at once. Pure. */
export function introProblems(p: Project, els: Element[] = overlayElements(p), cuts: number[] = hardCuts(p)): Problem[] {
  const out: Problem[] = [];
  const total = projectDuration(p);
  const capT = p.tracks.find((t) => t.kind === 'video' && t.name.toLowerCase() === 'captions');
  for (const e of els) {
    const c = e.clip;
    const len = e.end - e.start;
    // (A caption chunk that follows another without a gap hands over to it: a short fade is enough.)
    const prev = capT && c.trackId === capT.id ? neighbours(p, c).prev : undefined;
    const next = capT && c.trackId === capT.id ? neighbours(p, c).next : undefined;
    const animIn = c.text ? c.text.animIn : c.trIn ? 'fade' : 'none';
    const animOut = c.text ? c.text.animOut : c.trOut ? 'fade' : 'none';
    const dur = c.text ? c.text.animDuration : Math.max(c.trIn?.duration || 0, c.kf.opacity?.length ? 0.2 : 0);
    const kfIn = (c.kf.opacity || []).some((k) => k.t <= 0.01 && k.v < 50) || (c.kf.scale || []).some((k) => k.t <= 0.01 && k.v < c.props.scale * 0.8);
    if (animIn === 'none' && !kfIn && !prev && e.start > 0.02) out.push({ check: 'intro', id: e.id, at: e.start, problem: `${e.what} pops in with no animation.` });
    if (animOut === 'none' && !next && e.end < total - 0.05 && !(c.kf.opacity || []).some((k) => k.t >= len - 0.01 && k.v < 50)) out.push({ check: 'intro', id: e.id, at: e.end, problem: `${e.what} vanishes with no animation.` });
    if ((animIn !== 'none' || animOut !== 'none') && c.text) {
      const lo = e.role === 'caption' ? 0.05 : 0.15;
      const hi = e.role === 'caption' ? 0.4 : 1.0;
      if (dur < lo - 1e-6) out.push({ check: 'intro', id: e.id, at: e.start, problem: `${e.what} animates in ${dur} s: too abrupt (at least ${lo} s).` });
      else if (dur > hi + 1e-6 || (len > 0 && dur > len * 0.4 + 1e-6)) out.push({ check: 'intro', id: e.id, at: e.start, problem: `${e.what} takes ${dur} s to animate on ${r2(len)} s on screen: too slow.` });
    }
    if (!e.motivated) {
      const near = cuts.find((t) => Math.abs(e.start - t) < 0.3 - 1e-6);
      if (near !== undefined) out.push({ check: 'intro', id: e.id, at: e.start, problem: `${e.what} appears ${r2(Math.abs(e.start - near))} s ${e.start >= near ? 'after' : 'before'} the cut at ${near} s: two changes at once.` });
    }
  }
  const stag = els.filter((e) => e.role !== 'caption');
  for (let i = 1; i < stag.length; i++)
    if (stag[i].start - stag[i - 1].start < 0.08 && stag[i].start - stag[i - 1].start >= 0) out.push({ check: 'intro', id: stag[i].id, at: stag[i].start, problem: `${stag[i].what} arrives with ${stag[i - 1].what}: stagger them.` });
  return out;
}

/** Each transition kind's clean length range (seconds); wipe and iris read as cheap and are never used unasked. */
export const TRANSITION_RANGE: Record<TransitionType, [number, number]> = { dissolve: [0.25, 1.2], dipBlack: [0.3, 1.2], dipWhite: [0.12, 0.5], wipe: [0.25, 0.6], slide: [0.2, 0.5], zoom: [0.15, 0.4], cover: [0.2, 0.5], blur: [0.25, 0.7], whip: [0.12, 0.35], iris: [0.3, 0.8], flash: [0.06, 0.25] };
export const CHEAP_TRANSITIONS = new Set<TransitionType>(['wipe', 'iris']);
export interface TrUse {
  id?: string;
  t: number;
  type: TransitionType;
  duration: number;
  /** Lengths of the shots either side. */
  before: number;
  after: number;
  asked?: boolean;
}
/** Transitions that are the wrong length, too long for their shots, stacked, cheap, or from more than one family. Pure. */
export function transitionProblems(list: TrUse[]): Problem[] {
  const out: Problem[] = [];
  const fam = (t: TransitionType) => (t === 'whip' || t === 'zoom' ? 'whip' : t === 'slide' || t === 'cover' ? 'slide' : t === 'dipBlack' ? 'dip' : t);
  const s = [...list].sort((a, b) => a.t - b.t);
  const families = new Set(s.filter((x) => x.type !== 'dipBlack').map((x) => fam(x.type)));
  if (families.size > 1) out.push({ check: 'transition', problem: `${families.size} kinds of transition (${[...families].join(', ')}): keep to one.` });
  s.forEach((x, i) => {
    const [lo, hi] = TRANSITION_RANGE[x.type] || [0.1, 1];
    if (x.duration < lo - 1e-6) out.push({ check: 'transition', id: x.id, at: x.t, problem: `A ${x.type} of ${x.duration} s at ${r2(x.t)} s is too short to read (at least ${lo} s).` });
    if (x.duration > hi + 1e-6) out.push({ check: 'transition', id: x.id, at: x.t, problem: `A ${x.type} of ${x.duration} s at ${r2(x.t)} s drags (at most ${hi} s).` });
    if (x.duration > Math.min(x.before, x.after) * 0.3 + 1e-6) out.push({ check: 'transition', id: x.id, at: x.t, problem: `The ${x.type} at ${r2(x.t)} s takes over a third of a ${r2(Math.min(x.before, x.after))} s shot.` });
    if (CHEAP_TRANSITIONS.has(x.type) && !x.asked) out.push({ check: 'transition', id: x.id, at: x.t, problem: `A ${x.type} at ${r2(x.t)} s: reads as dated; use a cut or a dissolve.` });
    const prev = s[i - 1];
    if (prev && x.t - prev.t < Math.max(1.2, prev.duration + x.duration + 0.4)) out.push({ check: 'transition', id: x.id, at: x.t, problem: `Transitions stacked at ${r2(prev.t)} s and ${r2(x.t)} s.` });
  });
  return out;
}
/** The project's transitions as uses (picture lanes). */
export function transitionsOf(p: Project): TrUse[] {
  const out: TrUse[] = [];
  for (const t of p.tracks) {
    if (t.kind !== 'video' || PICTURE_SKIP.has(t.name.toLowerCase()) || isCardLane(t.name.toLowerCase())) continue;
    for (const c of trackClips(p, t.id)) {
      if (c.kind !== 'media' || !c.trIn) continue;
      const prev = neighbours(p, c).prev;
      out.push({ id: c.id, t: c.start, type: c.trIn.type, duration: c.trIn.duration, before: prev ? clipDuration(prev) : clipDuration(c), after: clipDuration(c) });
    }
  }
  return out;
}

/* ---------- Audio edits ---------- */
/** The shortest fade at an audio edit: 12 ms (the mixer's gain curve spreads it over its 20 ms steps, so 12–20 ms). */
export const EDGE_FADE = 0.012;
/**
 * The fade each end of an audio clip gets in the mix: its own fade, or at least EDGE_FADE where the clip starts or ends
 * a sound mid-way (no click). None where a transition already crossfades it, or where the next clip simply continues
 * the same recording (a through-edit). Pure.
 */
export function edgeFades(p: Project, c: Clip): { in: number; out: number } {
  const { prev, next } = neighbours(p, c);
  const through = (a?: Clip, b?: Clip) => !!a && !!b && a.mediaId === b.mediaId && !a.reverse && !b.reverse && Math.abs(a.speed - b.speed) < 1e-6 && Math.abs(a.out - b.in) < 0.002;
  return {
    in: c.trIn ? c.props.fadeIn : through(prev, c) ? c.props.fadeIn : Math.max(c.props.fadeIn, EDGE_FADE),
    out: c.trOut ? c.props.fadeOut : through(c, next) ? c.props.fadeOut : Math.max(c.props.fadeOut, EDGE_FADE)
  };
}
/** Audio edit points (timeline seconds) where a sound starts or stops: clip starts and ends that aren't through-edits. */
export function audioEdits(p: Project): number[] {
  const out: number[] = [];
  for (const t of p.tracks.filter((x) => x.kind === 'audio' && !x.muted))
    for (const c of trackClips(p, t.id)) {
      const m = mediaOf(p, c);
      if (!m || m.hasAudio === false) continue;
      const f = edgeFades(p, c);
      if (f.in > 0) out.push(r3(c.start));
      if (f.out > 0) out.push(r3(clipEnd(c)));
    }
  return [...new Set(out)].sort((a, b) => a - b);
}
/** Audio clips whose ends would cut a sound off (no fade, no transition, not a through-edit): with edgeFades in the
 * mixer this is empty; it guards against a mixer without them. */
export function audioEdgeProblems(p: Project): Problem[] {
  const out: Problem[] = [];
  for (const t of p.tracks.filter((x) => x.kind === 'audio'))
    for (const c of trackClips(p, t.id)) {
      const f = edgeFades(p, c);
      if (f.in < EDGE_FADE - 1e-6 && !c.trIn && neighbours(p, c).prev?.mediaId !== c.mediaId) out.push({ check: 'audio', id: c.id, at: c.start, problem: `${c.name} starts with no fade.` });
      if (f.out < EDGE_FADE - 1e-6 && !c.trOut && neighbours(p, c).next?.mediaId !== c.mediaId) out.push({ check: 'audio', id: c.id, at: clipEnd(c), problem: `${c.name} stops with no fade.` });
    }
  return out;
}

/* ---------- Samples: clicks, abrupt level steps, envelopes, loudness, true peak ---------- */
/**
 * Clicks: a sample-level jump far above the signal's own local movement. The second difference (x[i] − 2x[i−1] +
 * x[i−2]) is tiny for smooth sound and large at a discontinuity; it's compared with its RMS over the 5 ms either side
 * (excluding the point itself), so loud bright music doesn't count. Returns the times (s) of clicks. Pure.
 */
export function clickTimes(x: Float32Array, rate: number, o: { from?: number; to?: number; ratio?: number; floor?: number } = {}): number[] {
  const n = x.length;
  const a = Math.max(2, Math.floor((o.from ?? 0) * rate));
  const b = Math.min(n, Math.ceil((o.to ?? n / rate) * rate));
  const half = Math.round(0.005 * rate);
  const ratio = o.ratio ?? 8;
  const floor = o.floor ?? 0.04;
  const d2 = (i: number) => x[i] - 2 * x[i - 1] + x[i - 2];
  const out: number[] = [];
  let last = -Infinity;
  for (let i = a; i < b; i++) {
    const v = Math.abs(d2(i));
    if (v < floor) continue;
    let s = 0;
    let k = 0;
    for (let j = Math.max(2, i - half); j < Math.min(n, i + half); j++) {
      if (Math.abs(j - i) <= 2) continue;
      const w = d2(j);
      s += w * w;
      k++;
    }
    const rms = Math.sqrt(s / Math.max(1, k));
    if (v > ratio * rms && i - last > half) {
      out.push(r3(i / rate));
      last = i;
    }
  }
  return out;
}
/** RMS level per window (linear), and its times. */
export function envelope(x: Float32Array, rate: number, win = 0.0025): { rms: Float32Array; step: number } {
  const w = Math.max(1, Math.round(win * rate));
  const n = Math.floor(x.length / w);
  const rms = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    let s = 0;
    for (let i = k * w; i < (k + 1) * w; i++) s += x[i] * x[i];
    rms[k] = Math.sqrt(s / w);
  }
  return { rms, step: w / rate };
}
export const toDb = (v: number) => (v > 1e-9 ? 20 * Math.log10(v) : -180);
/**
 * At each edit point, whether the sound jumps: a click within ±8 ms, and how fast the level changes there (`rampMs`:
 * the time the peak envelope takes from 10% to 90% of the change, in or out; an instant start or stop is 0–3 ms, a
 * 12 ms fade about 10). The envelope is the peak over ±4 ms, so a low voice's own cycles don't read as steps. Edits
 * where the level barely changes (under 6 dB) or nothing is heard (under −50 dBFS) have no ramp (null). Pure.
 */
export function editPointProblems(x: Float32Array, rate: number, edits: number[]): { at: number; click: boolean; rampMs: number | null; abrupt: boolean }[] {
  const out: { at: number; click: boolean; rampMs: number | null; abrupt: boolean }[] = [];
  const half = Math.round(0.004 * rate);
  const span = Math.round(0.03 * rate);
  const peakAt = (i: number) => {
    let m = 0;
    for (let j = Math.max(0, i - half); j <= Math.min(x.length - 1, i + half); j++) m = Math.max(m, Math.abs(x[j]));
    return m;
  };
  for (const e of edits) {
    const clicks = clickTimes(x, rate, { from: e - 0.008, to: e + 0.008 });
    const c = Math.round(e * rate);
    const a = Math.max(0, c - span);
    const b = Math.min(x.length - 1, c + span);
    const env: number[] = [];
    for (let i = a; i <= b; i += 24) env.push(peakAt(i));
    const before = env.slice(0, Math.floor(env.length * 0.25));
    const after = env.slice(Math.ceil(env.length * 0.75));
    const pre = before.reduce((s, v) => s + v, 0) / Math.max(1, before.length);
    const post = after.reduce((s, v) => s + v, 0) / Math.max(1, after.length);
    const hi = Math.max(pre, post);
    const base = Math.min(pre, post);
    let rampMs: number | null = null;
    if (hi > 0.003 && toDb(hi) - toDb(Math.max(base, 1e-6)) >= 6) {
      const rising = post > pre;
      const level = (f: number) => base + (hi - base) * f;
      const seq = rising ? env : [...env].reverse();
      const i10 = seq.findIndex((v) => v >= level(0.1));
      const i90 = seq.findIndex((v) => v >= level(0.9));
      rampMs = i10 >= 0 && i90 >= i10 ? r2(((i90 - i10) * 24 * 1000) / rate) : 0;
    }
    out.push({ at: e, click: clicks.length > 0, rampMs, abrupt: clicks.length > 0 || (rampMs !== null && rampMs < 5) });
  }
  return out;
}
/** The largest level change in dB between consecutive `win` windows above `floorDb` (envelope smoothness). Pure. */
export function maxSlopeDb(x: Float32Array, rate: number, o: { from?: number; to?: number; win?: number; floorDb?: number } = {}): { db: number; at: number } {
  const { rms, step } = envelope(x, rate, o.win ?? 0.05);
  const a = Math.max(1, Math.floor((o.from ?? 0) / step));
  const b = Math.min(rms.length, Math.ceil((o.to ?? rms.length * step) / step));
  const floor = o.floorDb ?? -50;
  let best = { db: 0, at: 0 };
  for (let k = a; k < b; k++) {
    const p = toDb(rms[k - 1]);
    const q = toDb(rms[k]);
    if (Math.max(p, q) < floor) continue;
    const d = Math.abs(Math.max(q, floor - 10) - Math.max(p, floor - 10));
    if (d > best.db) best = { db: r2(d), at: r3(k * step) };
  }
  return best;
}
/** Level (dBFS RMS) over a stretch. */
export function levelDb(x: Float32Array, rate: number, from: number, to: number): number {
  const a = Math.max(0, Math.floor(from * rate));
  const b = Math.min(x.length, Math.ceil(to * rate));
  let s = 0;
  for (let i = a; i < b; i++) s += x[i] * x[i];
  return r2(toDb(Math.sqrt(s / Math.max(1, b - a))));
}
/** True peak (dBTP), 4× oversampled with a Catmull-Rom curve through the samples (close to ITU-R BS.1770 for music). */
export function truePeakDb(channels: Float32Array[]): number {
  let peak = 0;
  for (const x of channels)
    for (let i = 1; i + 2 < x.length; i++) {
      const p0 = x[i - 1];
      const p1 = x[i];
      const p2 = x[i + 1];
      const p3 = x[i + 2];
      peak = Math.max(peak, Math.abs(p1));
      for (const t of [0.25, 0.5, 0.75]) {
        const v = 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);
        peak = Math.max(peak, Math.abs(v));
      }
    }
  return r2(toDb(peak));
}

/* ---------- Music: introduced and ended over musical lengths ---------- */
/**
 * How the music comes in and goes out, from its tempo: in over two beats (at least 0.4 s); out over a whole bar
 * ending with the video (or the end card), starting on a beat so it reads as a phrase ending, never a chop. Music that
 * ends on its own before the video ends keeps its own ending (a short tail fade only). Pure.
 */
export function musicShape(o: { musicSeconds: number; total: number; bpm?: number | null; beats?: number[]; cardSeconds?: number; startsAt?: number }): { fadeIn: number; fadeOut: number; duration: number; natural: boolean } {
  const beat = o.bpm && o.bpm > 30 ? 60 / o.bpm : o.beats && o.beats.length > 2 ? (o.beats[o.beats.length - 1] - o.beats[0]) / (o.beats.length - 1) : 0.5;
  const at = o.startsAt ?? 0;
  const room = Math.max(0.5, o.total - at);
  const fadeIn = r2(clamp(beat * 2, 0.4, 2));
  if (o.musicSeconds > 0 && o.musicSeconds <= room + 0.25) return { fadeIn, fadeOut: r2(Math.min(0.3, o.musicSeconds / 4)), duration: r3(Math.min(o.musicSeconds, room)), natural: true };
  let fadeOut = clamp(beat * 4, 1.5, 4);
  if (o.cardSeconds) fadeOut = Math.max(fadeOut, Math.min(4, o.cardSeconds));
  fadeOut = Math.min(fadeOut, room / 2);
  // Start the fade on a beat (from the detected beats when there are any).
  let start = at + room - fadeOut;
  const near = (o.beats || []).filter((b) => b >= start - beat && b <= start + 1e-6).pop();
  if (near !== undefined && at + room - near <= Math.min(4.5, room / 2 + beat)) start = near;
  return { fadeIn, fadeOut: r2(at + room - start), duration: r3(room), natural: false };
}

/* ====================================================================================================================
 * 5. The whole check, and the fixes
 * ================================================================================================================== */

export interface QualityReport {
  platforms: Platform[];
  ui: Overlap[];
  design: Problem[];
  intro: Problem[];
  transitions: Problem[];
  audio: Problem[];
  /** Counts for the review's MEASURED block. */
  facts: Record<string, any>;
}
export interface QualityOpts {
  platforms?: (Platform | string)[] | null;
  measure?: MeasureFn;
}
/** Every guardrail on a project, measured. Pure. */
export function checkQuality(p: Project, o: QualityOpts = {}): QualityReport {
  const W = p.settings.width;
  const H = p.settings.height;
  const platforms = platformsFor(W, H, o.platforms as any);
  const els = overlayElements(p, o.measure);
  const zones = uiZones(platforms, W, H);
  const ui = uiOverlaps(els.filter((e) => e.rect).map((e) => ({ id: e.id, what: e.what, rect: e.rect! })), zones);
  const design = designProblems(p, els);
  const intro = introProblems(p, els);
  const tr = transitionsOf(p);
  const transitions = transitionProblems(tr);
  const audio = audioEdgeProblems(p);
  const popIns = intro.filter((x) => /pops in|vanishes/.test(x.problem)).length;
  return {
    platforms,
    ui,
    design,
    intro,
    transitions,
    audio,
    facts: {
      platforms: platforms.join(', '),
      ui_overlaps: new Set(ui.map((x) => x.id)).size,
      ui_detail: ui.slice(0, 4).map((x) => `${x.what} under ${x.platform} ${x.zone} (${Math.round(x.share * 100)}%)`),
      overlays: els.length,
      pop_ins: popIns,
      on_cut: intro.filter((x) => /the cut at/.test(x.problem)).length,
      unstaggered: intro.filter((x) => /stagger/.test(x.problem)).length,
      anim_too_fast_or_slow: intro.filter((x) => /too abrupt|too slow/.test(x.problem)).length,
      typefaces: new Set(els.filter((e) => e.clip.text).map((e) => e.clip.text!.font)).size,
      design_problems: design.length,
      transitions: tr.length,
      transition_problems: transitions.length,
      audio_edits_unfaded: audio.length
    }
  };
}
export interface FixReport {
  moved: number;
  shrunk: number;
  animated: number;
  retimed: number;
  staggered: number;
  wrapped: number;
  softened: number;
  transitions: number;
  unresolved: string[];
}
/**
 * Fix what the checks found, in place, keeping the person's own choices where they're inside the floor:
 * - design: lines over the measure are wrapped (balanced), hard boxes rounded, text with no contrast aid gets a soft
 *   shadow, leading clamped, tiny text raised to the label size;
 * - introductions: no animation → the role's eased one; lengths into range; an unmotivated element that lands within
 *   0.3 s of a hard cut moves to 0.3 s after it (keeping its end); elements arriving together are staggered 0.15 s;
 * - transitions: lengths into each kind's range and under 30% of the shorter shot, stacked or cheap ones become cuts;
 * - platform UI: every overlay is moved (or, as a last resort, shrunk) clear of the platforms' zones.
 * Pure (changes the project it's given). Returns what it did.
 */
export function fixQuality(p: Project, o: QualityOpts & { design?: boolean } = {}): FixReport {
  const rep: FixReport = { moved: 0, shrunk: 0, animated: 0, retimed: 0, staggered: 0, wrapped: 0, softened: 0, transitions: 0, unresolved: [] };
  const W = p.settings.width;
  const H = p.settings.height;
  const k = Math.min(W, H) / 1080;
  const ds = designSystem(W, H, { platforms: platformsFor(W, H, o.platforms as any) });
  const total = projectDuration(p);
  const capT = p.tracks.find((t) => t.kind === 'video' && t.name.toLowerCase() === 'captions');
  // Design.
  for (const e of overlayElements(p, o.measure)) {
    const st = e.clip.text;
    if (!st) continue;
    const role = (['display', 'title', 'body', 'caption', 'label', 'cta'].includes(e.role) ? e.role : 'title') as TypeRole;
    const measure = role === 'caption' ? 42 : ds.measure[role] + 6;
    if (Math.max(...st.text.split('\n').map((l) => l.length)) > measure) {
      st.text = wrapBalanced(st.text, measure - 4, role === 'caption' ? 2 : 3);
      rep.wrapped++;
    }
    if (st.box && st.boxOpacity > 0) {
      const lh = st.size * st.lineHeight + st.boxPadding * 2;
      if (st.boxRadius < lh * 0.18) {
        st.boxRadius = Math.round(Math.max(lh * 0.28, 12 * k));
        rep.softened++;
      }
    }
    const aid = (st.box && st.boxOpacity >= 55) || (st.outline && st.outlineWidth >= 2) || (st.shadow && st.shadowBlur > 0);
    if (!aid) {
      Object.assign(st, { shadow: '#000000B3', shadowBlur: Math.round(st.size * 0.35), shadowY: Math.round(st.size * 0.06) });
      rep.softened++;
    }
    if (st.text.includes('\n')) st.lineHeight = clamp(st.lineHeight, 1.02, 1.4);
    if (st.size < 30 * k) st.size = Math.round(ds.size.label);
  }
  // Introductions.
  const cuts = hardCuts(p);
  const els = overlayElements(p, o.measure);
  for (const e of els) {
    const c = e.clip;
    const st = c.text;
    const len = e.end - e.start;
    if (st) {
      const role = (e.role in MOTION ? e.role : 'title') as keyof typeof MOTION;
      const prev = capT && c.trackId === capT.id ? neighbours(p, c).prev : undefined;
      const next = capT && c.trackId === capT.id ? neighbours(p, c).next : undefined;
      const m = MOTION[role];
      let did = false;
      if (st.animIn === 'none' && !(e.start < 0.02)) {
        st.animIn = prev ? 'fade' : m.in;
        did = true;
      }
      if (st.animOut === 'none' && e.end < total - 0.05) {
        st.animOut = next ? 'fade' : m.out;
        did = true;
      }
      // (Caption chunks that run on from one another hand over quickly; a block that starts or ends a phrase eases.)
      const lo = role === 'caption' ? (prev || next ? 0.06 : 0.1) : 0.2;
      const hi = Math.min(role === 'caption' ? (prev || next ? 0.12 : 0.4) : 1.0, Math.max(lo, len * 0.4));
      if (st.animDuration < lo - 1e-6 || st.animDuration > hi + 1e-6) {
        st.animDuration = r2(clamp(st.animDuration, lo, hi));
        did = true;
      }
      if (did) rep.animated++;
    } else if (e.role === 'pip' || e.role === 'sticker') {
      if (!c.trIn) {
        c.trIn = { type: 'dissolve', duration: Math.min(0.3, len / 4) };
        rep.animated++;
      }
      if (!c.trOut && e.end < total - 0.05) c.trOut = { type: 'dissolve', duration: Math.min(0.3, len / 4) };
    }
    if (!e.motivated) {
      const near = cuts.find((t) => Math.abs(e.start - t) < 0.3 - 1e-6);
      if (near !== undefined) {
        const to = r3(near + 0.3);
        if (e.end - to >= 0.8) {
          shiftStart(c, to);
          rep.retimed++;
        } else if (near - 0.3 - e.start > -0.3 && near - 0.3 >= 0 && e.end - (near - 0.3) >= 0.8) {
          shiftStart(c, r3(near - 0.3));
          rep.retimed++;
        } else rep.unresolved.push(`${e.what} sits too close to the cut at ${near} s to move.`);
      }
    }
  }
  const stag = overlayElements(p, o.measure).filter((e) => e.role !== 'caption');
  for (let i = 1; i < stag.length; i++) {
    const gap = stag[i].start - stag[i - 1].start;
    if (gap >= 0 && gap < 0.08 && stag[i].end - (stag[i - 1].start + 0.15) >= 0.6) {
      shiftStart(stag[i].clip, r3(stag[i - 1].start + 0.15));
      stag[i].start = stag[i].clip.start;
      rep.staggered++;
    }
  }
  // Transitions.
  const trs = transitionsOf(p).sort((a, b) => a.t - b.t);
  let lastT = -Infinity;
  for (const x of trs) {
    const c = p.clips.find((y) => y.id === x.id);
    if (!c?.trIn) continue;
    const [lo, hi] = TRANSITION_RANGE[c.trIn.type] || [0.1, 1];
    const room = Math.min(x.before, x.after) * 0.3;
    if (CHEAP_TRANSITIONS.has(c.trIn.type) || x.t - lastT < 1.2 || room < lo) {
      c.trIn = undefined;
      rep.transitions++;
      continue;
    }
    const d = r3(clamp(c.trIn.duration, lo, Math.min(hi, room)));
    if (Math.abs(d - c.trIn.duration) > 1e-3) {
      c.trIn.duration = d;
      rep.transitions++;
    }
    lastT = x.t;
  }
  // Platform UI.
  const plats = platformsFor(W, H, o.platforms as any);
  const zones = uiZones(plats, W, H);
  const safe = safeBox(plats, W, H);
  const meas = o.measure || estimateWidth;
  for (const e of overlayElements(p, o.measure)) {
    if (!e.rect) continue;
    if (!uiOverlaps([{ id: e.id, what: e.what, rect: e.rect }], zones, 0.005).length) continue;
    // Text wider than the safe box is wrapped to fit it first (a caption stays a caption, in its band).
    const st = e.clip.text;
    if (st && e.rect.w > safe.w && st.text.split(/\s+/).length >= 3) {
      const ws = st.text.replace(/\n/g, ' ').split(/\s+/);
      for (let lines = 2; lines <= 3; lines++) {
        const tryText = wrapBalanced(ws.join(' '), Math.ceil(ws.join(' ').length / lines) + 2, lines);
        if (Math.max(...tryText.split('\n').map((l) => meas(l, st))) + (st.box ? st.boxPadding * 2 : 0) <= safe.w) {
          st.text = tryText;
          rep.wrapped++;
          break;
        }
      }
      e.rect = textRect(p, e.clip, meas);
      if (!e.rect || !uiOverlaps([{ id: e.id, what: e.what, rect: e.rect }], zones, 0.005).length) continue;
    }
    const mv = clearOfZones(e.rect, zones, W, H, e.role === 'caption' ? 0.18 : 0.3);
    if (!mv) {
      rep.unresolved.push(`${e.what} can’t be moved clear of the platform’s buttons.`);
      continue;
    }
    const c = e.clip;
    c.props.x = Math.round(c.props.x + mv.dx);
    c.props.y = Math.round(c.props.y + mv.dy);
    for (const key of ['x', 'y'] as const) if (c.kf[key]?.length) c.kf[key] = c.kf[key]!.map((kk) => ({ ...kk, v: kk.v + (key === 'x' ? mv.dx : mv.dy) }));
    if (mv.scale < 1) {
      c.props.scale = r2(c.props.scale * mv.scale);
      rep.shrunk++;
    }
    rep.moved++;
  }
  return rep;
}
/** Move a clip's start later or earlier, keeping its end (text, shapes and stills: their in/out are their own time). */
function shiftStart(c: Clip, to: number) {
  const end = clipEnd(c);
  const d = to - c.start;
  c.start = to;
  if (c.kind === 'media') c.in = Math.max(0, c.in + d * c.speed);
  c.out = c.in + (end - to) * c.speed;
  // Keyframes are relative to the clip's start.
  for (const key of Object.keys(c.kf) as (keyof typeof c.kf)[]) if (c.kf[key]?.length) c.kf[key] = c.kf[key]!.map((kk) => ({ ...kk, t: Math.max(0, kk.t - d) }));
  if (c.text?.karaoke?.words?.length) c.text.karaoke.words = c.text.karaoke.words.map((w) => Math.max(0, w - d));
}
