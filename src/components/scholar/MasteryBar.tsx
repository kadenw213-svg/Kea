// The four-colour mastery bar (owner, 2026-12-08): one bar over everything in a chapter (or a subchapter, or a topic),
// split into what's mastered (green), assisted (yellow: got right only with help), missed (red: wrong last time and not
// recovered) and not tried yet (grey). Used on a made class's path (Mastery.tsx, the unit is concept × question kind)
// and on a real class's Study page (StudyHub.tsx, the unit is a saved question). Never colour alone: the bar has a text
// label for screen readers and a tooltip with the counts, assisted and missed also differ by pattern, and the legend
// names each colour.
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
const KINDS: { key: keyof Marks; cls: string; name: string; long: string }[] = [
  { key: 'm', cls: 'm', name: 'mastered', long: 'Mastered: right without help' },
  { key: 'a', cls: 'a', name: 'assisted', long: 'Assisted: right only after help (I don’t know, a lesson, or the answer shown)' },
  { key: 'x', cls: 'x', name: 'missed', long: 'Missed: wrong last time, not got right since' },
  { key: 'n', cls: 'n', name: 'not tried', long: 'Not tried yet' },
];
export const marksTotal = (c: Marks) => c.m + c.a + c.x + c.n;
/** "12 mastered, 3 assisted, 1 missed, 20 not tried, of 36 questions". */
export function marksText(c: Marks, unit = 'questions') {
  const parts = KINDS.filter((k) => c[k.key]).map((k) => `${c[k.key]} ${k.name}`);
  return `${parts.join(', ') || 'nothing yet'}${marksTotal(c) ? `, of ${marksTotal(c)} ${unit}` : ''}`;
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
  return (
    <span className={`mbar ${size} ${className}`} role="img" aria-label={words} title={words}>
      {total ? KINDS.map((k) => (marks[k.key] ? <span key={k.key} className={`mbar-seg ${k.cls}`} style={{ flexGrow: marks[k.key] }} /> : null)) : <span className="mbar-seg n" style={{ flexGrow: 1 }} />}
    </span>
  );
}

/** What the colours mean, with counts when given. */
export function MasteryLegend({ marks, className = '' }: { marks?: Marks; className?: string }) {
  return (
    <ul className={`mbar-legend ${className}`} aria-label="What the bar’s colours mean">
      {KINDS.map((k) => (
        <li key={k.key} title={k.long}>
          <span className={`mbar-swatch ${k.cls}`} aria-hidden />
          {k.name[0].toUpperCase() + k.name.slice(1)}
          {marks ? <b>{marks[k.key]}</b> : null}
        </li>
      ))}
    </ul>
  );
}
