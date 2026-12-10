import { uid, clamp } from '../../lib/util';

/* ---------- Project file (.keavideo) ---------- */

export type Aspect = '16:9' | '9:16' | '1:1' | '4:5' | 'custom';

export const ASPECTS: { id: Exclude<Aspect, 'custom'>; label: string; w: number; h: number }[] = [
  { id: '16:9', label: 'Widescreen 16:9', w: 1920, h: 1080 },
  { id: '9:16', label: 'Vertical 9:16 (Shorts, Reels, TikTok)', w: 1080, h: 1920 },
  { id: '1:1', label: 'Square 1:1', w: 1080, h: 1080 },
  { id: '4:5', label: 'Portrait 4:5', w: 1080, h: 1350 }
];
export const FPS_CHOICES = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60];

export interface Settings {
  width: number;
  height: number;
  fps: number;
  aspect: Aspect;
  /** Shown where no clip covers the frame. */
  background: string;
  /** Master bus: overall gain (dB, set by loudness normalisation) and a peak limiter on the final mix. */
  master?: { gain: number; limiter: boolean };
}

export type MediaKind = 'video' | 'audio' | 'image';

export interface MediaItem {
  id: string;
  /** Absolute path on disk ('' for media that only lives in memory, e.g. an unsaved tab). */
  path: string;
  name: string;
  kind: MediaKind;
  /** Seconds (images: 0). */
  duration: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  hasVideo: boolean;
  /** The picture's colour (from the file): what the 16-bit renderer needs to show HDR and 10-bit footage right. */
  colour?: MediaColour;
}

export interface MediaColour {
  /** WebCodecs names: 'bt709', 'bt2020', 'smpte432' (P3)… */
  primaries: string;
  /** 'bt709', 'srgb', 'pq' (HDR10 / Dolby Vision), 'hlg' (iPhone, broadcast HDR)… */
  transfer: string;
  matrix: string;
  fullRange: boolean;
  /** PQ or HLG. */
  hdr: boolean;
  /** 10 or 12 bits per sample (from the codec), else 8. */
  bitDepth: number;
  /** Full codec string, e.g. 'hvc1.2.4.L153.B0'. */
  codec: string;
}

export type TrackKind = 'video' | 'audio';

export interface Track {
  id: string;
  kind: TrackKind;
  name: string;
  muted: boolean;
  solo: boolean;
  locked: boolean;
  /** Video tracks only: left out of the picture. */
  hidden: boolean;
  /** Track volume in dB (audio tracks). */
  volume: number;
}

export type Ease = 'linear' | 'in' | 'out' | 'inOut' | 'hold';
export const EASES: { id: Ease; label: string }[] = [
  { id: 'linear', label: 'Linear' },
  { id: 'in', label: 'Ease in' },
  { id: 'out', label: 'Ease out' },
  { id: 'inOut', label: 'Ease in and out' },
  { id: 'hold', label: 'Hold' }
];

export interface Keyframe {
  /** Seconds from the clip's start on the timeline. */
  t: number;
  v: number;
  /** How the value moves from this keyframe to the next one. */
  ease: Ease;
}

/** Number properties that can be keyframed. */
export const ANIMATABLE = ['x', 'y', 'scale', 'rotation', 'opacity', 'volume', 'blur'] as const;
export type AnimProp = (typeof ANIMATABLE)[number];

export type BlendMode = 'normal' | 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten' | 'color-dodge' | 'color-burn' | 'hard-light' | 'soft-light' | 'difference' | 'exclusion' | 'hue' | 'saturation' | 'color' | 'luminosity';
export const BLEND_MODES: BlendMode[] = ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'];

export interface Colour {
  /** Stops, -3..3. */
  exposure: number;
  /** -100..100 for the rest. */
  contrast: number;
  saturation: number;
  temperature: number;
  tint: number;
  highlights: number;
  shadows: number;
  /** 0..100 */
  vignette: number;
}
export const NEUTRAL_COLOUR: Colour = { exposure: 0, contrast: 0, saturation: 0, temperature: 0, tint: 0, highlights: 0, shadows: 0, vignette: 0 };

