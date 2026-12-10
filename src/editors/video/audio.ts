import { AudioBufferSink } from 'mediabunny';
import type { Project, Clip, Track, AudioFx } from './model';
import { clipDuration, dbToGain, mediaOf, propAt, sourceTime, speedAt } from './model';
import { clipWindow, transitionAt, transitionGain } from './transitions';
import { audioTrackOf, mediaKey } from './media';
import { limit } from './loudness';
import { buildChain, hasFx } from './audioFx';
import { edgeFades } from './guardrails';

/* ---------- Levels ---------- */

/** Audio tracks that can be heard (solo wins over mute). */
export function audibleTracks(p: Project): Track[] {
  const audio = p.tracks.filter((t) => t.kind === 'audio');
  const solo = audio.filter((t) => t.solo);
  return (solo.length ? solo : audio).filter((t) => !t.muted);
}

/** Fade shape: linear for short edit fades (12–30 ms, no click), smoothstep for musical ones (no audible corner). */
const fadeCurve = (x: number, len: number) => (len >= 0.25 ? x * x * (3 - 2 * x) : x);
/**
 * Linear gain of a clip at timeline time `t`: volume keyframes, gain, fades, transitions and its track. `edge`: the
 * fades the mix gives each end (guardrails edgeFades: at least 12 ms where a sound starts or stops mid-way, Kea 0.151);
 * without it, the clip's own fades.
 */
export function clipGainAt(p: Project, c: Clip, t: number, track?: Track, edge?: { in: number; out: number }) {
  const rel = t - c.start;
  const len = clipDuration(c);
  const fin = edge ? edge.in : c.props.fadeIn;
  const fout = edge ? edge.out : c.props.fadeOut;
  let g = dbToGain(propAt(c, 'volume', t) + c.props.gain);
  if (fin > 0 && rel < fin) g *= fadeCurve(Math.max(0, rel / fin), fin);
  if (fout > 0 && len - rel < fout) g *= fadeCurve(Math.max(0, (len - rel) / fout), fout);
  g *= transitionGain(transitionAt(p, c, t));
  if (track) g *= dbToGain(track.volume);
  if (p.settings.master?.gain) g *= dbToGain(p.settings.master.gain);
  return g;
}

/* ---------- Decoding ---------- */

/** Decode the audio between two source times into one AudioBuffer. */
export async function decodeRange(p: Project, c: Clip, s0: number, s1: number, signal?: AbortSignal): Promise<AudioBuffer | null> {
  const m = mediaOf(p, c);
  if (!m || !m.hasAudio) return null;
  const track = await audioTrackOf(mediaKey(m));
  if (!track) return null;
  const sink = new AudioBufferSink(track);
  const parts: AudioBuffer[] = [];
  let first = -1;
  for await (const { buffer, timestamp } of sink.buffers(s0, s1)) {
    if (signal?.aborted) throw new DOMException('Canceled', 'AbortError');
    if (first < 0) first = timestamp;
    parts.push(buffer);
  }
  if (!parts.length) return null;
  const sr = parts[0].sampleRate;
  const ch = Math.max(...parts.map((b) => b.numberOfChannels));
  const total = parts.reduce((n, b) => n + b.length, 0);
  // Trim the head of the first packet so the buffer starts exactly at s0.
  const skip = Math.max(0, Math.round((s0 - first) * sr));
  const len = Math.max(1, Math.min(total - skip, Math.round((s1 - s0) * sr)));
  const out = new AudioBuffer({ numberOfChannels: ch, length: len, sampleRate: sr });
  for (let k = 0; k < ch; k++) {
    const dst = out.getChannelData(k);
    let pos = -skip;
    for (const b of parts) {
      const src = b.getChannelData(Math.min(k, b.numberOfChannels - 1));
      const from = Math.max(0, -pos);
      const to = Math.min(src.length, len - pos);
      if (to > from) dst.set(src.subarray(from, to), pos + from);
      pos += src.length;
      if (pos >= len) break;
    }
  }
  return out;
}

