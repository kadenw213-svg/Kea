// The four-colour mastery bar (owner, 2026-12-08): one bar over everything in a chapter (or a subchapter, or a topic),
// split into what's mastered (green), assisted (yellow: got right only with help), missed (red: wrong last time and not
// recovered) and not tried yet (grey). Used on a made class's path (Mastery.tsx, the unit is concept × question kind)
// and on a real class's Study page (StudyHub.tsx, the unit is a saved question). Never colour alone: the bar has a text
// label for screen readers and a tooltip with the counts, assisted and missed also differ by pattern, and the legend
// names each colour.
// Friendlier since 2026-12-11 (owner: the bar "looks harsh"): rounded, softer colours that still keep 3:1 against the
// track in every theme, a short plain line ("6 of 10 mastered", progressWords), a gentle fill that respects reduced motion,
// and the legend with the counts in the bar's tooltip. Encouraging, never a game: no badges or scores.
import '../../styles/mastery.css';

export interface Marks {
  /** Mastered (green). */
  m: number;
  /** Assisted (yellow). */
  a: number;
  /** Missed (red). */
  x: number;
  /** Not tried yet (grey). */
  n: number;
}
export const NO_MARKS: Marks = { m: 0, a: 0, x: 0, n: 0 };
const KINDS: { key: keyof Marks; cls: string; name: string; long: string; tip: string }[] = [
  { key: 'm', cls: 'm', name: 'mastered', long: 'Mastered: right without help', tip: 'Mastered (right without help)' },
  { key: 'a', cls: 'a', name: 'assisted', long: 'Assisted: right only after help (I don’t know, a lesson, or the answer shown)', tip: 'Assisted (right only after help)' },
  { key: 'x', cls: 'x', name: 'missed', long: 'Missed: wrong last time, not got right since', tip: 'Missed (wrong last time)' },
  { key: 'n', cls: 'n', name: 'not tried', long: 'Not tried yet', tip: 'Not tried yet' },
];
export const marksTotal = (c: Marks) => c.m + c.a + c.x + c.n;
/** "12 mastered, 3 assisted, 1 missed, 20 not tried, of 36 questions". */
export function marksText(c: Marks, unit = 'questions') {
  const parts = KINDS.filter((k) => c[k.key]).map((k) => `${c[k.key]} ${k.name}`);
  return `${parts.join(', ') || 'nothing yet'}${marksTotal(c) ? `, of ${marksTotal(c)} ${unit}` : ''}`;
}
/**
 * The bar's short line, in plain words and always one unit and one word (ux review 2026-12-13: "0 of 25 down" next to
 * "25 to go" read as two measures; round 2: "down", "mastered" and "learned" mixed on one page): "6 of 10 mastered",
 * "0 of 12 questions mastered", "All 10 mastered", or "Nothing here yet". `unit` may be empty ("6 of 10 mastered").
 * Mastered is the green part of the bar: right on the last try, without help.
 */
export function progressWords(c: Marks, unit = '') {
  const t = marksTotal(c);
  const u = unit ? ` ${unit}` : '';
  if (!t) return 'Nothing here yet';
  if (c.m >= t) return `All ${t}${u} mastered`;
  return `${c.m} of ${t}${u} mastered`;
}
/** The tooltip: what it's for and how far along, then the legend with each count (the legend on hover). */
export function marksTip(c: Marks, label = '', unit = 'questions') {
  return [`${label ? `${label}: ` : ''}${progressWords(c, unit)}`, ...KINDS.map((k) => `${k.tip}: ${c[k.key]}`)].join('\n');
}
/** Counts from a list of marks ('m' | 'a' | 'x' | 'n'). */
export function countMarks(list: Iterable<string | null | undefined>): Marks {
  const out = { ...NO_MARKS };
  for (const v of list) out[(v === 'm' || v === 'a' || v === 'x' ? v : 'n') as keyof Marks]++;
  return out;
}

/** The bar. `label` names what it's for ("Chapter 3"), for screen readers and the tooltip. */
export function MasteryBar({ marks, label, unit = 'questions', size = 'md', className = '' }: { marks: Marks; label?: string; unit?: string; size?: 'sm' | 'md'; className?: string }) {
  const total = marksTotal(marks);
  const words = `${label ? `${label}: ` : ''}${marksText(marks, unit)}`;
  // (Not tried is the track itself, so the coloured parts fill in from the left over it.)
  return (
    <span className={`mbar ${size} ${className}`} role="img" aria-label={words} title={marksTip(marks, label, unit)}>
      {total ? KINDS.map((k) => (marks[k.key] ? <span key={k.key} className={`mbar-seg ${k.cls}`} style={{ flexGrow: marks[k.key] }} /> : null)) : <span className="mbar-seg n" style={{ flexGrow: 1 }} />}
    </span>
  );
}

/** What each colour means in a few visible words (the Study page's legend: "Assisted" alone wasn't understood). */
export const LEGEND_WORDS: Record<keyof Marks, string> = { m: 'right without help', a: 'right only after help', x: 'wrong last time', n: '' };

/** What the colours mean, with counts when given. `explain`: each name's meaning shown beside it, not only on hover. */
export function MasteryLegend({ marks, className = '', explain = false }: { marks?: Marks; className?: string; explain?: boolean }) {
  return (
    <ul className={`mbar-legend ${className}`} aria-label="What the bar’s colours mean">
      {KINDS.map((k) => (
        <li key={k.key} title={k.long}>
          <span className={`mbar-swatch ${k.cls}`} aria-hidden />
          {k.name[0].toUpperCase() + k.name.slice(1)}
          {explain && LEGEND_WORDS[k.key] ? <span className="mbar-legend-why">({LEGEND_WORDS[k.key]})</span> : null}
          {marks ? <b>{marks[k.key]}</b> : null}
        </li>
      ))}
    </ul>
  );
}