export const COLOUR_PRESETS: { id: string; label: string; c: Partial<Colour> }[] = [
  { id: 'none', label: 'None', c: {} },
  { id: 'warm', label: 'Warm', c: { temperature: 35, saturation: 10, tint: 4 } },
  { id: 'cool', label: 'Cool', c: { temperature: -35, saturation: 5 } },
  { id: 'vivid', label: 'Vivid', c: { saturation: 40, contrast: 18 } },
  { id: 'film', label: 'Film', c: { contrast: 14, saturation: -18, temperature: 12, shadows: 18, highlights: -12, vignette: 30 } },
  { id: 'bw', label: 'Black and white', c: { saturation: -100, contrast: 20 } },
  { id: 'fade', label: 'Faded', c: { contrast: -30, saturation: -20, shadows: 30 } },
  { id: 'punch', label: 'Punchy', c: { contrast: 35, saturation: 25, highlights: -15, shadows: 10 } },
  { id: 'teal', label: 'Teal and orange', c: { temperature: 18, tint: -10, saturation: 20, contrast: 15, shadows: -10 } },
  { id: 'night', label: 'Moonlight', c: { exposure: -0.6, temperature: -45, saturation: -30, contrast: 10 } }
];

export interface ChromaKey {
  enabled: boolean;
  /** Hex colour to remove. */
  color: string;
  /** 0..100 */
  tolerance: number;
  softness: number;
  /** Removes the key colour's tint from edges. */
  spill: number;
}

export interface Crop {
  /** Percent of the source cut from each side. */
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** Sound processing on a clip: high-pass (Hz, 0 = off), 3-band EQ (dB; mid centred on midFreq Hz), compressor 0-100. */
export interface AudioFx {
  highpass?: number;
  low?: number;
  mid?: number;
  midFreq?: number;
  high?: number;
  compress?: number;
}

export type TransitionType = 'dissolve' | 'dipBlack' | 'dipWhite' | 'wipe' | 'slide' | 'zoom' | 'cover' | 'blur' | 'whip' | 'iris' | 'flash';
/** Which way a directional transition (wipe, slide, cover, whip) moves. */
export type TransitionDir = 'left' | 'right' | 'up' | 'down';
export const TRANSITION_DIRS: TransitionDir[] = ['left', 'right', 'up', 'down'];
/** Transitions that take a direction, and the direction each one uses by default. */
export const DIRECTIONAL: Partial<Record<TransitionType, TransitionDir>> = { wipe: 'right', slide: 'left', cover: 'left', whip: 'left' };
export const TRANSITIONS: { id: TransitionType; label: string; hint: string }[] = [
  { id: 'dissolve', label: 'Cross dissolve', hint: 'Fade one shot into the next. On audio clips: a crossfade.' },
  { id: 'dipBlack', label: 'Dip to black', hint: 'Fade out to black, then in.' },
  { id: 'dipWhite', label: 'Dip to white', hint: 'Fade out to white, then in.' },
  { id: 'wipe', label: 'Wipe', hint: 'The next shot wipes across from the left.' },
  { id: 'slide', label: 'Slide', hint: 'The next shot slides in and pushes the old one out.' },
  { id: 'zoom', label: 'Zoom', hint: 'The next shot zooms in from the centre.' },
  { id: 'cover', label: 'Cover', hint: 'The next shot slides in over the old one.' },
  { id: 'blur', label: 'Cross blur', hint: 'The old shot blurs away as the next one comes into focus.' },
  { id: 'whip', label: 'Whip pan', hint: 'A fast, motion-blurred push to the next shot.' },
  { id: 'iris', label: 'Iris', hint: 'The next shot opens out of a growing circle.' },
  { id: 'flash', label: 'Flash', hint: 'A quick white flash that cuts to the next shot at its brightest (punchy edits, beat drops).' }
];

export interface Transition {
  type: TransitionType;
  /** Seconds. */
  duration: number;
  /** Direction of movement for wipe / slide / cover / whip (each has a default). */
  dir?: TransitionDir;
}

export type TextAnim = 'none' | 'fade' | 'slideUp' | 'slideLeft' | 'typewriter' | 'pop';
export const TEXT_ANIMS: { id: TextAnim; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'fade', label: 'Fade' },
  { id: 'slideUp', label: 'Slide up' },
  { id: 'slideLeft', label: 'Slide from the side' },
  { id: 'typewriter', label: 'Typewriter' },
  { id: 'pop', label: 'Pop' }
];

