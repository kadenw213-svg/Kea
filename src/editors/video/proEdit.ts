// Professional editing operations and the tools Claude uses to drive them: J/L cuts, music ducking under speech,
// freeze frames, punch-in zooms, Ken Burns moves, title presets, captions, dialogue levelling, loudness normalisation
// (BS.1770, e.g. -14 LUFS for YouTube/TikTok) — and `edit_plan`, one high-level plan in editor language (storyline,
// B-roll, titles, captions, music, SFX, transitions, fades, J/L cuts, looks, zooms) applied as ONE undo step.
// Ops mutate a draft project (inside store.commit); tools wrap them. Loudness work renders audio, so it runs as a job.
import type { AssistantTool } from '../../store';
import type { AssistantEnv } from './assistant';
import type { Project, Clip, Track, MediaItem, TransitionType, TransitionDir, TextStyle, TextAnim, Keyframe, Ease, Colour, AudioFx } from './model';
import { aspectOf, baseClip, clipEnd, clipDuration, mediaOf, propAt, snapToFrame, projectDuration, neighbours, sourceTime, timelineAt, speedAt, RAMP_MIN, RAMP_MAX, TRANSITIONS, TRANSITION_DIRS, COLOUR_PRESETS, NEUTRAL_COLOUR, TEXT_ANIMS, EPS } from './model';
import { addTrack, clipsForMedia, overwrite, textClip, setTransition, defaultTransition, splitAt, trimStart, trimEnd, trimRange, partners, isLocked, withLinked } from './ops';
import { mediaKey } from './media';
import { getIndex } from './mediaIndex';
import { decodeRange, mixdown } from './audio';
import { measureBuffer } from './loudness';
import { buildMasks } from './segmentMask';
import { loadLut, getLut } from './lut';
import { AUDIO_PRESETS, reduceNoise } from './audioFx';
import { REFRAME_ASPECTS, sizeFor, trackFaces, applyReframe, type ReframeAspect, type FaceSample } from './reframe';
import { buildIndex } from './mediaIndex';
import { alignScript, alignmentSummary, roughCut, takeSegments, setAlignment, getAlignment, wordsOf, envOf, type Word } from './scriptAlign';
import { planRoughCut, applyRoughCut, emphasisTimes, type CutPlan, type RoughCutResult } from './roughCut';
import { startJob } from '../../lib/jobs';
import { uid } from '../../lib/util';
import { measurePicture } from './scopes';
import { renderStill } from './exporter';
import { timelineXml } from './timelineXml';
import { api } from '../../lib/api';
import { laneTrack, findTrackByName, type Lane } from './lanes';
import { styleById, withOverrides, snapToBeats, isFreeStyle, FREE_STYLE, STYLE_PRESETS, type StylePreset, type StyleOverrides, type CaptionLook } from './stylePresets';
import { caseText, checkQuality, designSystem, fixQuality, musicShape, platformsFor, roleStyle, wrapBalanced, type TypeRole } from './guardrails';
import { editFromNotes } from './craft';
import { restyleProject, restyleCaptions, addEndCard, adjustClip, type EndCard, type RestyleReport } from './restyle';
import { ADJUST_PRESETS } from './finish';
import { applyLayout, placeInRect, LAYOUT_KINDS, type LayoutKind } from './layouts';
import { detectBeats } from './beats';
import { synthSfx, synthRoomTone, wavOf, SFX_KINDS, type SfxKind } from './sfxSynth';
import type { AdjustFx } from './model';
import { matchGrade, addGrade, heroOf, type ShotStats } from './colourMatch';

/* ---------- Lanes: named tracks the plan writes to (lanes.ts) ---------- */

export { laneTrack, type Lane } from './lanes';

/* ---------- J / L cuts ---------- */

const audioPartner = (p: Project, c: Clip) =>
  p.tracks.find((t) => t.id === c.trackId)?.kind === 'audio' ? c : partners(p, c).find((x) => p.tracks.find((t) => t.id === x.trackId)?.kind === 'audio');

/**
 * Split edit at the cut where `incoming` starts. J: its sound starts `secs` early, under the end of the previous shot.
 * L: the previous shot's sound carries on `secs` into this one. Returns the seconds actually applied (limited by spare
 * source media and clip lengths); adds a short audio crossfade so the edit point is seamless.
 */
export function jlCut(p: Project, incoming: Clip, kind: 'J' | 'L', secs: number): number {
  const prev = neighbours(p, incoming).prev;
  if (!prev) throw new Error(`${incoming.name} doesn't start at a cut (nothing touches its start on that track).`);
  const ba = audioPartner(p, incoming);
  const aa = audioPartner(p, prev);
  if (!ba || !aa) throw new Error('Both shots need their linked sound for a J/L cut.');
  if (ba.trackId !== aa.trackId || Math.abs(clipEnd(aa) - ba.start) > 0.02) throw new Error('The two shots’ sound clips must touch on the same audio track.');
  let d: number;
  if (kind === 'J') {
    const [lo] = trimRange(p, ba, 'start');
    d = Math.max(0, Math.min(secs, -lo, clipDuration(aa) - 0.1));
    trimEnd(p, aa, -d);
    trimStart(p, ba, -d);
  } else {
    const [, hi] = trimRange(p, aa, 'end');
    d = Math.max(0, Math.min(secs, hi, clipDuration(ba) - 0.1));
    trimStart(p, ba, d);
    trimEnd(p, aa, d);
  }
  if (d > 0.01) setTransition(p, ba.id, 'in', { type: 'dissolve', duration: 0.08 });
  return d;
}

/* ---------- Ducking ---------- */

/** Timeline spans where speech plays on the given audio tracks (clip spans minus indexed silences ≥ minGap). */
export function speechRanges(p: Project, tracks: Track[], minGap = 0.8): [number, number][] {
  const ids = new Set(tracks.map((t) => t.id));
  const spans: [number, number][] = [];
  for (const c of p.clips) {
    if (!ids.has(c.trackId) || c.kind !== 'media') continue;
    const m = mediaOf(p, c);
    let parts: [number, number][] = [[c.start, clipEnd(c)]];
    const sil = m ? getIndex(mediaKey(m))?.silences : undefined;
    if (sil && !c.reverse) {
      for (const s of sil) {
        if (s.end - s.start < minGap) continue;
        const a = timelineAt(c, s.start);
        const b = timelineAt(c, s.end);
        parts = parts.flatMap(([x, y]): [number, number][] => (b <= x || a >= y ? [[x, y]] : ([[x, a], [b, y]] as [number, number][]).filter(([u, v]) => v - u > 0.05)));
      }
    }
    spans.push(...parts);
  }
  spans.sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  for (const s of spans) {
    const last = out[out.length - 1];
    if (last && s[0] - last[1] < minGap) last[1] = Math.max(last[1], s[1]);
    else out.push([...s]);
  }
  return out;
}

/** Volume keyframes on a music clip that dip it by `depth` dB under each speech range. Replaces its volume animation. */
export function duckClip(c: Clip, ranges: [number, number][], depth = 14, attack = 0.25, release = 0.6) {
  const base = c.props.volume;
  const low = Math.max(-60, base - depth);
  const len = clipDuration(c);
  // Merge ranges closer than attack+release so the music doesn't bob up between sentences.
  const rs: [number, number][] = [];
  for (const [a0, b0] of ranges) {
    const a = a0 - c.start;
    const b = b0 - c.start;
    if (b <= 0 || a >= len) continue;
    const last = rs[rs.length - 1];
    if (last && a - last[1] < attack + release) last[1] = Math.max(last[1], b);
    else rs.push([a, b]);
  }
  if (!rs.length) {
    delete c.kf.volume;
    return 0;
  }
  const keys: Keyframe[] = [];
  const push = (t: number, v: number, ease: Ease = 'inOut') => {
    t = Math.max(0, Math.min(len, t));
    const last = keys[keys.length - 1];
    if (last && t <= last.t + 1e-3) last.v = v;
    else keys.push({ t, v, ease });
  };
  for (const [a, b] of rs) {
    push(a - attack, base);
    push(a, low);
    // (Speech that runs to the music's end keeps it down to the end: the release would be clamped onto the last key
    // and lift the music back up through the whole final line. Kea 0.151.)
    if (b + release >= len - 1e-3) {
      push(len, low);
      continue;
    }
    push(b, low);
    push(b + release, base);
  }
  c.kf.volume = keys;
  return rs.length;
}

/* ---------- Freeze frames, zooms, moves ---------- */

/** Hold the frame at timeline time `at` for `duration` s. ripple: push everything after it later (sync kept). */
export function freezeFrame(p: Project, c: Clip, at: number, duration: number, ripple = true): Clip {
  if (c.kind !== 'media' || mediaOf(p, c)?.kind !== 'video') throw new Error('Freeze frames need a video clip.');
  if (at < c.start - EPS || at > clipEnd(c) + EPS) throw new Error(`${at.toFixed(2)} s isn't inside ${c.name}.`);
  const fz: Clip = structuredClone(c);
  const src = sourceTime(c, at);
  for (const k of ['x', 'y', 'scale', 'rotation', 'opacity', 'blur'] as const) fz.props[k] = propAt(c, k, at);
  Object.assign(fz, { id: uid(), start: at, in: src, out: src + duration, speed: 1, reverse: false, freeze: src, ramp: undefined, linkId: undefined, trIn: undefined, trOut: undefined, kf: {}, name: `${c.name} (freeze)` });
  if (ripple) {
    splitAt(p, at);
    for (const x of p.clips) if (x.start >= at - EPS && !isLocked(p, x)) x.start += duration;
    for (const m of p.markers) if (m.t >= at - EPS) m.t += duration;
    p.clips.push(fz);
  } else overwrite(p, [fz]);
  return fz;
}

const keysWithout = (keys: Keyframe[] | undefined, a: number, b: number) => (keys || []).filter((k) => k.t < a - 1e-3 || k.t > b + 1e-3);
function placeKeys(c: Clip, prop: 'scale' | 'x' | 'y', add: Keyframe[]) {
  if (!add.length) return;
  const a = add[0].t;
  const b = add[add.length - 1].t;
  const keys = [...keysWithout(c.kf[prop], a, b), ...add].sort((u, v) => u.t - v.t);
  c.kf[prop] = keys;
}

/** Punch-in: zoom to `scale` % (optionally re-centred on x/y) at `at` (timeline s) for `duration` s (default: to the end). */
export function punchIn(c: Clip, at: number, opts: { scale?: number; duration?: number; x?: number; y?: number; style?: 'cut' | 'smooth' } = {}) {
  const len = clipDuration(c);
  const rel = Math.max(0, Math.min(len, at - c.start));
  const end = Math.min(len, opts.duration ? rel + opts.duration : len);
  const smooth = opts.style === 'smooth';
  const ramp = smooth ? Math.min(0.35, (end - rel) / 3) : 0;
  const props: ['scale' | 'x' | 'y', number | undefined][] = [
    ['scale', opts.scale ?? 115],
    ['x', opts.x],
    ['y', opts.y]
  ];
  for (const [prop, v] of props) {
    if (v === undefined) continue;
    const before = propAt(c, prop, c.start + rel - 1e-3);
    const after = propAt(c, prop, c.start + end + 1e-3);
    const ks: Keyframe[] = smooth
      ? [
          { t: rel, v: before, ease: 'inOut' },
          { t: rel + ramp, v, ease: 'hold' },
          { t: Math.max(rel + ramp, end - ramp), v, ease: 'inOut' },
          { t: end, v: after, ease: 'linear' }
        ]
      : [
          { t: Math.max(0, rel - 1e-3), v: before, ease: 'hold' },
          { t: rel, v, ease: 'hold' },
          ...(end < len - 1e-3 ? [{ t: end, v: after, ease: 'hold' as Ease }] : [])
        ];
    placeKeys(c, prop, ks);
  }
}

/* ---------- Sound processing ---------- */

export function resolveFx(fx: string | AudioFx): AudioFx {
  if (typeof fx === 'string') {
    const pr = AUDIO_PRESETS.find((x) => x.id === fx || x.label.toLowerCase() === fx.toLowerCase());
    if (!pr) throw new Error(`Sound preset must be one of: ${AUDIO_PRESETS.map((x) => x.id).join(', ')}.`);
    return { ...pr.fx };
  }
  const out: AudioFx = {};
  for (const k of ['highpass', 'low', 'mid', 'midFreq', 'high', 'compress'] as const) if (typeof fx[k] === 'number') out[k] = fx[k];
  return out;
}

/**
 * Noise reduction as a job: write the cleaned copy, import it, and move the sound clips (all of this media's, or just
 * `clip`'s linked group) onto it in one undo step. Returns the job id.
 */
export function startNoiseJob(store: AssistantEnv['store'], importPaths: (paths: string[]) => Promise<MediaItem[]>, media: MediaItem, amount: number, clip?: Clip) {
  return startJob('denoise', async (onProgress, signal) => {
    const out = await reduceNoise(media, amount, onProgress, signal);
    const [clean] = await importPaths([out]);
    let n = 0;
    store.getState().commit('Reduce noise', (d) => {
      if (!d.media.some((m) => m.id === clean.id)) d.media.push(clean);
      for (const c of d.clips) {
        if (c.mediaId !== media.id || d.tracks.find((t) => t.id === c.trackId)?.kind !== 'audio') continue;
        if (clip && c.id !== clip.id && (!clip.linkId || c.linkId !== clip.linkId)) continue;
        c.mediaId = clean.id;
        n++;
      }
    });
    return { cleanedFile: out, clipsMoved: n, amount };
  });
}

/* ---------- Speed ramps ---------- */

/**
 * Give a clip (and its linked sound, so they stay in sync) a speed ramp. keys: t = seconds from the clip's start,
 * v = speed. ripple: everything after the clip moves by the change in length. Returns that change (s).
 */
export function speedRamp(p: Project, c: Clip, keys: { t: number; v: number }[] | null, ripple = true): number {
  if (c.kind !== 'media' || mediaOf(p, c)?.kind === 'image') throw new Error('Speed ramps need a video or audio clip.');
  const group = [c, ...partners(p, c)];
  const oldEnd = clipEnd(c);
  const ks = keys?.length ? [...keys].map((k) => ({ t: Math.max(0, k.t), v: Math.max(RAMP_MIN, Math.min(RAMP_MAX, k.v)) })).sort((a, b) => a.t - b.t) : undefined;
  for (const g of group) g.ramp = ks ? ks.map((k) => ({ ...k })) : undefined;
  const delta = clipEnd(c) - oldEnd;
  if (ripple && Math.abs(delta) > 1e-6) {
    const ids = new Set(group.map((g) => g.id));
    for (const x of p.clips) if (!ids.has(x.id) && x.start >= oldEnd - EPS && !isLocked(p, x)) x.start += delta;
    for (const m of p.markers) if (m.t >= oldEnd - EPS) m.t += delta;
  }
  return delta;
}

/**
 * Ramp presets anchored on a moment in the SOURCE (so the moment itself is what gets the slow motion, wherever it
 * lands after the ramp): 'hero' = fast → slow-mo through the moment → fast; 'slow_down' / 'speed_up' from the moment on.
 */
export function rampPreset(c: Clip, kind: 'hero' | 'slow_down' | 'speed_up', atSource: number, o: { slow?: number; fast?: number; hold?: number; ease?: number } = {}) {
  const slow = Math.max(RAMP_MIN, Math.min(1, o.slow ?? 0.3));
  const fast = Math.max(1, Math.min(RAMP_MAX, o.fast ?? 1.8));
  const ease = Math.max(0.05, o.ease ?? 0.35);
  const hold = Math.max(0, o.hold ?? 0.6);
  const S = Math.max(0, c.reverse ? c.out - atSource : atSource - c.in); // source seconds into the clip
  if (kind === 'hero') {
    // Speed is `fast` until r-ease, then eases to `slow` at r: F(r) = fast·(r−ease) + (fast+slow)/2·ease = S.
    const r = Math.max(ease, (S - ((fast + slow) / 2) * ease) / fast + ease);
    return [
      { t: 0, v: fast },
      { t: r - ease, v: fast },
      { t: r, v: slow },
      { t: r + hold, v: slow },
      { t: r + hold + ease, v: fast }
    ];
  }
  const target = kind === 'slow_down' ? slow : fast;
  return [
    { t: S, v: 1 },
    { t: S + ease, v: target }
  ];
}

/** Ken Burns: a slow push/pan from one framing to another over the whole clip. */
export function kenBurns(c: Clip, from: { scale?: number; x?: number; y?: number }, to: { scale?: number; x?: number; y?: number }, ease: Ease = 'inOut') {
  const len = clipDuration(c);
  for (const prop of ['scale', 'x', 'y'] as const) {
    const a = from[prop] ?? (prop === 'scale' ? c.props.scale : c.props[prop]);
    const b = to[prop] ?? a;
    if (a === b && from[prop] === undefined) continue;
    c.kf[prop] = [
      { t: 0, v: a, ease },
      { t: len, v: b, ease: 'linear' }
    ];
  }
}

/* ---------- Titles and captions ---------- */

export type TitlePreset = 'title' | 'lower_third' | 'caption' | 'callout' | 'subtitle' | 'super';
export const TITLE_PRESETS: TitlePreset[] = ['title', 'lower_third', 'caption', 'callout', 'subtitle', 'super'];

/**
 * Style + position for a title preset, scaled to the frame. On a tall (9:16) frame everything sits inside the
 * platforms' safe box (research/video-quality-2026-12-10.md §1.11): captions at +0.10H (not +0.33H, under TikTok's
 * and Reels' buttons), lower thirds just above them, hooks and supers in the upper band.
 */
