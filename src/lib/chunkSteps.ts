// A lesson in small chunks (Kea 0.177): what a chunk is, and what opens the next one. No screen code here, so the
// rules can be tested alone (test/scholar/chunks.test.mjs):
//   - a chunk is a short reading on one must-know point and up to two practice questions;
//   - the practice is practice: nothing here records an answer or touches what counts as learned;
//   - a line that is one idea: right on the first question (or "Show me") opens the next chunk; a miss shows the hint
//     and the second question; a second miss shows the answer with its one-line why, and the lesson goes on;
//   - a line that holds two testable ideas (`both`): both questions are answered, one after the other; a miss shows
//     that question's hint and gives one more try at it; a second miss shows its answer and why, and the lesson goes
//     on (two misses never trap anyone);
//   - a practice question kept back because it is too close to a question the student hasn't answered yet is skipped.
export interface ChunkCheck {
  type: 'mc' | 'blank';
  q: string;
  choices: string[];
  answer: number;
  /** A typed answer: every wording taken as right. */
  accept: string[];
  hint: string;
  why: string;
}
export interface Chunk {
  n: number;
  total: number;
  /** The must-know line this chunk teaches. */
  line: string;
  title: string;
  reading: string;
  checks: ChunkCheck[];
  /** The two practice questions test different ideas of the line: both are answered to move on. */
  both?: boolean;
}
/** A chunk while it is written: the reading so far, then the checked chunk (or why there is none). */
export interface ChunkEvent {
  n: number;
  reading?: string;
  streaming?: boolean;
  /** The reading is whole; the practice questions are still being written and checked. */
  done?: boolean;
  chunk?: Chunk;
  error?: string;
}
export interface ChunkTarget {
  code: string;
  chapter: string;
  conceptId: string;
  hide?: boolean;
  question?: unknown;
}
export interface ChunkExam {
  worked: { question: string; solution: string };
  turn: { question: string; start: string; check: import('./tutorSteps').TutorCheck };
}
export interface ChunkAsk {
  q: string;
  a: string;
  withheld?: boolean;
}
/** A concept's chunked lesson as it opens: what is saved already; the rest arrives chunk by chunk. */
export interface Chunked {
  total: number;
  chunks: (Chunk | null)[];
  asks: Record<string, ChunkAsk[]>;
  /** Practice questions kept back, as '<chunk>:<question>'. */
  held: string[];
  exam: ChunkExam | null;
  deeper: { heading: string; text: string }[] | null;
}

export interface ChunkAnswer {
  picked?: number;
  typed?: string;
  shown?: boolean;
}
/** Answers by '<chunk>:<question>'. Kept in the tutor only: never saved, never sent. */
export type ChunkAnswers = Record<string, ChunkAnswer>;
export type ChunkVerdict = null | 'right' | 'missed' | 'shown';

const plain = (s: string) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[−–—]/g, '-')
    .replace(/[^\p{L}\p{N}.\-+/%]+/gu, ' ')
    .replace(/\b(the|a|an)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.$/, '');
/** A typed answer against the wordings a practice question takes: the same words (case, articles and punctuation aside), or the same number. */
export function typedRight(c: ChunkCheck, typed: string): boolean {
  const mine = plain(typed);
  if (!mine) return false;
  return c.accept.some((a) => {
    const want = plain(a);
    if (!want) return false;
    if (want === mine) return true;
    // (A number, with the same unit after it when the wording has one: within 1%.)
    const num = (s: string) => /^(-?\d[\d,]*(?:\.\d+)?)\s*(.*)$/.exec(s);
    const [x, y] = [num(want), num(mine)];
    if (!x || !y || x[2] !== y[2]) return false;
    const [p, q] = [Number(x[1].replace(/,/g, '')), Number(y[1].replace(/,/g, ''))];
    return Number.isFinite(p) && Number.isFinite(q) && Math.abs(p - q) <= Math.abs(p) * 0.01;
  });
}
export function chunkVerdict(c: ChunkCheck, a: ChunkAnswer | undefined): ChunkVerdict {
  if (!a) return null;
  if (a.shown) return 'shown';
  if (c.type === 'blank') return a.typed == null || !String(a.typed).trim() ? null : typedRight(c, a.typed) ? 'right' : 'missed';
  return a.picked == null ? null : a.picked === c.answer ? 'right' : 'missed';
}
/** The answer of a practice question, in words. */
export const answerText = (c: ChunkCheck) => (c.type === 'blank' ? c.accept[0] || '' : c.choices[c.answer] || '');

