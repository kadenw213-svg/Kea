// Rough cut for raw talking footage: take out long silences and filler words ("um", "uh", and "like" when it's
// filler) using the word timings in the media index, cutting only in the pauses between words (the same quiet runs
// the script aligner cuts in: pauses.ts), with a few frames of handle and a short audio crossfade at each cut.
// planRoughCut is pure (word timings + envelope in, cut ranges out) so it's tested on its own; applyRoughCut replaces
// clips on a draft project (inside store.commit) and is used by the rough_cut and social_cut tools in proEdit.ts.
import type { Word } from './scriptAlign';
import type { Project, Clip, MediaItem } from './model';
import { clipEnd, mediaOf, projectDuration, shiftKeys, EPS } from './model';
import { withLinked, isLocked } from './ops';
import { uid } from '../../lib/util';
import { ENV_RATE, quietRuns, type Env } from './pauses';

export interface RoughCutOptions {
  /** Quiet stretches longer than this (seconds) are cut down to the handles. Default 0.5. */
  silence?: number;
  /** Cut filler words (um, uh, er… and "like" used as filler). Default true. */
  fillers?: boolean;
  /** Seconds of pause kept on each side of a cut. Default 0.1 (3 frames at 30 fps). */
  handle?: number;
  /** Audio crossfade at each cut (seconds; 0 = none). Default 0.05. */
  crossfade?: number;
  /** Frame rate for the cut points (cuts land on whole frames from `origin`). Default 30. */
  fps?: number;
  /** Source time the frame grid starts from (the clip's in point). Default: the start of the range. */
  origin?: number;
}

export interface Cut {
  /** Source seconds removed: [start, end). */
  start: number;
  end: number;
  kind: 'silence' | 'filler';
  /** The filler words removed. */
  said?: string;
}

export interface CutPlan {
  cuts: Cut[];
  /** Source ranges kept, in order. */
  keep: [number, number][];
  /** Crossfade at each join: fades[k] is between keep[k] and keep[k + 1] (limited to the quiet around the cut). */
  fades: number[];
  silences: number;
  fillers: number;
  /** Seconds removed. */
  seconds: number;
  /** Fillers left in because there was no pause around them to cut in. */
  keptFillers: string[];
}

/* ---------- Filler words ---------- */

