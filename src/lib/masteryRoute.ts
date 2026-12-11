// Where a Study button lands for a made-by-you class (H1, audit 2026-12-11). Made classes study by mastery only
// (Kea Suite memory/mastery-classes.md), so every way into Study (the calendar item, the item sheet, the week list,
// the Week overview) goes through this instead of the ordinary Study page. Pure (no imports) so the tests load it.
//
// Linear: nothing can be skipped, so a button for a later chapter (a target on the calendar) lands on where the person
// really is. A chapter that's open and unfinished is learned; a chapter whose test is ready gets its test; anything
// else continues where they are (the map's `next`), or shows the class page when there's nothing to continue.

export type MasteryStudyFor = { kind: 'learn'; label: string } | { kind: 'test'; label: string } | { kind: 'review'; id: string } | { kind: 'class' };

interface MapLike {
  making?: boolean;
  chapters: { label: string; unlocked: boolean; pct: number; test: { ready: boolean; passed: boolean | null }; review?: { id: string; chapters: string[]; ready: boolean; passed: boolean | null } }[];
  next?: { kind: 'learn'; label: string } | { kind: 'test'; label: string } | { kind: 'review'; id: string } | { kind: 'done' } | null;
}

export function masteryStudyFor(m: MapLike | null | undefined, chapters: string[] = []): MasteryStudyFor {
  if (!m || m.making || !m.chapters?.length) return { kind: 'class' };
  const norm = (s: string) => String(s || '').replace(/^Ch(apter)?\.?\s*/i, '').trim().toLowerCase();
  const wanted = new Set(chapters.map(norm));
  for (const ch of m.chapters.filter((c) => wanted.has(norm(c.label)))) {
    if (!ch.unlocked || ch.test.passed) continue;
    if (ch.pct < 1) return { kind: 'learn', label: ch.label };
    if (ch.test.ready) return { kind: 'test', label: ch.label };
  }
  // (A cumulative review target: its chapters are all asked for, and the review is open.)
  if (wanted.size > 1) {
    const r = m.chapters.map((c) => c.review).find((x) => x && x.ready && !x.passed && x.chapters.every((l) => wanted.has(norm(l))));
    if (r) return { kind: 'review', id: r.id };
  }
  const n = m.next;
  if (!n || n.kind === 'done') return { kind: 'class' };
  return n.kind === 'review' ? { kind: 'review', id: n.id } : { kind: n.kind, label: n.label };
}
