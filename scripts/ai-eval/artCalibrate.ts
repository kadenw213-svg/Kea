// The art director's calibration kit (moved out of the app by the 2026-12-11 audit, L1): the owner rates pairs, and
// these measure the judge against the ratings (agreement, kappa), fit the checklist's weights (with leave-one-out),
// pick anchor pictures from the ratings, and write the first attempt's art-directed prompts for the calibration set.
// Nothing in Kea itself uses them: scripts/ai-eval/artDirect.mjs and test/video/art-director.test.mjs do. When the
// owner's calibration run gives weights, put them in artDirector.ts DEFAULT_WEIGHTS.
import { type Anchor, CHECKLIST, type Combined, DEFAULT_WEIGHTS, decide } from '../../packs/pipelines/lib/artDirector';

// ---------- Calibration: the judge against the owner ----------
export interface OwnerRating {
  id: string;
  /** Which the owner prefers: A, B, or same. */
  pick: 'A' | 'B' | 'same';
  criteria?: Record<string, 'A' | 'B' | 'same'>;
}
export interface JudgeResult {
  id: string;
  combined: Combined;
}
/** Cohen's kappa for two raters over the same items with labels A, B, tie. */
export function kappa(pairs: [string, string][]): number {
  if (!pairs.length) return 0;
  const labels = [...new Set(pairs.flat())];
  const n = pairs.length;
  const po = pairs.filter(([a, b]) => a === b).length / n;
  let pe = 0;
  for (const l of labels) pe += (pairs.filter(([a]) => a === l).length / n) * (pairs.filter(([, b]) => b === l).length / n);
  return pe >= 1 ? 1 : Math.round(((po - pe) / (1 - pe)) * 1000) / 1000;
}
const norm = (s: string) => (s === 'same' || s === 'unsure' ? 'tie' : s);
/**
 * How often the judge picks what the owner picked. pct: over the pairs where the owner had a preference (A or B), the
 * share the judge got right ("unsure" and ties count as misses there). decisive: the same over the pairs the judge was
 * sure about. byCriterion: per criterion, where the owner rated it.
 */
export function agreement(judged: JudgeResult[], owner: OwnerRating[], weights: Record<string, number> = DEFAULT_WEIGHTS, o: { useOverall?: boolean } = {}) {
  const rows = owner.map((r) => ({ r, j: judged.find((x) => x.id === r.id) })).filter((x) => x.j) as { r: OwnerRating; j: JudgeResult }[];
  const picks = rows.map(({ r, j }) => ({ id: r.id, owner: r.pick, judge: decide(j.combined, weights, o).pick }));
  const pref = picks.filter((p) => p.owner !== 'same');
  const right = pref.filter((p) => p.judge === p.owner).length;
  const sure = pref.filter((p) => p.judge !== 'tie');
  const byCriterion: Record<string, { n: number; agree: number; pct: number }> = {};
  for (const { r, j } of rows)
    for (const [id, want] of Object.entries(r.criteria || {})) {
      if (want === 'same') continue;
      const v = j.combined.criteria[id]?.verdict;
      const b = (byCriterion[id] = byCriterion[id] || { n: 0, agree: 0, pct: 0 });
      b.n++;
      if (v === want) b.agree++;
    }
  for (const b of Object.values(byCriterion)) b.pct = b.n ? Math.round((b.agree / b.n) * 1000) / 10 : 0;
  return {
    n: rows.length,
    preferences: pref.length,
    agree: right,
    pct: pref.length ? Math.round((right / pref.length) * 1000) / 10 : 0,
    decisive: { n: sure.length, pct: sure.length ? Math.round((sure.filter((p) => p.judge === p.owner).length / sure.length) * 1000) / 10 : 0 },
    kappa: kappa(picks.map((p) => [norm(p.owner), norm(p.judge)])),
    consistency: rows.length ? Math.round((rows.reduce((a, x) => a + x.j.combined.consistency, 0) / rows.length) * 1000) / 1000 : 0,
    byCriterion,
    picks
  };
}

/**
 * Fit the criteria's weights to the owner's picks (coordinate ascent over a small grid, a few passes; ties broken
 * toward the defaults so it doesn't swing on noise), deciding by the criteria alone. Reports the agreement before and
 * after, and a leave-one-out estimate (fitted without each pair, tested on it) so a fit that only memorises shows.
 */
