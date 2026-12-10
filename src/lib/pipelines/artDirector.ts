// The art director (Kea 0.152): judging pictures and video the way an art director does, reliably, and using the
// verdicts to make the next attempt better, not only to score. Pure: tests load it directly; the app (director.ts) and
// the harness (scripts/ai-eval/artDirect.mjs) hand it the frames and the AI.
//
// Why pairwise: absolute 1–10 scores drift (the same picture gets 6 one time and 8 the next, and every AI picture
// "looks like a 7"). An art director compares: "A or B, and why". So each comparison is
//   - per criterion of a concrete, observable checklist (composition, hierarchy, colour, type, motion, light, brand,
//     platform fit, and the "AI tells" that make work look machine-made and geometric);
//   - grounded by anchors (what good and bad look like for each criterion, in words, and optionally pictures the owner
//     rated) and by facts Kea measured itself (guardrails.ts: UI overlaps, pop-ins, typefaces, contrast…);
//   - asked twice with A and B swapped; only verdicts that agree both ways count (position bias is the commonest judge
//     error), the rest are "unsure";
//   - on frames sampled where it matters (keyframes, and the first 3 s densely: the hook) at 512–768 px.
// A loser's verdict becomes a specific art-direction note for the next attempt's prompt. Calibration: the owner rates
// pairs on a page; agreement() measures the judge against them and tuneWeights() fits the criteria's weights.

export type Medium = 'still' | 'video' | 'type';
export type Side = 'A' | 'B' | 'tie';
export type Verdict = Side | 'unsure';

export interface Criterion {
  id: string;
  label: string;
  /** What it applies to. */
  media: Medium[];
  /** Default weight in the overall decision. */
  weight: number;
  /** What to look at: concrete, observable checks. */
  look: string[];
  /** Anchors in words: what good and bad look like. */
  good: string;
  bad: string;
}

/** The "AI tells": what makes work look machine-made, as things one can point at. */
export const AI_TELLS = [
  'over-symmetric, centred geometry: the subject dead centre, everything mirrored, nothing off-axis',
  'plastic or waxy surfaces: skin, food or fabric with no pores, grain, fibres or wear',
  'a flat vector clip-art look: uniform fills, no texture, no light falloff, icons standing in for things',
  'generic gradients: purple-to-blue or teal-to-orange washes with no light source',
  'centred-everything layouts: every text block, product and logo stacked on the centre line',
  'uniform boxy text plates: every line of type on the same rounded rectangle',
  'garbled or invented text: letters that don’t spell words, fake logos, nonsense signage',
  'anatomy and object errors: extra or fused fingers, warped hands, melted objects, impossible reflections',
  'the stock-AI palette: oversaturated teal, magenta and orange with glowing rim light on everything',
  'everything sharp and evenly lit: no depth of field, no shadow direction, no atmosphere',
  'floating subjects: no contact shadow, no grounding, a pasted-on look'
];

