// Stand-in sound effects made on this PC (Kea 0.150): a whoosh for stylised transitions, a pop for supers, a hit for
// the end card and reveals, a riser into a reveal. No service, no download: filtered noise and tones, the same every
// time. A preset uses these when the person hasn't brought their own sound effects. Pure (samples and WAV bytes).

export type SfxKind = 'whoosh' | 'pop' | 'hit' | 'riser';
export const SFX_KINDS: SfxKind[] = ['whoosh', 'pop', 'hit', 'riser'];
export const SFX_RATE = 48000;

function noise(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) / 4294967295) * 2 - 1;
  };
}

/** The effect's samples (mono, -1..1) and its length. */
export function synthSfx(kind: SfxKind, rate = SFX_RATE): Float32Array {
  const secs = kind === 'whoosh' ? 0.6 : kind === 'pop' ? 0.12 : kind === 'hit' ? 0.9 : 1.6;
  const n = Math.round(secs * rate);
  const out = new Float32Array(n);
  const rnd = noise(kind.length * 7919 + 17);
  if (kind === 'whoosh' || kind === 'riser') {
    // Noise through a band-pass whose centre sweeps up then down (whoosh) or only up (riser), under a swell.
    let b0 = 0;
    let b1 = 0;
    for (let i = 0; i < n; i++) {
      const x = i / n;
      const f = kind === 'whoosh' ? 300 + 2600 * Math.sin(Math.PI * Math.min(1, x * 1.15)) : 200 + 4000 * x * x;
      const w = (2 * Math.PI * f) / rate;
      const q = 0.18;
      // A simple state-variable band-pass.
      const lo = b0 + w * b1;
      const hi = rnd() - lo - q * b1;
      b1 = b1 + w * hi;
      b0 = lo;
      const env = kind === 'whoosh' ? Math.pow(Math.sin(Math.PI * x), 2) : Math.pow(x, 2.2) * (x < 0.97 ? 1 : (1 - x) / 0.03);
      out[i] = b1 * env * (kind === 'whoosh' ? 0.9 : 0.7);
    }
  } else if (kind === 'pop') {
    // A short sine blip falling in pitch, with a click of noise on the front.
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const x = i / n;
      const f = 900 - 500 * x;
      ph += (2 * Math.PI * f) / rate;
      out[i] = (Math.sin(ph) * Math.exp(-x * 9) + (i < rate * 0.004 ? rnd() * 0.4 : 0)) * 0.8;
    }
  } else {
    // Hit: a deep sine thump falling from 110 Hz to 45 Hz, plus a burst of low noise.
    let ph = 0;
    let lp = 0;
    for (let i = 0; i < n; i++) {
      const x = i / n;
      const f = 45 + 65 * Math.exp(-x * 12);
      ph += (2 * Math.PI * f) / rate;
      lp += 0.08 * (rnd() - lp);
      out[i] = (Math.sin(ph) * Math.exp(-x * 4.5) * 0.9 + lp * Math.exp(-x * 14) * 1.6) * 0.85;
    }
  }
  // Normalise to -1 dBFS peak.
  let peak = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  const g = peak > 0 ? 0.891 / peak : 1;
  for (let i = 0; i < n; i++) out[i] *= g;
  return out;
}

/** 16-bit mono WAV bytes. */
export function wavOf(samples: Float32Array, rate = SFX_RATE): Uint8Array {
  const n = samples.length;
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  str(0, 'RIFF');
  v.setUint32(4, 36 + n * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32767))), true);
  return new Uint8Array(buf);
}

/** Seconds before the cut a whoosh starts, so its peak lands on the cut (3 frames ahead of its middle). */
export const WHOOSH_LEAD = 0.3;
