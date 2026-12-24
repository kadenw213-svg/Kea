// "Teach me this" as a plain chat: what one of Kea's messages is, and what opens the next one. No screen code here,
// so the rules can be tested alone (packs/school/test/scholar/teachChat.test.mjs):
//   - a lesson is the idea taught live, a short message at a time (Kea 0.179); a message is its reading (which starts
//     with its own "## " title) and one multiple-choice question under it;
//   - right on the question opens the next message at once (it is written then, never before);
//   - a first miss shows the hint, and the same question stays open with that choice crossed out;
//   - a second miss shows the answer and its one-line why, and the lesson waits for Continue: nothing moves on by
//     itself;
//   - a question kept back (too close to a question the student hasn't answered yet), or a message with none, opens
//     the next message straight away;
//   - a message Kea couldn't write to its own checks, twice, is passed by: the lesson goes on, nobody is stuck;
//   - where the student is (tries, Continue, a message passed by) is saved, so the lesson opens there next time
//     (TeachPlace), and "Start over" clears it;
//   - the questions are a quick check: nothing here counts towards Mastered. Only finishing the lesson is recorded
//     (the idea is Learning).
// (A lesson saved before 0.178 may carry a short typed answer as its question: the same rules. In the code a message
// is still called a "section", its 0.178 name.)
export interface TeachQuestion {
  type: 'mc' | 'blank';
  q: string;
  choices: string[];
  answer: number;
  /** A typed answer: every wording taken as right. */
  accept: string[];
  hint: string;
  why: string;
}
export interface TeachSection {
  n: number;
  total: number;
  /** The must-know lines this section teaches. */
  line: string;
  title: string;
  /** Markdown, starting with the section's "## " title. */
  reading: string;
  /** The section's question, or none. */
  checks: TeachQuestion[];
}
/**
 * A message while it is written: the reading so far, then the checked message (or why there is none).
 * `rewrite`: what was shown failed a serious check and is being written again: the chat clears it.
 * `skip`: it failed twice and is passed by.
 */
export interface TeachEvent {
  n: number;
  reading?: string;
  streaming?: boolean;
  rewrite?: boolean;
  skip?: boolean;
  /** The reading is whole; the question is still being written and checked. */
  done?: boolean;
  chunk?: TeachSection;
  error?: string;
}
export interface TeachTarget {
  code: string;
  chapter: string;
  conceptId: string;
  hide?: boolean;
  question?: unknown;
  /** The lesson open is one saved by an older Kea: it is only read. */
  legacy?: boolean;
}
export interface TeachAsk {
  q: string;
  a: string;
  withheld?: boolean;
}
/** Where the student was when the lesson was last open: their tries by message, where Continue was pressed, what was passed by. */
export interface TeachPlace {
  tries: TeachTries;
  continued: number[];
  skipped: number[];
  done?: boolean;
}
/** One message's place as it is saved (chunkPlace), or the finished lesson. */
export type TeachPlaceSave = { tries: TeachTry[]; passed: boolean; continued: boolean; skipped: boolean } | { finished: true };
/** A concept's lesson as it opens: the messages the student already got; the rest is written as they get to it. */
export interface TeachLesson {
  total: number;
  chunks: (TeachSection | null)[];
  asks: Record<string, TeachAsk[]>;
  /** Questions kept back, as '<section>:0'. */
  held: string[];
  place?: TeachPlace;
  legacy?: boolean;
}

/** One try at a question. Saved only as where the student is in the lesson; it never counts. */
export interface TeachTry {
  picked?: number;
  typed?: string;
}
/** The tries at each section's question, by section, in order. */
export type TeachTries = Record<number, TeachTry[]>;

const plain = (s: string) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[−–—]/g, '-')
    .replace(/[^\p{L}\p{N}.\-+/%]+/gu, ' ')
    .replace(/\b(the|a|an)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.$/, '');
