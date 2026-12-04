// Pauses from a clip's loudness envelope: what counts as quiet, and where the quiet runs are. Shared by the script
// aligner (cut points for takes) and the rough cut (silences and fillers), so both cut in exactly the same pauses.
// Pure (no browser or decoder imports), so the tests can bundle it.

/** Envelope frames per second (10 ms RMS frames). */
export const ENV_RATE = 100;

export interface Env {
  /** dBFS per frame. */
  db: Float32Array;
  /** Frames below this are quiet. */
  thr: number;
}

/** The quiet threshold for an envelope: closer to the noise floor than to typical speech. */
export function envFromDb(db: Float32Array | null): Env | null {
  if (!db || db.length < 10) return null;
  const sorted = Float32Array.from(db).sort();
  const floor = sorted[Math.floor(sorted.length * 0.1)];
  const speech = sorted[Math.floor(sorted.length * 0.6)];
  return { db, thr: Math.max(floor + 6, Math.min(speech - 6, floor + 18)) };
}

export const quietAt = (e: Env, t: number) => {
  const f = Math.round(t * ENV_RATE);
  return f < 0 || f >= e.db.length || e.db[f] < e.thr;
};

/** Quiet runs (≥ minLen s) inside [a, b], in source seconds. */
export function quietRuns(e: Env, a: number, b: number, minLen: number): [number, number][] {
  const out: [number, number][] = [];
  let run = -1;
  const f0 = Math.max(0, Math.floor(a * ENV_RATE));
  const f1 = Math.min(e.db.length - 1, Math.ceil(b * ENV_RATE));
  for (let f = f0; f <= f1 + 1; f++) {
    const q = f <= f1 && e.db[f] < e.thr;
    if (q && run < 0) run = f;
    else if (!q && run >= 0) {
      if ((f - run) / ENV_RATE >= minLen) out.push([run / ENV_RATE, f / ENV_RATE]);
      run = -1;
    }
  }
  return out;
}