export function reverseBuffer(b: AudioBuffer) {
  for (let k = 0; k < b.numberOfChannels; k++) b.getChannelData(k).reverse();
  return b;
}

/**
 * Change an audio buffer's length without changing its pitch (WSOLA: overlap-add of short
 * windows, each nudged to line up with the previous one so voices stay smooth).
 */
export function timeStretch(b: AudioBuffer, speed: number): AudioBuffer {
  if (Math.abs(speed - 1) < 1e-3) return b;
  const sr = b.sampleRate;
  const N = Math.round(sr * 0.046) & ~1;
  const Hs = N / 2;
  const Ha = Hs * speed;
  const tol = Math.round(sr * 0.008);
  const outLen = Math.max(1, Math.floor(b.length / speed));
  const out = new AudioBuffer({ numberOfChannels: b.numberOfChannels, length: outLen, sampleRate: sr });
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  const chans = Array.from({ length: b.numberOfChannels }, (_, k) => b.getChannelData(k));
  const outs = Array.from({ length: b.numberOfChannels }, (_, k) => out.getChannelData(k));
  const mono = new Float32Array(b.length);
  for (const c of chans) for (let i = 0; i < mono.length; i++) mono[i] += c[i] / chans.length;
  let prev = 0;
  for (let k = 0; k * Hs < outLen; k++) {
    const nominal = Math.round(k * Ha);
    let best = nominal;
    if (k > 0) {
      // Find the offset whose start best continues where the previous window was heading.
      const target = prev + Hs;
      let bestScore = -Infinity;
      for (let d = -tol; d <= tol; d += 2) {
        const pos = nominal + d;
        if (pos < 0 || pos + Hs >= mono.length) continue;
        let score = 0;
        for (let i = 0; i < Hs; i += 8) score += mono[pos + i] * (mono[target + i] || 0);
        if (score > bestScore) {
          bestScore = score;
          best = pos;
        }
      }
    }
    best = Math.max(0, Math.min(best, b.length - 1));
    prev = best;
    const o = k * Hs;
    for (let ch = 0; ch < chans.length; ch++) {
      const src = chans[ch];
      const dst = outs[ch];
      for (let i = 0; i < N && o + i < outLen; i++) {
        const v = src[best + i];
        if (v !== undefined) dst[o + i] += v * win[i];
      }
    }
  }
  return out;
}

/* ---------- Offline mixdown (export) ---------- */

export const MIX_RATE = 48000;