export const CHECKLIST: Criterion[] = [
  { id: 'composition', label: 'Composition', media: ['still', 'video', 'type'], weight: 1.3, look: ['a clear focal point the eye lands on first', 'placement with intent (thirds, leading lines, a deliberate centre only when symmetry is the idea)', 'negative space that gives the subject and the text room', 'nothing important cut by the frame edge or crowding it'], good: 'One subject placed off-centre on a third, a lead-in line (a table edge, a road) taking the eye to it, open space where the words will sit.', bad: 'The subject dead centre and small, clutter at the edges, no clear place to look, text jammed against the frame.' },
  { id: 'hierarchy', label: 'Visual hierarchy', media: ['still', 'video', 'type'], weight: 1.1, look: ['one thing reads first, then second, then third (size, contrast, position)', 'the message or product is the most prominent element', 'supporting elements quieter than the main one'], good: 'A large hero image, then a short headline in strong contrast, then a small, quiet call to action: read in that order at a glance.', bad: 'Five elements the same size and weight competing; the product lost behind props or text.' },
  { id: 'colour', label: 'Colour harmony and grade', media: ['still', 'video', 'type'], weight: 1.0, look: ['a limited palette that belongs together (analogous, or one accent against neutrals)', 'a consistent grade across shots and frames (white balance, contrast, saturation)', 'skin tones natural, blacks and whites not clipped', 'accent colour used sparingly, on what matters'], good: 'Warm neutrals with one muted accent, the same grade in every frame, skin looks like skin.', bad: 'Every colour at full saturation, a different white balance in each shot, orange skin, crushed blacks.' },
  { id: 'typography', label: 'Typography', media: ['type', 'video'], weight: 1.2, look: ['a clear scale between headline and the rest', 'at most two typefaces that pair (or one family in weights)', 'tight, even kerning and tracking; no awkward breaks', 'line length short (a few words a line on vertical video)', 'enough contrast against what is behind it, without a heavy box', 'text placed in the composition’s open space, clear of platform buttons'], good: 'A confident headline in one well-set typeface, 3–5 words a line, sitting in the image’s open sky with a soft shadow; a small secondary line in the same family.', bad: 'Default system font, centred on a rounded box over the subject’s face, letters loosely spaced, four lines of equal size.' },
  { id: 'motion', label: 'Motion design', media: ['video'], weight: 1.1, look: ['eased movement (ease-out entering, ease-in leaving), never linear', 'timing on the beat or the words; holds long enough to read', 'elements staggered in, not all at once', 'nothing pops on or off in one frame; camera moves motivated', 'cuts on action or on the beat, one transition style at most'], good: 'Words ease in one after another a few frames apart, the camera pushes in slowly, cuts land on the music.', bad: 'Text blinks on with the cut, linear slides, every element arriving at once, random transitions between every shot.' },
  { id: 'light', label: 'Lighting and realism', media: ['still', 'video'], weight: 1.2, look: ['a believable light source with direction (shadows agree)', 'texture and small imperfections: grain, pores, scuffs, crumbs', 'depth: foreground, subject, background separated; natural depth of field', 'materials read as real (glass refracts, metal reflects its surroundings)'], good: 'Window light from the left, a soft shadow under the cup, steam catching the light, wood grain and a crumb on the table.', bad: 'Even, sourceless light, no shadows, glossy plastic surfaces, everything equally sharp.' },
  { id: 'appeal', label: 'Appeal and engagement', media: ['still', 'video', 'type'], weight: 1.3, look: ['a moment, not a catalogue shot: something is happening or about to', 'a human or emotional cue (a hand, a gesture, a reaction, a lived-in place)', 'specific detail that rewards a second look', 'in video: something worth stopping for in the first second'], good: 'A hand mid-pour, a smile caught half-turned, the product in a real kitchen in use: you want to keep looking.', bad: 'A product floating on a gradient, a stock-model smile at the camera, nothing happening.' },
  { id: 'brand', label: 'Brand consistency', media: ['still', 'video', 'type'], weight: 0.8, look: ['the product looks the same in every frame (shape, colour, label)', 'the brand’s colours and type (when given) used', 'the tone matches the brief (calm, playful, premium…)'], good: 'The same matte green bottle in every shot, the brand’s serif in the titles, calm as the brief asked.', bad: 'The bottle changes shape between shots, off-brand neon colours, a party tone for a calm brand.' },
  { id: 'platform', label: 'Platform fit', media: ['still', 'video', 'type'], weight: 0.8, look: ['the right shape for where it runs', 'important content clear of the platform’s buttons and captions', 'readable on a phone at a glance (text size, contrast)', 'the hook in the first second or two for social'], good: 'Vertical, the headline in the upper third clear of the buttons, readable at phone size, the product in frame from the first second.', bad: 'Key text under the like buttons, tiny type, a slow logo-only opening.' },
  { id: 'tells', label: 'No AI tells', media: ['still', 'video', 'type'], weight: 1.4, look: AI_TELLS, good: 'Nothing gives it away: natural asymmetry, real texture, believable hands, text that is real words set by a designer.', bad: 'Waxy skin, a six-fingered hand, a purple-blue gradient backdrop, centred everything, garbled lettering.' }
];
export const criterionOf = (id: string) => CHECKLIST.find((c) => c.id === id) || null;
export const criteriaFor = (m: Medium) => CHECKLIST.filter((c) => c.media.includes(m));
export const DEFAULT_WEIGHTS: Record<string, number> = Object.fromEntries(CHECKLIST.map((c) => [c.id, c.weight]));

// ---------- What Kea measured (guardrails.ts), as facts the judge is told ----------
const FACT_WORDS: Record<string, (v: any) => string> = {
  ui_overlaps: (v) => `${v} element(s) under a platform’s buttons or captions`,
  pop_ins: (v) => `${v} element(s) appear in one frame with no animation`,
  on_cut: (v) => `${v} element(s) start within 0.3 s of a hard cut`,
  unstaggered: (v) => `${v} group(s) of elements arrive all at once`,
  typefaces: (v) => `${v} typeface(s) in use`,
  design_problems: (v) => `${v} type/design problem(s) found by Kea’s checks`,
  transition_problems: (v) => `${v} transition problem(s)`,
  min_contrast: (v) => `lowest text contrast ${v}:1 (4.5:1 reads well)`,
  shot_median: (v) => `median shot ${v} s`,
  first_cut: (v) => `first cut at ${v} s`,
  flashes: (v) => `${v} flash(es) a second at most`
};
/** Measured facts in plain lines (only the ones given). */
export function factsText(f: Record<string, any> | null | undefined): string {
  if (!f) return '';
  return Object.entries(f)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `- ${FACT_WORDS[k] ? FACT_WORDS[k](v) : `${k.replace(/_/g, ' ')}: ${v}`}`)
    .join('\n');
}

