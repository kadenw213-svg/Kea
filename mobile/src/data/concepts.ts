// A real class's concept questions on the phone (Kea 0.173). No imports: the tests load this file as it is.
//
// The computer writes a real class's practice questions for the must-know ideas of its chapters when they are studied
// (packs/school/main/questions.cjs) and sends them in the phone feed as the study file "concepts/<CODE>.json":
//   { version, code, questions: [{ id, k, conceptId, line, type, q, choices?, answer, accept?, tolerance?, unit?,
//                                  pairs?, chapter, section, topic }] }
// For such a class the phone asks those, and not the questions Kea wrote for it before (hidden, not deleted).
// Flashcards and the student's own sets are as before. Studying them is online only: offline, STUDY_OFFLINE is the
// whole message (a question already on screen when the connection drops is still marked).
export const STUDY_OFFLINE = 'Studying needs internet: Kea teaches with Claude';

/** The classes (by code) that have concept questions in the feed's study files, each with its questions. */
export function conceptSets(study: Record<string, any> | null | undefined): Map<string, any[]> {
  const out = new Map<string, any[]>();
  for (const [rel, v] of Object.entries(study || {})) {
    if (!rel.startsWith('concepts/') || !v || typeof v.code !== 'string' || !Array.isArray(v.questions)) continue;
    const list = v.questions.filter((q: any) => q && q.q && q.type && (q.k || q.id));
    if (list.length) out.set(v.code, list);
  }
  return out;
}

interface SetLike {
  entry: any;
  code: string;
  questions: any[];
  cards: any[];
}
/**
 * The phone's sets with the concept questions laid over them: a class that has concept questions loses the questions
 * of the sets Kea wrote for it (the student's own, source 'mine', stay), and gains one set, "concepts-<CODE>", holding
 * its concept questions keyed by their id.
 */
export function withConcepts<S extends SetLike>(sets: S[], study: Record<string, any> | null | undefined): S[] {
  const concepts = conceptSets(study);
  if (!concepts.size) return sets;
  const out = sets.map((s) => (concepts.has(s.code) && s.entry?.source !== 'mine' && s.questions.length ? { ...s, questions: [] } : s));
  for (const [code, list] of concepts) {
    const id = `concepts-${code}`;
    out.push({ entry: { id, title: 'Study', kind: 'exam', course: { code }, status: 'ready' }, code, questions: list.map((q: any) => ({ ...q, k: q.k || q.id, setId: id })), cards: [] } as unknown as S);
  }
  return out;
}