// "like" after these is a verb, a comparison or a quote ("I like", "looks like", "she was like"), never filler.
const LIKE_KEEP = new Set(
  'i you we they he she it its thats theres would wed id youd theyd hed shed dont doesnt didnt wont really just also look looks looked looking feel feels felt feeling seem seems seemed sound sounds sounded smell smells taste tastes something anything nothing everything more much most less thing things stuff kind sort be not what whats who whos is was are were am be been being'.split(' ')
);
const endsComma = (raw: string) => /,["”’)]*$/.test(raw);

/** Whether word i is a filler: um/uh/er (already flagged), or "like" used as filler. */
export function isFiller(words: Word[], i: number): boolean {
  const w = words[i];
  if (w.filler) return true;
  if (w.w !== 'like') return false;
  const prev = words[i - 1];
  const next = words[i + 1];
  if (prev && endsComma(prev.raw)) return true; // "so, like," / "it's, like, amazing"
  if (prev && LIKE_KEEP.has(prev.w)) return false; // "I like it", "looks like rain", "she was like"
  if (endsComma(w.raw)) return true; // "and like, it works"
  const before = prev ? w.t0 - prev.t1 : Infinity;
  const after = next ? next.t0 - w.t1 : Infinity;
  if (before >= 0.25 && after >= 0.15) return true; // a hesitation on its own
  return !!(prev?.filler || next?.filler); // "um like", "like uh"
}

/* ---------- The plan ---------- */

/**
 * Where to cut a source range [lo, hi]. Every cut edge sits in a pause: quiet on the envelope (when there is one)
 * and outside every word, fillers included, so no cut ever goes through a word. Silences longer than `silence` are cut
 * down to `handle` either side; a filler is cut from the pause after the word before it to the pause before the word
 * after it, keeping `handle` of pause on both sides. Cut edges land on whole frames.
 */
export function planRoughCut(words: Word[], env: Env | null, range: [number, number], o: RoughCutOptions = {}): CutPlan {
  const [lo, hi] = range;
  const silence = Math.max(0.1, o.silence ?? 0.5);
  const handle = Math.max(0, Math.min(1, o.handle ?? 0.1));
  const xf = Math.max(0, o.crossfade ?? 0.05);
  const fps = Math.max(1, o.fps || 30);
  const origin = o.origin ?? lo;
  const frame = 1 / fps;
  const ws = words.filter((w) => w.t1 > lo && w.t0 < hi).sort((a, b) => a.t0 - b.t0);
  const fill = ws.map((_, i) => o.fillers !== false && isFiller(ws, i));
  const spans = ws.map((w) => [w.t0, w.t1] as [number, number]);

  /** Pauses inside [a, b]: quiet on the envelope, minus every word; blips under 80 ms that no word covers join up. */
  const quiet = (a: number, b: number): [number, number][] => {
    a = Math.max(lo, a);
    b = Math.min(hi, b);
    if (b - a <= 1e-6) return [];
    let runs: [number, number][] = env ? quietRuns(env, a, b, 0) : [[a, b]];
    runs = runs.map(([x, y]) => [Math.max(a, x), Math.min(b, y)] as [number, number]).filter(([x, y]) => y - x > 1e-6);
    for (const [w0, w1] of spans) runs = runs.flatMap(([x, y]): [number, number][] => (w1 <= x || w0 >= y ? [[x, y]] : ([[x, w0], [w1, y]] as [number, number][]).filter(([u, v]) => v - u > 1e-6)));
    const out: [number, number][] = [];
    for (const r of runs) {
      const last = out[out.length - 1];
      if (last && r[0] - last[1] < 0.08 && !spans.some(([w0, w1]) => w0 < r[0] && w1 > last[1])) last[1] = r[1];
      else out.push([r[0], r[1]]);
    }
    return out;
  };
  /** The whole frame inside [a, b] nearest `prefer`, or null if there's none. */
  const gridIn = (a: number, b: number, prefer: number): number | null => {
    const k0 = Math.ceil((a - origin) * fps - 1e-6);
    const k1 = Math.floor((b - origin) * fps + 1e-6);
    if (k1 < k0) return null;
    return origin + Math.max(k0, Math.min(k1, Math.round((prefer - origin) * fps))) / fps;
  };

  const cuts: (Cut & { fade: number })[] = [];
  const keptFillers: string[] = [];
  const cutSilences = (a: number, b: number, hasPrev: boolean, hasNext: boolean) => {
    for (const [q0, q1] of quiet(a, b)) {
      if (q1 - q0 < silence) continue;
      const s = !hasPrev && q0 <= lo + 1e-6 ? lo : gridIn(q0, q1, q0 + handle);
      const e = !hasNext && q1 >= hi - 1e-6 ? hi : gridIn(q0, q1, q1 - handle);
      if (s === null || e === null || e - s < frame - 1e-6) continue;
      cuts.push({ start: s, end: e, kind: 'silence', fade: Math.min(xf, 2 * (q1 - s), 2 * (e - q0)) });
    }
  };

  let prev = -1;
  for (let j = 0; j <= ws.length; j++) {
    if (j < ws.length && fill[j]) continue;
    const hasPrev = prev >= 0;
    const hasNext = j < ws.length;
    const a = hasPrev ? ws[prev].t1 : lo;
    const b = hasNext ? ws[j].t0 : hi;
    const fl = ws.slice(prev + 1, j);
    prev = j;
    if (!fl.length) {
      cutSilences(a, b, hasPrev, hasNext);
      continue;
    }
    // Fillers: from the pause after the word before them to the pause before the word after them.
    const qb = hasPrev ? quiet(a, fl[0].t0)[0] : null;
    const qa = hasNext ? quiet(fl[fl.length - 1].t1, b).slice(-1)[0] : null;
    const s = hasPrev ? (qb ? gridIn(qb[0], qb[1], qb[0] + handle) : null) : lo;
    const e = hasNext ? (qa ? gridIn(qa[0], qa[1], qa[1] - handle) : null) : hi;
    if (s !== null && e !== null && e - s >= frame - 1e-6) {
      cuts.push({ start: s, end: e, kind: 'filler', said: fl.map((w) => w.raw.replace(/[,.;:!?…]+$/, '')).join(' '), fade: Math.min(xf, qb ? 2 * (qb[1] - s) : xf, qa ? 2 * (e - qa[0]) : xf) });
      continue;
    }
    // No pause to cut in around them: keep the fillers and treat them as words.
    keptFillers.push(...fl.map((w) => w.raw));
    const bounds = [a, ...fl.flatMap((w) => [w.t0, w.t1]), b];
    for (let k = 0; k < bounds.length; k += 2) cutSilences(bounds[k], bounds[k + 1], hasPrev || k > 0, hasNext || k < bounds.length - 2);
  }

  cuts.sort((x, y) => x.start - y.start);
  // What's left between cuts; a sliver under a frame joins the cuts around it.
  const merged: (Cut & { fade: number })[] = [];
  for (const c of cuts) {
    const last = merged[merged.length - 1];
    if (last && c.start - last.end < frame - 1e-6) {
      last.end = Math.max(last.end, c.end);
      if (c.kind === 'filler') {
        last.kind = 'filler';
        last.said = [last.said, c.said].filter(Boolean).join(' ');
      }
      last.fade = Math.min(last.fade, c.fade);
    } else merged.push({ ...c });
  }
  const keep: [number, number][] = [];
  const fades: number[] = [];
  let at = lo;
  for (const c of merged) {
    if (c.start - at > 1e-6) {
      if (keep.length) fades.push(merged[merged.indexOf(c) - 1].fade);
      keep.push([at, c.start]);
    }
    at = c.end;
  }
  if (hi - at > 1e-6) {
    if (keep.length) fades.push(merged[merged.length - 1].fade);
    keep.push([at, hi]);
  }
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  return {
    cuts: merged.map(({ fade: _f, ...c }) => c),
    keep,
    fades: fades.map((f) => r3(Math.max(0, f))),
    silences: merged.filter((c) => c.kind === 'silence').length,
    fillers: merged.filter((c) => c.kind === 'filler').length,
    seconds: r3(merged.reduce((n, c) => n + c.end - c.start, 0)),
    keptFillers
  };
}

/* ---------- Emphasis (for punch-ins) ---------- */

const PLAIN = new Set('a an the and or but so to of in on at for with from by as is are was were be it its this that i you we they he she my your our their me us them just very really do did not no'.split(' '));

/**
 * Words said with emphasis, as source seconds of their starts: louder than the speaker's usual level (from the
 * envelope) or ending in "!", at least `minGap` seconds apart, loudest first, then in time order.
 */
export function emphasisTimes(words: Word[], env: Env | null, o: { minGap?: number; max?: number; minDb?: number; from?: number } = {}): number[] {
  const minGap = o.minGap ?? 2.5;
  const minDb = o.minDb ?? 3;
  const ws = words.filter((w) => !w.filler && w.t0 >= (o.from ?? 0));
  const loud = (w: Word) => {
    if (!env) return 0;
    const f0 = Math.max(0, Math.floor(w.t0 * ENV_RATE));
    const f1 = Math.min(env.db.length - 1, Math.ceil(w.t1 * ENV_RATE));
    let m = -Infinity;
    for (let f = f0; f <= f1; f++) m = Math.max(m, env.db[f]);
    return Number.isFinite(m) ? m : 0;
  };
  const levels = ws.map(loud);
  const sorted = [...levels].sort((a, b) => a - b);
  const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
  const scored = ws
    .map((w, i) => ({ t: w.t0, s: (env ? levels[i] - median : 0) + (/!["”’)]*$/.test(w.raw) ? 6 : 0) - (PLAIN.has(w.w) ? 4 : 0) }))
    .filter((x) => x.s >= minDb)
    .sort((a, b) => b.s - a.s);
  const picked: number[] = [];
  for (const x of scored) {
    if (picked.some((t) => Math.abs(t - x.t) < minGap)) continue;
    picked.push(x.t);
    if (o.max && picked.length >= o.max) break;
  }
  return picked.sort((a, b) => a - b);
}

/* ---------- On the timeline ---------- */

export interface RoughCutResult {
  before: number;
  after: number;
  clipsCut: number;
  pieces: number;
  silences: number;
  fillers: number;
  seconds: number;
  removed: { media: string; at: number; seconds: number; kind: 'silence' | 'filler'; said?: string }[];
  keptFillers: string[];
  notes: string[];
}

/**
 * Rough-cut clips on a draft project: each clip with its linked partners (picture and sound) is replaced by the kept
 * pieces back to back, with a crossfade on the sound at each join, and everything after it on the timeline moves up by
 * the time removed. `planFor` gives the plan for a clip's source range (null = not indexed).
 */
export function applyRoughCut(
  p: Project,
  planFor: (media: MediaItem, range: [number, number], fps: number) => CutPlan | null,
  o: { clipIds?: string[]; mediaId?: string } = {}
): RoughCutResult {
  const before = projectDuration(p);
  const res: RoughCutResult = { before, after: before, clipsCut: 0, pieces: 0, silences: 0, fillers: 0, seconds: 0, removed: [], keptFillers: [], notes: [] };
  const kindOf = (c: Clip) => p.tracks.find((t) => t.id === c.trackId)?.kind;
  const seen = new Set<string>();
  const groups: Clip[][] = [];
  for (const c of p.clips) {
    if (seen.has(c.id) || c.kind !== 'media' || c.freeze !== undefined) continue;
    const g = withLinked(p, [c.id]).map((id) => p.clips.find((x) => x.id === id)!).filter((x) => x.kind === 'media');
    g.forEach((x) => seen.add(x.id));
    const main = g.find((x) => kindOf(x) === 'video') || g[0];
    const m = mediaOf(p, main);
    if (!m || m.kind === 'image' || !m.hasAudio) continue;
    if (o.clipIds?.length && !g.some((x) => o.clipIds!.includes(x.id))) continue;
    if (o.mediaId && main.mediaId !== o.mediaId) continue;
    if (g.some((x) => isLocked(p, x))) {
      res.notes.push(`${main.name} is on a locked track, so it was left alone.`);
      continue;
    }
    if (g.some((x) => x.speed !== 1 || x.reverse || x.ramp?.length)) {
      res.notes.push(`${main.name} has a speed change, so it was left alone.`);
      continue;
    }
    if (g.some((x) => x.mediaId !== main.mediaId || Math.abs(x.start - main.start) > 1e-3 || Math.abs(x.in - main.in) > 1e-3 || Math.abs(x.out - main.out) > 1e-3)) {
      res.notes.push(`${main.name}'s picture and sound don't line up (a J or L cut?), so it was left alone.`);
      continue;
    }
    groups.push([main, ...g.filter((x) => x !== main)]);
  }
  // Later clips first, so moving what follows never moves a clip still to be cut.
  groups.sort((a, b) => b[0].start - a[0].start);
  for (const g of groups) {
    const main = g[0];
    const m = mediaOf(p, main)!;
    const plan = planFor(m, [main.in, main.out], p.settings.fps);
    if (!plan) {
      res.notes.push(`${m.name} has no transcript yet (index_media needs a speech model from Settings → Voice typing), so it was left alone.`);
      continue;
    }
    if (!plan.cuts.length) continue;
    if (!plan.keep.length) {
      res.notes.push(`${m.name}: no speech was found in ${main.name}, so nothing was cut.`);
      continue;
    }
    const oldStart = main.start;
    const oldEnd = clipEnd(main);
    const ids = new Set(g.map((x) => x.id));
    const overlapping = p.clips.filter((x) => !ids.has(x.id) && x.trackId !== main.trackId && x.start > oldStart + EPS && x.start < oldEnd - EPS && !isLocked(p, x));
    p.clips = p.clips.filter((x) => !ids.has(x.id));
    let at = oldStart;
    let prevPieces: Clip[] = [];
    const made = new Set<string>();
    plan.keep.forEach(([a, b], k) => {
      const link = g.length > 1 ? uid() : undefined;
      const pieces: Clip[] = [];
      for (const x of g) {
        const n: Clip = structuredClone(x);
        n.id = uid();
        n.linkId = link;
        n.in = a;
        n.out = b;
        n.start = at;
        shiftKeys(n, a - x.in);
        if (k > 0) {
          n.trIn = undefined;
          n.props.fadeIn = 0;
        }
        if (k < plan.keep.length - 1) {
          n.trOut = undefined;
          n.props.fadeOut = 0;
        }
        if (k > 0 && kindOf(x) === 'audio') {
          const before = prevPieces.find((y) => y.trackId === x.trackId);
          const d = Math.min(plan.fades[k - 1] ?? 0, b - a, before ? before.out - before.in : 0);
          if (d >= 0.01) n.trIn = { type: 'dissolve', duration: Math.round(d * 1000) / 1000 };
        }
        pieces.push(n);
      }
      p.clips.push(...pieces);
      pieces.forEach((x) => made.add(x.id));
      prevPieces = pieces;
      at += b - a;
    });
    const removed = oldEnd - at;
    for (const x of p.clips) if (!made.has(x.id) && x.start >= oldEnd - EPS && !isLocked(p, x)) x.start = Math.max(0, x.start - removed);
    for (const mk of p.markers) if (mk.t >= oldEnd - EPS) mk.t = Math.max(0, mk.t - removed);
    if (overlapping.length) res.notes.push(`${overlapping.length} clip${overlapping.length === 1 ? '' : 's'} on other tracks over ${main.name} stayed where ${overlapping.length === 1 ? 'it was' : 'they were'}; check ${overlapping.length === 1 ? 'it' : 'them'} against the new cut.`);
    res.clipsCut++;
    res.pieces += plan.keep.length;
    res.silences += plan.silences;
    res.fillers += plan.fillers;
    res.seconds += plan.seconds;
    res.keptFillers.push(...plan.keptFillers);
    for (const c of plan.cuts) res.removed.push({ media: m.name, at: Math.round(c.start * 100) / 100, seconds: Math.round((c.end - c.start) * 100) / 100, kind: c.kind, ...(c.said ? { said: c.said } : {}) });
  }
  res.removed.sort((x, y) => x.at - y.at);
  res.seconds = Math.round(res.seconds * 100) / 100;
  res.after = projectDuration(p);
  return res;
}