// ---------- Where to look in a video ----------
/**
 * The times to sample: the first `dense` seconds every `step` s (the hook), then the keyframes (cuts), then evenly
 * spread to `max` in all. Sorted, unique to 0.05 s, inside the clip.
 */
export function sampleTimes(duration: number, o: { keyframes?: number[]; dense?: number; step?: number; max?: number } = {}): number[] {
  const d = Math.max(0.1, Number(duration) || 0);
  const max = Math.max(1, o.max ?? 12);
  const dense = Math.min(d, o.dense ?? 3);
  const step = Math.max(0.1, o.step ?? 0.5);
  const out: number[] = [];
  const add = (t: number) => {
    const x = Math.min(d - 0.04, Math.max(0, Math.round(t * 20) / 20));
    if (!out.some((y) => Math.abs(y - x) < 0.05)) out.push(x);
  };
  for (let t = 0; t <= dense + 1e-9 && out.length < Math.ceil(max / 2); t += step) add(t);
  for (const k of (o.keyframes || []).filter((t) => t > dense && t < d)) if (out.length < max) add(k + 0.15);
  for (let i = 1; out.length < max && i <= max * 2; i++) add(dense + ((d - dense) * i) / (max - out.length + 1));
  return out.sort((a, b) => a - b).slice(0, max);
}
/** The long side to send frames at: 512 for many, up to 768 for few. */
export const frameSize = (frames: number) => (frames <= 4 ? 768 : frames <= 8 ? 640 : 512);

// ---------- The pairwise request ----------
export interface Anchor {
  criterion: string;
  /** A picture the owner rated (a file path), with why. */
  path?: string;
  good: boolean;
  note: string;
}
export interface PairInput {
  brief: string;
  medium: Medium;
  platform?: string;
  /** The criteria to judge (default: all that apply to the medium). */
  criteria?: string[];
  facts?: { A?: Record<string, any>; B?: Record<string, any> };
  /** Extra anchors (pictures the owner rated); the words in CHECKLIST are always there. */
  anchors?: Anchor[];
}
export const PAIR_SCHEMA = {
  type: 'object',
  properties: {
    criteria: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, winner: { type: 'string', enum: ['A', 'B', 'tie'] }, why: { type: 'string' } }, required: ['id', 'winner', 'why'] } },
    tells: { type: 'object', properties: { A: { type: 'array', items: { type: 'string' } }, B: { type: 'array', items: { type: 'string' } } } },
    overall: { type: 'string', enum: ['A', 'B', 'tie'] },
    confidence: { type: 'integer', minimum: 1, maximum: 5 },
    winner_ready: { type: 'boolean' },
    direction: { type: 'string' }
  },
  required: ['criteria', 'overall', 'confidence', 'direction']
};
export const PAIR_SYSTEM =
  'You are a senior art director reviewing two options for the same brief. You judge like a professional: concrete, visual and specific, never vague. You compare; you do not grade. For each criterion you name what you actually see (where in the frame, which element, what is wrong or right), pick A, B or tie, and you say tie whenever the difference is too small to matter. You are not swayed by which option is shown first, by more detail for its own sake, or by polish that hides a machine-made look. Answer with JSON only.';

