// Video layouts (Kea 0.150): split screens, picture-in-picture, grids, close-up framing, filling a new aspect with a
// smart crop, and the platforms' safe zones. Pure maths on the project's own clip settings (scale, x, y, crop), so
// both renderers draw it and the tests check it directly.
//
// How the renderers place a clip: its picture is first fitted inside the frame (fit = min(W/mw, H/mh), drawn
// mw·fit × mh·fit around the frame centre), then scaled by scale/100 about its centre, then moved by (x, y). A crop cuts
// a share of the picture off each side WITHOUT re-centring it: the visible part stays where it was in the picture.
import type { Clip, Crop, Project } from './model';

export interface Rect {
  /** Left and top edges and size, in project pixels. */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Placement {
  scale: number;
  x: number;
  y: number;
  crop: Crop;
}

const r1 = (v: number) => Math.round(v * 10) / 10;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * Settings that make a picture of mw×mh fill `rect` of a W×H frame, cropping what spills over (cover) or fitting it
 * inside with bars (fit). focus (0-1 across the picture, default the middle) chooses which part stays when cropping:
 * a face, a product. Pure.
 */
export function placeInRect(mw: number, mh: number, W: number, H: number, rect: Rect, mode: 'cover' | 'fit' = 'cover', focus: { x?: number; y?: number } = {}): Placement {
  mw = Math.max(1, mw || W);
  mh = Math.max(1, mh || H);
  const fit = Math.min(W / mw, H / mh);
  const dw = mw * fit;
  const dh = mh * fit;
  const k = mode === 'cover' ? Math.max(rect.w / dw, rect.h / dh) : Math.min(rect.w / dw, rect.h / dh);
  const shownW = dw * k;
  const shownH = dh * k;
  const crop: Crop = { left: 0, right: 0, top: 0, bottom: 0 };
  if (mode === 'cover') {
    const fx = Math.max(0, Math.min(1, focus.x ?? 0.5));
    const fy = Math.max(0, Math.min(1, focus.y ?? 0.5));
    const ox = Math.max(0, 1 - rect.w / shownW);
    const oy = Math.max(0, 1 - rect.h / shownH);
    // Put the focus point as near the middle of the cell as the overflow allows.
    const left = Math.max(0, Math.min(ox, fx - (1 - ox) / 2));
    const top = Math.max(0, Math.min(oy, fy - (1 - oy) / 2));
    crop.left = r3(left * 100);
    crop.right = r3((ox - left) * 100);
    crop.top = r3(top * 100);
    crop.bottom = r3((oy - top) * 100);
  }
  const l = crop.left / 100;
  const r = crop.right / 100;
  const t = crop.top / 100;
  const b = crop.bottom / 100;
  // The visible part's centre sits at k·dw·(l − r)/2 from the picture's centre (crop doesn't re-centre).
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  return { scale: r3(k * 100), x: r1(cx - W / 2 - (k * dw * (l - r)) / 2), y: r1(cy - H / 2 - (k * dh * (t - b)) / 2), crop };
}

/** Where a placed picture actually shows on the frame (for tests and hit-checks). Pure. */
export function shownRect(mw: number, mh: number, W: number, H: number, pl: Placement): Rect {
  const fit = Math.min(W / mw, H / mh);
  const dw = mw * fit;
  const dh = mh * fit;
  const s = pl.scale / 100;
  const l = pl.crop.left / 100;
  const r = pl.crop.right / 100;
  const t = pl.crop.top / 100;
  const b = pl.crop.bottom / 100;
  const x0 = W / 2 + pl.x + s * (-dw / 2 + dw * l);
  const y0 = H / 2 + pl.y + s * (-dh / 2 + dh * t);
  return { x: x0, y: y0, w: s * dw * (1 - l - r), h: s * dh * (1 - t - b) };
}

export type LayoutKind = 'full' | 'split2' | 'split3' | 'grid' | 'pip' | 'closeup';
export const LAYOUT_KINDS: { id: LayoutKind; label: string; hint: string }[] = [
  { id: 'split2', label: 'Split screen (2)', hint: 'Two pictures side by side (stacked on a tall frame).' },
  { id: 'split3', label: 'Split screen (3)', hint: 'Three pictures in a row (stacked on a tall frame).' },
  { id: 'grid', label: 'Grid', hint: 'Up to nine pictures in an even grid.' },
  { id: 'pip', label: 'Picture in picture', hint: 'The first fills the frame; the second sits small in a corner.' },
  { id: 'closeup', label: 'Close-up', hint: 'Crops in on the subject (a product, a face) to fill the frame.' },
  { id: 'full', label: 'Fill the frame', hint: 'Each picture fills the whole frame, cropping what spills over.' }
];

export interface LayoutOpts {
  /** Gap between cells, project pixels (default 1% of the short side). */
  gap?: number;
  /** pip: which corner and how big (share of the frame width, default 0.3). */
  corner?: 'tl' | 'tr' | 'bl' | 'br';
  size?: number;
  /** Margin from the edges for pip (project pixels, default 4% of the short side). */
  margin?: number;
  /** closeup: how far in (1.3 = 30% closer). */
  zoom?: number;
}

/** The cells of a layout for n pictures on a W×H frame (tall frames stack splits vertically). Pure. */
export function layoutRects(kind: LayoutKind, n: number, W: number, H: number, o: LayoutOpts = {}): Rect[] {
  const short = Math.min(W, H);
  const gap = Math.max(0, o.gap ?? Math.round(short * 0.01));
  const tall = H > W;
  const row = (count: number): Rect[] => {
    if (tall) {
      const h = (H - gap * (count - 1)) / count;
      return Array.from({ length: count }, (_, i) => ({ x: 0, y: i * (h + gap), w: W, h }));
    }
    const w = (W - gap * (count - 1)) / count;
    return Array.from({ length: count }, (_, i) => ({ x: i * (w + gap), y: 0, w, h: H }));
  };
  switch (kind) {
    case 'split2':
      return row(2);
    case 'split3':
      return row(3);
    case 'grid': {
      const k = Math.max(1, Math.min(9, n));
      const cols = Math.ceil(Math.sqrt(k));
      const rows = Math.ceil(k / cols);
      const w = (W - gap * (cols - 1)) / cols;
      const h = (H - gap * (rows - 1)) / rows;
      return Array.from({ length: k }, (_, i) => ({ x: (i % cols) * (w + gap), y: Math.floor(i / cols) * (h + gap), w, h }));
    }
    case 'pip': {
      const size = Math.max(0.1, Math.min(0.6, o.size ?? 0.3));
      const m = o.margin ?? Math.round(short * 0.04);
      const w = W * size;
      const h = tall ? w * (16 / 9) * 0.5625 : w * (H / W);
      const c = o.corner || 'br';
      const x = c === 'tl' || c === 'bl' ? m : W - m - w;
      const y = c === 'tl' || c === 'tr' ? m : H - m - h;
      return [{ x: 0, y: 0, w: W, h: H }, { x, y, w, h }];
    }
    default:
      return Array.from({ length: Math.max(1, n) }, () => ({ x: 0, y: 0, w: W, h: H }));
  }
}

/**
 * Place picture clips in a layout: each clip's scale, position and crop so it fills its cell. Returns the cells used.
 * The clips keep their own time; put them on separate tracks for them to show together. closeup zooms each clip in
 * about its focus. Clears any position/scale animation the clip had. Pure (changes the clips).
 */
export function applyLayout(p: Project, clips: Clip[], kind: LayoutKind, o: LayoutOpts & { focus?: { x?: number; y?: number }[] } = {}): Rect[] {
  const W = p.settings.width;
  const H = p.settings.height;
  const rects = layoutRects(kind, clips.length, W, H, o);
  clips.forEach((c, i) => {
    const m = c.mediaId ? p.media.find((x) => x.id === c.mediaId) : undefined;
    const mw = m?.width || W;
    const mh = m?.height || H;
    const rect = rects[Math.min(i, rects.length - 1)];
    const focus = o.focus?.[i] || {};
    let pl = placeInRect(mw, mh, W, H, rect, 'cover', focus);
    if (kind === 'closeup') {
      // Cover the frame, then go in further about the focus.
      const z = Math.max(1, Math.min(3, o.zoom ?? 1.3));
      const big: Rect = { x: -((z - 1) * W) * (focus.x ?? 0.5), y: -((z - 1) * H) * (focus.y ?? 0.5), w: W * z, h: H * z };
      const cov = placeInRect(mw, mh, W, H, big, 'cover', focus);
      // (What spills past the frame is simply off screen.)
      pl = { ...cov, crop: cov.crop };
    }
    c.props.scale = pl.scale;
    c.props.x = pl.x;
    c.props.y = pl.y;
    c.crop = pl.crop;
    delete c.kf.scale;
    delete c.kf.x;
    delete c.kf.y;
  });
  return rects;
}

/**
 * The part of the frame that stays clear of a platform's own buttons and captions (TikTok, Reels and Shorts cover the
 * bottom ~20% and the right edge of a tall video). Text and captions belong inside it. Pure.
 */
export function safeArea(W: number, H: number, platform: 'tiktok' | 'reels' | 'shorts' | 'youtube' | 'auto' = 'auto'): Rect {
  const tall = H > W * 1.2;
  if (!tall || platform === 'youtube') return { x: W * 0.05, y: H * 0.05, w: W * 0.9, h: H * 0.9 };
  // Tall: about 13% off the top (status bar, tabs), 22% off the bottom (caption, sound), 12% off the right (buttons).
  const top = platform === 'shorts' ? 0.12 : 0.13;
  const bottom = platform === 'reels' ? 0.24 : 0.22;
  return { x: W * 0.06, y: H * top, w: W * (1 - 0.06 - 0.12), h: H * (1 - top - bottom) };
}

/** Move a text clip's centre (y offset from the frame centre) inside the safe area, given its height. Pure. */
export function clampToSafe(y: number, textH: number, W: number, H: number): number {
  const s = safeArea(W, H);
  const lo = s.y + textH / 2 - H / 2;
  const hi = s.y + s.h - textH / 2 - H / 2;
  return Math.round(Math.max(lo, Math.min(hi, y)));
}
