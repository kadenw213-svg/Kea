// Shot matching (Kea 0.150, research/video-quality-2026-12-10.md §1.10): before a look goes on, every shot is matched
// to a hero shot's exposure, white balance and saturation, so AI clips from different takes don't jump in brightness
// or colour from cut to cut. The corrections are in the editor's own grade (exposure stops, temperature, tint,
// saturation), worked out backwards from the grade's maths in effects.ts. Pure.
import type { Colour } from './model';

export interface ShotStats {
  /** Median luma, % (0-100). */
  median: number;
  /** Mid-tone average per channel, % (0-100). */
  r: number;
  g: number;
  b: number;
  /** Average saturation, %. */
  saturation: number;
}

/** Inside these the shot already matches (the report's tolerances: ±0.3 EV, a small cast, ±10% saturation). */
const TOL = { ev: 0.3, cast: 1.5, sat: 0.1 };
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const r2 = (v: number) => Math.round(v * 100) / 100;

/**
 * The grade that brings `shot` to `hero`: exposure in stops (at most ±1: more means the shot should be made again),
 * temperature and tint (the grade adds temperature·0.08 to red and takes it from blue; tint takes 0.08 from green and
 * adds 0.04 to red and blue), saturation as a percentage change. Zero where it already matches. Pure.
 */
export function matchGrade(shot: ShotStats, hero: ShotStats): Partial<Colour> & { far?: boolean } {
  const out: Partial<Colour> & { far?: boolean } = {};
  const ev = Math.log2(Math.max(1, hero.median) / Math.max(1, shot.median));
  if (Math.abs(ev) > TOL.ev) out.exposure = r2(clamp(ev, -1, 1));
  if (Math.abs(ev) > 1) out.far = true;
  const rb = (hero.r - hero.b - (shot.r - shot.b)) / 100;
  if (Math.abs(rb * 100) > TOL.cast) out.temperature = Math.round(clamp((rb / 0.16) * 100, -40, 40));
  const gm = (hero.g - (hero.r + hero.b) / 2 - (shot.g - (shot.r + shot.b) / 2)) / 100;
  if (Math.abs(gm * 100) > TOL.cast) out.tint = Math.round(clamp((-gm / 0.12) * 100, -40, 40));
  if (shot.saturation > 1 && hero.saturation > 1) {
    const k = hero.saturation / shot.saturation - 1;
    if (Math.abs(k) > TOL.sat) out.saturation = Math.round(clamp(k * 100, -30, 30));
  }
  return out;
}

/** Add a correction to a clip's colour (the look stays on top). Pure. */
export function addGrade(c: Colour, d: Partial<Colour>): Colour {
  const o = { ...c };
  for (const k of ['exposure', 'temperature', 'tint', 'saturation'] as (keyof Colour)[]) if (typeof d[k] === 'number') o[k] = r2(clamp((o[k] || 0) + (d[k] as number), k === 'exposure' ? -3 : -100, k === 'exposure' ? 3 : 100));
  return o;
}

/** The hero: the shot with the most screen time (ties: the first). Pure. */
export function heroOf<T extends { id: string; seconds: number }>(shots: T[]): T | undefined {
  return shots.reduce<T | undefined>((a, s) => (!a || s.seconds > a.seconds + 1e-6 ? s : a), undefined);
}