export function tuneWeights(judged: JudgeResult[], owner: OwnerRating[], o: { grid?: number[]; passes?: number } = {}) {
  const grid = o.grid || [0, 0.5, 1, 1.5, 2, 3];
  const ids = CHECKLIST.map((c) => c.id);
  const score = (w: Record<string, number>, own: OwnerRating[]) => agreement(judged, own, w, { useOverall: false }).agree;
  const fit = (own: OwnerRating[]) => {
    const w = { ...DEFAULT_WEIGHTS };
    for (let pass = 0; pass < (o.passes || 3); pass++)
      for (const id of ids) {
        let best = w[id];
        let bestScore = score(w, own);
        for (const g of grid) {
          const s = score({ ...w, [id]: g }, own);
          if (s > bestScore || (s === bestScore && Math.abs(g - DEFAULT_WEIGHTS[id]) < Math.abs(best - DEFAULT_WEIGHTS[id]))) {
            best = g;
            bestScore = s;
          }
        }
        w[id] = best;
      }
    return w;
  };
  const weights = fit(owner);
  const pref = owner.filter((r) => r.pick !== 'same' && judged.some((j) => j.id === r.id));
  let loo = 0;
  for (const r of pref) {
    const w = fit(owner.filter((x) => x.id !== r.id));
    if (agreement(judged, [r], w, { useOverall: false }).agree === 1) loo++;
  }
  return {
    weights,
    before: agreement(judged, owner, DEFAULT_WEIGHTS),
    beforeCriteria: agreement(judged, owner, DEFAULT_WEIGHTS, { useOverall: false }),
    after: agreement(judged, owner, weights, { useOverall: false }),
    leaveOneOut: pref.length ? Math.round((loo / pref.length) * 1000) / 10 : 0
  };
}

/**
 * Anchors from the owner's ratings: for each criterion, the clearest good and bad examples they rated (pairs where
 * they picked a side on that criterion and wrote why), so the judge sees the owner's own taste. At most `per` each.
 */
export function anchorsFrom(index: { pairs: { id: string; a: { path: string }; b: { path: string } }[] }, owner: (OwnerRating & { notes?: Record<string, string> })[], per = 1): Anchor[] {
  const out: Anchor[] = [];
  for (const c of CHECKLIST) {
    const rated = owner.filter((r) => r.criteria?.[c.id] === 'A' || r.criteria?.[c.id] === 'B').slice(0, per);
    for (const r of rated) {
      const pair = index.pairs.find((p) => p.id === r.id);
      if (!pair) continue;
      const win = r.criteria![c.id] === 'A' ? pair.a : pair.b;
      const lose = r.criteria![c.id] === 'A' ? pair.b : pair.a;
      const why = r.notes?.[c.id] || '';
      out.push({ criterion: c.id, path: win.path, good: true, note: why || `The owner preferred this on ${c.label.toLowerCase()}.` }, { criterion: c.id, path: lose.path, good: false, note: why ? `The weaker one: ${why}` : `The owner found this weaker on ${c.label.toLowerCase()}.` });
    }
  }
  return out;
}

// ---------- Art-directed prompts (the first attempt, before any note) ----------
const SHOT_DIRECTION: Record<string, string> = {
  hero: 'Hero image: the subject placed on a third, a clear lead-in line toward it, generous open space on the other side for a headline.',
  product: 'Product shot: the product slightly off-centre at a three-quarter angle, touching a real surface with a soft contact shadow, one supporting prop at most.',
  keyframe: 'Film still: a decisive moment mid-action, framed like a cinematographer would (foreground element for depth, subject on a third).',
  lifestyle: 'Lifestyle moment: a real person using it in a lived-in place, caught mid-gesture, not posing for the camera.'
};
/**
 * The description an art director would hand a photographer: the subject first (the person's words), then concrete
 * direction on composition, light, texture and moment, and what to avoid (the AI tells). Pure; no AI.
 */
export function artDirectedPrompt(subject: string, o: { shot?: 'hero' | 'product' | 'keyframe' | 'lifestyle'; mood?: string; palette?: string; variant?: number } = {}): string {
  const s = String(subject || '').trim().replace(/\.+$/, '');
  const lights = ['Motivated light from one side (a window or low sun), soft falloff, shadows that agree.', 'Warm backlight rimming the subject, gentle fill, a little atmosphere in the air.', 'Overcast daylight, soft and even, with a darker edge to frame the subject.'];
  const v = Math.abs(Number(o.variant) || 0) % lights.length;
  return [
    `${s}.`,
    SHOT_DIRECTION[o.shot || 'hero'],
    lights[v],
    'Real textures and small imperfections (grain, pores, fibres, crumbs, wear); natural depth of field; a restrained palette' + (o.palette ? ` (${o.palette})` : ' of two or three colours with one accent') + '.',
    o.mood ? `Mood: ${o.mood}.` : '',
    'Shot on a real camera: 35–50 mm lens, photographic, not an illustration. No text, letters, logos or watermarks; no symmetrical centred staging; no glossy plastic skin; no gradient backdrop; hands and objects anatomically correct.'
  ]
    .filter(Boolean)
    .join(' ');
}
