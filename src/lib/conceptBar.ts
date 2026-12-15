// The bar's counts and words (Kea 0.173): a chapter's (or a test's) must-know ideas by state. Pure, so it is tested
// with node:test and shared by the desktop and the phone. The states themselves are worked out from the saved answers
// by electron/scholar/conceptStates.cjs (the phone: mobile/src/data/concepts.ts reads them from its feed).
//
//   m Mastered      right without help, twice: the second in a later session or after 8 other questions (or known cold)
//   a Almost        right once without help
//   l Learning      studied, or missed in practice (never red)
//   x Missed on a test   only a real test or practice test from the class site
//   n Not started

export type ConceptState = 'm' | 'a' | 'l' | 'x' | 'n';
export type ConceptCounts = Record<ConceptState, number>;

/** Left to right on the bar. */
export const STATE_ORDER: ConceptState[] = ['m', 'a', 'l', 'x', 'n'];
export const STATE_NAME: Record<ConceptState, string> = { m: 'Mastered', a: 'Almost', l: 'Learning', x: 'Missed on a test', n: 'Not started' };
/** What each state means, in a few plain words (the legend and tooltips). */
export const STATE_MEANS: Record<ConceptState, string> = {
  m: 'right without help, then right again later',
  a: 'right once without help',
  l: 'studied, or not right yet',
  x: 'missed on a real test or practice test',
  n: 'not asked yet',
};
export const NO_COUNTS: ConceptCounts = { m: 0, a: 0, l: 0, x: 0, n: 0 };

export const countsTotal = (c: ConceptCounts) => STATE_ORDER.reduce((n, k) => n + (c[k] || 0), 0);
export const addCounts = (list: (ConceptCounts | null | undefined)[]): ConceptCounts => {
  const out = { ...NO_COUNTS };
  for (const c of list) if (c) for (const k of STATE_ORDER) out[k] += c[k] || 0;
  return out;
};
/** Counts from a list of states. */
export const countStates = (list: Iterable<ConceptState | string | null | undefined>): ConceptCounts => {
  const out = { ...NO_COUNTS };
  for (const s of list) out[(STATE_ORDER as string[]).includes(String(s)) ? (s as ConceptState) : 'n']++;
  return out;
};
/**
 * "12 mastered · 3 almost · 5 learning · 8 not started". All four are always named, so the line reads the same way
 * everywhere; "2 missed on a test" joins only when there are any.
 */
export function countsWords(c: ConceptCounts): string {
  if (!countsTotal(c)) return 'No ideas listed yet';
  return STATE_ORDER.filter((k) => k !== 'x' || c.x > 0)
    .map((k) => `${c[k] || 0} ${STATE_NAME[k].toLowerCase()}`)
    .join(' · ');
}
/** For a screen reader: "Chapter 7: 12 of 28 ideas mastered. 3 almost, 5 learning, 8 not started." */
export function countsLabel(c: ConceptCounts, label = ''): string {
  const t = countsTotal(c);
  if (!t) return `${label ? `${label}: ` : ''}no ideas listed yet`;
  const rest = STATE_ORDER.filter((k) => k !== 'm' && c[k] > 0).map((k) => `${c[k]} ${STATE_NAME[k].toLowerCase()}`);
  return `${label ? `${label}: ` : ''}${c.m} of ${t} idea${t === 1 ? '' : 's'} mastered${rest.length ? `. ${rest.join(', ')}` : ''}.`;
}
/** How ready, as a whole percent: the share of the ideas that are Mastered. */
export const readyPct = (c: ConceptCounts) => (countsTotal(c) ? Math.round((c.m / countsTotal(c)) * 100) : 0);
