// The bar (Kea 0.173, the learning redesign): a chapter's or a test's must-know ideas as Mastered (green), Almost
// (amber, striped), Learning (blue, dotted) and Not started (the track), with the counts in plain words beside or under
// it ("12 mastered · 3 almost · 5 learning · 8 not started"). Red (hatched) appears only for an idea missed on a real
// test or practice test; a miss in practice is Learning, never red. Never colour alone: each part has its own pattern,
// the words carry the counts, and the bar has a text label for screen readers.
// Used above the question in Study (StudyStream.tsx), on the chapter page (StudyHub.tsx) and on the class page.
import { useEffect, useState } from 'react';
import '../../styles/conceptBar.css';
import { api, ConceptStates } from '../../lib/api';
import { useScholar } from './scholarStore';
import { ConceptCounts, ConceptState, STATE_MEANS, STATE_NAME, STATE_ORDER, addCounts, countsLabel, countsTotal, countsWords } from '../../lib/conceptBar';

export function ConceptBar({ counts, label, size = 'md', words = true, className = '' }: { counts: ConceptCounts; label?: string; size?: 'sm' | 'md'; /** The counts in words under the bar. */ words?: boolean; className?: string }) {
  const total = countsTotal(counts);
  return (
    <span className={`cbar-wrap ${size} ${className}`}>
      <span className="cbar" role="img" aria-label={countsLabel(counts, label)} title={STATE_ORDER.filter((k) => k !== 'x' || counts.x > 0).map((k) => `${STATE_NAME[k]} (${STATE_MEANS[k]}): ${counts[k] || 0}`).join('\n')}>
        {total ? STATE_ORDER.map((k) => (counts[k] ? <span key={k} className={`cbar-seg ${k}`} style={{ flexGrow: counts[k] }} /> : null)) : <span className="cbar-seg n" style={{ flexGrow: 1 }} />}
      </span>
      {words && <span className="cbar-words">{countsWords(counts)}</span>}
    </span>
  );
}

/** One idea's state as a small chip: a patterned swatch and the word. */
export function StateChip({ state, className = '' }: { state: ConceptState; className?: string }) {
  return (
    <span className={`cbar-chip ${className}`} title={`${STATE_NAME[state]}: ${STATE_MEANS[state]}`}>
      <span className={`cbar-swatch ${state}`} aria-hidden />
      {STATE_NAME[state]}
    </span>
  );
}

/** What the bar's parts mean, each named with its meaning visible (not only on hover). */
export function ConceptLegend({ className = '', test = false }: { className?: string; /** Also name "Missed on a test". */ test?: boolean }) {
  return (
    <ul className={`cbar-legend ${className}`} aria-label="What the bar’s parts mean">
      {STATE_ORDER.filter((k) => k !== 'x' || test).map((k) => (
        <li key={k}>
          <span className={`cbar-swatch ${k}`} aria-hidden />
          {STATE_NAME[k]}
          <span className="cbar-legend-why">({STATE_MEANS[k]})</span>
        </li>
      ))}
    </ul>
  );
}

// ---------- The bar for some chapters of a class (the class page) ----------
// (Several bars on one page ask at once: one read serves them all, and nothing is kept past a few seconds, so the bar
// is fresh when the student comes back from studying.)
const reads = new Map<string, { at: number; p: Promise<ConceptStates | null> }>();
const readStates = (courseId: string) => {
  const hit = reads.get(courseId);
  if (hit && Date.now() - hit.at < 3000) return hit.p;
  const p = api.scholar.conceptStates ? api.scholar.conceptStates({ courseId }).then((r) => (r?.concept ? r : null), () => null) : Promise.resolve(null);
  reads.set(courseId, { at: Date.now(), p });
  return p;
};
/** A real class's must-know ideas by state, chapter by chapter (null: a class that studies from sets, or not read yet). */
export function useConceptStates(courseId: string) {
  const version = useScholar((s) => s.version);
  const study = useScholar((s) => s.study);
  const [states, setStates] = useState<ConceptStates | null>(null);
  useEffect(() => {
    let live = true;
    if (!courseId || study) return;
    readStates(courseId).then((r) => live && setStates(r));
    return () => {
      live = false;
    };
  }, [courseId, version, study]);
  return states;
}
/** The bar over these chapters of a class (all of them when none are named). Nothing until the class has ideas listed. */
export function IdeasBar({ courseId, chapters, label, size = 'md', words = true, className = '' }: { courseId: string; chapters?: string[]; label?: string; size?: 'sm' | 'md'; words?: boolean; className?: string }) {
  const states = useConceptStates(courseId);
  if (!states) return null;
  const counts = addCounts((chapters?.length ? chapters : Object.keys(states.chapters)).map((ch) => states.chapters[ch]?.counts));
  if (!countsTotal(counts)) return null;
  return <ConceptBar counts={counts} label={label} size={size} words={words} className={className} />;
}
