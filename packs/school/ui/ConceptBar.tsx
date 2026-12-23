// The bar: a chapter's or a test's must-know ideas as Mastered (green), Learning (yellow), Missed (red: the last answer
// was wrong) and Not started (the track), filling from the left (the owner, 2026-12-17: the green, yellow and red bar
// of what you've done; solid colours, no patterns). (No "Almost" since Kea 0.179: Mastered is earned in a quiz.)
// Where it matters (above the question, a test, a class) the key under it says what each colour is, with its count
// ("4 mastered  2 learning  1 missed  3 not started"); elsewhere hovering the bar does, and the bar has a text label
// with the counts for screen readers.
// Used above the question in Study (StudyStream.tsx), on the chapter page (StudyHub.tsx) and on the class page.
import { useEffect, useState } from 'react';
import './styles/conceptBar.css';
import { api, ConceptStates } from '../../../src/core/packs/api/app';
import { useScholar } from './scholarStore';
import { ConceptCounts, ConceptState, STATE_MEANS, STATE_NAME, STATE_ORDER, addCounts, countsLabel, countsTotal } from '../lib/conceptBar';

export function ConceptBar({ counts, label, size = 'md', words = false, className = '' }: { counts: ConceptCounts; label?: string; size?: 'sm' | 'md'; /** The key under the bar: each colour's name and count. */ words?: boolean; className?: string }) {
  const total = countsTotal(counts);
  return (
    <span className={`cbar-wrap ${size} ${className}`}>
      <span className="cbar" role="img" aria-label={countsLabel(counts, label)} title={STATE_ORDER.filter((k) => k !== 'x' || counts.x > 0).map((k) => `${STATE_NAME[k]} (${STATE_MEANS[k]}): ${counts[k] || 0}`).join('\n')}>
        {total ? STATE_ORDER.map((k) => (counts[k] ? <span key={k} className={`cbar-seg ${k}`} style={{ flexGrow: counts[k] }} /> : null)) : <span className="cbar-seg n" style={{ flexGrow: 1 }} />}
      </span>
      {words && total > 0 && (
        <span className="cbar-key" aria-hidden>
          {STATE_ORDER.filter((k) => counts[k] > 0).map((k) => (
            <span key={k} className="cbar-key-item" title={STATE_MEANS[k]}>
              <span className={`cbar-swatch ${k}`} />
              <b>{counts[k]}</b> {STATE_NAME[k].toLowerCase()}
            </span>
          ))}
        </span>
      )}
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

/** One idea's state as the swatch alone (an idea's row): the state's name and meaning on hover and for screen readers. */
export function StateSwatch({ state, className = '' }: { state: ConceptState; className?: string }) {
  return (
    <span className={`cbar-chip cbar-dot ${className}`} role="img" aria-label={STATE_NAME[state]} title={`${STATE_NAME[state]}: ${STATE_MEANS[state]}`}>
      <span className={`cbar-swatch ${state}`} aria-hidden />
    </span>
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
export function IdeasBar({ courseId, chapters, label, size = 'md', words = false, className = '' }: { courseId: string; chapters?: string[]; label?: string; size?: 'sm' | 'md'; words?: boolean; className?: string }) {
  const states = useConceptStates(courseId);
  if (!states) return null;
  const counts = addCounts((chapters?.length ? chapters : Object.keys(states.chapters)).map((ch) => states.chapters[ch]?.counts));
  if (!countsTotal(counts)) return null;
  return <ConceptBar counts={counts} label={label} size={size} words={words} className={className} />;
}