function titlePreset(p: Project, preset: TitlePreset): { style: Partial<TextStyle>; x: number; y: number } {
  const W = p.settings.width;
  const H = p.settings.height;
  const k = Math.min(W, H) / 1080;
  const tall = H > W * 1.2;
  switch (preset) {
    case 'lower_third':
      return { style: { size: Math.round(52 * k), bold: true, align: 'left', box: '#000000', boxOpacity: 65, animIn: 'slideLeft', animOut: 'fade' }, x: tall ? -Math.round(W * 0.04) : -Math.round(W * 0.22), y: Math.round(H * (tall ? 0.03 : 0.3)) };
    case 'caption':
      // (Captions fade in and out too: nothing pops. Kea 0.151.)
      return { style: { size: Math.round(54 * k), bold: true, align: 'center', box: '#000000', boxOpacity: 70, boxRadius: Math.round(24 * k), animIn: 'fade', animOut: 'fade', animDuration: 0.1 }, x: 0, y: Math.round(H * (tall ? 0.1 : 0.33)) };
    case 'callout':
      return { style: { size: Math.round(72 * k), bold: true, align: 'center', color: '#FFD400', outline: '#000000', outlineWidth: Math.max(2, Math.round(6 * k)), animIn: 'pop', animOut: 'fade' }, x: 0, y: -Math.round(H * (tall ? 0.24 : 0.2)) };
    case 'super':
      return { style: { size: Math.round(64 * k), bold: true, align: 'center', color: '#ffffff', outline: '#000000', outlineWidth: Math.max(2, Math.round(6 * k)), animIn: 'pop', animOut: 'fade', animDuration: 0.25 }, x: 0, y: -Math.round(H * (tall ? 0.18 : 0.22)) };
    case 'subtitle':
      return { style: { size: Math.round(44 * k), align: 'center', animIn: 'fade', animOut: 'fade' }, x: 0, y: Math.round(H * 0.12) };
    default:
      return { style: { size: Math.round((tall ? 96 : 110) * k), bold: true, align: 'center', animIn: 'pop', animOut: 'fade' }, x: 0, y: 0 };
  }
}

const TEXT_KEYS = ['font', 'size', 'color', 'bold', 'italic', 'align', 'box', 'boxOpacity', 'boxPadding', 'boxRadius', 'outline', 'outlineWidth', 'shadow', 'shadowBlur', 'shadowY', 'animIn', 'animOut', 'animDuration', 'lineHeight', 'weight', 'letterSpacing', 'role'] as const;
const pickStyle = (s: any): Partial<TextStyle> => {
  const out: any = {};
  if (s && typeof s === 'object') for (const k of TEXT_KEYS) if (s[k] !== undefined) out[k] = s[k];
  for (const k of ['animIn', 'animOut'] as const) if (out[k] && !TEXT_ANIMS.some((a) => a.id === out[k])) delete out[k];
  return out;
};

export function addTitle(p: Project, t: { text: string; at: number; duration?: number; preset?: TitlePreset; style?: any; x?: number; y?: number }, trackId?: string): Clip {
  const pr = titlePreset(p, t.preset && TITLE_PRESETS.includes(t.preset) ? t.preset : 'title');
  const c = textClip(p, Math.max(0, t.at), Math.max(0.2, t.duration ?? 3), { text: String(t.text), ...pr.style, ...pickStyle(t.style) }, trackId);
  c.props.x = t.x ?? pr.x;
  c.props.y = t.y ?? pr.y;
  overwrite(p, [c]);
  return c;
}

const wrapWords = (text: string, n: number) => {
  const w = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  for (let i = 0; i < w.length; i += n) lines.push(w.slice(i, i + n).join(' '));
  return lines.join('\n');
};

