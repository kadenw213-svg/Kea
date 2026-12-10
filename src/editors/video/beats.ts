// Beat detection (Kea 0.150): the beats of a music track, so cuts land on them (research §1.9). Spectral-flux onsets on
// a mono signal, the tempo from their autocorrelation (60-180 BPM), then a beat grid fitted to the strongest onsets
// (phase by the best match, each beat nudged to a nearby onset). Pure: the editor decodes the audio and passes samples.

export interface Beats {
  bpm: number;
  /** Beat times, seconds. */
  beats: number[];
  /** How clear the beat is, 0-1 (low: no steady beat; snap gently or not at all). */
  confidence: number;
}

const HOP = 512;

/** Onset strength per hop (positive change in energy across a few bands). */
export function onsetEnvelope(x: Float32Array, rate: number): { env: Float32Array; fps: number } {
  const n = Math.floor(x.length / HOP);
  const env = new Float32Array(n);
  // Three simple bands from running filters: low (kick), mid, high (hats); the flux of each, summed.
  let lp = 0;
  let lp2 = 0;
  const aL = Math.exp((-2 * Math.PI * 150) / rate);
  const aM = Math.exp((-2 * Math.PI * 2000) / rate);
  let prev = [0, 0, 0];
  for (let f = 0; f < n; f++) {
    let eL = 0;
    let eM = 0;
    let eH = 0;
    for (let i = f * HOP; i < (f + 1) * HOP; i++) {
      const s = x[i];
      lp = aL * lp + (1 - aL) * s;
      lp2 = aM * lp2 + (1 - aM) * s;
      eL += lp * lp;
      eM += (lp2 - lp) * (lp2 - lp);
      eH += (s - lp2) * (s - lp2);
    }
    const cur = [Math.log1p(eL * 100), Math.log1p(eM * 100), Math.log1p(eH * 100)];
    env[f] = Math.max(0, cur[0] - prev[0]) * 1.5 + Math.max(0, cur[1] - prev[1]) + Math.max(0, cur[2] - prev[2]) * 0.7;
    prev = cur;
  }
  // Remove the slow trend so only the hits stand out.
  const out = new Float32Array(n);
  const w = 8;
  for (let f = 0; f < n; f++) {
    let s = 0;
    let c = 0;
    for (let k = Math.max(0, f - w); k <= Math.min(n - 1, f + w); k++) {
      s += env[k];
      c++;
    }
    out[f] = Math.max(0, env[f] - s / c);
  }
  return { env: out, fps: rate / HOP };
}

/** The beats of a mono signal at `rate` samples a second. Pure. */
export function detectBeats(x: Float32Array, rate: number, o: { minBpm?: number; maxBpm?: number } = {}): Beats {
  const { env, fps } = onsetEnvelope(x, rate);
  const n = env.length;
  if (n < fps * 2) return { bpm: 0, beats: [], confidence: 0 };
  const minBpm = o.minBpm ?? 60;
  const maxBpm = o.maxBpm ?? 180;
  // Tempo: the lag with the strongest autocorrelation, weighted toward 120 BPM (log-Gaussian), as tempo trackers do.
  const lo = Math.max(1, Math.floor((60 * fps) / maxBpm));
  const hi = Math.min(n - 1, Math.ceil((60 * fps) / minBpm));
  let best = lo;
  let bestV = -1;
  let total = 0;
  const ac: number[] = [];
  for (let lag = lo; lag <= hi; lag++) {
    // (A beat period rarely falls on a whole number of hops: take the best of the neighbouring hops.)
    let s = 0;
    for (let f = lag + 1; f < n; f++) s += env[f] * Math.max(env[f - lag], env[f - lag - 1], env[f - lag + 1] || 0);
    s /= n - lag;
    ac[lag] = s;
    const bpm = (60 * fps) / lag;
    const wgt = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 1.0, 2));
    total += s;
    if (s * wgt > bestV) {
      bestV = s * wgt;
      best = lag;
    }
  }
  // Refine the period between whole hops (parabolic peak).
  const a = ac[best - 1] ?? ac[best];
  const b = ac[best];
  const c = ac[best + 1] ?? ac[best];
  const den = a - 2 * b + c;
  const period = best + (Math.abs(den) > 1e-12 ? (0.5 * (a - c)) / den : 0);
  // Phase: the offset whose grid collects the most onset strength.
  let phase = 0;
  let phaseV = -1;
  for (let p0 = 0; p0 < period; p0 += 0.25) {
    let s = 0;
    for (let f = p0; f < n; f += period) {
      const i = Math.round(f);
      if (i < n) s += env[i] + 0.5 * ((env[i - 1] || 0) + (env[i + 1] || 0));
    }
    if (s > phaseV) {
      phaseV = s;
      phase = p0;
    }
  }
  // Follow the beat from there: each next beat expected one period after the last one found, taken at the strongest
  // onset within ±12% of the period when there's a clear one (so a slightly wrong tempo doesn't drift).
  const beats: number[] = [];
  const nudge = Math.max(1, Math.round(period * 0.12));
  const peaks = [...env].sort((x, y) => y - x);
  const strong = peaks[Math.min(peaks.length - 1, Math.floor(n / period / 2))] * 0.3;
  for (let f = phase; f < n; ) {
    const want = Math.round(f);
    let at = want;
    let peak = -1;
    for (let k = Math.max(0, want - nudge); k <= Math.min(n - 1, want + nudge); k++)
      if (env[k] > peak) {
        peak = env[k];
        at = k;
      }
    if (peak < strong) at = want;
    // (One hop of onset lag: the hop that holds the hit's start.)
    if (at < n) beats.push(Math.max(0, Math.round(((at - 0.5) / fps) * 1000) / 1000));
    f = at + period;
  }
  const mean = total / Math.max(1, hi - lo + 1);
  const confidence = Math.max(0, Math.min(1, (b - mean) / (b + 1e-9)));
  return { bpm: Math.round(((60 * fps) / period) * 10) / 10, beats, confidence: Math.round(confidence * 100) / 100 };
}