export interface TextStyle {
  text: string;
  font: string;
  /** Pixels at the project's resolution. */
  size: number;
  color: string;
  bold: boolean;
  italic: boolean;
  align: 'left' | 'center' | 'right';
  lineHeight: number;
  /** Background box behind the text ('' = none). */
  box: string;
  boxOpacity: number;
  boxPadding: number;
  boxRadius: number;
  outline: string;
  outlineWidth: number;
  shadow: string;
  shadowBlur: number;
  shadowY: number;
  animIn: TextAnim;
  animOut: TextAnim;
  /** Seconds each animation lasts. */
  animDuration: number;
  /** Karaoke captions: each word's start (s from the clip start, in text order); the word being said is drawn in
   * `color` ('current'), every word said so far ('progress'), only the words said so far ('reveal', words appear as
   * they're spoken) or on a box of `color` behind the word being said ('box'). pop: the word being said grows a
   * little as it lands (kinetic captions). */
  karaoke?: { words: number[]; color: string; mode?: KaraokeMode; pop?: boolean };
  /** Font weight 100-900 (Kea 0.151's type scale); overrides `bold` when set. */
  weight?: number;
  /** Letter spacing (tracking) in em: tighter for big type, open for small capitals. */
  letterSpacing?: number;
  /** What the text is for in the design system (display, title, body, caption, label, cta): guardrails.ts. */
  role?: string;
}
export type KaraokeMode = 'current' | 'progress' | 'reveal' | 'box';

export const FONTS = ['Inter', 'Segoe UI', 'Bahnschrift', 'Arial', 'Georgia', 'Times New Roman', 'Segoe Print', 'Ink Free', 'Cascadia Mono', 'Impact', 'Courier New', 'Verdana', 'Trebuchet MS', 'Comic Sans MS'];

/** progress: a bar that fills from left to right over the clip's length (`fill` the bar, `stroke` the track behind). */
export type ShapeKind = 'matte' | 'rect' | 'ellipse' | 'progress';
export interface ShapeStyle {
  shape: ShapeKind;
  fill: string;
  /** Size in project pixels (ignored for a full-frame matte). */
  w: number;
  h: number;
  radius: number;
  stroke: string;
  strokeWidth: number;
}

export interface ClipProps {
  /** Offset of the clip's centre from the frame centre, in project pixels. */
  x: number;
  y: number;
  /** Percent; 100 = fit the frame. */
  scale: number;
  rotation: number;
  /** 0..100 */
  opacity: number;
  blur: number;
  flipH: boolean;
  flipV: boolean;
  /** Clip volume, dB (-60 = silent). */
  volume: number;
  /** Extra gain in dB applied before volume (set by "Normalize"). */
  gain: number;
  /** Seconds. */
  fadeIn: number;
  fadeOut: number;
  /** -100..100 */
  pan: number;
}

/** adjust: an adjustment layer: its effects (finish.ts) apply to everything on the tracks below it, while it plays. */
export type ClipKind = 'media' | 'text' | 'shape' | 'adjust';

/**
 * The effects of an adjustment layer (finishing): applied to the whole picture under it, in this order: camera shake,
 * denoise, sharpen, the colour grade, glow, light leak, vignette, film grain, letterbox bars. 0 / missing = off.
 * Amounts are 0-100 unless noted.
 */
export interface AdjustFx {
  grain?: number;
  /** Grain size in output pixels (1-4, default 1.5). */
  grainSize?: number;
  /** Soft bloom around bright parts. */
  glow?: number;
  sharpen?: number;
  /** Smooths noise while keeping edges (edge-aware). */
  denoise?: number;
  vignette?: number;
  /** A warm light leak drifting across the frame. */
  leak?: number;
  leakColor?: string;
  /** Handheld camera shake (100 = about 2% of the frame). */
  shake?: number;
  /** Shakes per second (default 6). */
  shakeSpeed?: number;
  /** Letterbox bars to this aspect (e.g. 2.39 for scope); 0 = none. */
  letterbox?: number;
  /** A grade over everything below (the same scales as a clip's colour). */
  colour?: Partial<Colour>;
}