/** The text of one pairwise comparison (the frames of A, then B, go before it, each labelled). */
export function pairwiseRequest(x: PairInput): { system: string; prompt: string; criteria: string[] } {
  const crit = (x.criteria?.length ? x.criteria.map(criterionOf).filter(Boolean) : criteriaFor(x.medium)) as Criterion[];
  const anchors = (x.anchors || []).filter((a) => crit.some((c) => c.id === a.criterion));
  const lines: string[] = [];
  lines.push(`The brief: ${x.brief.trim() || '(none given)'}`, `What it is: ${x.medium === 'still' ? 'a still image' : x.medium === 'type' ? 'an image with typography over it' : 'a short video (frames sampled: the first 3 s densely, then the cuts)'}${x.platform ? `, for ${x.platform}` : ''}.`, '');
  const fa = factsText(x.facts?.A);
  const fb = factsText(x.facts?.B);
  if (fa || fb) lines.push('Facts Kea measured (trust these over your impression):', `A:\n${fa || '- nothing measured'}`, `B:\n${fb || '- nothing measured'}`, '');
  lines.push('Compare A and B on each criterion. What to look at, and what good and bad look like:');
  for (const c of crit) {
    lines.push(`- ${c.id} (${c.label}): ${c.look.join('; ')}.`, `  Good: ${c.good}`, `  Bad: ${c.bad}`);
    for (const a of anchors.filter((y) => y.criterion === c.id)) lines.push(`  ${a.good ? 'Good' : 'Bad'} example the client rated${a.path ? ' (shown above as an anchor)' : ''}: ${a.note}`);
  }
  lines.push('', 'Then:', '- tells: for each of A and B, the AI tells you can point to (empty when none).', '- overall: the one you would take to the client, weighing appeal, composition, light and the tells most.', '- confidence: 1 (a coin toss) to 5 (obvious).', '- winner_ready: would you sign off the winner as it is?', '- direction: one specific art-direction note (under 60 words) that would make the LOSER beat the winner next time: what to change, where, and how (light, framing, type, motion), not "make it better".', '', `Answer with JSON: {"criteria":[{"id":"${crit[0]?.id || 'composition'}","winner":"A|B|tie","why":"…"},…],"tells":{"A":[],"B":[]},"overall":"A|B|tie","confidence":1-5,"winner_ready":true|false,"direction":"…"}`);
  return { system: PAIR_SYSTEM, prompt: lines.join('\n'), criteria: crit.map((c) => c.id) };
}