/** Mix every audible clip between a and b into a stereo buffer. */
export async function mixdown(p: Project, a: number, b: number, onProgress: (f: number) => void, signal?: AbortSignal): Promise<AudioBuffer> {
  const len = Math.max(1, Math.ceil((b - a) * MIX_RATE));
  const ctx = new OfflineAudioContext({ numberOfChannels: 2, length: len, sampleRate: MIX_RATE });
  const tracks = audibleTracks(p);
  const clips = p.clips.filter((c) => tracks.some((t) => t.id === c.trackId)).filter((c) => {
    const [w0, w1] = clipWindow(p, c);
    return w1 > a && w0 < b;
  });
  let done = 0;
  for (const c of clips) {
    if (signal?.aborted) throw new DOMException('Canceled', 'AbortError');
    const m = mediaOf(p, c)!;
    const track = tracks.find((t) => t.id === c.trackId)!;
    const [w0, w1] = clipWindow(p, c);
    const t0 = Math.max(w0, a);
    const t1 = Math.min(w1, b);
    // Source range for that stretch of timeline, held inside the file.
    let s0 = sourceTime(c, t0);
    let s1 = sourceTime(c, t1);
    if (s0 > s1) [s0, s1] = [s1, s0];
    s0 = Math.max(0, s0);
    s1 = Math.min(m?.duration ?? s1, s1);
    if (s1 - s0 < 0.001) continue;
    let buf = await decodeRange(p, c, s0, s1, signal);
    if (!buf) continue;
    if (c.reverse) reverseBuffer(buf);
    const node = ctx.createBufferSource();
    const ramped = !!c.ramp?.length;
    if (ramped) {
      // Speed ramp: the decoded range is exactly [t0, t1] on the timeline; vary the playback rate along it.
      const n = Math.max(2, Math.ceil((t1 - t0) * 100));
      const rates = new Float32Array(n);
      for (let i = 0; i < n; i++) rates[i] = speedAt(c, t0 + (i / (n - 1)) * (t1 - t0));
      node.playbackRate.setValueCurveAtTime(rates, Math.max(0, t0 - a), Math.max(0.001, t1 - t0));
    } else if (c.speed !== 1 && c.keepPitch) buf = timeStretch(buf, c.speed);
    else node.playbackRate.value = c.speed;
    node.buffer = buf;
    // When the decoded audio starts on the timeline.
    const startsAt = ramped ? t0 : c.reverse ? c.start + (c.out - s1) / c.speed : c.start + (s0 - c.in) / c.speed;
    const playLen = ramped ? t1 - t0 : (s1 - s0) / c.speed;
    const gain = ctx.createGain();
    // (200 points a second: a 12 ms edit fade and a duck's attack both stay smooth, never a step.)
    const steps = Math.max(2, Math.ceil(playLen * 200));
    const curve = new Float32Array(steps);
    const edge = edgeFades(p, c);
    for (let i = 0; i < steps; i++) curve[i] = clipGainAt(p, c, startsAt + (i / (steps - 1)) * playLen, track, edge);
    const when = Math.max(0, startsAt - a);
    gain.gain.setValueCurveAtTime(curve, when, Math.max(0.001, playLen));
    const pan = ctx.createStereoPanner();
    pan.pan.value = c.props.pan / 100;
    if (hasFx(c.audioFx)) {
      const chain = buildChain(ctx, c.audioFx!);
      node.connect(gain).connect(chain.input);
      chain.output.connect(pan).connect(ctx.destination);
    } else node.connect(gain).connect(pan).connect(ctx.destination);
    node.start(when);
    done++;
    onProgress(done / clips.length);
  }
  const out = await ctx.startRendering();
  // Master limiter: nothing above -1 dBFS (streaming platforms' true-peak ceiling) after loudness normalisation.
  if (p.settings.master?.limiter) limit([out.getChannelData(0), out.getChannelData(1)], out.sampleRate, -1);
  return out;
}

/**
 * The same mix in pieces of `chunk` seconds, so memory stays flat however long the timeline is (an hour of 48 kHz
 * stereo is ~1.4 GB per full-length copy). Each piece is rendered from `pre` seconds earlier, so filters, compressors
 * and the limiter have settled by the time its own audio starts, and that lead-in is dropped. Piece offsets from `a`
 * are whole seconds, so every piece lands on the same sample grid as one long render would.
 */
export async function mixdownChunks(p: Project, a: number, b: number, onChunk: (buf: AudioBuffer, from: number, n: number, fraction: number) => Promise<void>, signal?: AbortSignal, chunk = 30, pre = 1) {
  const total = Math.max(1, Math.ceil((b - a) * MIX_RATE));
  for (let k = 0; k * chunk * MIX_RATE < total; k++) {
    const t = a + k * chunk;
    const e = Math.min(b, t + chunk);
    const s = Math.max(a, t - pre);
    const buf = await mixdown(p, s, Math.max(e, s + 1 / MIX_RATE), () => {}, signal);
    const first = k * chunk * MIX_RATE;
    const n = Math.min(total, (k + 1) * chunk * MIX_RATE) - first;
    await onChunk(buf, Math.round((t - s) * MIX_RATE), Math.min(n, buf.length - Math.round((t - s) * MIX_RATE)), (first + n) / total);
  }
  return total;
}

/* ---------- WAV writing (for "Export audio as WAV") ---------- */

