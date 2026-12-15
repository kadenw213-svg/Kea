// A typed answer to one of Kea's concept questions (Kea 0.173), compared with the question's own answer and its
// `accept` list before anything else looks at it: case, spaces, punctuation, a unit typed or left off, and for a number
// the question's own tolerance (relative: 0.02 is within 2%). Shared by the computer and the phone. No AI, no imports.
//
// A typed answer still marked wrong can be counted right by the student ("Count it as right"): Kea adds their wording
// to that question's accept list (questions.cjs countRight), so the same wording is right from then on.

export interface TypedQuestion {
  type: string;
  answer: unknown;
  accept?: string[];
  tolerance?: number;
  unit?: string | null;
}

const SUB = '₀₁₂₃₄₅₆₇₈₉';
const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
/** Lower case, subscript digits as digits, superscripts as ^digits, every dash a hyphen, accents and punctuation gone, one space. */
export function plain(s: unknown): string {
  return String(s ?? '')
    .replace(/[₀-₉]/g, (c) => String(SUB.indexOf(c)))
    .replace(/[⁻⁺⁰¹²³⁴-⁹]+/g, (m) => `^${[...m].map((c) => (c === '⁻' ? '-' : c === '⁺' ? '+' : String(SUP.indexOf(c)))).join('')}`)
    .replace(/[−‒–—]/g, '-')
    .replace(/[×·]/g, '*')
    // (Kept apart from "=": taking accents off would turn ≠ into =.)
    .replace(/≠/g, '!=')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[“”"'’`]/g, '')
    .replace(/[^a-z0-9+\-./%^*!∞∪≤≥<>=()[\],]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.,]+$/, '');
}
const tight = (s: unknown) => plain(s).replace(/\s+/g, '');
/** `typed` without the question's unit at its end ("12.5 mL" → "12.5"), when it has one. */
export function withoutUnit(typed: string, unit?: string | null): string {
  const u = tight(unit);
  const t = plain(typed);
  if (!u) return t;
  const bare = t.replace(/\s+/g, '');
  return bare.endsWith(u) && bare.length > u.length ? bare.slice(0, -u.length) : t;
}
/** A number as typed: "0.59", "5.9e-1", "5.9 x 10^-1", "1,250", "3/4", "25%" (as 25). Null when it isn't one. */
export function numberOf(s: string): number | null {
  const t = plain(s).replace(/(\d),(?=\d{3}(\D|$))/g, '$1').replace(/\s+/g, '').replace(/^[a-z]\w*=/, '').replace(/%$/, '');
  let m = /^([+-]?(?:\d+\.?\d*|\.\d+))(?:e([+-]?\d+))?$/.exec(t);
  if (m) return Number(m[1]) * 10 ** Number(m[2] || 0);
  m = /^([+-]?(?:\d+\.?\d*|\.\d+))[x*]10\^?\(?([+-]?\d+)\)?$/.exec(t);
  if (m) return Number(m[1]) * 10 ** Number(m[2]);
  m = /^([+-]?\d+\.?\d*)\/(\d+\.?\d*)$/.exec(t);
  if (m && Number(m[2]) !== 0) return Number(m[1]) / Number(m[2]);
  return null;
}
const within = (x: number, answer: number, tolerance: number) => Math.abs(x - answer) <= Math.abs(answer) * tolerance + 1e-9 * Math.max(1, Math.abs(answer));

/**
 * Whether a typed answer is right by the question's own key: its answer or any `accept` form, after normalizing, with
 * the unit typed or not; two numbers are compared within the tolerance (a number question's own, else exactly).
 */
export function typedRight(q: TypedQuestion, typed: unknown): boolean {
  const mine = String(typed ?? '');
  if (!plain(mine)) return false;
  const keys = [q.answer, ...(Array.isArray(q.accept) ? q.accept : [])].filter((k) => k != null && String(k).trim() !== '').map(String);
  const tol = q.type === 'num' ? (typeof q.tolerance === 'number' ? q.tolerance : 0.02) : 0;
  const bare = withoutUnit(mine, q.unit);
  const x = numberOf(bare);
  for (const k of keys) {
    const kb = withoutUnit(k, q.unit);
    if (tight(kb) === tight(bare) || tight(k) === tight(mine)) return true;
    const y = numberOf(kb);
    if (x != null && y != null && within(x, y, tol)) return true;
  }
  return false;
}

/** The accept list with one more wording, when it isn't there already (by the same normalizing). */
export function withAccepted(accept: string[] | undefined, answer: unknown, wording: string): string[] {
  const list = Array.isArray(accept) ? accept.filter((s) => typeof s === 'string') : [];
  const w = String(wording ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!plain(w) || [answer, ...list].some((k) => tight(k) === tight(w))) return list;
  return [...list, w];
}
