// The Study stream's rules for when a lesson starts by itself, kept pure so they're tested (test/study/lessonStage.test.mjs).
// The owner's rule (2026-12-02): a right answer never opens a lesson and never starts AI, typed answers too; only "I
// don't know" or a miss does, each as its setting says (both on by default). study.teachTypedRight (Advanced, off) is
// the one way back to a lesson after a right typed answer.

export interface AnswerState {
  /** The question's kind ('mc', 'tf', 'short', ...). */
  type: string;
  /** Answered at all (the verdict is showing). */
  revealed: boolean;
  dunno: boolean;
  /** Right, wrong, or not known yet (a typed answer still being marked). */
  result: boolean | null;
}

/** Settings → Study, read through `get` (study.teachOnWrong, study.teachOnDontKnow, study.teachTypedRight). */
export function lessonWanted(a: AnswerState, get: (key: string) => unknown): boolean {
  if (!a.revealed) return false;
  if (a.dunno) return get('study.teachOnDontKnow') !== false;
  if (a.result === false) return get('study.teachOnWrong') !== false;
  if (a.result === true) return a.type === 'short' && get('study.teachTypedRight') === true;
  return false;
}

/** The phase the stream is in: answering, the verdict (with or without a lesson coming), or the lesson on the stage. */
export type StreamPhase = 'asking' | 'verdict' | 'teaching';
export const phaseOf = (revealed: boolean, staged: boolean): StreamPhase => (!revealed ? 'asking' : staged ? 'teaching' : 'verdict');

/** How long the right answer shows before the lesson takes the stage (study.teach.hold, ms; 0 to 5000). */
export const holdMs = (v: unknown) => Math.max(0, Math.min(5000, Number(v ?? 650) || 0));