/** A 16-bit PCM WAV header for n frames. */
export function wavHeader(ch: number, rate: number, n: number): Uint8Array {
  const out = new DataView(new ArrayBuffer(44));
  const str = (o: number, s: string) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  out.setUint32(4, 36 + n * ch * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  out.setUint32(16, 16, true);
  out.setUint16(20, 1, true);
  out.setUint16(22, ch, true);
  out.setUint32(24, rate, true);
  out.setUint32(28, rate * ch * 2, true);
  out.setUint16(32, ch * 2, true);
  out.setUint16(34, 16, true);
  str(36, 'data');
  out.setUint32(40, n * ch * 2, true);
  return new Uint8Array(out.buffer);
}

/** Interleaved 16-bit PCM for frames [from, from + n) of a buffer. */
export function pcm16(b: AudioBuffer, from: number, n: number): Uint8Array {
  const ch = b.numberOfChannels;
  const out = new DataView(new ArrayBuffer(n * ch * 2));
  const data = Array.from({ length: ch }, (_, k) => b.getChannelData(k));
  let o = 0;
  for (let i = from; i < from + n; i++)
    for (let k = 0; k < ch; k++) {
      const v = Math.max(-1, Math.min(1, data[k][i]));
      out.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true);
      o += 2;
    }
  return new Uint8Array(out.buffer);
}


export function wavBytes(b: AudioBuffer): Uint8Array {
  const ch = b.numberOfChannels;
  const n = b.length;
  const out = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const str = (o: number, s: string) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  out.setUint32(4, 36 + n * ch * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  out.setUint32(16, 16, true);
  out.setUint16(20, 1, true);
  out.setUint16(22, ch, true);
  out.setUint32(24, b.sampleRate, true);
  out.setUint32(28, b.sampleRate * ch * 2, true);
  out.setUint16(32, ch * 2, true);
  out.setUint16(34, 16, true);
  str(36, 'data');
  out.setUint32(40, n * ch * 2, true);
  const data = Array.from({ length: ch }, (_, k) => b.getChannelData(k));
  let o = 44;
  for (let i = 0; i < n; i++)
    for (let k = 0; k < ch; k++) {
      const v = Math.max(-1, Math.min(1, data[k][i]));
      out.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true);
      o += 2;
    }
  return new Uint8Array(out.buffer);
}

/* ---------- Live preview ---------- */

/** Routes <audio>/<video> elements through Web Audio so each clip gets its own gain and pan. */
export class AudioEngine {
  ctx: AudioContext | null = null;
  master: GainNode | null = null;
  private nodes = new WeakMap<HTMLMediaElement, { gain: GainNode; pan: StereoPannerNode; chain: ReturnType<typeof buildChain>; fx: string }>();

  private ensure() {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.master = this.ctx.createGain();
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    return this.ctx;
  }

  attach(el: HTMLMediaElement) {
    let n = this.nodes.get(el);
    if (n) return n;
    const ctx = this.ensure();
    const src = ctx.createMediaElementSource(el);
    const gain = ctx.createGain();
    const pan = ctx.createStereoPanner();
    const chain = buildChain(ctx, {});
    src.connect(gain).connect(chain.input);
    chain.output.connect(pan).connect(this.master!);
    n = { gain, pan, chain, fx: '' };
    this.nodes.set(el, n);
    return n;
  }

  set(el: HTMLMediaElement, gain: number, pan: number, fx?: AudioFx) {
    const n = this.attach(el);
    const key = fx ? JSON.stringify(fx) : '';
    if (key !== n.fx) {
      n.chain.set(fx || {});
      n.fx = key;
    }
    const now = this.ctx!.currentTime;
    n.gain.gain.setTargetAtTime(gain, now, 0.015);
    n.pan.pan.setTargetAtTime(pan, now, 0.015);
  }

  resume() {
    this.ensure();
  }

  close() {
    this.ctx?.close().catch(() => {});
    this.ctx = null;
  }
}