export interface Clip {
  id: string;
  trackId: string;
  kind: ClipKind;
  mediaId?: string;
  name: string;
  /** Timeline position, seconds. */
  start: number;
  /** Source in/out, seconds (stills, text and shapes: 0..duration). */
  in: number;
  out: number;
  speed: number;
  reverse: boolean;
  /** Keep the voice pitch when the speed changes. */
  keepPitch: boolean;
  /** Clips sharing a link id move, trim and delete together (video and its audio). */
  linkId?: string;
  props: ClipProps;
  kf: Partial<Record<AnimProp, Keyframe[]>>;
  colour: Colour;
  key: ChromaKey;
  crop: Crop;
  blend: BlendMode;
  /** AI background removal (no green screen): masks are precomputed per frame and composited like the chroma key. */
  removeBg?: { enabled: boolean };
  /** Freeze frame: the clip shows this one source frame (seconds) for its whole length. */
  freeze?: number;
  /** Speed ramp (time remapping): speed keyframes, t = seconds from the clip's start on the timeline, linear
   * between keys, held before the first and after the last. Overrides `speed`. */
  ramp?: { t: number; v: number }[];
  /** A 3D colour LUT (.cube file on disk), applied after the colour correction, blended by amount (0-100). */
  lut?: { path: string; amount: number };
  /** Voice chain (EQ, high-pass, compressor) — live in the preview and in the export mix. */
  audioFx?: AudioFx;
  trIn?: Transition;
  trOut?: Transition;
  text?: TextStyle;
  shape?: ShapeStyle;
  /** Adjustment layers only: the effects. */
  adjust?: AdjustFx;
  /** Motion blur 0-100 (100 = a 180° shutter): moving keyframes (pushes, punch-ins, slides) smear along with the move. */
  motionBlur?: number;
  /** Label colour on the timeline. */
  label?: string;
}

export interface Marker {
  id: string;
  t: number;
  name: string;
  color: string;
}

export interface Project {
  version: 1;
  settings: Settings;
  media: MediaItem[];
  /** Video tracks first (V1 = bottom of the picture), then audio tracks. */
  tracks: Track[];
  clips: Clip[];
  markers: Marker[];
  /** Timeline in/out range (seconds) for "play range" and export. */
  inPoint: number | null;
  outPoint: number | null;
  /** Restored when the project reopens. */
  view?: { playhead: number; zoom: number };
}

/* ---------- Defaults ---------- */

export const DEFAULT_PROPS: ClipProps = { x: 0, y: 0, scale: 100, rotation: 0, opacity: 100, blur: 0, flipH: false, flipV: false, volume: 0, gain: 0, fadeIn: 0, fadeOut: 0, pan: 0 };
export const DEFAULT_KEY: ChromaKey = { enabled: false, color: '#00b140', tolerance: 30, softness: 15, spill: 50 };
export const DEFAULT_CROP: Crop = { left: 0, right: 0, top: 0, bottom: 0 };
export const DEFAULT_TEXT: TextStyle = {
  text: 'Your text',
  font: 'Inter',
  size: 96,
  color: '#ffffff',
  bold: true,
  italic: false,
  align: 'center',
  lineHeight: 1.2,
  box: '',
  boxOpacity: 70,
  boxPadding: 24,
  boxRadius: 12,
  outline: '',
  outlineWidth: 0,
  shadow: '#000000',
  shadowBlur: 12,
  shadowY: 4,
  animIn: 'fade',
  animOut: 'fade',
  animDuration: 0.5
};
export const DEFAULT_SHAPE: ShapeStyle = { shape: 'rect', fill: '#a8c7fa', w: 600, h: 340, radius: 0, stroke: '', strokeWidth: 0 };

export function newTrack(kind: TrackKind, name: string): Track {
  return { id: uid(), kind, name, muted: false, solo: false, locked: false, hidden: false, volume: 0 };
}

