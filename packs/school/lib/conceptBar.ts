// The bar's counts and words: a chapter's (or a test's) must-know ideas by state. Pure, so it is tested
// with node:test and shared by the desktop and the phone. The states themselves are worked out from the saved answers
// by packs/school/main/conceptStates.cjs (the phone: mobile/src/data/concepts.ts reads them from its feed).
//
//   m Mastered      right in a quiz, without help (a Practice test, or a made class's chapter test)
//   l Learning      its lesson done, or practised (never red). Practice alone never makes an idea Mastered.
//   x Missed        the last answer on it was wrong (practice or a quiz), or missed on a real test from the class site
//   n Not started
// (There is no "Almost" since Kea 0.179: the owner's ladder of 2026-12-15.)

export type ConceptState = 'm' | 'l' | 'x' | 'n';
export type ConceptCounts = Record<ConceptState, number>;

/** Left to right on the bar. */
export const STATE_ORDER: ConceptState[] = ['m', 'l', 'x', 'n'];
export const STATE_NAME: Record<ConceptState, string> = { m: 'Mastered', l: 'Learning', x: 'Missed', n: 'Not started' };
/** What each state means, in a few plain words (the legend and tooltips). */
export const STATE_MEANS: Record<ConceptState, string> = {
  m: 'right in a quiz, without help',
  l: 'lesson done or practised; a quiz makes it Mastered',
  x: 'got it wrong last time; answer it right (or finish its lesson) to clear it',
  n: 'not started yet',
};
export const NO_COUNTS: ConceptCounts = { m: 0, l: 0, x: 0, n: 0 };

export const countsTotal = (c: ConceptCounts) => STATE_ORDER.reduce((n, k) => n + (c[k] || 0), 0);
export const addCounts = (list: (ConceptCounts | null | undefined)[]): ConceptCounts => {
  const out = { ...NO_COUNTS };
  for (const c of list) if (c) for (const k of STATE_ORDER) out[k] += c[k] || 0;
  return out;
};
/** Counts from a list of states. */
export const countStates = (list: Iterable<ConceptState | string | null | undefined>): ConceptCounts => {
  const out = { ...NO_COUNTS };
  // ("a": what a Kea before 0.179 called Almost. It reads as Learning.)
  for (const s of list) out[s === 'a' ? 'l' : (STATE_ORDER as string[]).includes(String(s)) ? (s as ConceptState) : 'n']++;
  return out;
};
/**
 * "12 mastered · 5 learning · 8 not started". All three are always named, so the line reads the same way
 * everywhere; "2 missed" joins only when there are any.
 */
export function countsWords(c: ConceptCounts): string {
  if (!countsTotal(c)) return 'No ideas listed yet';
  return STATE_ORDER.filter((k) => k !== 'x' || c.x > 0)
    .map((k) => `${c[k] || 0} ${STATE_NAME[k].toLowerCase()}`)
    .join(' · ');
}
/** For a screen reader: "Chapter 7: 12 of 28 ideas mastered. 5 learning, 8 not started." */
export function countsLabel(c: ConceptCounts, label = ''): string {
  const t = countsTotal(c);
  if (!t) return `${label ? `${label}: ` : ''}no ideas listed yet`;
  const rest = STATE_ORDER.filter((k) => k !== 'm' && c[k] > 0).map((k) => `${c[k]} ${STATE_NAME[k].toLowerCase()}`);
  return `${label ? `${label}: ` : ''}${c.m} of ${t} idea${t === 1 ? '' : 's'} mastered${rest.length ? `. ${rest.join(', ')}` : ''}.`;
}
/** How ready, as a whole percent: the share of the ideas that are Mastered. */
export const readyPct = (c: ConceptCounts) => (countsTotal(c) ? Math.round((c.m / countsTotal(c)) * 100) : 0);