export interface PracticeState {
  /** The questions shown, by their place in the chunk (0, 1), in order. */
  shown: number[];
  /** Each shown question's verdict, by its place (its second try's, once there is one). */
  verdicts: Record<number, ChunkVerdict>;
  /** The questions whose hint shows (missed once). */
  hints: number[];
  /** The questions on their second try, or past it (only when both must be answered). */
  retry: number[];
  /** The questions whose answer and why show. */
  reveal: number[];
  /** Two misses (both questions of a one-idea chunk, or the same question twice): the answer shows and the lesson goes on. */
  twice: boolean;
  /** The next chunk is open. */
  open: boolean;
  /** The question in front of the student (what "Ask about this" must not give away), or null. */
  current: number | null;
}
/** The key of a question's answer: '<chunk>:<question>', and '<chunk>:<question>:2' for its second try. */
export const answerKey = (n: number, i: number, second = false) => `${n}:${i}${second ? ':2' : ''}`;
/**
 * Where a chunk's practice stands. `held`: the questions kept back ('<chunk>:<question>').
 * A one-idea chunk: right on the first question opens the next chunk; a miss shows the hint and the second question.
 * A chunk whose two questions test different ideas of its line (`both`): each is answered in turn; a miss shows its
 * hint and gives one more try at the same question; a second miss shows its answer and why, and the lesson goes on.
 */
export function practiceState(chunk: Chunk, answers: ChunkAnswers, held: string[] = []): PracticeState {
  const usable = chunk.checks.map((_c, i) => i).filter((i) => !held.includes(`${chunk.n}:${i}`));
  const v = (i: number, second = false) => chunkVerdict(chunk.checks[i], answers[answerKey(chunk.n, i, second)]);
  const none: PracticeState = { shown: [], verdicts: {}, hints: [], retry: [], reveal: [], twice: false, open: true, current: null };
  if (!usable.length) return none;
  if (chunk.both && usable.length === 2) {
    const st: PracticeState = { ...none, open: false };
    for (const i of usable) {
      st.shown.push(i);
      const first = v(i);
      st.verdicts[i] = first;
      if (first == null) return { ...st, current: i };
      if (first === 'missed') {
        st.hints.push(i);
        st.retry.push(i);
        const second = v(i, true);
        st.verdicts[i] = second;
        if (second == null) return { ...st, current: i };
        if (second === 'missed') st.twice = true;
      }
      st.reveal.push(i);
    }
    return { ...st, open: true };
  }
  const [a, b] = usable;
  const first = v(a);
  if (first == null) return { ...none, shown: [a], verdicts: { [a]: null }, open: false, current: a };
  if (first !== 'missed') return { ...none, shown: [a], verdicts: { [a]: first }, reveal: [a] };
  // (A miss with no second question: its answer shows and the lesson goes on.)
  if (b == null) return { ...none, shown: [a], verdicts: { [a]: first }, hints: [a], reveal: [a] };
  const second = v(b);
  if (second == null) return { ...none, shown: [a, b], verdicts: { [a]: first, [b]: null }, hints: [a], open: false, current: b };
  return { ...none, shown: [a, b], verdicts: { [a]: first, [b]: second }, hints: [a], reveal: [a, b], twice: second === 'missed' };
}

export type ChunkStep = { kind: 'chunk'; n: number } | { kind: 'note' } | { kind: 'end' };
/** The lesson's steps: its chunks, "Your note" when it is offered, then the end (where the extras wait for a click). */
export const chunkSteps = (total: number, o: { note?: boolean } = {}): ChunkStep[] => [...Array.from({ length: total }, (_x, n) => ({ kind: 'chunk', n }) as ChunkStep), ...(o.note ? [{ kind: 'note' } as ChunkStep] : []), { kind: 'end' }];
/** How far the student may go: the first step that isn't finished. A chunk not written yet is never passed. */
export function chunkReach(steps: ChunkStep[], chunks: (Chunk | null)[], answers: ChunkAnswers, held: string[] = [], skipped: number[] = []): number {
  let at = 0;
  while (at < steps.length - 1) {
    const s = steps[at];
    if (s.kind === 'chunk') {
      const c = chunks[s.n];
      // (A chunk that couldn't be written can be passed: nobody is trapped behind it.)
      if (!c ? !skipped.includes(s.n) : !practiceState(c, answers, held).open) break;
    }
    at++;
  }
  return at;
}