export function newProject(width = 1920, height = 1080, fps = 30): Project {
  return {
    version: 1,
    settings: { width, height, fps, aspect: aspectOf(width, height), background: '#000000' },
    media: [],
    tracks: [newTrack('video', 'V1'), newTrack('video', 'V2'), newTrack('audio', 'A1'), newTrack('audio', 'A2')],
    clips: [],
    markers: [],
    inPoint: null,
    outPoint: null
  };
}

export function aspectOf(w: number, h: number): Aspect {
  const a = ASPECTS.find((x) => Math.abs(x.w / x.h - w / h) < 0.01);
  return a ? a.id : 'custom';
}

export function baseClip(trackId: string, kind: ClipKind, name: string, start: number, duration: number): Clip {
  return {
    id: uid(),
    trackId,
    kind,
    name,
    start,
    in: 0,
    out: duration,
    speed: 1,
    reverse: false,
    keepPitch: true,
    props: { ...DEFAULT_PROPS },
    kf: {},
    colour: { ...NEUTRAL_COLOUR },
    key: { ...DEFAULT_KEY },
    crop: { ...DEFAULT_CROP },
    blend: 'normal'
  };
}

/** Read a .keavideo file, filling in anything older files lack. */
export function parseProject(json: string): Project {
  const raw = JSON.parse(json);
  if (!raw || !Array.isArray(raw.tracks) || !Array.isArray(raw.clips)) throw new Error('This is not a Kea video project.');
  const p = newProject();
  p.settings = { ...p.settings, ...raw.settings };
  p.media = (raw.media || []).map((m: Partial<MediaItem>): MediaItem => (({ hasAudio: false, hasVideo: false, fps: 30, ...m }) as MediaItem));
  p.tracks = raw.tracks.map((t: Track) => ({ ...newTrack(t.kind, t.name), ...t }));
  p.clips = raw.clips.map((c: Clip) => {
    const b = baseClip(c.trackId, c.kind, c.name, c.start, c.out - c.in);
    return {
      ...b,
      ...c,
      props: { ...b.props, ...c.props },
      colour: { ...b.colour, ...c.colour },
      key: { ...b.key, ...c.key },
      crop: { ...b.crop, ...c.crop },
      removeBg: c.removeBg,
      freeze: typeof c.freeze === 'number' ? c.freeze : undefined,
      audioFx: c.audioFx && typeof c.audioFx === 'object' ? { ...c.audioFx } : undefined,
      lut: c.lut && typeof c.lut.path === 'string' ? { path: c.lut.path, amount: Math.max(0, Math.min(100, Number.isFinite(+c.lut.amount) ? +c.lut.amount : 100)) } : undefined,
      ramp: Array.isArray(c.ramp) && c.ramp.length ? c.ramp.map((k: any) => ({ t: +k.t || 0, v: Math.max(RAMP_MIN, Math.min(RAMP_MAX, +k.v || 1)) })) : undefined,
      kf: c.kf || {},
      text: c.text ? { ...DEFAULT_TEXT, ...c.text } : undefined,
      shape: c.shape ? { ...DEFAULT_SHAPE, ...c.shape } : undefined,
      adjust: c.kind === 'adjust' ? { ...(c.adjust && typeof c.adjust === 'object' ? c.adjust : {}) } : undefined,
      motionBlur: typeof c.motionBlur === 'number' ? Math.max(0, Math.min(100, c.motionBlur)) : undefined
    };
  });
  p.markers = raw.markers || [];
  p.inPoint = raw.inPoint ?? null;
  p.outPoint = raw.outPoint ?? null;
  p.view = raw.view;
  return p;
}

export function serializeProject(p: Project): string {
  return JSON.stringify(p, null, 1);
}

/* ---------- Time helpers ---------- */

export const EPS = 1e-6;

/* Speed ramps: speed s(t) is piecewise linear, so source progress F(t) = ∫0^t s is piecewise quadratic and has a
   closed-form inverse. */
export const RAMP_MIN = 0.1;
export const RAMP_MAX = 8;

/** Speed at a timeline time (the ramp, or the clip's constant speed). */
export function speedAt(c: Clip, t: number) {
  const k = c.ramp;
  if (!k || !k.length) return c.speed;
  const r = t - c.start;
  if (r <= k[0].t) return k[0].v;
  for (let i = 0; i < k.length - 1; i++) if (r <= k[i + 1].t) return k[i].v + ((k[i + 1].v - k[i].v) * (r - k[i].t)) / Math.max(1e-9, k[i + 1].t - k[i].t);
  return k[k.length - 1].v;
}