/** A typed answer against the wordings a question takes: the same words (case, articles and punctuation aside), or the same number. */
export function typedRight(c: TeachQuestion, typed: string): boolean {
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
/** Whether one try is right. */
export const tryRight = (q: TeachQuestion, t: TeachTry): boolean => (q.type === 'blank' ? typedRight(q, String(t.typed ?? '')) : t.picked === q.answer);
/** The answer of a question, in words. */
export const answerText = (q: TeachQuestion) => (q.type === 'blank' ? q.accept[0] || '' : q.choices[q.answer] || '');
/** The answer as the chat names it: its letter for multiple choice, its words for a typed answer. */
export const answerName = (q: TeachQuestion) => (q.type === 'blank' ? answerText(q) : String.fromCharCode(65 + q.answer));

export const MISSES = 2;
export interface QuestionState {
  /** 'open': waiting for an answer. 'right': answered right. 'shown': missed twice, the answer shows. */
  status: 'open' | 'right' | 'shown';
  /** The wrong choices picked so far (crossed out, no longer pickable). */
  crossed: number[];
  /** How many misses so far (0, 1 or 2). */
  misses: number;
  /** The hint shows (one miss or more). */
  hint: boolean;
  /** The right choice is marked: answered right, or missed twice. */
  reveal: boolean;
}
/** Where a question stands after the tries so far. Tries past the one that settled it are ignored. */
export function questionState(q: TeachQuestion, tries: TeachTry[] = []): QuestionState {
  const crossed: number[] = [];
  let misses = 0;
  for (const t of tries) {
    if (tryRight(q, t)) return { status: 'right', crossed, misses, hint: misses > 0, reveal: true };
    misses++;
    if (q.type !== 'blank' && t.picked != null && !crossed.includes(t.picked)) crossed.push(t.picked);
    if (misses >= MISSES) return { status: 'shown', crossed, misses, hint: true, reveal: true };
  }
  return { status: 'open', crossed, misses, hint: misses > 0, reveal: false };
}
/** Whether a try may be taken: the question is open, and a choice already crossed out is not picked again. */
export function canTry(q: TeachQuestion, tries: TeachTry[], t: TeachTry): boolean {
  const st = questionState(q, tries);
  if (st.status !== 'open') return false;
  if (q.type === 'blank') return !!String(t.typed ?? '').trim();
  return Number.isInteger(t.picked) && (t.picked as number) >= 0 && (t.picked as number) < q.choices.length && !st.crossed.includes(t.picked as number);
}

/** A section's question as the student meets it: null when it has none, or it is kept back. */
export const questionOf = (s: TeachSection, held: string[] = []): TeachQuestion | null => (held.includes(`${s.n}:0`) ? null : s.checks[0] || null);
/**
 * Whether the section after this one is open: no question here, the question answered right, or missed twice and
 * Continue pressed (`continued`: the sections where it was).
 */
export function passed(s: TeachSection, tries: TeachTries, held: string[] = [], continued: number[] = []): boolean {
  const q = questionOf(s, held);
  if (!q) return true;
  const st = questionState(q, tries[s.n] || []);
  return st.status === 'right' || (st.status === 'shown' && continued.includes(s.n));
}
/**
 * How many sections the chat shows: every section up to and including the first one that isn't passed. A section not
 * written yet is shown (as it arrives) and never passed. `skipped`: messages that couldn't be written (or were
 * answered on another computer and aren't on this one) and are passed by, so nobody is trapped behind one.
 */
export function shownCount(sections: (TeachSection | null)[], tries: TeachTries, held: string[] = [], continued: number[] = [], skipped: number[] = []): number {
  let n = 0;
  while (n < sections.length) {
    const s = sections[n];
    n++;
    if (!s ? !skipped.includes(n - 1) : !passed(s, tries, held, continued)) break;
  }
  return Math.max(1, n);
}
/** The lesson is over: every section is written (or passed by) and passed. */
export function finished(sections: (TeachSection | null)[], tries: TeachTries, held: string[] = [], continued: number[] = [], skipped: number[] = []): boolean {
  return sections.length > 0 && sections.every((s, i) => (s ? passed(s, tries, held, continued) : skipped.includes(i)));
}
/** The section the chat box asks about: the last one shown that is written. -1 when none is. */
export function askSection(sections: (TeachSection | null)[], shown: number): number {
  for (let i = Math.min(shown, sections.length) - 1; i >= 0; i--) if (sections[i]) return i;
  return -1;
}
/** What the chat box must not give away: 0 while the section's question is open, null once it is settled or there is none. */
export function openQuestion(s: TeachSection | null, tries: TeachTries, held: string[] = []): 0 | null {
  const q = s ? questionOf(s, held) : null;
  return q && questionState(q, tries[s!.n] || []).status === 'open' ? 0 : null;
}
/** One message's place, as it is saved: its tries, whether it is passed, whether Continue was pressed, whether it was passed by. */
export function placeOf(n: number, sections: (TeachSection | null)[], tries: TeachTries, held: string[] = [], continued: number[] = [], skipped: number[] = []): TeachPlaceSave {
  const s = sections[n] || null;
  const gone = !s && skipped.includes(n);
  return { tries: tries[n] || [], passed: gone || (!!s && passed(s, tries, held, continued)), continued: continued.includes(n), skipped: gone };
}
