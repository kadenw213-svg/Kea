// "Teach me this" (Kea 0.172): the order a concept's lesson is walked in, and what opens the next step. No screen code
// here, so the rules can be tested alone (test/scholar/phaseD.test.mjs):
//   - one idea at a time; an idea's check must be answered, or "Show me" pressed, before the next idea opens;
//   - a missed check shows a second explanation and one more check; after that the answer shows and the lesson moves on
//     (two misses never trap anyone);
//   - then What it's for, the worked example, Your turn (its last step answered, or Show me), the student's own
//     questions when there are any, and the end, where Go deeper waits folded;
//   - "Your note" (Kea 0.175), when it is offered, comes before the end; it can always be skipped;
//   - a check held back because it is too close to a question the student hasn't answered yet is skipped;
//   - a new lesson opens on idea 1 while the rest is still being written (Kea 0.176): a step whose part isn't there
//     yet (`pending`) can be gone to, where it says so, and never past.
export interface TutorCheck {
  type?: 'mc' | 'num';
  q: string;
  choices: string[];
  answer: number;
  feedback: string[];
  value?: number;
  tolerance?: number;
  unit?: string;
  calc?: string;
  right?: string;
  miss?: string;
}
export interface TutorIdea {
  heading: string;
  reading: string;
  check: TutorCheck;
  again: string;
  retry: TutorCheck;
  figure?: { search: string; caption: string; parts: string[] };
  draw?: string;
}
export interface TutorLesson {
  title: string;
  intro: string;
  ideas: TutorIdea[];
  whatsFor: string;
  exam: { worked: { question: string; solution: string }; turn: { question: string; start: string; check: TutorCheck } };
  deeper: { heading: string; text: string }[];
}

export type TutorStep = { kind: 'idea'; i: number } | { kind: 'for' } | { kind: 'worked' } | { kind: 'turn' } | { kind: 'yours' } | { kind: 'note' } | { kind: 'end' };
/** One check's answer: the choice picked (or the number typed), or `shown` for "Show me". */
export interface TutorAnswer {
  picked?: number;
  typed?: string;
  shown?: boolean;
}
export type TutorAnswers = Record<string, TutorAnswer>;

/** The lesson's steps, in order. `note`: "Your note" (Kea 0.175), optional and never a gate, comes just before the end. */
export function stepsOf(lesson: TutorLesson, o: { yours?: number; note?: boolean } = {}): TutorStep[] {
  return [...lesson.ideas.map((_x, i) => ({ kind: 'idea', i }) as TutorStep), { kind: 'for' }, { kind: 'worked' }, { kind: 'turn' }, ...(o.yours ? [{ kind: 'yours' } as TutorStep] : []), ...(o.note ? [{ kind: 'note' } as TutorStep] : []), { kind: 'end' }];
}

/** A typed number against a number check (within its relative tolerance). */
export function numberRight(c: TutorCheck, typed: string): boolean {
  const v = Number(String(typed).replace(/,/g, '').replace(/[−–]/g, '-').trim());
  if (!Number.isFinite(v) || !Number.isFinite(c.value)) return false;
  const want = c.value as number;
  return Math.abs(v - want) <= Math.max(Math.abs(want) * (c.tolerance || 0.02), 1e-12);
}
/** Whether a check has been answered, and how: null (not yet), 'right', 'missed' or 'shown'. */
export function verdict(c: TutorCheck, a: TutorAnswer | undefined): null | 'right' | 'missed' | 'shown' {
  if (!a) return null;
  if (a.shown) return 'shown';
  if (c.type === 'num') return a.typed == null || !String(a.typed).trim() ? null : numberRight(c, a.typed) ? 'right' : 'missed';
  return a.picked == null ? null : a.picked === c.answer ? 'right' : 'missed';
}

/**
 * Both checks of an idea were missed (the first, then the one after the second explanation): the answer shows and the
 * lesson moves on, with no third try. "Show me" is not a miss.
 */
export const missedTwice = (idea: TutorIdea, i: number, answers: TutorAnswers) => verdict(idea.check, answers[`c${i + 1}`]) === 'missed' && verdict(idea.retry, answers[`c${i + 1}r`]) === 'missed';

/**
 * Where an idea stands: which of its checks is in front of the student, whether the second explanation shows, and
 * whether the next step is open. `held`: the keys kept back ('idea:<n>:check', 'idea:<n>:retry').
 */
export function ideaState(idea: TutorIdea, i: number, answers: TutorAnswers, held: string[] = []): { first: null | 'right' | 'missed' | 'shown' | 'held'; again: boolean; retry: null | 'right' | 'missed' | 'shown' | 'held'; open: boolean } {
  const firstHeld = held.includes(`idea:${i + 1}:check`);
  const retryHeld = held.includes(`idea:${i + 1}:retry`);
  const first = firstHeld ? 'held' : verdict(idea.check, answers[`c${i + 1}`]);
  // (The first check kept back: the second one stands in for it, with no second explanation before it.)
  if (firstHeld) {
    const retry = retryHeld ? 'held' : verdict(idea.retry, answers[`c${i + 1}r`]);
    return { first, again: false, retry, open: retry != null };
  }
  if (first === 'missed') {
    const retry = retryHeld ? 'held' : verdict(idea.retry, answers[`c${i + 1}r`]);
    return { first, again: true, retry, open: retry != null };
  }
  return { first, again: false, retry: null, open: first != null };
}

/** The part of the lesson a step shows, as lesson.cjs names the parts still being written ('' for a step that has none). */
export const stepPart = (step: TutorStep): string => (step.kind === 'idea' ? `idea:${step.i + 1}` : step.kind === 'for' ? 'whatsFor' : step.kind === 'worked' || step.kind === 'turn' ? step.kind : '');

/** Whether the step after `step` is open. `pending`: the parts still being written; nothing opens past one. */
export function stepOpen(lesson: TutorLesson, step: TutorStep, answers: TutorAnswers, held: string[] = [], pending: string[] = []): boolean {
  if (pending.length && pending.includes(stepPart(step))) return false;
  if (step.kind === 'idea') return ideaState(lesson.ideas[step.i], step.i, answers, held).open;
  if (step.kind === 'turn') return held.includes('turn') || verdict(lesson.exam.turn.check, answers.turn) != null;
  return step.kind !== 'end';
}
/** How far the student may go: the index of the first step that isn't finished (every step before it is). */
export function reach(lesson: TutorLesson, steps: TutorStep[], answers: TutorAnswers, held: string[] = [], pending: string[] = []): number {
  let at = 0;
  while (at < steps.length - 1 && stepOpen(lesson, steps[at], answers, held, pending)) at++;
  return at;
}
/** The step to show for a wish to go to `to`: never past what is open. */
export const clampStep = (lesson: TutorLesson, steps: TutorStep[], answers: TutorAnswers, held: string[], to: number, pending: string[] = []) => Math.max(0, Math.min(to, reach(lesson, steps, answers, held, pending)));

/** A step's short name, for the row of chips at the top. */
export function stepLabel(step: TutorStep): string {
  if (step.kind === 'idea') return String(step.i + 1);
  return step.kind === 'for' ? 'What it’s for' : step.kind === 'worked' ? 'Worked example' : step.kind === 'turn' ? 'Your turn' : step.kind === 'yours' ? 'Your questions' : step.kind === 'note' ? 'Your note' : 'Go deeper';
}