/** Source seconds played in the first `r` timeline seconds of a ramped clip (negative r: before the start). */
export function rampIntegral(k: { t: number; v: number }[], r: number): number {
  if (r <= k[0].t) return k[0].v * r;
  let acc = k[0].v * k[0].t;
  for (let i = 0; i < k.length - 1; i++) {
    const a = k[i];
    const b = k[i + 1];
    const L = b.t - a.t;
    const x = Math.min(r, b.t) - a.t;
    acc += a.v * x + ((b.v - a.v) / Math.max(1e-9, L)) * x * x * 0.5;
    if (r <= b.t) return acc;
  }
  const last = k[k.length - 1];
  return acc + last.v * (r - last.t);
}

/** Timeline seconds needed to play `S` source seconds of a ramped clip (inverse of rampIntegral, S ≥ 0). */
export function rampInverse(k: { t: number; v: number }[], S: number): number {
  const head = k[0].v * Math.max(0, k[0].t);
  if (S <= head) return S / k[0].v;
  let acc = head;
  for (let i = 0; i < k.length - 1; i++) {
    const a = k[i];
    const b = k[i + 1];
    const L = b.t - a.t;
    const seg = ((a.v + b.v) / 2) * L;
    if (S <= acc + seg) {
      const rem = S - acc;
      const m = (b.v - a.v) / Math.max(1e-9, L);
      if (Math.abs(m) < 1e-9) return a.t + rem / a.v;
      // a.v·x + m·x²/2 = rem
      const x = (-a.v + Math.sqrt(Math.max(0, a.v * a.v + 2 * m * rem))) / m;
      return a.t + x;
    }
    acc += seg;
  }
  const last = k[k.length - 1];
  return last.t + (S - acc) / last.v;
}

export function clipDuration(c: Clip) {
  if (c.ramp?.length) return rampInverse(c.ramp, c.out - c.in);
  return (c.out - c.in) / c.speed;
}

/** The timeline time at which a source time plays (inverse of sourceTime). */
export function timelineAt(c: Clip, src: number) {
  const d = c.reverse ? c.out - src : src - c.in;
  return c.start + (c.ramp?.length ? (d >= 0 ? rampInverse(c.ramp, d) : d / c.ramp[0].v) : d / c.speed);
}
export function clipEnd(c: Clip) {
  return c.start + clipDuration(c);
}

/** Where in the source a timeline time falls. */
export function sourceTime(c: Clip, t: number) {
  if (c.freeze !== undefined) return c.freeze;
  const d = c.ramp?.length ? rampIntegral(c.ramp, t - c.start) : (t - c.start) * c.speed;
  return c.reverse ? c.out - d : c.in + d;
}

export function projectDuration(p: Project) {
  let end = 0;
  for (const c of p.clips) end = Math.max(end, clipEnd(c));
  return end;
}

export function snapToFrame(t: number, fps: number) {
  return Math.round(t * fps) / fps;
}

/** 00:00:12:05 style timecode. */
export function timecode(t: number, fps: number) {
  const neg = t < 0;
  t = Math.abs(t);
  const f = Math.round(t * fps);
  const rate = Math.round(fps);
  const fr = f % rate;
  const s = Math.floor(f / rate);
  const p2 = (n: number) => String(n).padStart(2, '0');
  return `${neg ? '-' : ''}${p2(Math.floor(s / 3600))}:${p2(Math.floor(s / 60) % 60)}:${p2(s % 60)}:${p2(fr)}`;
}