export interface PairVerdict {
  criteria: Record<string, { winner: Side; why: string }>;
  tells: { A: string[]; B: string[] };
  overall: Side;
  confidence: number;
  winnerReady: boolean;
  direction: string;
}
const side = (v: any): Side => (/^a$/i.test(String(v).trim()) ? 'A' : /^b$/i.test(String(v).trim()) ? 'B' : 'tie');
/** A judge's answer (text with JSON in it, or the object) → a verdict; null when there's none. */
export function parsePairwise(answer: any, ids: string[]): PairVerdict | null {
  let j = answer;
  if (typeof answer === 'string') {
    const m = /\{[\s\S]*\}/.exec(answer.replace(/```(json)?/g, ''));
    try {
      j = m ? JSON.parse(m[0]) : null;
    } catch {
      j = null;
    }
  }
  if (!j || typeof j !== 'object' || !j.overall) return null;
  const crit: PairVerdict['criteria'] = {};
  for (const c of Array.isArray(j.criteria) ? j.criteria : []) if (c && ids.includes(c.id)) crit[c.id] = { winner: side(c.winner), why: String(c.why || '').slice(0, 400) };
  const list = (v: any) => (Array.isArray(v) ? v.map((x) => String(x).slice(0, 200)).slice(0, 8) : []);
  return { criteria: crit, tells: { A: list(j.tells?.A), B: list(j.tells?.B) }, overall: side(j.overall), confidence: Math.max(1, Math.min(5, Math.round(Number(j.confidence) || 1))), winnerReady: j.winner_ready !== false, direction: String(j.direction || '').trim().slice(0, 600) };
}

/** A verdict from the swapped run (the options shown B first, labelled A) in the original labels. */
export function unswap(v: PairVerdict): PairVerdict {
  const flip = (s: Side): Side => (s === 'A' ? 'B' : s === 'B' ? 'A' : 'tie');
  return { ...v, overall: flip(v.overall), criteria: Object.fromEntries(Object.entries(v.criteria).map(([k, c]) => [k, { ...c, winner: flip(c.winner) }])), tells: { A: v.tells.B, B: v.tells.A } };
}

export interface Combined {
  criteria: Record<string, { verdict: Verdict; why: string }>;
  overall: Verdict;
  /** Share of criteria (and the overall) where both orders agreed. */
  consistency: number;
  confidence: number;
  tells: { A: string[]; B: string[] };
  winnerReady: boolean;
  direction: string;
}
/**
 * The two runs (the second already unswapped) → only what both agree on. A criterion where they disagree is "unsure";
 * a tie in one and a side in the other is "unsure" too (the difference isn't stable).
 */
export function combine(first: PairVerdict, second: PairVerdict): Combined {
  const ids = [...new Set([...Object.keys(first.criteria), ...Object.keys(second.criteria)])];
  const criteria: Combined['criteria'] = {};
  let same = 0;
  for (const id of ids) {
    const a = first.criteria[id]?.winner;
    const b = second.criteria[id]?.winner;
    const v: Verdict = a && a === b ? a : 'unsure';
    if (v !== 'unsure') same++;
    criteria[id] = { verdict: v, why: v === 'unsure' ? `${first.criteria[id]?.why || ''} / swapped: ${second.criteria[id]?.why || ''}`.slice(0, 500) : first.criteria[id]?.why || second.criteria[id]?.why || '' };
  }
  const overall: Verdict = first.overall === second.overall ? first.overall : 'unsure';
  const consistency = (same + (overall !== 'unsure' ? 1 : 0)) / (ids.length + 1);
  const uniq = (l: string[]) => [...new Set(l)].slice(0, 8);
  const winner = overall === 'A' || overall === 'B' ? overall : null;
  return { criteria, overall, consistency: Math.round(consistency * 1000) / 1000, confidence: Math.min(first.confidence, second.confidence), tells: { A: uniq([...first.tells.A, ...second.tells.A]), B: uniq([...first.tells.B, ...second.tells.B]) }, winnerReady: first.winnerReady && second.winnerReady, direction: winner ? first.direction || second.direction : first.direction };
}

/**
 * The decision from a combined verdict: the overall when both orders agreed on it, else the weighted criteria (+w for
 * A, −w for B, 0 for tie or unsure). margin: the weighted lead as a share of the weights (−1…1, + for A).
 */
export function decide(c: Combined, weights: Record<string, number> = DEFAULT_WEIGHTS, o: { useOverall?: boolean } = {}): { pick: Side; margin: number; by: 'overall' | 'criteria' | 'none' } {
  let sum = 0;
  let tot = 0;
  for (const [id, v] of Object.entries(c.criteria)) {
    const w = weights[id] ?? 1;
    tot += w;
    sum += v.verdict === 'A' ? w : v.verdict === 'B' ? -w : 0;
  }
  const margin = tot ? Math.round((sum / tot) * 1000) / 1000 : 0;
  if (o.useOverall !== false && (c.overall === 'A' || c.overall === 'B')) return { pick: c.overall, margin, by: 'overall' };
  if (Math.abs(margin) < 0.05) return { pick: 'tie', margin, by: 'none' };
  return { pick: margin > 0 ? 'A' : 'B', margin, by: 'criteria' };
}

// ---------- Using it: pick the best of 2–4, and a note for the next attempt ----------
export type JudgePair = (a: number, b: number) => Promise<Combined>;
/**
 * Winner stays: 0 vs 1, the winner vs 2, the winner vs 3 (n−1 comparisons, each run both ways by the caller). A tie
 * keeps the one already standing. Returns the winner, every comparison, and the notes for the losers.
 */
export async function knockout(n: number, judge: JudgePair, weights: Record<string, number> = DEFAULT_WEIGHTS): Promise<{ winner: number; rounds: { a: number; b: number; pick: Side; margin: number; combined: Combined }[]; notes: string[]; ready: boolean }> {
  let champ = 0;
  const rounds: { a: number; b: number; pick: Side; margin: number; combined: Combined }[] = [];
  const notes: string[] = [];
  let ready = true;
  for (let i = 1; i < n; i++) {
    const c = await judge(champ, i);
    const d = decide(c, weights);
    rounds.push({ a: champ, b: i, pick: d.pick, margin: d.margin, combined: c });
    if (c.direction) notes.push(c.direction);
    if (d.pick === 'B') champ = i;
    ready = c.winnerReady;
  }
  return { winner: champ, rounds, notes, ready };
}
/** The next attempt's prompt with the art director's notes added (at most the last two; no repeats). */
export function withDirection(prompt: string, notes: string[] | undefined): string {
  const list = [...new Set((notes || []).map((x) => x.trim()).filter(Boolean))].slice(-2);
  if (!list.length) return prompt;
  const base = String(prompt || '').replace(/\s*Art direction:[\s\S]*$/, '').trim();
  return `${base}${/[.!?]$/.test(base) ? '' : '.'} Art direction: ${list.join(' ')}`;
}
/** Whether to make another round: the winner wasn't ready, there are retries and money left. */
export function improveDecision(o: { ready: boolean; attempt: number; retries: number; budgetLeft: number; cost: number }): 'keep' | 'retry' | 'keep-not-ready' {
  if (o.ready) return 'keep';
  if (o.attempt > o.retries || o.cost > o.budgetLeft) return 'keep-not-ready';
  return 'retry';
}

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