/** Caption groups from timed words: up to maxWords, breaking after punctuation or at a pause over 0.5 s. */
function wordGroups(words: Word[], maxWords: number) {
  const groups: Word[][] = [];
  let cur: Word[] = [];
  words.forEach((w, i) => {
    cur.push(w);
    const next = words[i + 1];
    const stop = /[.?!]["”’)]*$/.test(w.raw) || (cur.length >= 2 && /[,;:]$/.test(w.raw));
    if (cur.length >= maxWords || stop || (next && next.t0 - w.t1 > 0.5)) {
      groups.push(cur);
      cur = [];
    }
  });
  if (cur.length) groups.push(cur);
  return groups;
}

/**
 * Burned-in captions for a clip's speech, at the timeline times where its picture actually plays. With timed words
 * (any indexed clip — exact with a "+ word timing" speech model, estimated from the audio otherwise) each caption
 * appears as it's said; karaoke highlights the word being spoken.
 */
export function addCaptions(p: Project, media: MediaItem, trackId: string, opts: { maxWords?: number; style?: any; karaoke?: boolean | string; mode?: 'current' | 'progress' } = {}): number {
  const idx = getIndex(mediaKey(media));
  if (!idx) throw new Error(`Index ${media.name} first (index_media) so there's a transcript to caption.`);
  if (!idx.transcript || !idx.transcript.segments.length) throw new Error(idx.transcriptNote || `No speech was found in ${media.name}.`);
  const karaoke = opts.karaoke ? (typeof opts.karaoke === 'string' ? opts.karaoke : '#FFD400') : '';
  const maxWords = Math.max(1, Math.min(12, opts.maxWords || (karaoke ? 3 : 5)));
  const pr = titlePreset(p, 'caption');
  const style = { ...pr.style, ...(karaoke ? { box: '', outline: '#000000', outlineWidth: Math.max(3, Math.round(6 * Math.min(p.settings.width, p.settings.height) / 1080)), size: Math.round((pr.style.size || 54) * 1.25) } : {}), ...pickStyle(opts.style) };
  const fps = p.settings.fps;
  const clips = p.clips.filter((c) => c.kind === 'media' && c.mediaId === media.id && c.freeze === undefined && p.tracks.find((t) => t.id === c.trackId)?.kind === 'video');
  let n = 0;
  const emit = (a: number, b: number, text: string, starts?: number[]) => {
    const at = Math.max(0, snapToFrame(a, fps));
    const c = textClip(p, at, Math.max(0.3, b - a), { ...style, text, ...(karaoke && starts ? { karaoke: { words: starts.map((t) => Math.max(0, t - at)), color: karaoke, mode: opts.mode || 'current' } } : {}) }, trackId);
    c.props.y = pr.y;
    overwrite(p, [c]);
    n++;
  };
  const words = wordsOf(idx);
  if (words.length && (idx.transcript.words?.length || idx.envelope)) {
    // Map source times to the timeline through each clip that shows this media (trims, speed and cuts followed).
    const views = clips.length ? clips.filter((c) => !c.reverse) : [null];
    for (const g of wordGroups(words, maxWords)) {
      for (const clip of views) {
        const inside = clip ? g.filter((w) => w.t0 >= clip.in - 0.02 && w.t1 <= clip.out + 0.02) : g;
        if (!inside.length) continue;
        const tl = (t: number) => (clip ? timelineAt(clip, Math.max(clip.in, Math.min(clip.out, t))) : t);
        emit(tl(inside[0].t0), tl(inside[inside.length - 1].t1), inside.map((w) => w.raw).join(' '), inside.map((w) => tl(w.t0)));
      }
    }
    return n;
  }
  for (const seg of idx.transcript.segments) {
    if (!clips.length) emit(seg.start, seg.end, wrapWords(seg.text, maxWords));
    for (const clip of clips) {
      if (clip.reverse) continue;
      const s0 = Math.max(seg.start, clip.in);
      const e0 = Math.min(seg.end, clip.out);
      if (e0 > s0) emit(timelineAt(clip, s0), timelineAt(clip, e0), wrapWords(seg.text, maxWords));
    }
  }
  return n;
}

/* ---------- Looks ---------- */

function applyLook(c: Clip, look?: string, colour?: Partial<Colour>) {
  if (look) {
    const pr = COLOUR_PRESETS.find((x) => x.id === look || x.label.toLowerCase() === String(look).toLowerCase());
    if (!pr) throw new Error(`Look must be one of: ${COLOUR_PRESETS.map((x) => x.id).join(', ')}.`);
    c.colour = { ...NEUTRAL_COLOUR, ...pr.c };
  }
  if (colour && typeof colour === 'object') for (const k of Object.keys(NEUTRAL_COLOUR) as (keyof Colour)[]) if (typeof colour[k] === 'number') c.colour[k] = colour[k]!;
}

/* ---------- Loudness (renders audio → jobs) ---------- */

/** Integrated loudness of the mix (in/out range if set), before the master gain/limiter. */
export async function measureMix(p: Project, onProgress: (f: number) => void, signal?: AbortSignal) {
  const tmp: Project = structuredClone(p);
  tmp.settings.master = undefined;
  const a = p.inPoint ?? 0;
  const b = p.outPoint ?? projectDuration(p);
  if (b - a < 0.5) throw new Error('The timeline is too short to measure.');
  const mix = await mixdown(tmp, a, b, onProgress, signal);
  return measureBuffer(mix);
}

/** Loudness of each clip's own audio (its source range, before clip gain), for levelling dialogue. */
export async function measureClips(p: Project, clips: Clip[], onProgress: (f: number) => void, signal?: AbortSignal) {
  const out: { id: string; lufs: number }[] = [];
  for (let i = 0; i < clips.length; i++) {
    const c = clips[i];
    const buf = await decodeRange(p, c, Math.min(c.in, c.out), Math.max(c.in, c.out), signal);
    out.push({ id: c.id, lufs: buf ? measureBuffer(buf).lufs : -Infinity });
    onProgress((i + 1) / clips.length);
  }
  return out;
}

const r1 = (v: number) => (Number.isFinite(v) ? Math.round(v * 10) / 10 : v);

/* ---------- The plan ---------- */

interface Zoom {
  at: number;
  duration?: number;
  scale?: number;
  x?: number;
  y?: number;
  style?: 'cut' | 'smooth';
}
interface Move {
  scale?: number;
  x?: number;
  y?: number;
}
interface Tr {
  type: TransitionType;
  duration?: number;
  direction?: TransitionDir;
}
interface PlanMain {
  /** A script line (after align_script): plays its best take, or `take`. */
  line?: number;
  take?: number;
  /** Cut the long pauses out of the take (jump cuts). */
  tighten?: boolean;
  media_id?: string;
  in?: number;
  out?: number;
  gap?: number;
  transition?: Tr;
  j_cut?: number;
  l_cut?: number;
  speed?: number;
  volume_db?: number;
  look?: string;
  colour?: Partial<Colour>;
  zoom?: Zoom[];
  ken_burns?: { from: Move; to: Move };
  freeze_end?: number;
  remove_background?: boolean;
  /** cover: fill the frame, cropping what spills over (focus picks what stays); fit: whole picture with bars; closeup: crop in on the focus. */
  framing?: 'cover' | 'fit' | 'closeup';
  focus?: { x?: number; y?: number };
  /** Motion blur 0-100 on this shot's moves. */
  motion_blur?: number;
  /** Speed ramp keys {t: s from the shot's start, speed}, or a preset anchored on a source moment. */
  ramp?: { t: number; speed: number }[];
  hero?: { at_source: number; slow?: number; fast?: number; hold?: number };
  /** A .cube LUT (path) for this shot, or {path, amount}. */
  lut?: string | { path: string; amount?: number };
  /** Sound preset (voice, podcast, warm, bright, phone) or {highpass, low, mid, midFreq, high, compress}. */
  audio_fx?: string | AudioFx;
}
interface PlanBroll {
  media_id: string;
  in?: number;
  out?: number;
  at?: number;
  over?: number;
  offset?: number;
  duration?: number;
  transition_in?: Tr;
  transition_out?: Tr;
  keep_audio?: boolean;
  volume_db?: number;
  look?: string;
  colour?: Partial<Colour>;
  zoom?: Zoom[];
  ken_burns?: { from: Move; to: Move };
  position?: Move;
  framing?: 'cover' | 'fit' | 'closeup';
  focus?: { x?: number; y?: number };
  motion_blur?: number;
}
interface PlanTitle {
  text: string;
  at?: number;
  over?: number;
  offset?: number;
  duration?: number;
  preset?: TitlePreset;
  style?: any;
  x?: number;
  y?: number;
}
interface PlanAudio {
  media_id: string;
  at?: number;
  over?: number;
  offset?: number;
  in?: number;
  out?: number;
  duration?: number;
  volume_db?: number;
  fade_in?: number;
  fade_out?: number;
}
export interface EditPlan {
  replace?: boolean;
  settings?: { width?: number; height?: number; fps?: number; background?: string };
  main?: PlanMain[];
  broll?: PlanBroll[];
  titles?: PlanTitle[];
  captions?: { media_id?: string; max_words?: number; style?: any; karaoke?: boolean | string; look?: CaptionLook } | boolean;
  music?: PlanAudio[];
  duck?: { depth_db?: number; attack?: number; release?: number } | boolean;
  sfx?: PlanAudio[];
  fade_in?: number;
  fade_out?: number;
  /** A style preset (stylePresets.ts) that finishes the edit: its id, or {id, ...overrides}. "auto": picked from brief. */
  style?: string | ({ id: string; brief?: string; format?: string } & StyleOverrides);
  /** The brand / offer / call-to-action card at the end (replaces a fade to black). */
  end_card?: EndCard | false;
  /** One adjustment layer over the whole edit: an ADJUST_PRESETS id or the effects. */
  finish?: string | AdjustFx | false;
  /** Adjustment layers for moments: [{at | over+offset, duration, preset or effects}]. */
  adjust?: ({ at?: number; over?: number; offset?: number; duration?: number; preset?: string } & AdjustFx)[];
  /** Split screens, grids, picture-in-picture over a stretch. */
  layouts?: { type: LayoutKind; media_ids: string[]; at?: number; over?: number; offset?: number; duration?: number; corner?: 'tl' | 'tr' | 'bl' | 'br'; size?: number; gap?: number; zoom?: number; focus?: { x?: number; y?: number }[] }[];
  /** Emoji or short stickers that pop in. */
  stickers?: { text: string; at?: number; over?: number; offset?: number; duration?: number; x?: number; y?: number; size?: number }[];
  /** A progress bar across the whole video. */
  progress_bar?: boolean | { color?: string; track?: string; height?: number; position?: 'top' | 'bottom' };
  /** Music beats (seconds) for snapping cuts; edit_plan finds them itself when the style cuts on the beat. */
  beats?: number[] | { beats: number[]; bpm?: number };
  /** Sound effects for the style (bin ids); edit_plan makes stand-ins when there are none. */
  sfx_media?: { whoosh?: string; pop?: string; hit?: string };
  /** Make stand-in sound effects when the style wants them and none are given (default true). */
  sfx_auto?: boolean;
  /** Seed for the style's variety (the same seed gives the same edit). */
  seed?: number;
  /** Match every shot's exposure, white balance and saturation to the hero shot first (default: on with a style). */
  match_colour?: boolean;
  /** Creative guidelines and format notes in plain words (from the person or an earlier pipeline step): read into the
   * edit's pace, text, transitions, grade and music (craft.ts editFromNotes) on top of the style. Kea 0.151. */
  guidelines?: string;
  format_notes?: string;
  /** The platforms it's made for (tiktok, reels, shorts, youtube, linkedin, x): overlays are kept clear of their buttons
   * and captions. Default: from the frame's shape. */
  platforms?: string[];
  /** Room tone under the whole edit (a bin id; edit_plan makes a quiet stand-in when true), so gaps between lines
   * aren't dead digital silence. Default: on when there are lines and no music. */
  room_tone?: string | boolean;
}

/**
 * The style a plan asks for, or null. Kea 0.151: "free" (and "auto") is no preset: a neutral base shaped by the
 * guidelines and format notes (and, for auto, the brief's words). A preset is a starting point: the guidelines still
 * adjust it, and explicit overrides win over both.
 */
export function resolveStyle(style: EditPlan['style'], ctx: { aspect?: string; guidelines?: string; notes?: string } = {}): StylePreset | null {
  if (!style) return null;
  const o = typeof style === 'string' ? { id: style } : style;
  const free = isFreeStyle(o.id);
  const base = free ? FREE_STYLE : styleById(o.id);
  if (!base) throw new Error(`Style must be one of: free, ${STYLE_PRESETS.map((x) => x.id).join(', ')}.`);
  const { id: _id, brief, format: _f, guidelines, format_notes, ...over } = o as any;
  const read = editFromNotes(free ? brief : '', guidelines ?? ctx.guidelines, format_notes ?? ctx.notes);
  return withOverrides(withOverrides(base, read.overrides), over);
}
/** The design role of a title preset. */
const ROLE_OF: Record<TitlePreset, TypeRole> = { title: 'display', callout: 'display', super: 'title', lower_third: 'label', caption: 'caption', subtitle: 'body' };
const beatList = (b: EditPlan['beats']) => (Array.isArray(b) ? b : b && Array.isArray(b.beats) ? b.beats : []).filter((x) => Number.isFinite(x));

/**
 * B-roll cut points on the beat: entries that run back to back (each starting where the last ended) have their cut
 * times snapped to the beat grid (preset's cutsOn), lengths following. Video entries never run past their media. Pure.
 */
export function snapBrollToBeats(p: Project, broll: PlanBroll[], beats: number[], preset: StylePreset): number {
  if (!beats.length || preset.music.cutsOn === 'speech' || preset.music.cutsOn === 'section') return 0;
  const list = broll.filter((b) => typeof b.at === 'number' && typeof b.over !== 'number').sort((a, b) => a.at! - b.at!);
  const len = (b: PlanBroll) => {
    const m = p.media.find((x) => x.id === b.media_id);
    return b.duration ?? (b.out !== undefined ? b.out - (b.in ?? 0) : m?.kind === 'image' ? 4 : m?.duration ?? 4);
  };
  let moved = 0;
  // Runs of back-to-back entries.
  let i = 0;
  while (i < list.length) {
    let j = i;
    while (j + 1 < list.length && Math.abs(list[j].at! + len(list[j]) - list[j + 1].at!) < 0.06) j++;
    if (j > i) {
      const run = list.slice(i, j + 1);
      const cuts = run.slice(1).map((b) => b.at!);
      const snapped = snapToBeats(cuts, beats, { tol: 0.35, minShot: preset.shot.min * 0.8, cutsOn: preset.music.cutsOn });
      const end = run[run.length - 1].at! + len(run[run.length - 1]);
      const starts = [run[0].at!, ...snapped];
      run.forEach((b, k) => {
        const a = starts[k];
        const e = k + 1 < starts.length ? starts[k + 1] : end;
        const m = p.media.find((x) => x.id === b.media_id);
        const d = Math.max(0.2, e - a);
        if (m?.kind === 'video' && (b.in ?? 0) + d > m.duration + 1e-3) return; // (not enough clip: leave it)
        if (Math.abs(a - b.at!) > 1e-3 || Math.abs(d - len(b)) > 1e-3) moved++;
        b.at = Math.round(a * 1000) / 1000;
        b.duration = Math.round(d * 1000) / 1000;
        if (m?.kind === 'video') b.out = Math.round(((b.in ?? 0) + d) * 1000) / 1000;
      });
    }
    i = j + 1;
  }
  return moved;
}

/** Fit a picture clip to the frame: cover (crop to fill), closeup, or fit (whole picture). */
function frameClip(p: Project, v: Clip, framing: 'cover' | 'fit' | 'closeup' | undefined, focus?: { x?: number; y?: number }) {
  if (!framing || framing === 'fit') return;
  if (framing === 'closeup') {
    applyLayout(p, [v], 'closeup', { focus: [focus || {}] });
    return;
  }
  const m = mediaOf(p, v);
  if (!m || !m.width || !m.height) return;
  const W = p.settings.width;
  const H = p.settings.height;
  if (Math.abs(m.width / m.height - W / H) < 0.02) return;
  const pl = placeInRect(m.width, m.height, W, H, { x: 0, y: 0, w: W, h: H }, 'cover', focus || {});
  v.props.scale = pl.scale;
  v.props.x = pl.x;
  v.props.y = pl.y;
  v.crop = pl.crop;
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
const validTr = (t?: Tr) => {
  if (!t) return null;
  const type = TRANSITIONS.find((x) => x.id === t.type)?.id;
  if (!type) throw new Error(`Transition type must be one of: ${TRANSITIONS.map((x) => x.id).join(', ')}.`);
  const tr = defaultTransition(type);
  if (typeof t.duration === 'number') tr.duration = Math.max(1 / 30, t.duration);
  if (t.direction && TRANSITION_DIRS.includes(t.direction)) tr.dir = t.direction;
  return tr;
};

/** Apply a plan to a draft project. Returns a summary + a map of where each storyline entry landed. */
type LineResolver = (line: number, take: number | undefined, tighten: boolean) => { media_id: string; in: number; out: number }[];

export function applyPlan(p: Project, plan: EditPlan, resolveLine?: LineResolver): { summary: string; main: { index: number; start: number; end: number; clip?: string; audio?: string }[]; needsMasks: MediaItem[]; style?: RestyleReport; endCard?: { at: number; seconds: number }; quality: Record<string, any> } {
  const media = (id?: string) => {
    const m = p.media.find((x) => x.id === id);
    if (!m) throw new Error(`No media with id ${id} in the bin. Import it first.`);
    return m;
  };
  if (plan.settings) {
    if (plan.settings.width) p.settings.width = even(plan.settings.width);
    if (plan.settings.height) p.settings.height = even(plan.settings.height);
    if (plan.settings.fps) p.settings.fps = Math.max(1, Math.round(plan.settings.fps));
    if (plan.settings.background) p.settings.background = plan.settings.background;
  }
  const fps = p.settings.fps;
  const snap = (t: number) => Math.max(0, snapToFrame(t, fps));
  // Storyline shots start on the next frame boundary: a ramped shot's length isn't a whole number of frames, and
  // rounding down would trim its end.
  const nextFrame = (t: number) => Math.max(0, Math.ceil(t * fps - 1e-6) / fps);
  if (plan.replace !== false) {
    p.clips = [];
    p.settings.master = undefined;
  }
  const notes: string[] = [];
  const needsMasks: MediaItem[] = [];
  const vMain = laneTrack(p, 'main');
  const aDia = laneTrack(p, 'dialogue');
  if (plan.settings?.width || plan.settings?.height) p.settings.aspect = aspectOf(p.settings.width, p.settings.height);
  const preset = resolveStyle(plan.style, { aspect: p.settings.aspect, guidelines: plan.guidelines, notes: plan.format_notes });
  const W0 = p.settings.width;
  const H0 = p.settings.height;
  const platforms = platformsFor(W0, H0, plan.platforms);
  // The design system the text follows (Kea 0.151): the style's typeface, case and treatment on a real type scale.
  const ds = preset ? designSystem(W0, H0, { font: preset.text?.font, textCase: preset.text?.case, treatment: preset.text?.treatment, weight: preset.text?.weight, accent: preset.text?.accent, platforms }) : null;
  // A style fills the frame by default (no black bars when a clip's shape differs from the project's).
  const defFraming = preset ? 'cover' : undefined;
  const beats = beatList(plan.beats);
  let snapped = 0;
  if (preset && beats.length && plan.broll?.length) {
    plan = { ...plan, broll: plan.broll.map((b) => ({ ...b })) };
    snapped = snapBrollToBeats(p, plan.broll!, beats, preset);
  }

  // 1. Storyline, back to back.
  const placed: { index: number; start: number; end: number; clip?: string; audio?: string }[] = [];
  let at = plan.replace === false ? Math.max(0, ...p.clips.filter((c) => c.trackId === vMain.id || c.trackId === aDia.id).map(clipEnd)) : 0;
  const mainEntries = plan.main || [];
  mainEntries.forEach((e, index) => {
    if (e.gap !== undefined && !e.media_id) {
      placed.push({ index, start: at, end: at + Math.max(0, e.gap) });
      at += Math.max(0, e.gap);
      return;
    }
    let segs: { media_id?: string; in?: number; out?: number }[] = [{ media_id: e.media_id, in: e.in, out: e.out }];
    if (typeof e.line === 'number') {
      if (!resolveLine) throw new Error('Run align_script first so storyline entries can use script lines.');
      segs = resolveLine(e.line, e.take, !!e.tighten);
    }
    const entryStart = nextFrame(at);
    const vs: Clip[] = [];
    let firstA: Clip | undefined;
    for (const sg of segs) {
      const m = media(sg.media_id);
      const clips = clipsForMedia(p, m, nextFrame(at), { vTrack: vMain.id, aTrack: aDia.id, in: sg.in, out: sg.out, findFree: false });
      const speed = typeof e.speed === 'number' ? Math.max(0.25, Math.min(4, e.speed)) : 1;
      for (const c of clips) {
        if (speed !== 1) {
          c.speed = speed;
          c.keepPitch = true;
        }
        if (typeof e.volume_db === 'number' && p.tracks.find((t) => t.id === c.trackId)?.kind === 'audio') c.props.volume = Math.max(-60, Math.min(12, e.volume_db));
      }
      // Ramps change the length, so they go on before the clips are placed.
      const rampKeys = e.hero ? rampPreset(clips[0], 'hero', e.hero.at_source, e.hero) : e.ramp?.length ? e.ramp.map((k) => ({ t: k.t, v: k.speed })) : null;
      if (rampKeys && segs.length === 1)
        for (const c of clips) c.ramp = rampKeys.map((k) => ({ t: Math.max(0, k.t), v: Math.max(RAMP_MIN, Math.min(RAMP_MAX, k.v)) })).sort((x, y) => x.t - y.t);
      overwrite(p, clips);
      const v = clips.find((c) => c.trackId === vMain.id);
      firstA = firstA || clips.find((c) => c.trackId === aDia.id);
      if (e.audio_fx) for (const c of clips) if (c.trackId === aDia.id) c.audioFx = resolveFx(e.audio_fx);
      if (v) {
        vs.push(v);
        applyLook(v, e.look, e.colour);
        if (e.lut) v.lut = typeof e.lut === 'string' ? { path: e.lut, amount: 100 } : { path: e.lut.path, amount: e.lut.amount ?? 100 };
        frameClip(p, v, e.framing || defFraming, e.focus);
        if (typeof e.motion_blur === 'number') v.motionBlur = Math.max(0, Math.min(100, e.motion_blur));
        if (e.remove_background) {
          v.removeBg = { enabled: true };
          if (!needsMasks.includes(m)) needsMasks.push(m);
        }
      }
      at = Math.max(...clips.map(clipEnd));
    }
    // Moves apply to the first piece; each zoom goes on the piece playing at that moment.
    if (vs[0] && e.ken_burns) kenBurns(vs[0], e.ken_burns.from || {}, e.ken_burns.to || {});
    for (const z of e.zoom || []) {
      const t = entryStart + (z.at || 0);
      const v = vs.find((c) => t >= c.start - EPS && t < clipEnd(c)) || vs[0];
      if (v) punchIn(v, t, z);
    }
    let end = at;
    const lastV = vs[vs.length - 1];
    if (lastV && e.freeze_end && e.freeze_end > 0) {
      freezeFrame(p, lastV, clipEnd(lastV) - 1 / fps, e.freeze_end, false);
      end += e.freeze_end;
    }
    placed.push({ index, start: entryStart, end, clip: vs[0]?.id, audio: firstA?.id });
    at = end;
  });
  // Transitions and split edits need the neighbours in place, so they go second.
  mainEntries.forEach((e, k) => {
    const pl = placed[k];
    const v = pl.clip ? p.clips.find((c) => c.id === pl.clip) : undefined;
    if (!v) return;
    const tr = validTr(e.transition);
    if (tr) setTransition(p, v.id, 'in', tr);
    if (e.j_cut) {
      try {
        const d = jlCut(p, v, 'J', e.j_cut);
        if (d < e.j_cut - 0.05) notes.push(`J-cut on entry ${k} limited to ${r1(d)} s (not enough spare media).`);
      } catch (err) {
        notes.push(`J-cut on entry ${k} skipped: ${(err as Error).message}`);
      }
    }
    if (e.l_cut) {
      const next = placed[k + 1]?.clip ? p.clips.find((c) => c.id === placed[k + 1].clip) : undefined;
      if (!next) notes.push(`L-cut on entry ${k} skipped: nothing follows it.`);
      else
        try {
          const d = jlCut(p, next, 'L', e.l_cut);
          if (d < e.l_cut - 0.05) notes.push(`L-cut on entry ${k} limited to ${r1(d)} s (not enough spare media).`);
        } catch (err) {
          notes.push(`L-cut on entry ${k} skipped: ${(err as Error).message}`);
        }
    }
  });
  const anchor = (x: { at?: number; over?: number; offset?: number }) => {
    if (typeof x.over === 'number') {
      const pl = placed[x.over];
      if (!pl) throw new Error(`"over": ${x.over} doesn't match a storyline entry (0-${placed.length - 1}).`);
      return snap(pl.start + (x.offset || 0));
    }
    return snap(x.at || 0);
  };

  // 2. B-roll over the storyline.
  let nb = 0;
  if (plan.broll?.length) {
    const vB = laneTrack(p, 'broll');
    for (const b of plan.broll) {
      const m = media(b.media_id);
      const start = anchor(b);
      const inn = b.in ?? 0;
      const out = b.out ?? (b.duration !== undefined ? inn + b.duration : m.kind === 'image' ? inn + 4 : m.duration);
      const sfx = b.keep_audio ? laneTrack(p, 'sfx') : undefined;
      let clips = clipsForMedia(p, m, start, { vTrack: vB.id, aTrack: sfx?.id, in: m.kind === 'image' ? undefined : inn, out: m.kind === 'image' ? undefined : out, findFree: false });
      if (!b.keep_audio) clips = clips.filter((c) => c.trackId === vB.id);
      const v = clips.find((c) => c.trackId === vB.id);
      if (v && m.kind === 'image') v.out = Math.max(0.2, b.duration ?? out - inn);
      for (const c of clips) {
        c.linkId = b.keep_audio ? c.linkId : undefined;
        if (typeof b.volume_db === 'number' && c.trackId !== vB.id) c.props.volume = b.volume_db;
      }
      overwrite(p, clips);
      if (v) {
        applyLook(v, b.look, b.colour);
        if (!b.position) frameClip(p, v, b.framing || defFraming, b.focus);
        if (typeof b.motion_blur === 'number') v.motionBlur = Math.max(0, Math.min(100, b.motion_blur));
        if (b.position) {
          if (typeof b.position.scale === 'number') v.props.scale = b.position.scale;
          if (typeof b.position.x === 'number') v.props.x = b.position.x;
          if (typeof b.position.y === 'number') v.props.y = b.position.y;
        }
        if (b.ken_burns) kenBurns(v, b.ken_burns.from || {}, b.ken_burns.to || {});
        for (const z of b.zoom || []) punchIn(v, v.start + (z.at || 0), z);
        const ti = validTr(b.transition_in);
        const to = validTr(b.transition_out);
        if (ti) setTransition(p, v.id, 'in', ti);
        if (to) setTransition(p, v.id, 'out', to);
      }
      nb++;
    }
  }

  // 3. Titles.
  let nt = 0;
  if (plan.titles?.length) {
    const tT = laneTrack(p, 'titles');
    for (const t of plan.titles) {
      if (!t.text) continue;
      // With a style, text is set from the design system (unless the plan sets its own size or font): its role's
      // size, weight, leading, tracking and treatment, wrapped to a balanced measure, cased, eased in and out.
      const role: TypeRole = (t as any).role || ROLE_OF[t.preset && TITLE_PRESETS.includes(t.preset) ? t.preset : 'title'];
      const own = t.style && (t.style.size || t.style.font);
      const style = ds && !own ? { ...roleStyle(role, ds, { accent: t.preset === 'callout' }), ...(t.style || {}) } : t.style;
      const text = ds && !own ? wrapBalanced(caseText(String(t.text), ds.textCase), ds.measure[role]) : t.text;
      addTitle(p, { ...t, text, style, at: anchor(t) }, tT.id);
      nt++;
    }
  }

  // 3b. Layouts (split screens, grids, picture-in-picture), stickers, the end card and adjustment layers.
  let nl = 0;
  for (const L of plan.layouts || []) {
    if (!LAYOUT_KINDS.some((k) => k.id === L.type)) throw new Error(`Layout type must be one of: ${LAYOUT_KINDS.map((k) => k.id).join(', ')}.`);
    const ms = (L.media_ids || []).map((id) => media(id));
    if (!ms.length) continue;
    const start = anchor(L);
    const dur = Math.max(0.3, L.duration ?? 3);
    // One track per cell, from the B-roll lane up (kept under the effects and text lanes).
    const tracks = [laneTrack(p, 'broll'), laneTrack(p, 'overlay')];
    while (tracks.length < ms.length) {
      const t = addTrack(p, 'video');
      t.name = `Layout ${tracks.length + 1}`;
      const below = p.tracks.find((x) => x.kind === 'video' && ['finish', 'fx', 'titles', 'captions'].includes(x.name.toLowerCase()));
      if (below) {
        p.tracks.splice(p.tracks.indexOf(t), 1);
        p.tracks.splice(p.tracks.indexOf(below), 0, t);
      }
      tracks.push(t);
    }
    const cells: Clip[] = [];
    ms.forEach((m, k) => {
      const [v] = clipsForMedia(p, m, start, { vTrack: tracks[k].id, findFree: false, in: m.kind === 'image' ? undefined : 0, out: m.kind === 'image' ? undefined : Math.min(m.duration, dur) }).filter((c) => c.trackId === tracks[k].id);
      if (!v) return;
      if (m.kind === 'image') v.out = dur;
      v.linkId = undefined;
      overwrite(p, [v]);
      cells.push(v);
    });
    applyLayout(p, cells, L.type, { corner: L.corner, size: L.size, gap: L.gap, zoom: L.zoom, focus: L.focus });
    nl++;
  }
  let nst = 0;
  if (plan.stickers?.length) {
    let tS = p.tracks.find((t) => t.kind === 'video' && t.name === 'Stickers');
    if (!tS) {
      tS = addTrack(p, 'video');
      tS.name = 'Stickers';
    }
    const k = Math.min(p.settings.width, p.settings.height) / 1080;
    for (const st of plan.stickers) {
      if (!st.text) continue;
      const c = textClip(p, anchor(st), Math.max(0.3, st.duration ?? 1.5), { text: st.text, size: Math.round((st.size ?? 140) * k), bold: false, shadow: '#000000', shadowBlur: Math.round(14 * k), shadowY: Math.round(4 * k), animIn: 'pop', animOut: 'fade', animDuration: 0.2 }, tS.id);
      c.props.x = st.x ?? Math.round(p.settings.width * 0.22);
      c.props.y = st.y ?? -Math.round(p.settings.height * 0.12);
      c.props.rotation = -8;
      overwrite(p, [c]);
      nst++;
    }
  }
  let card: { at: number; seconds: number } | null = null;
  if (plan.end_card && (plan.end_card.brand || plan.end_card.offer || plan.end_card.cta || plan.end_card.logo_media_id)) {
    const cp = preset || FREE_STYLE;
    card = addEndCard(p, { platforms, ...plan.end_card, ...(typeof plan.end_card.at === 'number' ? { at: plan.end_card.at } : {}) }, cp);
  }
  const fin = typeof plan.finish === 'string' ? ADJUST_PRESETS.find((x) => x.id === plan.finish)?.fx : plan.finish || undefined;
  if (typeof plan.finish === 'string' && !fin) throw new Error(`finish must be one of: ${ADJUST_PRESETS.map((x) => x.id).join(', ')}, or the effects.`);
  let na = 0;
  if (plan.adjust?.length) {
    const fxT = laneTrack(p, 'fx');
    for (const a of plan.adjust) {
      const { at: _a, over: _o, offset: _f, duration, preset: pr, ...fx } = a;
      const base = pr ? ADJUST_PRESETS.find((x) => x.id === pr)?.fx : undefined;
      if (pr && !base) throw new Error(`Adjustment preset must be one of: ${ADJUST_PRESETS.map((x) => x.id).join(', ')}.`);
      overwrite(p, [adjustClip(fxT.id, anchor(a), Math.max(0.1, duration ?? 1), { ...(base || {}), ...fx }, pr ? ADJUST_PRESETS.find((x) => x.id === pr)!.label : 'Adjustment layer')]);
      na++;
    }
  }

  // 4. Captions from the transcript of the storyline's media.
  let nc = 0;
  if (plan.captions) {
    const cap = typeof plan.captions === 'object' ? plan.captions : {};
    const tC = laneTrack(p, 'captions');
    const ids = cap.media_id ? [cap.media_id] : [...new Set(mainEntries.map((e) => e.media_id).filter(Boolean) as string[])];
    for (const id of ids) {
      try {
        nc += addCaptions(p, media(id), tC.id, { maxWords: cap.max_words, style: cap.style, karaoke: cap.karaoke });
      } catch (err) {
        notes.push(`Captions: ${(err as Error).message}`);
      }
    }
    if (nc && cap.look) nc = restyleCaptions(p, cap.look, { maxWords: cap.max_words, text: preset?.text });
  }

  // 5. Music and SFX.
  const placeAudio = (list: PlanAudio[], lane: Lane) => {
    let n = 0;
    const tr = laneTrack(p, lane);
    for (const x of list) {
      const m = media(x.media_id);
      if (!m.hasAudio) throw new Error(`${m.name} has no sound.`);
      const start = anchor(x);
      const inn = x.in ?? 0;
      const total = projectDuration(p);
      const out = x.out ?? Math.min(m.duration, inn + (x.duration ?? (lane === 'music' ? Math.max(1, total - start) : m.duration - inn)));
      const clips = clipsForMedia(p, m, start, { aTrack: tr.id, in: inn, out, findFree: false }).filter((c) => c.trackId === tr.id);
      // Music comes in over two beats and goes out over a bar that ends with the video, on a beat (or keeps its own
      // ending when it ends first): guardrails musicShape. Kea 0.151.
      const shape = lane === 'music' ? musicShape({ musicSeconds: Math.max(0, m.duration - inn), total: Math.max(total, card ? card.at + card.seconds : 0), bpm: !Array.isArray(plan.beats) ? plan.beats?.bpm : undefined, beats, cardSeconds: card?.seconds, startsAt: start }) : null;
      for (const c of clips) {
        c.linkId = undefined;
        c.props.volume = Math.max(-60, Math.min(12, x.volume_db ?? (lane === 'music' ? -18 : -6)));
        c.props.fadeIn = Math.max(0, x.fade_in ?? shape?.fadeIn ?? 0);
        c.props.fadeOut = Math.max(0, x.fade_out ?? shape?.fadeOut ?? 0);
      }
      overwrite(p, clips);
      n += clips.length;
    }
    return n;
  };
  const nm = plan.music?.length ? placeAudio(plan.music, 'music') : 0;
  const ns = plan.sfx?.length ? placeAudio(plan.sfx, 'sfx') : 0;
  // Room tone under the whole edit: the gaps between lines hold a real room, not digital silence.
  let rt = false;
  if (typeof plan.room_tone === 'string' && p.media.some((m) => m.id === plan.room_tone)) {
    const m = media(plan.room_tone);
    const amb = p.tracks.find((t) => t.kind === 'audio' && t.name === 'Ambience') || Object.assign(addTrack(p, 'audio'), { name: 'Ambience' });
    const len = Math.max(0.5, projectDuration(p));
    const clips: Clip[] = [];
    // (Looped from the one file, each piece crossfaded into the next.)
    for (let t0 = 0; t0 < len - 0.05; t0 += Math.max(0.5, m.duration - 0.5)) {
      const piece = clipsForMedia(p, m, t0, { aTrack: amb.id, in: 0, out: Math.min(m.duration, len - t0 + 0.01), findFree: false }).filter((c) => c.trackId === amb.id);
      for (const c of piece) {
        c.linkId = undefined;
        c.props.volume = 0;
        c.props.fadeIn = t0 ? 0.5 : 0.3;
        c.props.fadeOut = 0.5;
      }
      clips.push(...piece);
    }
    // (Overlapping pieces go on alternate tracks so they crossfade instead of cutting each other.)
    const amb2 = clips.length > 1 ? p.tracks.find((t) => t.kind === 'audio' && t.name === 'Ambience 2') || Object.assign(addTrack(p, 'audio'), { name: 'Ambience 2' }) : amb;
    clips.forEach((c, i) => {
      c.trackId = i % 2 ? amb2.id : amb.id;
      overwrite(p, [c]);
    });
    rt = clips.length > 0;
  }

  // 6. Ducking: music dips under the storyline's speech.
  let nd = 0;
  if (nm && plan.duck !== false) {
    const d = typeof plan.duck === 'object' ? plan.duck : {};
    const ranges = speechRanges(p, [aDia]);
    const music = laneTrack(p, 'music');
    for (const c of p.clips.filter((x) => x.trackId === music.id)) nd += duckClip(c, ranges, d.depth_db ?? 14, d.attack ?? 0.25, d.release ?? 0.6);
  }

  // 7. Open from / close to black.
  const first = placed.find((x) => x.clip);
  const last = [...placed].reverse().find((x) => x.clip);
  if (plan.fade_in && first) {
    setTransition(p, first.clip!, 'in', { type: 'dipBlack', duration: plan.fade_in });
    const a = first.audio && p.clips.find((c) => c.id === first.audio);
    if (a) a.props.fadeIn = Math.max(a.props.fadeIn, Math.min(plan.fade_in, 1));
  }
  if (plan.fade_out && last && !card) {
    setTransition(p, last.clip!, 'out', { type: 'dipBlack', duration: plan.fade_out });
    const end = projectDuration(p);
    for (const c of p.clips) if (p.tracks.find((t) => t.id === c.trackId)?.kind === 'audio' && clipEnd(c) > end - 0.05) c.props.fadeOut = Math.max(c.props.fadeOut, plan.fade_out);
  }

  // 8. The finishing layer, the progress bar, then the style over everything.
  const total = projectDuration(p);
  if (fin && total > 0) overwrite(p, [adjustClip(laneTrack(p, 'finish').id, 0, total, fin, 'Finish')]);
  if (plan.progress_bar && total > 0) {
    const pb = typeof plan.progress_bar === 'object' ? plan.progress_bar : {};
    let tP = p.tracks.find((t) => t.kind === 'video' && t.name === 'Progress');
    if (!tP) {
      tP = addTrack(p, 'video');
      tP.name = 'Progress';
    }
    const k = Math.min(p.settings.width, p.settings.height) / 1080;
    const h = Math.max(4, Math.round((pb.height ?? 10) * k));
    const bar = baseClip(tP.id, 'shape', 'Progress bar', 0, total);
    bar.shape = { shape: 'progress', fill: pb.color || '#FFD400', stroke: pb.track ?? 'rgba(255,255,255,0.25)', strokeWidth: 0, w: p.settings.width, h, radius: 0 };
    bar.props.y = pb.position === 'bottom' ? Math.round(p.settings.height / 2 - h / 2) : -Math.round(p.settings.height / 2 - h / 2);
    overwrite(p, [bar]);
  }
  let style: RestyleReport | null = null;
  if (preset) {
    // Stressed words in the storyline's talk (for punch-ins), at their timeline times.
    const emphasis: number[] = [];
    for (const c of p.clips.filter((x) => x.trackId === vMain.id && x.kind === 'media')) {
      const m = mediaOf(p, c);
      const idx = m ? getIndex(mediaKey(m)) : null;
      if (!idx?.transcript || c.reverse) continue;
      for (const t of emphasisTimes(wordsOf(idx), envOf(idx), { minGap: 2 })) if (t >= c.in && t <= c.out) emphasis.push(timelineAt(c, t));
    }
    style = restyleProject(p, preset, { seed: plan.seed ?? 1, sfx: plan.sfx_media, emphasis, endCardAt: card?.at });
  }
  // 9. The quality floor (Kea 0.151), always: overlays clear of the platforms' buttons and captions, every element
  // eased in and out and off the hard cuts, staggered, readable type, clean transitions. (Audio edits get their
  // fades in the mixer itself.)
  const floor = fixQuality(p, { platforms });
  const quality = checkQuality(p, { platforms });

  const parts = [`${placed.filter((x) => x.clip).length} storyline shot${placed.length === 1 ? '' : 's'}`];
  if (nl) parts.push(`${nl} layout${nl === 1 ? '' : 's'}`);
  if (nst) parts.push(`${nst} sticker${nst === 1 ? '' : 's'}`);
  if (na) parts.push(`${na} adjustment layer${na === 1 ? '' : 's'}`);
  if (card) parts.push(`an end card at ${card.at.toFixed(2)} s`);
  if (snapped) parts.push(`${snapped} B-roll cut${snapped === 1 ? '' : 's'} moved onto the beat`);
  if (style) {
    const tr = Object.entries(style.transitions).map(([k, v]) => `${v} ${k}`).join(', ');
    parts.push(`style “${preset!.label}”: ${[style.look && `the look on ${style.look} shot${style.look === 1 ? '' : 's'}`, tr ? `transitions ${tr}` : 'hard cuts', style.punchIns && `${style.punchIns} punch-in${style.punchIns === 1 ? '' : 's'}`, style.pushes && `${style.pushes} slow push${style.pushes === 1 ? '' : 'es'}`, style.kenBurns && `${style.kenBurns} Ken Burns`, style.finish && 'a finishing layer', style.shakes && `${style.shakes} shake${style.shakes === 1 ? '' : 's'}`, style.leaks && `${style.leaks} light leak${style.leaks === 1 ? '' : 's'}`, style.captions && `${style.captions} caption${style.captions === 1 ? '' : 's'} restyled`, style.sfx && `${style.sfx} sound effect${style.sfx === 1 ? '' : 's'}`].filter(Boolean).join(', ')}`);
    notes.push(...style.notes);
  }
  if (nb) parts.push(`${nb} B-roll`);
  if (nt) parts.push(`${nt} title${nt === 1 ? '' : 's'}`);
  if (nc) parts.push(`${nc} caption${nc === 1 ? '' : 's'}`);
  if (nm) parts.push(`music${nd ? ` ducked under ${nd} speech passage${nd === 1 ? '' : 's'}` : ''}`);
  if (ns) parts.push(`${ns} sound effect${ns === 1 ? '' : 's'}`);
  if (rt) parts.push('room tone under the lines');
  const fixed = [floor.moved && `${floor.moved} overlay${floor.moved === 1 ? '' : 's'} moved clear of the ${platforms.join('/')} buttons`, floor.animated && `${floor.animated} given eased in/out motion`, floor.retimed && `${floor.retimed} moved off a hard cut`, floor.staggered && `${floor.staggered} staggered`, floor.wrapped && `${floor.wrapped} line${floor.wrapped === 1 ? '' : 's'} wrapped`, floor.softened && `${floor.softened} softened for contrast`, floor.transitions && `${floor.transitions} transition${floor.transitions === 1 ? '' : 's'} cleaned`].filter(Boolean);
  if (fixed.length) parts.push(`quality floor: ${fixed.join(', ')}`);
  notes.push(...floor.unresolved);
  const summary = `Applied the edit plan: ${parts.join(', ')}. Timeline is ${projectDuration(p).toFixed(2)} s.${notes.length ? ' Notes: ' + notes.join(' ') : ''}`;
  // Millisecond precision: agents anchor B-roll and titles on these times.
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  return { summary, main: placed.map((x) => ({ ...x, start: r3(x.start), end: r3(x.end) })), needsMasks, ...(style ? { style } : {}), ...(card ? { endCard: card } : {}), quality: quality.facts };
}

/* ---------- Rough cut and "make it a TikTok" ---------- */

interface CutOpts {
  silence: number;
  fillers: boolean;
  handleFrames: number;
  crossfade: number;
}
const cutOpts = (i: any): CutOpts => ({
  silence: typeof i.silence === 'number' ? Math.max(0.15, Math.min(5, i.silence)) : 0.5,
  fillers: i.fillers !== false,
  handleFrames: typeof i.handle_frames === 'number' ? Math.max(0, Math.min(15, Math.round(i.handle_frames))) : 3,
  crossfade: typeof i.crossfade === 'number' ? Math.max(0, Math.min(0.5, i.crossfade)) : 0.05
});
/** Plans from the media index (word timings + loudness envelope); null when the clip has no transcript. */
const cutPlanner = (o: CutOpts) => (media: MediaItem, range: [number, number], fps: number): CutPlan | null => {
  const idx = getIndex(mediaKey(media));
  if (!idx?.transcript) return null;
  return planRoughCut(wordsOf(idx), envOf(idx), range, { silence: o.silence, fillers: o.fillers, handle: o.handleFrames / fps, crossfade: o.crossfade, fps, origin: range[0] });
};
const CUT_PROPS = {
  silence: { type: 'number', description: 'Pauses longer than this many seconds are cut down to the handles. Default 0.5 (0.3 = snappier, 0.8 = gentler).' },
  fillers: { type: 'boolean', description: 'Also cut "um", "uh", "er" and "like" when it’s filler ("so, like,"; not "I like it"). Default true.' },
  handle_frames: { type: 'number', description: 'Frames of pause kept either side of each cut, so words never sound clipped. Default 3.' },
  crossfade: { type: 'number', description: 'Sound crossfade at each cut, seconds (0 = none). Default 0.05.' }
};
const s2 = (v: number) => Math.round(v * 100) / 100;
function cutSummary(r: RoughCutResult) {
  if (!r.clipsCut) return `Nothing to cut: no pauses over the threshold${r.keptFillers.length ? '' : ' and no fillers'} were found.${r.notes.length ? ' ' + r.notes.join(' ') : ''}`;
  const parts = [r.silences && `${r.silences} pause${r.silences === 1 ? '' : 's'}`, r.fillers && `${r.fillers} filler${r.fillers === 1 ? '' : 's'}`].filter(Boolean).join(' and ');
  return `Removed ${parts}: ${s2(r.seconds)} s shorter (${s2(r.before)} s → ${s2(r.after)} s), now ${r.pieces} piece${r.pieces === 1 ? '' : 's'}.`;
}
const cutReport = (r: RoughCutResult) => ({
  result: cutSummary(r),
  removedCount: r.silences + r.fillers,
  secondsSaved: s2(r.seconds),
  before: s2(r.before),
  after: s2(r.after),
  removed: r.removed.slice(0, 60),
  ...(r.keptFillers.length ? { fillersLeftIn: `${r.keptFillers.join(', ')} (no pause around ${r.keptFillers.length === 1 ? 'it' : 'them'} to cut in)` } : {}),
  ...(r.notes.length ? { notes: r.notes } : {})
});

export const CAPTION_STYLES = ['karaoke', 'progress', 'boxed', 'none'] as const;
type CaptionStyle = (typeof CAPTION_STYLES)[number];

/** Break a hook into short lines (about `n` characters) so it fits a vertical frame. */
const hookLines = (text: string, n = 16) => {
  if (text.includes('\n')) return text;
  const lines: string[] = [];
  for (const w of text.split(/\s+/).filter(Boolean)) {
    const last = lines[lines.length - 1];
    if (last !== undefined && (last + ' ' + w).length <= n) lines[lines.length - 1] = last + ' ' + w;
    else lines.push(w);
  }
  return lines.join('\n');
};

interface SocialOpts {
  mediaId?: string;
  roughCut: boolean;
  cut: CutOpts;
  smooth: number;
  captionStyle: CaptionStyle;
  captionColor: string;
  maxWords?: number;
  punchIns: boolean;
  punchScale: number;
  punchSeconds: number;
  duckDb: number;
  hook: string;
  hookSeconds: number;
  hookPreset: TitlePreset;
}

/**
 * The whole "make it a TikTok" edit on a draft project (one undo step): rough cut, 9:16 reframe on the face path
 * (`faces`: samples per media id, source seconds, found before the cut), captions, punch-ins on emphasis, music ducked
 * under speech, and the hook title.
 */
function composeSocial(d: Project, o: SocialOpts, faces: Map<string, FaceSample[]>, speech: MediaItem[]) {
  const notes: string[] = [];
  const isVideoTrack = (c: Clip) => d.tracks.find((t) => t.id === c.trackId)?.kind === 'video';
  const isAudioTrack = (c: Clip) => d.tracks.find((t) => t.id === c.trackId)?.kind === 'audio';
  // 1. Rough cut.
  const cut = o.roughCut ? applyRoughCut(d, cutPlanner(o.cut), { mediaId: o.mediaId }) : null;
  if (cut) notes.push(...cut.notes);
  // 2. 9:16, following the face.
  const size = sizeFor(d, '9:16');
  d.settings.width = size.width;
  d.settings.height = size.height;
  d.settings.aspect = '9:16';
  const H = size.height;
  const vids = d.clips.filter((c) => c.kind === 'media' && isVideoTrack(c) && mediaOf(d, c)?.kind === 'video' && (!o.mediaId || c.mediaId === o.mediaId));
  let withFace = 0;
  for (const c of vids) {
    const all = faces.get(c.mediaId!) || [];
    let s = all.filter((q) => q.t >= c.in - 0.25 && q.t <= c.out + 0.25);
    if (!s.length) s = [{ t: c.in, face: null }];
    if (applyReframe(d, c, s, o.smooth).found) withFace++;
  }
  // 3. Captions (replacing earlier ones on the Captions track), placed above the app buttons at the bottom of a phone.
  let nc = 0;
  if (o.captionStyle !== 'none') {
    const tC = laneTrack(d, 'captions');
    d.clips = d.clips.filter((c) => c.trackId !== tC.id || c.kind !== 'text');
    const karaoke = o.captionStyle === 'karaoke' || o.captionStyle === 'progress' ? o.captionColor : false;
    for (const m of speech) {
      try {
        nc += addCaptions(d, m, tC.id, { maxWords: o.maxWords, karaoke, mode: o.captionStyle === 'progress' ? 'progress' : 'current' });
      } catch (err) {
        notes.push(`Captions: ${(err as Error).message}`);
      }
    }
    // (At +0.10H: inside TikTok's, Reels' and Shorts' safe box, above their buttons; research 2026-12-10 §1.11.)
    for (const c of d.clips) if (c.trackId === tC.id && c.kind === 'text') c.props.y = Math.round(H * 0.1);
  }
  // 4. Punch-ins on the emphasised words (relative to the reframed size).
  let np = 0;
  if (o.punchIns) {
    for (const m of speech) {
      const idx = getIndex(mediaKey(m));
      if (!idx?.transcript) continue;
      for (const t of emphasisTimes(wordsOf(idx), envOf(idx), { minGap: 2.5 })) {
        const c = vids.find((x) => x.mediaId === m.id && t >= x.in - 1e-3 && t < x.out - 0.2);
        if (!c) continue;
        const at = timelineAt(c, t);
        const base = propAt(c, 'scale', at);
        punchIn(c, at, { scale: Math.round(base * o.punchScale * 10) / 1000, duration: o.punchSeconds, style: 'cut' });
        np++;
      }
    }
  }
  // 5. Music under speech.
  const speechIds = new Set(speech.map((m) => m.id));
  const speechTracks = d.tracks.filter((t) => t.kind === 'audio' && d.clips.some((c) => c.trackId === t.id && speechIds.has(c.mediaId!)));
  const music = d.clips.filter((c) => c.kind === 'media' && isAudioTrack(c) && !speechIds.has(c.mediaId!) && (d.tracks.find((t) => t.id === c.trackId)?.name.toLowerCase() === 'music' || mediaOf(d, c)?.kind === 'audio'));
  let nd = 0;
  // Music that runs on past the (now shorter) video ends with it, fading out.
  const videoEnd = Math.max(0, ...vids.map(clipEnd));
  for (const c of music)
    if (videoEnd > c.start + 0.5 && clipEnd(c) > videoEnd + 0.01) {
      trimEnd(d, c, videoEnd - clipEnd(c));
      c.props.fadeOut = Math.max(c.props.fadeOut, Math.min(1, clipDuration(c) / 3));
    }
  if (music.length && speechTracks.length) {
    const ranges = speechRanges(d, speechTracks);
    for (const c of music) nd += duckClip(c, ranges, o.duckDb);
  }
  // 6. The hook over the first seconds.
  let hook: Clip | null = null;
  // (Bigger than the preset: it has to stop a thumb on a phone.)
  if (o.hook.trim()) hook = addTitle(d, { text: hookLines(o.hook.trim()), at: 0, duration: Math.min(o.hookSeconds, Math.max(0.5, projectDuration(d))), preset: o.hookPreset, style: { size: Math.round((size.width / 1080) * 96) } }, laneTrack(d, 'titles').id);

  const parts = [cut && cut.clipsCut ? cutSummary(cut) : cut ? 'No pauses or fillers to cut.' : '', `Reframed ${vids.length} clip${vids.length === 1 ? '' : 's'} to 9:16 (${size.width}×${size.height})${vids.length ? (withFace ? `, following the face in ${withFace}` : ', centred: no face found') : ''}.`];
  if (o.captionStyle !== 'none') parts.push(`${nc} ${o.captionStyle} caption${nc === 1 ? '' : 's'}.`);
  if (o.punchIns) parts.push(`${np} punch-in${np === 1 ? '' : 's'}.`);
  parts.push(music.length ? `Music ducked under ${nd} speech passage${nd === 1 ? '' : 's'}.` : 'No music clip to duck.');
  if (hook) parts.push(`Hook "${o.hook.trim().slice(0, 60)}" over 0–${s2(clipDuration(hook))} s.`);
  return {
    result: parts.filter(Boolean).join(' '),
    duration: s2(projectDuration(d)),
    ...(cut && cut.clipsCut ? { roughCut: { removedCount: cut.silences + cut.fillers, secondsSaved: s2(cut.seconds) } } : {}),
    reframed: vids.length,
    followingFace: withFace,
    captions: nc,
    punchIns: np,
    musicDucked: nd,
    ...(hook ? { hookClip: hook.id } : {}),
    ...(notes.length ? { notes } : {})
  };
}

/* ---------- Tools ---------- */

/** Picture clips a style and shot matching work on (not text, effects or card lanes). */
const shotClips = (p: Project) => {
  const skip = new Set(['titles', 'captions', 'finish', 'fx', 'stickers', 'progress']);
  const ids = new Set(p.tracks.filter((t) => t.kind === 'video' && !t.hidden && !skip.has(t.name.toLowerCase()) && !/^card \d/i.test(t.name)).map((t) => t.id));
  return p.clips.filter((c) => ids.has(c.trackId) && c.kind === 'media' && (mediaOf(p, c)?.kind === 'video' || mediaOf(p, c)?.kind === 'image'));
};

/** Each shot's own picture measured (rendered alone, ungraded, at its middle). */
async function shotStats(p: Project): Promise<Map<string, ShotStats>> {
  const out = new Map<string, ShotStats>();
  const W = 160;
  const H = Math.max(2, Math.round((160 * p.settings.height) / p.settings.width));
  for (const c of shotClips(p)) {
    const tmp: Project = structuredClone(p);
    const cc = tmp.clips.find((x) => x.id === c.id)!;
    Object.assign(cc, { colour: { ...NEUTRAL_COLOUR }, lut: undefined, trIn: undefined, trOut: undefined, kf: {} });
    cc.props = { ...cc.props, opacity: 100, blur: 0 };
    tmp.clips = [cc];
    const cv = await renderStill(tmp, c.start + clipDuration(c) / 2, W, H);
    const m = measurePicture(cv.getContext('2d')!.getImageData(0, 0, cv.width, cv.height));
    const z = m.zones.midtones.share > 5 ? m.zones.midtones : m.zones.shadows.share > m.zones.highlights.share ? m.zones.shadows : m.zones.highlights;
    out.set(c.id, { median: m.levels.median, r: z.r, g: z.g, b: z.b, saturation: m.saturation.average });
  }
  return out;
}

/**
 * Match every shot to the hero (`heroId`, else the shot on screen longest): exposure, white balance and saturation,
 * added under whatever look the shot has. One undo step. Returns what it did.
 */
export async function matchShots(store: AssistantEnv['store'], heroId?: string): Promise<{ hero: string; matched: number; far: string[] }> {
  const p0 = store.getState().project;
  const shots = shotClips(p0);
  if (shots.length < 2) return { hero: shots[0]?.name || '', matched: 0, far: [] };
  const stats = await shotStats(p0);
  const hero = (heroId && shots.find((c) => c.id === heroId)) || heroOf(shots.map((c) => ({ id: c.id, seconds: clipDuration(c), c })))!.c;
  const hs = stats.get(hero.id);
  if (!hs) return { hero: hero.name, matched: 0, far: [] };
  let matched = 0;
  const far: string[] = [];
  store.getState().commit('Match shots', (p) => {
    for (const c of shotClips(p)) {
      const s = stats.get(c.id);
      if (!s || c.id === hero.id) continue;
      const d = matchGrade(s, hs);
      if (d.far) far.push(c.name);
      const keys = Object.keys(d).filter((k) => k !== 'far');
      if (!keys.length) continue;
      c.colour = addGrade(c.colour, d);
      matched++;
    }
  });
  return { hero: hero.name, matched, far };
}

/** The beats of a piece of media's sound (decoded once, mono). */
export async function beatsOfMedia(p: Project, m: MediaItem) {
  if (!m.hasAudio) throw new Error(`${m.name} has no sound.`);
  const fake = { mediaId: m.id } as Clip;
  const buf = await decodeRange(p, fake, 0, Math.min(m.duration || 600, 600));
  if (!buf) throw new Error(`${m.name}'s sound couldn't be read.`);
  const n = buf.length;
  const mono = new Float32Array(n);
  for (let k = 0; k < buf.numberOfChannels; k++) {
    const d = buf.getChannelData(k);
    for (let j = 0; j < n; j++) mono[j] += d[j] / buf.numberOfChannels;
  }
  return detectBeats(mono, buf.sampleRate);
}

/** Kea's stand-in room tone (sfxSynth synthRoomTone) as Documents/Kea Sounds/Kea room tone.wav, imported once. Its bin id. */
export async function standInRoomTone(importPaths: (paths: string[]) => Promise<MediaItem[]>, bin: MediaItem[], folder?: string): Promise<string | undefined> {
  let dir = folder;
  if (!dir) {
    const docs = (await api.knownFolders()).find((f) => f.id === 'documents')?.path;
    if (!docs) return undefined;
    dir = `${docs}${docs.includes('\\') ? '\\' : '/'}Kea Sounds`;
  }
  const sep = dir.includes('\\') ? '\\' : '/';
  const file = `${dir}${sep}Kea room tone.wav`;
  const have = bin.find((m) => m.path && m.path.toLowerCase() === file.toLowerCase());
  if (have) return have.id;
  if (!(await api.fileExists(file).catch(() => false))) await api.writeFile(file, wavOf(synthRoomTone(8)));
  return (await importPaths([file]))[0]?.id;
}

/**
 * Kea's stand-in sound effects (sfxSynth.ts) as files in Documents/Kea Sounds, imported into the bin once. Returns
 * their bin ids. `folder`: somewhere else to keep them (tests).
 */
export async function standInSfx(importPaths: (paths: string[]) => Promise<MediaItem[]>, bin: MediaItem[], folder?: string): Promise<{ whoosh?: string; pop?: string; hit?: string }> {
  let dir = folder;
  if (!dir) {
    const docs = (await api.knownFolders()).find((f) => f.id === 'documents')?.path;
    if (!docs) throw new Error('No Documents folder for the sound effects.');
    dir = `${docs}${docs.includes('\\') ? '\\' : '/'}Kea Sounds`;
  }
  const sep = dir.includes('\\') ? '\\' : '/';
  const out: Record<string, string> = {};
  const want: SfxKind[] = ['whoosh', 'pop', 'hit'];
  const paths: string[] = [];
  for (const k of want) {
    const file = `${dir}${sep}Kea ${k}.wav`;
    const have = bin.find((m) => m.path && m.path.toLowerCase() === file.toLowerCase());
    if (have) {
      out[k] = have.id;
      continue;
    }
    if (!(await api.fileExists(file).catch(() => false))) await api.writeFile(file, wavOf(synthSfx(k)));
    paths.push(file);
  }
  if (paths.length) {
    const made = await importPaths(paths);
    for (const m of made) {
      const k = want.find((x) => m.path.toLowerCase().endsWith(`kea ${x}.wav`));
      if (k) out[k] = m.id;
    }
  }
  return out;
}

const TR_SCHEMA = {
  type: 'object',
  properties: {
    type: { type: 'string', enum: TRANSITIONS.map((t) => t.id) },
    duration: { type: 'number' },
    direction: { type: 'string', enum: TRANSITION_DIRS }
  },
  required: ['type']
};
const MOVE_SCHEMA = { type: 'object', properties: { scale: { type: 'number' }, x: { type: 'number' }, y: { type: 'number' } } };
const ZOOM_SCHEMA = {
  type: 'array',
  items: { type: 'object', properties: { at: { type: 'number', description: 'Seconds from the clip’s start.' }, duration: { type: 'number' }, scale: { type: 'number', description: '% (115 = a 15% punch-in).' }, x: { type: 'number' }, y: { type: 'number' }, style: { type: 'string', enum: ['cut', 'smooth'] } }, required: ['at'] }
};
const ANCHOR_PROPS = {
  at: { type: 'number', description: 'Timeline seconds.' },
  over: { type: 'number', description: 'Index of a main storyline entry to anchor to (instead of at).' },
  offset: { type: 'number', description: 'Seconds after that entry starts.' }
};

export function proVideoTools(env: AssistantEnv): AssistantTool[] {
  const { store } = env;
  const edit = (label: string, fn: (p: Project) => string) => {
    let msg = '';
    store.getState().commit(label, (p) => {
      msg = fn(p);
    });
    return msg;
  };
  const clipIn = (p: Project, id: string) => {
    const c = p.clips.find((x) => x.id === id);
    if (!c) throw new Error(`No clip with id ${id}.`);
    if (isLocked(p, c)) throw new Error(`${c.name} is on a locked track.`);
    return c;
  };
  const startMasks = (items: MediaItem[]) => items.map((m) => startJob('segment', (onProgress, signal) => buildMasks(m, onProgress, signal)));
  /**
   * What a style needs before the plan is applied: stand-in sound effects (made on this PC and imported once) when it
   * uses them and none were given, and the music's beats when it cuts on the beat.
   */
  const prepareStyle = async (plan: EditPlan): Promise<EditPlan> => {
    let out: EditPlan = { ...plan };
    // Room tone under lines with no music (Kea 0.151): a quiet stand-in room made on this PC, imported once.
    const lines = (plan.main || []).some((e) => e.media_id || typeof e.line === 'number');
    if (plan.room_tone === true || (plan.room_tone === undefined && lines && !plan.music?.length)) {
      try {
        const id = await standInRoomTone(env.importPaths, store.getState().project.media);
        if (id) out.room_tone = id;
      } catch (err) {
        console.warn('room tone', err);
      }
    }
    if (!plan.style) return out;
    const preset = resolveStyle(plan.style, { aspect: store.getState().project.settings.aspect, guidelines: plan.guidelines, notes: plan.format_notes });
    if (!preset) return out;
    out = { ...out };
    if (preset.sfx && plan.sfx_auto !== false && !plan.sfx_media) {
      try {
        out.sfx_media = await standInSfx(env.importPaths, store.getState().project.media);
      } catch (err) {
        console.warn('stand-in sound effects', err);
      }
    }
    if (!plan.beats && plan.music?.length && ['beat', 'halfbeat', 'downbeat'].includes(preset.music.cutsOn)) {
      const first = plan.music[0];
      const m = store.getState().project.media.find((x) => x.id === first.media_id);
      if (m)
        try {
          const b = await beatsOfMedia(store.getState().project, m);
          // Beats in the timeline's time: the music starts at its `at` and plays from its `in`.
          const at = typeof first.at === 'number' ? first.at : 0;
          if (b.confidence >= 0.15) out.beats = b.beats.map((t) => t - (first.in ?? 0) + at).filter((t) => t >= 0);
        } catch (err) {
          console.warn('beats', err);
        }
    }
    return out;
  };
  const lineResolver = (): LineResolver | undefined => {
    const a = getAlignment(store);
    if (!a) return undefined;
    return (line, take, tighten) => {
      const L = a.lines.find((x) => x.index === line);
      if (!L) throw new Error(`No script line ${line} (0-${a.lines.length - 1}).`);
      const k = take ?? L.best;
      const t = L.takes[k];
      if (!t) throw new Error(L.takes.length ? `Line ${line} has takes 0-${L.takes.length - 1}.` : `Line ${line} ("${L.text.slice(0, 40)}") wasn't found in the footage.`);
      return takeSegments(t, tighten);
    };
  };

  return [
    {
      name: 'edit_plan',
      description: [
        'Build or extend a professional edit in ONE undo step, in editor language. Read the media index/transcript first (index_media), then describe the whole cut:',
        '• main: the storyline, back to back on the Main track with sound on Dialogue — [{line, take, tighten} (a script line after align_script) or {media_id, in, out}, plus transition:{type,duration,direction} (into this shot), j_cut:s (its sound starts early), l_cut:s (its sound runs into the next shot), speed, volume_db, look, colour:{exposure,contrast,saturation,temperature,tint,highlights,shadows,vignette}, zoom:[{at,duration,scale,x,y,style:"cut"|"smooth"}] (punch-ins, at = s from the shot start), ken_burns:{from:{scale,x,y},to:{…}}, freeze_end:s, ramp:[{t,speed}] or hero:{at_source,slow,fast,hold} (speed ramps), remove_background}] or {gap:s}.',
        '• broll: cutaways on the B-roll track — [{media_id, in, out | duration, at | over:entryIndex+offset, transition_in, transition_out, keep_audio, volume_db, look, zoom, ken_burns, position:{scale,x,y} (picture-in-picture)}].',
        `• titles: [{text, at | over+offset, duration, preset: ${TITLE_PRESETS.join('|')}, style, x, y}].`,
        '• captions: true or {media_id, max_words, style, karaoke: true | "#color"} — burned in as each phrase is said; karaoke highlights the word being spoken (TikTok style).',
        '• music: [{media_id, at, in, out, duration, volume_db (default -18), fade_in, fade_out}] — automatically ducked under speech (duck:{depth_db,attack,release} or false).',
        '• sfx: [{media_id, at | over+offset, volume_db}]. fade_in / fade_out: open from / close to black (picture + sound).',
        `• style: "free" (the default: no fixed format; YOU decide the pace, transitions, captions, text and look from the brief and any guidelines, as overrides: {id:"free", shot:{min,median,max}, transitions:{allowed:["dissolve"]|[], per30}, captions:{look:"clean"|"karaoke"|"subtitle"|"none", words}, text:{font, case:"sentence"|"upper"|"lower", treatment:"shadow"|"pill"|"outline"|"plate"}, push, punchIn, look:{id, amount}, finish:{grain}}), or a preset the person asked for as a starting point (${STYLE_PRESETS.map((x) => x.id).join(', ')}) with any overrides. Either way it finishes the edit: the look on every shot, the transition policy (hard cuts unless asked, one family, a count limit), motion on static shots and stills, captions, sound effects where the style has them, cuts on the beat.`,
        '• guidelines / format_notes: the creative guidelines and format or trend notes from the person or an earlier step, in plain words; they shape the style (pace, text, transitions, grade, music). platforms: [tiktok, reels, shorts, youtube, linkedin, x] it is made for. room_tone: true (default when there are lines and no music).',
        '• The quality floor is always applied after the plan: overlays moved clear of the platforms’ buttons and captions, every text and overlay eased in and out (never popping), nothing landing within 0.3 s of a hard cut, staggered entrances, a real type scale with soft shadows or rounded plates (never hard boxes), clean transition lengths, music in and out over musical lengths, a short fade at every audio edit. check_quality reports it.',
        '• end_card: {brand, offer, cta, seconds, logo_media_id, accent, background} — the last 2–3 s (ads end on it, not on black). Hook and benefit supers: titles with preset "callout" (the hook, 0–2 s) or "super" (7 words or fewer).',
        `• finish: an adjustment layer over everything (${ADJUST_PRESETS.map((x) => x.id).join(', ')} or {grain, glow, sharpen, denoise, vignette, leak, shake, letterbox, colour}); adjust: [{at | over+offset, duration, preset or effects}] for moments.`,
        `• layouts: [{type: ${LAYOUT_KINDS.map((x) => x.id).join('|')}, media_ids, at | over+offset, duration, corner, size}]; stickers: [{text (an emoji), at, duration, x, y}]; progress_bar: true | {color, position}. main/broll entries also take framing: cover|fit|closeup with focus:{x,y} (0–1) and motion_blur 0–100.`,
        `Transitions: ${TRANSITIONS.map((t) => t.id).join(', ')} (wipe/slide/cover/whip take direction left|right|up|down). Looks: ${COLOUR_PRESETS.map((c) => c.id).join(', ')}.`,
        'replace (default true) clears the timeline first. Returns where every storyline entry landed. Then call normalize_loudness (e.g. -14 LUFS) and check frames with look.'
      ].join('\n'),
      input_schema: {
        type: 'object',
        properties: {
          replace: { type: 'boolean' },
          settings: { type: 'object', properties: { width: { type: 'number' }, height: { type: 'number' }, fps: { type: 'number' }, background: { type: 'string' } } },
          main: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                line: { type: 'number', description: 'Script line index (after align_script) — plays its best take.' },
                take: { type: 'number', description: 'Pick a specific take of that line.' },
                tighten: { type: 'boolean', description: 'Cut long pauses out of the take (jump cuts).' },
                media_id: { type: 'string' },
                in: { type: 'number' },
                out: { type: 'number' },
                gap: { type: 'number' },
                transition: TR_SCHEMA,
                j_cut: { type: 'number' },
                l_cut: { type: 'number' },
                speed: { type: 'number' },
                volume_db: { type: 'number' },
                look: { type: 'string' },
                colour: { type: 'object' },
                zoom: ZOOM_SCHEMA,
                ken_burns: { type: 'object', properties: { from: MOVE_SCHEMA, to: MOVE_SCHEMA } },
                freeze_end: { type: 'number' },
                remove_background: { type: 'boolean' },
                lut: { description: 'A .cube LUT path for this shot, or {path, amount 0-100}.' },
                audio_fx: { description: `Sound preset (${AUDIO_PRESETS.map((x) => x.id).join(', ')}) or {highpass, low, mid, midFreq, high, compress}.` },
                ramp: { type: 'array', items: { type: 'object', properties: { t: { type: 'number' }, speed: { type: 'number' } } }, description: 'Speed ramp keys (t = s from the shot start).' },
                hero: { type: 'object', properties: { at_source: { type: 'number' }, slow: { type: 'number' }, fast: { type: 'number' }, hold: { type: 'number' } }, description: 'Fast → slow-mo through the moment at source time at_source → fast.' }
              }
            }
          },
          broll: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                media_id: { type: 'string' },
                in: { type: 'number' },
                out: { type: 'number' },
                duration: { type: 'number' },
                ...ANCHOR_PROPS,
                transition_in: TR_SCHEMA,
                transition_out: TR_SCHEMA,
                keep_audio: { type: 'boolean' },
                volume_db: { type: 'number' },
                look: { type: 'string' },
                colour: { type: 'object' },
                zoom: ZOOM_SCHEMA,
                ken_burns: { type: 'object', properties: { from: MOVE_SCHEMA, to: MOVE_SCHEMA } },
                position: MOVE_SCHEMA
              },
              required: ['media_id']
            }
          },
          titles: { type: 'array', items: { type: 'object', properties: { text: { type: 'string' }, ...ANCHOR_PROPS, duration: { type: 'number' }, preset: { type: 'string', enum: TITLE_PRESETS }, style: { type: 'object' }, x: { type: 'number' }, y: { type: 'number' } }, required: ['text'] } },
          captions: { description: 'true, or {media_id, max_words, style, karaoke: true | "#FFD400"}.' },
          music: { type: 'array', items: { type: 'object', properties: { media_id: { type: 'string' }, ...ANCHOR_PROPS, in: { type: 'number' }, out: { type: 'number' }, duration: { type: 'number' }, volume_db: { type: 'number' }, fade_in: { type: 'number' }, fade_out: { type: 'number' } }, required: ['media_id'] } },
          duck: { description: 'false, or {depth_db (default 14), attack, release}.' },
          sfx: { type: 'array', items: { type: 'object', properties: { media_id: { type: 'string' }, ...ANCHOR_PROPS, in: { type: 'number' }, out: { type: 'number' }, volume_db: { type: 'number' } }, required: ['media_id'] } },
          fade_in: { type: 'number' },
          fade_out: { type: 'number' },
          style: { description: `"free" (default: you decide, as overrides), a preset id (${STYLE_PRESETS.map((x) => x.id).join(', ')}), or {id, ...overrides}.` },
          guidelines: { type: 'string', description: 'Creative guidelines in plain words (from the person or an earlier step).' },
          format_notes: { type: 'string', description: 'Format, reference or trend notes in plain words.' },
          platforms: { type: 'array', items: { type: 'string', enum: ['tiktok', 'reels', 'shorts', 'youtube', 'linkedin', 'x'] } },
          room_tone: { description: 'true, false, or a bin id of a room-tone recording.' },
          end_card: { description: '{brand, offer, cta, seconds, at, logo_media_id, accent, background}, or false.' },
          finish: { description: `An adjustment preset (${ADJUST_PRESETS.map((x) => x.id).join(', ')}) or {grain, glow, sharpen, denoise, vignette, leak, leakColor, shake, shakeSpeed, letterbox, colour}.` },
          adjust: { type: 'array', items: { type: 'object' } },
          layouts: { type: 'array', items: { type: 'object', properties: { type: { type: 'string', enum: LAYOUT_KINDS.map((x) => x.id) }, media_ids: { type: 'array', items: { type: 'string' } }, ...ANCHOR_PROPS, duration: { type: 'number' }, corner: { type: 'string', enum: ['tl', 'tr', 'bl', 'br'] }, size: { type: 'number' }, gap: { type: 'number' }, zoom: { type: 'number' } }, required: ['type', 'media_ids'] } },
          stickers: { type: 'array', items: { type: 'object', properties: { text: { type: 'string' }, ...ANCHOR_PROPS, duration: { type: 'number' }, x: { type: 'number' }, y: { type: 'number' }, size: { type: 'number' } }, required: ['text'] } },
          progress_bar: { description: 'true, or {color, track, height, position: top|bottom}.' },
          beats: { description: 'Beat times (s) to cut on, or {beats, bpm}. Found from the music automatically when the style cuts on the beat.' },
          sfx_media: { type: 'object', properties: { whoosh: { type: 'string' }, pop: { type: 'string' }, hit: { type: 'string' } } },
          sfx_auto: { type: 'boolean' },
          seed: { type: 'number' },
          match_colour: { type: 'boolean', description: 'Match every shot to the hero shot’s exposure and colour before the look (default true with a style).' }
        }
      },
      async run(i) {
        let plan = i as EditPlan;
        if (!plan || typeof plan !== 'object') throw new Error('Give an edit plan.');
        // LUTs load (and are checked) before anything changes.
        for (const e of plan.main || []) if (e.lut) await loadLut(typeof e.lut === 'string' ? e.lut : e.lut.path);
        plan = await prepareStyle(plan);
        let res: ReturnType<typeof applyPlan> | null = null;
        store.getState().commit('Apply edit plan', (p) => {
          res = applyPlan(p, plan, lineResolver());
        });
        const r = res as unknown as ReturnType<typeof applyPlan>;
        const jobs = startMasks(r.needsMasks);
        // Shots matched to the hero, under the style's look (a second undo step: it measures the placed shots).
        let match: Awaited<ReturnType<typeof matchShots>> | null = null;
        if (plan.style && plan.match_colour !== false)
          try {
            match = await matchShots(store);
          } catch (err) {
            console.warn('match shots', err);
          }
        return JSON.stringify({ result: r.summary + (match?.matched ? ` Matched ${match.matched} shot${match.matched === 1 ? '' : 's'} to “${match.hero}”.` : ''), storyline: r.main, ...(r.style ? { style: r.style } : {}), ...(r.endCard ? { endCard: r.endCard } : {}), quality: r.quality, ...(match?.far.length ? { regenerate: `Too far from the hero to match by grading (more than 1 stop): ${match.far.join(', ')}.` } : {}), ...(jobs.length ? { maskJobs: jobs } : {}) });
      }
    },
    {
      name: 'check_quality',
      description: 'Measure the timeline against the quality floor: overlays under each platform’s buttons and captions (tiktok, reels, shorts, youtube, linkedin, x; default from the frame’s shape), text and overlays that pop in or out, land within 0.3 s of a hard cut or arrive together, type problems (sizes off a scale, long lines, low contrast, hard boxes), transitions that are the wrong length, stacked or cheap, and audio edits with no fade. fix: true fixes what can be fixed in one undo step (moves, eased motion, retiming, wrapping, softening, transition lengths).',
      input_schema: { type: 'object', properties: { platforms: { type: 'array', items: { type: 'string', enum: ['tiktok', 'reels', 'shorts', 'youtube', 'linkedin', 'x'] } }, fix: { type: 'boolean' } } },
      run(i) {
        let fixed: ReturnType<typeof fixQuality> | null = null;
        if (i.fix)
          store.getState().commit('Quality floor', (p) => {
            fixed = fixQuality(p, { platforms: i.platforms });
          });
        const q = checkQuality(store.getState().project, { platforms: i.platforms });
        return JSON.stringify({ ...(fixed ? { fixed } : {}), facts: q.facts, ui: q.ui.slice(0, 12), problems: [...q.design, ...q.intro, ...q.transitions, ...q.audio].slice(0, 20).map((x) => x.problem) });
      }
    },
    {
      name: 'apply_style',
      description: `Finish the timeline as it is now in a style preset, in one undo step: the look on every shot, the transition policy at every cut (hard cuts by default, one stylised family, no repeats back to back, a limit per 30 s), punch-ins on talking shots, slow pushes and Ken Burns, the finishing effects, the caption look, and sound effects on stylised transitions and supers (stand-ins are made when there are none). Presets: ${STYLE_PRESETS.map((x) => `${x.id} (${x.label}: ${x.hint})`).join(' ')} Override any value: {transitions:{allowed:["dissolve"], per30:2}, punchIn:null, finish:{grain:0}, captions:{look:"pop"}, look:{id:"teal", amount:0.6}}.`,
      input_schema: { type: 'object', properties: { style: { type: 'string', enum: ['free', 'auto', ...STYLE_PRESETS.map((x) => x.id)] }, guidelines: { type: 'string', description: 'Creative guidelines in plain words (shape the style).' }, brief: { type: 'string', description: 'For auto: what the video is.' }, overrides: { type: 'object' }, keep_transitions: { type: 'boolean' }, keep_colour: { type: 'boolean' }, sfx: { type: 'boolean', description: 'Add sound effects (default true when the style has them).' }, seed: { type: 'number' } }, required: ['style'] },
      async run(i) {
        const preset = resolveStyle({ id: String(i.style), brief: i.brief, ...(i.overrides || {}) }, { aspect: store.getState().project.settings.aspect, guidelines: i.guidelines })!;
        const sfx = preset.sfx && i.sfx !== false ? (await prepareStyle({ style: preset.id })).sfx_media : undefined;
        let rep: RestyleReport | null = null;
        store.getState().commit(`Style: ${preset.label}`, (p) => {
          rep = restyleProject(p, preset, { seed: i.seed ?? 1, sfx, keepTransitions: !!i.keep_transitions, keepColour: !!i.keep_colour });
          fixQuality(p);
        });
        return JSON.stringify({ result: `Applied the ${preset.label} style.`, ...(rep as unknown as RestyleReport) });
      }
    },
    {
      name: 'add_adjustment_layer',
      description: `Put an adjustment layer over a stretch of the timeline: its effects apply to every track under it (titles and captions above stay clean). preset: ${ADJUST_PRESETS.map((x) => `${x.id} (${x.hint})`).join(' ')} Or give the effects (0–100): grain, glow, sharpen, denoise, vignette, leak (+ leakColor), shake (+ shakeSpeed per s), letterbox (an aspect such as 2.39), colour {exposure, contrast, saturation, temperature, tint, highlights, shadows}. Without start/duration it covers the whole timeline. fade: seconds to fade it in and out.`,
      input_schema: { type: 'object', properties: { preset: { type: 'string', enum: ADJUST_PRESETS.map((x) => x.id) }, start: { type: 'number' }, duration: { type: 'number' }, fade: { type: 'number' }, grain: { type: 'number' }, glow: { type: 'number' }, sharpen: { type: 'number' }, denoise: { type: 'number' }, vignette: { type: 'number' }, leak: { type: 'number' }, leakColor: { type: 'string' }, shake: { type: 'number' }, shakeSpeed: { type: 'number' }, letterbox: { type: 'number' }, colour: { type: 'object' } } },
      run(i) {
        return edit('Add adjustment layer', (p) => {
          const base = i.preset ? ADJUST_PRESETS.find((x) => x.id === i.preset) : undefined;
          if (i.preset && !base) throw new Error(`preset must be one of: ${ADJUST_PRESETS.map((x) => x.id).join(', ')}.`);
          const fx: AdjustFx = { ...(base?.fx || {}) };
          for (const k of ['grain', 'glow', 'sharpen', 'denoise', 'vignette', 'leak', 'shake', 'shakeSpeed', 'letterbox'] as const) if (typeof i[k] === 'number') (fx as any)[k] = i[k];
          if (typeof i.leakColor === 'string') fx.leakColor = i.leakColor;
          if (i.colour && typeof i.colour === 'object') fx.colour = i.colour;
          const whole = typeof i.start !== 'number' && typeof i.duration !== 'number';
          const at = whole ? 0 : Math.max(0, snapToFrame(Number(i.start) || 0, p.settings.fps));
          const len = whole ? Math.max(0.5, projectDuration(p)) : Math.max(0.1, Number(i.duration) || 2);
          const t = laneTrack(p, whole ? 'finish' : 'fx');
          const c = adjustClip(t.id, at, len, fx, base?.label || 'Adjustment layer');
          if (typeof i.fade === 'number' && i.fade > 0) {
            const f = Math.min(i.fade, len / 2);
            c.kf.opacity = [{ t: 0, v: 0, ease: 'inOut' }, { t: f, v: 100, ease: 'hold' }, { t: len - f, v: 100, ease: 'inOut' }, { t: len, v: 0, ease: 'linear' }];
          }
          overwrite(p, [c]);
          return `Added ${c.name} (${c.id}) on ${t.name} at ${at.toFixed(2)}–${(at + len).toFixed(2)} s.`;
        });
      }
    },
    {
      name: 'apply_layout',
      description: `Arrange picture clips in a layout so they show together: ${LAYOUT_KINDS.map((x) => `${x.id} (${x.hint})`).join(' ')} Put the clips on separate video tracks at the same time first (add_media_to_timeline with track). Each clip is scaled, moved and cropped to fill its cell (focus picks what stays when cropping).`,
      input_schema: { type: 'object', properties: { layout: { type: 'string', enum: LAYOUT_KINDS.map((x) => x.id) }, clip_ids: { type: 'array', items: { type: 'string' } }, corner: { type: 'string', enum: ['tl', 'tr', 'bl', 'br'] }, size: { type: 'number', description: 'pip: share of the frame width (default 0.3).' }, gap: { type: 'number' }, zoom: { type: 'number', description: 'closeup: 1.3 = 30% closer.' }, focus: { type: 'array', items: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } } } } }, required: ['layout', 'clip_ids'] },
      run(i) {
        return edit('Layout', (p) => {
          const cs = (i.clip_ids || []).map((id: string) => clipIn(p, id));
          if (!cs.length) throw new Error('Give the clips to arrange.');
          const rects = applyLayout(p, cs, i.layout as LayoutKind, { corner: i.corner, size: i.size, gap: i.gap, zoom: i.zoom, focus: i.focus });
          return `Arranged ${cs.length} clip${cs.length === 1 ? '' : 's'} as ${i.layout} (${rects.length} cell${rects.length === 1 ? '' : 's'}).`;
        });
      }
    },
    {
      name: 'match_colour',
      description: 'Match every shot’s exposure, white balance and saturation to a hero shot (hero_clip_id, else the shot on screen longest), as a colourist does before the look: each shot is measured alone and gets a correction under its look. Shots more than a stop away are named (better made again). One undo step.',
      input_schema: { type: 'object', properties: { hero_clip_id: { type: 'string' } } },
      async run(i) {
        const r = await matchShots(store, i.hero_clip_id);
        return `Matched ${r.matched} shot${r.matched === 1 ? '' : 's'} to “${r.hero}”.${r.far.length ? ` Too far to match by grading: ${r.far.join(', ')}.` : ''}`;
      }
    },
    {
      name: 'detect_beats',
      description: 'Find the beats of a music clip in the bin (tempo in BPM, every beat time in seconds of the file, how steady the beat is). Use the times to cut on the beat (edit_plan beats).',
      input_schema: { type: 'object', properties: { media_id: { type: 'string' } }, required: ['media_id'] },
      async run(i) {
        const p = store.getState().project;
        const m = p.media.find((x) => x.id === i.media_id);
        if (!m) throw new Error(`No media with id ${i.media_id}.`);
        const b = await beatsOfMedia(p, m);
        return JSON.stringify({ bpm: b.bpm, confidence: b.confidence, beats: b.beats.slice(0, 600) });
      }
    },
    {
      name: 'rough_cut',
      description:
        'Rough-cut raw talking footage in one step: cuts out pauses longer than `silence` and filler words ("um", "uh", "er", and "like" only when it’s filler), using the word timings from index_media. Cuts land only in the pauses between words, never through one, keep a few frames of pause either side and crossfade the sound at each cut. Each clip becomes back-to-back pieces (picture and sound still linked) and everything after it moves up. One undo step. Works on every talking clip on the timeline, or clip_ids / media_id (a media_id that isn’t on the timeline yet is put at the end first). Indexes clips that need it first (then it runs as a job: poll kea_jobs_status). Reports how many pauses and fillers it removed and the seconds saved.',
      input_schema: {
        type: 'object',
        properties: {
          clip_ids: { type: 'array', items: { type: 'string' }, description: 'Only these clips (their linked sound comes too).' },
          media_id: { type: 'string', description: 'Only clips of this bin item.' },
          ...CUT_PROPS
        }
      },
      run(i) {
        const o = cutOpts(i);
        const proj = store.getState().project;
        const media = i.media_id ? proj.media.find((m) => m.id === i.media_id) : undefined;
        if (i.media_id && !media) throw new Error(`No media with id ${i.media_id} in the bin.`);
        if (media && (media.kind === 'image' || !media.hasAudio)) throw new Error(`${media.name} has no sound to cut by.`);
        const place = !!media && !proj.clips.some((c) => c.mediaId === media.id);
        const onTimeline = proj.clips.filter((c) => c.kind === 'media' && (!i.clip_ids?.length || withLinked(proj, i.clip_ids).includes(c.id)) && (!media || c.mediaId === media.id));
        const items = place ? [media!] : [...new Set(onTimeline.map((c) => mediaOf(proj, c)).filter((m): m is MediaItem => !!m && m.kind !== 'image' && m.hasAudio))];
        if (!items.length) throw new Error(i.clip_ids?.length ? 'None of those clips has sound to cut by.' : 'There’s no talking clip on the timeline. Add one (add_media_to_timeline) or give media_id.');
        const apply = () => {
          const fn = (p: Project) => {
            if (place) overwrite(p, clipsForMedia(p, media!, projectDuration(p), { vTrack: laneTrack(p, 'main').id, aTrack: laneTrack(p, 'dialogue').id, findFree: false }));
            return applyRoughCut(p, cutPlanner(o), { clipIds: i.clip_ids, mediaId: media?.id });
          };
          // A dry run first, so "nothing to cut" doesn't leave an empty undo step.
          const dry = fn(structuredClone(store.getState().project));
          if (!dry.clipsCut && !place) return JSON.stringify(cutReport(dry));
          let res: RoughCutResult | null = null;
          store.getState().commit('Rough cut', (p) => {
            res = fn(p);
          });
          return JSON.stringify(cutReport(res as unknown as RoughCutResult));
        };
        const missing = items.filter((m) => !getIndex(mediaKey(m))?.transcript);
        if (!missing.length) return apply();
        const jobId = startJob('rough-cut', async (onProgress, signal) => {
          for (let k = 0; k < missing.length; k++) {
            const idx = await buildIndex(missing[k], (f, note) => onProgress(((k + f) / missing.length) * 0.95, note ? `${missing[k].name}: ${note}` : undefined), signal);
            if (!idx.transcript) throw new Error(`${missing[k].name}: ${idx.transcriptNote || 'no transcript'}.`);
          }
          onProgress(0.97, 'Cutting…');
          return JSON.parse(apply());
        });
        return `Indexing ${missing.length} clip${missing.length === 1 ? '' : 's'}, then cutting (job ${jobId}). Poll kea_jobs_status {jobId:"${jobId}"}; the result says what was removed.`;
      }
    },
    {
      name: 'social_cut',
      description:
        'Make it a TikTok / Reel / Short in one step and ONE undo step, from talking footage on the timeline: (1) rough_cut first (rough_cut:false to skip; same silence/fillers/handle_frames/crossfade options), (2) reframe to 9:16 following the face (needs the face finder from Settings → AI image tools; centred without it), (3) captions in caption_style: karaoke (the word being said lights up in caption_color, default), progress (every word said so far lights up), boxed (white on a dark box) or none, (4) punch-ins on the emphasised words (louder than usual or ending in "!"), (5) music ducked under speech when there’s a music clip (a track named Music, or an audio-only clip), (6) a hook title over the first hook_seconds (default 2): YOU write the hook text, short and punchy, e.g. "3 mistakes everyone makes with sourdough". Runs as a job (indexing, finding faces): poll kea_jobs_status. Afterwards run normalize_loudness (-14 LUFS) and look at a frame.',
      input_schema: {
        type: 'object',
        properties: {
          hook: { type: 'string', description: 'The hook title shown over the first seconds. Leave out for none.' },
          hook_seconds: { type: 'number', description: 'How long the hook shows. Default 2.' },
          hook_style: { type: 'string', enum: TITLE_PRESETS, description: 'Title preset for the hook. Default callout (bold yellow with an outline).' },
          caption_style: { type: 'string', enum: [...CAPTION_STYLES], description: 'Default karaoke.' },
          caption_color: { type: 'string', description: 'Highlight colour for karaoke / progress captions. Default #FFD400.' },
          max_words: { type: 'number', description: 'Words per caption. Default 3 for karaoke / progress, 5 for boxed.' },
          rough_cut: { type: 'boolean', description: 'Cut pauses and fillers first. Default true.' },
          ...CUT_PROPS,
          punch_ins: { type: 'boolean', description: 'Zoom in on emphasised words. Default true.' },
          punch_scale: { type: 'number', description: 'How far a punch-in zooms, % of the framed size (115 = 15% closer). Default 115.' },
          punch_seconds: { type: 'number', description: 'How long each punch-in holds. Default 1.2.' },
          duck_db: { type: 'number', description: 'How far music dips under speech, dB. Default 14.' },
          smooth: { type: 'number', description: 'Seconds of smoothing on the face-following camera (higher = calmer). Default 0.6.' },
          media_id: { type: 'string', description: 'Only this footage. Default: every video clip on the timeline.' }
        }
      },
      run(i) {
        const proj = store.getState().project;
        const isVideoClip = (c: Clip) => c.kind === 'media' && proj.tracks.find((t) => t.id === c.trackId)?.kind === 'video' && mediaOf(proj, c)?.kind === 'video' && (!i.media_id || c.mediaId === i.media_id);
        const vids = proj.clips.filter(isVideoClip);
        if (!vids.length) throw new Error(i.media_id ? `No clip of media ${i.media_id} is on the timeline. Add it first (add_media_to_timeline).` : 'There’s no video on the timeline. Add the talking clip first (add_media_to_timeline).');
        const style = (CAPTION_STYLES as readonly string[]).includes(i.caption_style) ? (i.caption_style as CaptionStyle) : 'karaoke';
        const o: SocialOpts = {
          mediaId: i.media_id,
          roughCut: i.rough_cut !== false,
          cut: cutOpts(i),
          smooth: typeof i.smooth === 'number' ? Math.max(0, Math.min(5, i.smooth)) : 0.6,
          captionStyle: style,
          captionColor: typeof i.caption_color === 'string' && i.caption_color ? i.caption_color : '#FFD400',
          maxWords: typeof i.max_words === 'number' ? i.max_words : undefined,
          punchIns: i.punch_ins !== false,
          punchScale: typeof i.punch_scale === 'number' ? Math.max(101, Math.min(200, i.punch_scale)) : 115,
          punchSeconds: typeof i.punch_seconds === 'number' ? Math.max(0.2, Math.min(5, i.punch_seconds)) : 1.2,
          duckDb: typeof i.duck_db === 'number' ? Math.max(0, Math.min(40, i.duck_db)) : 14,
          hook: typeof i.hook === 'string' ? i.hook : '',
          hookSeconds: typeof i.hook_seconds === 'number' ? Math.max(0.5, Math.min(10, i.hook_seconds)) : 2,
          hookPreset: TITLE_PRESETS.includes(i.hook_style) ? i.hook_style : 'callout'
        };
        const speech = [...new Set(vids.map((c) => mediaOf(proj, c)!))].filter((m) => m.hasAudio);
        const jobId = startJob('social-cut', async (onProgress, signal) => {
          for (let k = 0; k < speech.length; k++) {
            const idx = await buildIndex(speech[k], (f, note) => onProgress(((k + f) / speech.length) * 0.4, note ? `${speech[k].name}: ${note}` : undefined), signal);
            if (!idx.transcript && (o.roughCut || o.captionStyle !== 'none' || o.punchIns)) throw new Error(`${speech[k].name}: ${idx.transcriptNote || 'no transcript'}.`);
          }
          // Faces are found on the clips as they are now (source times), so they still apply after the rough cut.
          const faces = new Map<string, FaceSample[]>();
          let faceNote = '';
          for (let k = 0; k < vids.length; k++) {
            try {
              const s = await trackFaces(proj, vids[k], (f, note) => onProgress(0.4 + ((k + f) / vids.length) * 0.55, `${vids[k].name}: ${note || ''}`), signal);
              faces.set(vids[k].mediaId!, [...(faces.get(vids[k].mediaId!) || []), ...s].sort((a, b) => a.t - b.t));
            } catch (err: any) {
              if (err?.name === 'AbortError') throw err;
              faceNote = `Faces weren’t followed: ${err?.message || err}`;
              break;
            }
          }
          onProgress(0.97, 'Putting it together…');
          let out: ReturnType<typeof composeSocial> | null = null;
          store.getState().commit('Make it a TikTok', (d) => {
            out = composeSocial(d, o, faces, speech.map((m) => d.media.find((x) => x.id === m.id) || m));
          });
          const r = out as unknown as ReturnType<typeof composeSocial>;
          return faceNote ? { ...r, notes: [...(r.notes || []), faceNote] } : r;
        });
        return `Making the TikTok cut (job ${jobId}): indexing, finding faces, then one edit. Poll kea_jobs_status {jobId:"${jobId}"}.`;
      }
    },
    {
      name: 'split_edit',
      description: 'J-cut or L-cut at the cut where a video clip starts. J: that shot’s sound starts `seconds` early under the previous shot (lead into a new speaker or scene). L: the previous shot’s sound carries on into this one. Needs linked sound on both sides; uses spare source media.',
      input_schema: { type: 'object', properties: { clip_id: { type: 'string', description: 'The incoming (right-hand) video clip.' }, type: { type: 'string', enum: ['J', 'L'] }, seconds: { type: 'number' } }, required: ['clip_id', 'type', 'seconds'] },
      run(i) {
        return edit(`${i.type}-cut`, (p) => {
          const d = jlCut(p, clipIn(p, i.clip_id), i.type === 'L' ? 'L' : 'J', Math.max(0, Number(i.seconds) || 0));
          return d > 0.01 ? `Made a ${r1(d)} s ${i.type}-cut.` : 'No spare media to make that cut — trim the clips first.';
        });
      }
    },
    {
      name: 'duck_music',
      description: 'Dip music under speech automatically: writes volume keyframes on the music clips so they drop by depth_db wherever the speech tracks have dialogue (uses the transcript index’s silences when available) and come back up in pauses.',
      input_schema: {
        type: 'object',
        properties: {
          music_track: { type: 'string', description: 'Default: the track named Music.' },
          speech_tracks: { type: 'array', items: { type: 'string' }, description: 'Default: Dialogue (or the first audio track).' },
          depth_db: { type: 'number' },
          attack: { type: 'number' },
          release: { type: 'number' },
          min_gap: { type: 'number', description: 'Pauses shorter than this (s) don’t let the music back up. Default 0.8.' }
        }
      },
      run(i) {
        return edit('Duck music', (p) => {
          const music = i.music_track ? findTrackByName(p, i.music_track) : p.tracks.find((t) => t.kind === 'audio' && t.name.toLowerCase() === 'music');
          if (!music) throw new Error('No music track. Name it Music or pass music_track.');
          const speech = i.speech_tracks?.length ? (i.speech_tracks as string[]).map((n) => findTrackByName(p, n)).filter(Boolean) as Track[] : [laneTrack(p, 'dialogue')];
          const ranges = speechRanges(p, speech, i.min_gap ?? 0.8);
          let n = 0;
          for (const c of p.clips.filter((x) => x.trackId === music.id)) n += duckClip(c, ranges, i.depth_db ?? 14, i.attack ?? 0.25, i.release ?? 0.6);
          return `Ducked ${music.name} under ${n} speech passage${n === 1 ? '' : 's'}.`;
        });
      }
    },
    {
      name: 'freeze_frame',
      description: 'Hold the frame of a video clip at a timeline time for some seconds (for emphasis, a title, or a punchline). ripple (default true) pushes everything after it later so sound stays in sync.',
      input_schema: { type: 'object', properties: { clip_id: { type: 'string' }, at: { type: 'number' }, duration: { type: 'number' }, ripple: { type: 'boolean' } }, required: ['clip_id', 'at'] },
      run(i) {
        return edit('Freeze frame', (p) => {
          const fz = freezeFrame(p, clipIn(p, i.clip_id), Number(i.at), Math.max(0.1, i.duration ?? 2), i.ripple !== false);
          return `Froze the frame at ${r1(i.at)} s for ${r1(clipDuration(fz))} s (clip ${fz.id}).`;
        });
      }
    },
    {
      name: 'punch_in',
      description: 'Punch-in zoom on a clip: at a timeline time, zoom to scale % (115 = 15% in) and optionally re-centre (x/y px from centre), for duration s (default to the clip end). style "cut" is an instant jump (jump-cut feel), "smooth" eases in and out.',
      input_schema: { type: 'object', properties: { clip_id: { type: 'string' }, at: { type: 'number' }, duration: { type: 'number' }, scale: { type: 'number' }, x: { type: 'number' }, y: { type: 'number' }, style: { type: 'string', enum: ['cut', 'smooth'] } }, required: ['clip_id', 'at'] },
      run(i) {
        return edit('Punch in', (p) => {
          const c = clipIn(p, i.clip_id);
          punchIn(c, Number(i.at), i);
          return `Punched in to ${i.scale ?? 115}% at ${r1(i.at)} s on ${c.name}.`;
        });
      }
    },
    {
      name: 'reframe',
      description: `Reframe for vertical / square / 4:5 (or back to 16:9) keeping the speaker in frame: finds faces through each clip on-device, follows the main face with smooth camera-operator moves, and cover-scales + keyframes each clip. Also resizes the project (keeps the short side: 1920×1080 → 1080×1920). aspect: ${REFRAME_ASPECTS.join(' | ')}. clip_ids default to every video clip; smooth = seconds of smoothing (default 0.6; higher = calmer). Needs the face finder from Settings → AI image tools. Runs as a job; one undo step.`,
      input_schema: { type: 'object', properties: { aspect: { type: 'string', enum: REFRAME_ASPECTS }, clip_ids: { type: 'array', items: { type: 'string' } }, smooth: { type: 'number' } }, required: ['aspect'] },
      run(i) {
        const aspect = i.aspect as ReframeAspect;
        if (!REFRAME_ASPECTS.includes(aspect)) throw new Error(`aspect must be one of ${REFRAME_ASPECTS.join(', ')}.`);
        const proj = store.getState().project;
        const vids = proj.clips.filter((c) => c.kind === 'media' && proj.tracks.find((t) => t.id === c.trackId)?.kind === 'video' && mediaOf(proj, c)?.kind !== 'audio');
        const targets = i.clip_ids?.length ? vids.filter((c) => (i.clip_ids as string[]).includes(c.id)) : vids;
        if (!targets.length) throw new Error('No video clips to reframe.');
        const smooth = typeof i.smooth === 'number' ? Math.max(0, Math.min(5, i.smooth)) : 0.6;
        const jobId = startJob('reframe', async (onProgress, signal) => {
          const paths = new Map<string, FaceSample[]>();
          for (let k = 0; k < targets.length; k++) paths.set(targets[k].id, await trackFaces(proj, targets[k], (f, note) => onProgress((k + f) / targets.length, `${targets[k].name}: ${note || ''}`), signal));
          const report: { clip: string; facesFound: number; samples: number }[] = [];
          store.getState().commit(`Reframe ${aspect}`, (d) => {
            const size = sizeFor(d, aspect);
            d.settings.width = size.width;
            d.settings.height = size.height;
            d.settings.aspect = aspect;
            for (const [id, samples] of paths) {
              const c = d.clips.find((x) => x.id === id);
              if (!c) continue;
              const r = applyReframe(d, c, samples, smooth);
              report.push({ clip: c.name, facesFound: r.found, samples: r.samples });
            }
          });
          const noFace = report.filter((r) => !r.facesFound).map((r) => r.clip);
          return { aspect, size: sizeFor(proj, aspect), clips: report, ...(noFace.length ? { note: `No face found in ${noFace.join(', ')} — centred instead.` } : {}) };
        });
        return `Reframing ${targets.length} clip${targets.length === 1 ? '' : 's'} to ${aspect} (job ${jobId}). Poll kea_jobs_status {jobId:"${jobId}"}.`;
      }
    },
    {
      name: 'audio_fx',
      description: `Process sound clips: a preset (${AUDIO_PRESETS.map((x) => `${x.id} = ${x.hint}`).join(' ')}) and/or settings {highpass Hz, low/mid/high dB (mid centred on midFreq Hz), compress 0-100}. Heard live in the preview and in the export. Target clip_ids, a track by name, or the Dialogue track by default; clear:true removes it.`,
      input_schema: { type: 'object', properties: { preset: { type: 'string', enum: AUDIO_PRESETS.map((x) => x.id) }, highpass: { type: 'number' }, low: { type: 'number' }, mid: { type: 'number' }, midFreq: { type: 'number' }, high: { type: 'number' }, compress: { type: 'number' }, clip_ids: { type: 'array', items: { type: 'string' } }, track: { type: 'string' }, clear: { type: 'boolean' } } },
      run(i) {
        return edit(i.clear ? 'Remove sound processing' : 'Sound processing', (p) => {
          const tr = i.track ? findTrackByName(p, i.track) : laneTrack(p, 'dialogue');
          const targets = i.clip_ids?.length ? p.clips.filter((c) => (i.clip_ids as string[]).includes(c.id)) : p.clips.filter((c) => c.trackId === tr?.id && c.kind === 'media');
          if (!targets.length) throw new Error('No sound clips to process.');
          const fx = i.clear ? undefined : { ...(i.preset ? resolveFx(i.preset) : {}), ...resolveFx(i) };
          for (const c of targets) c.audioFx = fx;
          return i.clear ? `Removed sound processing from ${targets.length} clip${targets.length === 1 ? '' : 's'}.` : `Processed ${targets.length} clip${targets.length === 1 ? '' : 's'}: ${JSON.stringify(fx)}.`;
        });
      }
    },
    {
      name: 'reduce_noise',
      description: 'Remove steady background noise (hum, hiss, fans, air conditioning, room tone) from a clip’s sound: learns the noise from the quiet parts and gates it out. Writes a cleaned copy next to the source ("name (cleaned).wav") and moves the clip’s sound onto it (one undo step; the original file is untouched). amount 0-100 (default 70). Runs as a job.',
      input_schema: { type: 'object', properties: { clip_id: { type: 'string' }, media_id: { type: 'string' }, amount: { type: 'number' } } },
      run(i) {
        const proj = store.getState().project;
        const clip = i.clip_id ? proj.clips.find((c) => c.id === i.clip_id) : undefined;
        const media = clip ? mediaOf(proj, clip) : proj.media.find((m) => m.id === i.media_id);
        if (!media || !media.hasAudio) throw new Error('Give a clip_id or media_id with sound.');
        const jobId = startNoiseJob(store, env.importPaths, media, typeof i.amount === 'number' ? i.amount : 70, clip);
        return `Cleaning the sound (job ${jobId}). Poll kea_jobs_status {jobId:"${jobId}"}.`;
      }
    },
    {
      name: 'apply_lut',
      description: 'Grade clips with a 3D LUT (.cube file — film looks, camera log-to-Rec.709 conversions, LUT packs). Applied after the clip’s colour correction, blended by amount (0-100, default 100). Give clip_ids, or all:true for every video clip; remove:true takes it off.',
      input_schema: { type: 'object', properties: { path: { type: 'string', description: 'Absolute path to a .cube file.' }, clip_ids: { type: 'array', items: { type: 'string' } }, all: { type: 'boolean' }, amount: { type: 'number' }, remove: { type: 'boolean' } } },
      async run(i) {
        if (i.remove) i.path = '';
        else if (!i.path) throw new Error('Give the path of a .cube LUT (or remove:true).');
        if (i.path) await loadLut(String(i.path)); // validates the file before anything changes
        return edit(i.path ? 'Apply LUT' : 'Remove LUT', (p) => {
          const vids = p.clips.filter((c) => c.kind === 'media' && p.tracks.find((t) => t.id === c.trackId)?.kind === 'video' && mediaOf(p, c)?.kind !== 'audio');
          const targets = i.all ? vids : vids.filter((c) => (i.clip_ids || []).includes(c.id));
          if (!targets.length) throw new Error('Give clip_ids of video clips, or all:true.');
          for (const c of targets) c.lut = i.path ? { path: String(i.path), amount: Math.max(0, Math.min(100, i.amount ?? 100)) } : undefined;
          const title = i.path ? getLut(String(i.path))?.title : '';
          return i.path ? `Applied the ${title} LUT to ${targets.length} clip${targets.length === 1 ? '' : 's'}.` : `Removed the LUT from ${targets.length} clip${targets.length === 1 ? '' : 's'}.`;
        });
      }
    },
    {
      name: 'speed_ramp',
      description: `Speed ramp (time remapping) on a video clip and its sound. preset "hero" = fast → slow motion through a moment → fast (the moment is given in SOURCE seconds, at_source, e.g. from the transcript or scenes); "slow_down"/"speed_up" change speed from that moment on; or give keys [{t: seconds from the clip start, speed}] (${RAMP_MIN}-${RAMP_MAX}×, linear between keys). clear:true removes the ramp. Later clips move so everything stays in sync (ripple, default true).`,
      input_schema: {
        type: 'object',
        properties: {
          clip_id: { type: 'string' },
          preset: { type: 'string', enum: ['hero', 'slow_down', 'speed_up'] },
          at_source: { type: 'number' },
          slow: { type: 'number' },
          fast: { type: 'number' },
          hold: { type: 'number', description: 'Seconds of slow motion (hero).' },
          keys: { type: 'array', items: { type: 'object', properties: { t: { type: 'number' }, speed: { type: 'number' } }, required: ['t', 'speed'] } },
          clear: { type: 'boolean' },
          ripple: { type: 'boolean' }
        },
        required: ['clip_id']
      },
      run(i) {
        return edit('Speed ramp', (p) => {
          const c = clipIn(p, i.clip_id);
          let keys: { t: number; v: number }[] | null = null;
          if (!i.clear) {
            if (i.preset) {
              if (typeof i.at_source !== 'number') throw new Error('Give at_source: the source time of the moment.');
              keys = rampPreset(c, i.preset, i.at_source, i);
            } else if (Array.isArray(i.keys) && i.keys.length) keys = i.keys.map((k: any) => ({ t: Number(k.t), v: Number(k.speed) }));
            else throw new Error('Give a preset with at_source, or keys, or clear:true.');
          }
          const before = clipDuration(c);
          const d = speedRamp(p, c, keys, i.ripple !== false);
          return keys ? `Ramped ${c.name}: ${r1(before)} s → ${r1(clipDuration(c))} s (${d >= 0 ? '+' : ''}${r1(d)} s${i.ripple !== false ? ', later clips moved' : ''}).` : `Removed the speed ramp from ${c.name}.`;
        });
      }
    },
    {
      name: 'ken_burns',
      description: 'Slow push/pan over a whole clip (stills or video): from {scale,x,y} to {scale,x,y}.',
      input_schema: { type: 'object', properties: { clip_id: { type: 'string' }, from: MOVE_SCHEMA, to: MOVE_SCHEMA, ease: { type: 'string', enum: ['linear', 'in', 'out', 'inOut'] } }, required: ['clip_id', 'to'] },
      run(i) {
        return edit('Ken Burns', (p) => {
          const c = clipIn(p, i.clip_id);
          kenBurns(c, i.from || {}, i.to || {}, i.ease || 'inOut');
          return `Added a Ken Burns move to ${c.name}.`;
        });
      }
    },
    {
      name: 'add_title',
      description: `Add a styled title from a preset: ${TITLE_PRESETS.join(', ')} (lower_third = name/role strap, callout = bold yellow emphasis). style overrides any TextStyle field (font, size, color, bold, box, outline, animIn, animOut…).`,
      input_schema: { type: 'object', properties: { text: { type: 'string' }, at: { type: 'number' }, duration: { type: 'number' }, preset: { type: 'string', enum: TITLE_PRESETS }, style: { type: 'object' }, x: { type: 'number' }, y: { type: 'number' } }, required: ['text', 'at'] },
      run(i) {
        return edit('Add title', (p) => {
          const c = addTitle(p, i, laneTrack(p, 'titles').id);
          return `Added "${String(i.text).slice(0, 40)}" (${i.preset || 'title'}) at ${r1(c.start)} s (clip ${c.id}).`;
        });
      }
    },
    {
      name: 'align_script',
      description:
        'Match a script to raw footage: finds every take of every line in the clips (indexes them first if needed — transcription needs a speech model in Settings → Voice typing), scores each take (completeness, stumbles, fillers, pauses; later complete takes win ties) and picks the best, with cut points snapped into the pauses. Runs as a job; the result (and the resource kea://video/<tab>/script) lists lines → takes {take, media_id, in, out, score, said}. Then cut_to_script for the automatic rough cut, or edit_plan with main:[{line, take?, tighten?}, …] to choose yourself. [Bracketed] directions in the script come back as notes.',
      input_schema: { type: 'object', properties: { script: { type: 'string' }, media_ids: { type: 'array', items: { type: 'string' }, description: 'Default: every video/audio clip in the bin.' }, min_coverage: { type: 'number', description: 'How much of a line must be said to count as a take (default 0.5).' }, max_pause: { type: 'number', description: 'Pauses longer than this (s) inside a take are what tighten removes. Default 0.6.' } }, required: ['script'] },
      run(i) {
        const script = String(i.script || '');
        if (!script.trim()) throw new Error('Give the script text.');
        const proj = store.getState().project;
        const items = (i.media_ids?.length ? proj.media.filter((m) => (i.media_ids as string[]).includes(m.id)) : proj.media.filter((m) => m.kind !== 'image' && m.hasAudio));
        if (!items.length) throw new Error('No clips with sound in the bin to match the script against.');
        const jobId = startJob('align', async (onProgress, signal) => {
          const media: { item: MediaItem; idx: Awaited<ReturnType<typeof buildIndex>> }[] = [];
          for (let k = 0; k < items.length; k++) {
            const idx = await buildIndex(items[k], (f, note) => onProgress((k + f) / items.length * 0.95, note ? `${items[k].name}: ${note}` : undefined), signal);
            if (!idx.transcript) throw new Error(`${items[k].name}: ${idx.transcriptNote || 'no transcript'}.`);
            media.push({ item: items[k], idx });
          }
          onProgress(0.97, 'Matching the script…');
          const a = alignScript(script, media, { minCoverage: i.min_coverage, maxPause: i.max_pause });
          setAlignment(store, a);
          const sum = alignmentSummary(a);
          return { lineCount: a.lines.length, found: a.lines.length - sum.missing.length, takeCount: a.lines.reduce((n, L) => n + L.takes.length, 0), ...sum };
        });
        return `Matching the script to ${items.length} clip${items.length === 1 ? '' : 's'} (job ${jobId}). Poll kea_jobs_status {jobId:"${jobId}"}.`;
      }
    },
    {
      name: 'cut_to_script',
      description: 'Build the rough cut from align_script: the best take of every line in script order (or your picks via overrides {"<line>": take}), lines said in one go kept as one continuous clip, optional tighten (long pauses cut out — jump-cut style). Replaces the storyline in one undo step and returns where each line landed; then add B-roll, titles, music with edit_plan {replace:false, …}.',
      input_schema: { type: 'object', properties: { overrides: { type: 'object', description: '{"3": 1} = use take 1 for line 3.' }, tighten: { type: 'boolean' }, transition: TR_SCHEMA, captions: { type: 'boolean' } } },
      run(i) {
        const a = getAlignment(store);
        if (!a) throw new Error('Run align_script first.');
        const overrides: Record<number, number> = {};
        for (const [k, v] of Object.entries(i.overrides || {})) overrides[Number(k)] = Number(v);
        const runs = roughCut(a, { overrides, tighten: !!i.tighten });
        if (!runs.length) throw new Error('None of the script lines were found in the footage.');
        const main = runs.flatMap((r, k) => r.segments.map((s, j) => ({ ...s, ...(k > 0 && j === 0 && i.transition ? { transition: i.transition } : {}) })));
        let res: ReturnType<typeof applyPlan> | null = null;
        store.getState().commit('Cut to script', (p) => {
          res = applyPlan(p, { replace: true, main, captions: !!i.captions });
        });
        const r = res as unknown as ReturnType<typeof applyPlan>;
        // Map storyline pieces back to script lines.
        let n = 0;
        const lines = runs.map((run) => {
          const first = r.main[n];
          n += run.segments.length;
          const last = r.main[n - 1];
          return { lines: run.lines, start: first.start, end: last.end, pieces: run.segments.length };
        });
        const missing = a.lines.filter((L) => L.best < 0).map((L) => L.index);
        return JSON.stringify({ result: r.summary, lines, ...(missing.length ? { missingLines: missing } : {}) });
      }
    },
    {
      name: 'export_timeline',
      description:
        'Save the edit as a timeline for finishing in DaVinci Resolve or Adobe Premiere (Final Cut Pro 7 XML, which both import): every cut on every track linked to the original files (nothing re-encoded), speed, position / scale / rotation, opacity, crop, sound levels and dissolves. Returns what has no XML equivalent (grades, LUTs, titles, keys…) so it can be redone there. path: absolute .xml path. range: [start, end] seconds (default: the in/out marks, else everything).',
      input_schema: { type: 'object', properties: { path: { type: 'string' }, range: { type: 'array', items: { type: 'number' } } }, required: ['path'] },
      async run(i) {
        const proj = store.getState().project;
        const path = String(i.path);
        if (!/\.xml$/i.test(path)) throw new Error('path must end in .xml.');
        const range: [number, number] | undefined = Array.isArray(i.range) && i.range.length === 2 ? [i.range[0], i.range[1]] : proj.inPoint !== null || proj.outPoint !== null ? [proj.inPoint ?? 0, proj.outPoint ?? projectDuration(proj)] : undefined;
        const name = path.split(/[\\/]/).pop()!.replace(/\.xml$/i, '');
        const r = timelineXml(proj, name, range);
        if (!(await api.writeFile(path, new TextEncoder().encode(r.xml)))) throw new Error(`Couldn't write ${path}.`);
        return JSON.stringify({ saved: path, importWith: 'Resolve: File → Import → Timeline. Premiere: File → Import.', redoThere: r.notes });
      }
    },
    {
      name: 'measure_picture',
      description:
        'Read the picture like a colourist reads scopes, as numbers: luma levels (black point, shadows, median, highlights, white point in %), clipping, the average colour of shadows / midtones / highlights with any cast named ("highlights blue +4%"), saturation and the dominant hue, plus plain-English notes. Use it before and after a grade, and to match shots (measure both, then set colour so the numbers agree). time: timeline seconds (default: the playhead); clip_id: measure that clip (at time, or its middle); solo: measure only that clip, without anything layered over it.',
      input_schema: { type: 'object', properties: { time: { type: 'number' }, clip_id: { type: 'string' }, solo: { type: 'boolean' } } },
      async run(i) {
        const proj = store.getState().project;
        const clip = i.clip_id ? proj.clips.find((c) => c.id === i.clip_id) : null;
        if (i.clip_id && !clip) throw new Error(`No clip with id ${i.clip_id}.`);
        const t = typeof i.time === 'number' ? i.time : clip ? clip.start + Math.min(1, clipDuration(clip) / 2) : store.getState().playhead;
        const p = clip && i.solo ? { ...proj, clips: [clip] } : proj;
        const w = 640;
        const h = Math.max(2, Math.round((w * proj.settings.height) / proj.settings.width));
        const cv = await renderStill(p, t, w, h);
        const img = cv.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, w, h);
        return JSON.stringify({ time: Math.round(t * 1000) / 1000, ...(clip ? { clip: clip.name } : {}), ...measurePicture(img) });
      }
    },
    {
      name: 'measure_loudness',
      description: 'Measure the mix the way YouTube/TikTok/Spotify do: integrated loudness (LUFS, BS.1770) and peak, before the master gain. Runs as a job (poll kea_jobs_status).',
      input_schema: { type: 'object', properties: {} },
      run() {
        const p = store.getState().project;
        const jobId = startJob('loudness', async (onProgress, signal) => {
          const r = await measureMix(p, onProgress, signal);
          return { lufs: r1(r.lufs), peakDb: r1(r.peakDb), masterGainDb: p.settings.master?.gain ?? 0 };
        });
        return `Measuring (job ${jobId}). Poll kea_jobs_status {jobId:"${jobId}"}.`;
      }
    },
    {
      name: 'normalize_loudness',
      description: 'Set the whole mix to a loudness target (default -14 LUFS — YouTube, TikTok, Instagram, Spotify; -16 for podcasts) with a -1 dBFS peak limiter, as one undo step. Measures the mix first (job — poll kea_jobs_status). Run it last, after the edit.',
      input_schema: { type: 'object', properties: { target_lufs: { type: 'number' }, limiter: { type: 'boolean', description: 'Default true.' } } },
      run(i) {
        const target = typeof i.target_lufs === 'number' ? Math.max(-36, Math.min(-6, i.target_lufs)) : -14;
        const p = store.getState().project;
        const jobId = startJob('loudness', async (onProgress, signal) => {
          const r = await measureMix(p, onProgress, signal);
          if (!Number.isFinite(r.lufs)) throw new Error('The mix is silent — there is nothing to normalise.');
          const gain = Math.max(-30, Math.min(30, target - r.lufs));
          store.getState().commit('Normalize loudness', (d) => {
            d.settings.master = { gain: Math.round(gain * 10) / 10, limiter: i.limiter !== false };
          });
          return { measuredLufs: r1(r.lufs), targetLufs: target, masterGainDb: r1(gain), limiter: i.limiter !== false, peakBeforeDb: r1(r.peakDb) };
        });
        return `Normalising to ${target} LUFS (job ${jobId}). Poll kea_jobs_status {jobId:"${jobId}"}.`;
      }
    },
    {
      name: 'level_dialogue',
      description: 'Make every dialogue clip the same loudness (so takes and speakers match) by setting each clip’s gain: measures each clip (BS.1770) and sets gain to reach target_lufs (default -20, leaving headroom for normalize_loudness). One undo step; runs as a job.',
      input_schema: { type: 'object', properties: { track: { type: 'string', description: 'Default: Dialogue (or the first audio track).' }, clip_ids: { type: 'array', items: { type: 'string' } }, target_lufs: { type: 'number' } } },
      run(i) {
        const target = typeof i.target_lufs === 'number' ? i.target_lufs : -20;
        const p = store.getState().project;
        const tr = i.track ? findTrackByName(p, i.track) : p.tracks.find((t) => t.kind === 'audio' && t.name.toLowerCase() === 'dialogue') || p.tracks.find((t) => t.kind === 'audio');
        const clips = i.clip_ids?.length ? p.clips.filter((c) => (i.clip_ids as string[]).includes(c.id)) : p.clips.filter((c) => c.trackId === tr?.id && c.kind === 'media');
        if (!clips.length) throw new Error('No dialogue clips to level.');
        const jobId = startJob('loudness', async (onProgress, signal) => {
          const res = await measureClips(p, clips, onProgress, signal);
          const set = res.filter((r) => Number.isFinite(r.lufs)).map((r) => ({ id: r.id, lufs: r1(r.lufs), gain: r1(Math.max(-24, Math.min(24, target - r.lufs))) }));
          store.getState().commit('Level dialogue', (d) => {
            for (const s of set) {
              const c = d.clips.find((x) => x.id === s.id);
              if (c) c.props.gain = s.gain;
            }
          });
          return { targetLufs: target, clips: set, skippedSilent: res.length - set.length };
        });
        return `Levelling ${clips.length} clip${clips.length === 1 ? '' : 's'} to ${target} LUFS (job ${jobId}). Poll kea_jobs_status {jobId:"${jobId}"}.`;
      }
    }
  ];
}