/** Short "1:05.2" style time for labels and Claude. */
export function shortTime(t: number) {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, '0')}`;
}

/** Parse "12.5", "1:05.2" or "00:00:12:05" into seconds. */
export function parseTime(s: string, fps: number): number | null {
  s = s.trim();
  if (!s) return null;
  const parts = s.split(':').map(Number);
  if (parts.some((n) => Number.isNaN(n))) return null;
  if (parts.length === 4) return parts[0] * 3600 + parts[1] * 60 + parts[2] + parts[3] / fps;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0];
}

/* ---------- Keyframes ---------- */

function ease(e: Ease, x: number) {
  switch (e) {
    case 'in':
      return x * x * x;
    case 'out':
      return 1 - Math.pow(1 - x, 3);
    case 'inOut':
      return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
    case 'hold':
      return 0;
    default:
      return x;
  }
}

/** Value of a keyframed track at `t` seconds into the clip. */
export function evalKeys(keys: Keyframe[], t: number): number {
  if (t <= keys[0].t) return keys[0].v;
  const last = keys[keys.length - 1];
  if (t >= last.t) return last.v;
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i];
    const b = keys[i + 1];
    if (t >= a.t && t <= b.t) {
      const x = b.t - a.t < EPS ? 1 : (t - a.t) / (b.t - a.t);
      return a.v + (b.v - a.v) * ease(a.ease, x);
    }
  }
  return last.v;
}

/** A clip's (possibly animated) number property at timeline time `t`. */
export function propAt(c: Clip, prop: AnimProp, t: number): number {
  const keys = c.kf[prop];
  if (keys && keys.length) return evalKeys(keys, t - c.start);
  return c.props[prop];
}

/** Add or replace the keyframe at `rel` seconds into the clip. */
export function setKey(c: Clip, prop: AnimProp, rel: number, v: number) {
  const keys = (c.kf[prop] = [...(c.kf[prop] || [])]);
  const i = keys.findIndex((k) => Math.abs(k.t - rel) < 1 / 240);
  if (i >= 0) keys[i] = { ...keys[i], v };
  else {
    keys.push({ t: rel, v, ease: 'linear' });
    keys.sort((a, b) => a.t - b.t);
  }
}

/** Move keyframes when a clip's start moves by `d` but its content stays put (left trim, split). */
export function shiftKeys(c: Clip, d: number) {
  for (const p of ANIMATABLE) {
    const keys = c.kf[p];
    if (!keys) continue;
    c.kf[p] = keys.map((k) => ({ ...k, t: k.t - d }));
  }
}

/* ---------- Audio level helpers ---------- */

export const dbToGain = (db: number) => (db <= -60 ? 0 : Math.pow(10, db / 20));
export const gainToDb = (g: number) => (g <= 0.001 ? -60 : 20 * Math.log10(g));

/** Track lookup that tolerates missing ids. */
export function trackOf(p: Project, c: Clip) {
  return p.tracks.find((t) => t.id === c.trackId);
}
export function mediaOf(p: Project, c: Clip) {
  return c.mediaId ? p.media.find((m) => m.id === c.mediaId) : undefined;
}
export function videoTracks(p: Project) {
  return p.tracks.filter((t) => t.kind === 'video');
}
export function audioTracks(p: Project) {
  return p.tracks.filter((t) => t.kind === 'audio');
}

/** Clips on one track sorted by start. */
export function trackClips(p: Project, trackId: string) {
  return p.clips.filter((c) => c.trackId === trackId).sort((a, b) => a.start - b.start);
}

/** The clip right before / after `c` on its track if they touch (a cut). */
export function neighbours(p: Project, c: Clip) {
  const list = trackClips(p, c.trackId);
  const i = list.findIndex((x) => x.id === c.id);
  const prev = list[i - 1] && Math.abs(clipEnd(list[i - 1]) - c.start) < 1e-3 ? list[i - 1] : undefined;
  const next = list[i + 1] && Math.abs(clipEnd(c) - list[i + 1].start) < 1e-3 ? list[i + 1] : undefined;
  return { prev, next };
}

/** Audio clips live on audio tracks; everything else is picture. */
export function isAudioClip(p: Project, c: Clip) {
  return trackOf(p, c)?.kind === 'audio';
}

export function labelColour(p: Project, c: Clip) {
  if (c.label) return c.label;
  if (c.kind === 'text') return '#c58af9';
  if (c.kind === 'shape') return '#f6aea9';
  if (c.kind === 'adjust') return '#78d9ec';
  const m = mediaOf(p, c);
  if (isAudioClip(p, c)) return '#81c995';
  if (m?.kind === 'image') return '#fdd663';
  return '#7cacf8';
}

export const clampVol = (v: number) => clamp(v, -60, 12);
