// What the Study stream shows about an answer and a session, kept pure (no React, no imports) so it's tested
// (packs/school/test/study/streamView.test.mjs): the chips in the folded question header (your answer, the right one, each option of
// a select-all, each pair of a matching question), the recap when you leave, the card at the end of a round, and whether
// an AI lesson can be written; and which questions must keep their choices in the written order.

/** The parts of a question these need (StudyQuestion, loosely). */
export interface ChipQuestion {
  type: string;
  choices?: string[];
  answer?: unknown;
  pairs?: [string, string][];
  unit?: string | null;
}
/** One option of a select-all after checking: picked and right, picked and wrong, or right and not picked. */
export interface OptionMark {
  letter: string;
  text: string;
  state: 'right' | 'wrong' | 'missed';
}
/** One term of a matching question: what you matched it with, and what it goes with. */
export interface PairRow {
  term: string;
  yours: string | null;
  right: string;
  ok: boolean;
}
export interface AnswerChips {
  /** Your answer as short text ("I don’t know" for that; null when there's nothing to show). */
  yours: string | null;
  /** The right answer as short text (null when it's shown another way: marks or rows). */
  right: string | null;
  /** Select-all: every option that matters, in letter order (options neither picked nor right are left out). */
  marks?: OptionMark[];
  /** Matching: every term, your match and the right one. */
  rows?: PairRow[];
}

export const letter = (pos: number) => String.fromCharCode(65 + pos);

/**
 * Your answer and the right one for the header. `order`: shown position → the question's own choice (or pair) number.
 * `answer` is as given on screen (shown positions). `hide`: the answer isn't shown yet ("I don't know", learning first).
 */
export function answerChips(q: ChipQuestion, order: number[], answer: unknown, dunno: boolean, hide = false): AnswerChips {
  const choices = q.choices || [];
  const pos = (orig: number) => order.indexOf(orig);
  if (q.type === 'multi') {
    const right = new Set(Array.isArray(q.answer) ? (q.answer as number[]) : []);
    const picked = new Set(!dunno && Array.isArray(answer) ? (answer as number[]) : []);
    const marks: OptionMark[] = [];
    if (!hide)
      order.forEach((orig, p) => {
        const isRight = right.has(orig);
        const on = picked.has(p);
        const state = on && isRight ? 'right' : on ? 'wrong' : isRight ? 'missed' : null;
        if (state) marks.push({ letter: letter(p), text: choices[orig] ?? '', state });
      });
    return { yours: dunno ? 'I don’t know' : null, right: null, marks };
  }
  if (q.type === 'match') {
    const pairs = q.pairs || [];
    const picks = Array.isArray(answer) ? (answer as number[]) : [];
    const rows: PairRow[] = pairs.map(([term, rightSide], i) => {
      const p = !dunno && typeof picks[i] === 'number' ? picks[i] : -1;
      const yours = p >= 0 && order[p] != null ? (pairs[order[p]]?.[1] ?? null) : null;
      return { term, yours, right: rightSide, ok: p >= 0 && order[p] === i };
    });
    return { yours: dunno ? 'I don’t know' : null, right: null, rows: hide ? [] : rows };
  }
  const right = hide
    ? null
    : q.type === 'mc'
      ? `${letter(pos(q.answer as number))} ${choices[q.answer as number] ?? ''}`
      : q.type === 'tf'
        ? q.answer
          ? 'True'
          : 'False'
        : q.type === 'num'
          ? `${q.answer}${q.unit ? ` ${q.unit}` : ''}`
          : String(q.answer ?? '');
  if (dunno) return { yours: 'I don’t know', right };
  const yours =
    q.type === 'mc' && typeof answer === 'number'
      ? `${letter(answer)} ${choices[order[answer]] ?? ''}`
      : q.type === 'tf' && typeof answer === 'boolean'
        ? answer
          ? 'True'
          : 'False'
        : typeof answer === 'string'
          ? answer
          : null;
  return { yours, right };
}

/**
 * A start on a question without giving its answer away ("I don't know", before Show the answer), from what's written
 * with the question: what it asks, and the worked solution's step headings only (never their working or result). A
 * heading that holds the answer is left out.
 */
export function hintOf(q: ChipQuestion & { asks?: string; steps?: unknown[] }): { asks: string; plan: string[] } {
  const ans =
    q.type === 'mc' && typeof q.answer === 'number'
      ? [q.choices?.[q.answer] || '']
      : q.type === 'multi' && Array.isArray(q.answer)
        ? (q.answer as number[]).map((i) => q.choices?.[i] || '')
        : q.type === 'match'
          ? (q.pairs || []).map((p) => p[1])
          : q.type === 'tf'
            ? []
            : [String(q.answer ?? '')];
  const gives = (s: string) => ans.some((a) => a.trim().length > 0 && s.toLowerCase().includes(a.trim().toLowerCase()));
  const plan = (q.steps || [])
    .map((s) => (s && typeof s === 'object' && typeof (s as { title?: unknown }).title === 'string' ? String((s as { title: string }).title).trim() : ''))
    .filter((t) => t && !gives(t));
  const asks = q.asks && !gives(q.asks) ? q.asks : '';
  return { asks, plan };
}

/** One answer in this session, in order (r: shown again after a miss; ok null: not marked). */
export interface SessionAnswer {
  k: string;
  ok: boolean | null;
  r?: boolean;
}
export interface Recap {
  /** Answers given (questions shown again after a miss included). */
  answered: number;
  right: number;
  /** Questions missed this session (first time asked), each once, in the order missed: they're in Weak spots now. */
  missed: string[];
  /** The topics those are in, each once. */
  topics: string[];
}
/** The recap card's numbers. `topicOf`: a question's topic name (or ''). */
export function recapOf(answers: SessionAnswer[], topicOf: (k: string) => string = () => ''): Recap {
  const missed: string[] = [];
  let right = 0;
  for (const a of answers) {
    if (a.ok === true) right++;
    if (a.ok === false && !a.r && !missed.includes(a.k)) missed.push(a.k);
  }
  const topics = [...new Set(missed.map(topicOf).filter(Boolean))];
  return { answered: answers.length, right, missed, topics };
}

/**
 * Whether an AI lesson can be written now. `via`: where lessons are written (scholar.teachRoute; null: not known yet).
 * Lessons through the Kea account need it signed in. ready: write it; setup: no AI of their own yet (offer to set
 * one up); signin: offer a calm Sign in instead; none: no AI here; loading: wait (never start a lesson that's going
 * to fail).
 */
export type AiState = 'loading' | 'ready' | 'setup' | 'signin' | 'none';
export function aiStateOf(via: string | null | undefined, signedIn: boolean | null | undefined, setup = false): AiState {
  if (via == null) return 'loading';
  if (setup) return 'setup';
  if (via === 'none') return 'none';
  if (via === 'kea' || via === 'shared') {
    if (signedIn == null) return 'loading';
    return signedIn ? 'ready' : 'signin';
  }
  return 'ready';
}

/** The line under a lesson that says where it was written: none while signed out of the Kea account it runs through. */
export function whereLine(via: string, signedIn: boolean | null | undefined, model: string): string {
  if (via === 'kea') return signedIn ? 'On Kea’s included AI' : '';
  if (via === 'key') return `On your API key · ${model}`;
  if (via === 'shared') return signedIn ? `Through your Kea account · ${model}` : '';
  if (via === 'own') return `On your Claude plan · ${model}`;
  // (Kea 0.186: another AI the person connected runs everything: `model` is its name.)
  if (via === 'ai') return `On ${model}`;
  return '';
}

// ---------- Questions that name their choices by position ----------
// Choices are shuffled on screen, but a writer's explanation, steps or wrong-answer notes sometimes name them by where
// they were written ("the fourth statement", "statements 1 and 2", "the first three", "Both A and B", "All of the
// above"). Shuffled, those point at the wrong option (usability retest, 2026-12-13), so such a question keeps its
// choices in the written order. (kea-practice's SKILL.md now tells writers never to do this; older sets still do.)
const ORD = '(?:first|second|third|fourth|fifth|sixth|last)';
const COUNT = '(?:two|three|four|five)';
const THING = '(?:statements?|options?|choices?|answers?|items?|claims?|ones|one|pairs?)';
// ("A" before a lowercase word is the article: "option A student…", "the answer is A gas".)
const NAME = '(?:[1-9]|A(?!\\s+[a-z])|[B-F]|I{1,3}|IV|V|VI)';
const POSITION_REFS: RegExp[] = [
  // "the fourth statement", "the first three choices", "the last one", "the second and third options"
  new RegExp(`\\bthe\\s+${ORD}(?:\\s+(?:and|or|,)\\s+${ORD})*(?:\\s+${COUNT})?\\s+${THING}\\b`, 'i'),
  // "the first three", "the last two" (on their own: "the first two terms" is about something else)
  new RegExp(`\\bthe\\s+(?:first|last)\\s+${COUNT}(?=\\s*(?:[.,;:)]|$|are\\b|were\\b|is\\b|apply\\b))`, 'i'),
  // "statements 1 and 2", "option C", "choices A, B and D", "statement II" (the letters capital: "option a student")
  new RegExp(`\\b(?:[Ss]tatements?|[Oo]ptions?|[Cc]hoices?|[Ii]tems?|[Cc]laims?|[Aa]nswers?)\\s+(?:is\\s+)?\\(?${NAME}\\)?(?:\\s*(?:,|and|or|&)\\s*\\(?${NAME}\\)?)*(?=[\\s.,;:)!?]|$)`),
  // "All of the above", "none of the previous", "the statements above"
  /\b(?:all|none|both|neither|each|any)\s+of\s+the\s+(?:above|previous|preceding|others)\b/i,
  /\b(?:statements?|options?|choices?|answers?)\s+(?:above|below)\b|\b(?:above|below)\s+(?:statements?|options?|choices?|answers?)\b/i,
  // "Both A and B", "Only B or C", "Neither A nor D", "(A) and (C)"
  /\b(?:[Bb]oth|[Oo]nly|[Nn]either)\s+\(?[A-F]\)?\s*(?:,|and|or|nor|&)\s*\(?[A-F]\)?(?![\w'])/,
  /^\s*\(?[A-F]\)?\s*(?:,|and|&)\s*\(?[A-F]\)?(?:\s*(?:,|and|&)\s*\(?[A-F]\)?)*(?:\s+only)?\s*\.?\s*$/
];
/** All the text written with a question that could name its choices, except the question's own words. */
function writtenAbout(q: { explain?: unknown; asks?: unknown; final?: unknown; wrong?: unknown; steps?: unknown; choices?: unknown; hint?: unknown }): string[] {
  const out: string[] = [];
  const add = (v: unknown) => {
    if (typeof v === 'string') out.push(v);
    else if (Array.isArray(v)) v.forEach(add);
    else if (v && typeof v === 'object') Object.values(v as Record<string, unknown>).forEach(add);
  };
  [q.explain, q.asks, q.final, q.wrong, q.steps, q.choices, q.hint].forEach(add);
  return out;
}
/** Whether a question's explanation, steps, notes or choices name its choices by position (so they mustn't be shuffled). */
export function refersByPosition(q: ChipQuestion & { explain?: unknown; asks?: unknown; final?: unknown; wrong?: unknown; steps?: unknown; hint?: unknown }): boolean {
  if (!Array.isArray(q.choices) || q.choices.length < 2) return false;
  return writtenAbout(q).some((t) => POSITION_REFS.some((re) => re.test(t)));
}

// ---------- The card at the end of a round ----------
/** A list of names, short: "Ch 3", "Ch 3 and Ch 4", "Ch 3, Ch 4 and Ch 5", "Ch 3–7" (a run of chapters), "A, B and 3 more". */
export function nameList(names: string[]): string {
  if (names.length <= 1) return names[0] || '';
  const nums = names.map((n) => /^Ch (\d+)$/.exec(n)?.[1]).map(Number);
  if (names.length > 2 && nums.every((n, i) => n > 0 && (i === 0 || n === nums[i - 1] + 1))) return `Ch ${nums[0]}–${nums[nums.length - 1]}`;
  if (names.length <= 3) return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
}

/**
 * What the end-of-round card says, from this round's answers (in order; r: shown again after a miss). `total`: the
 * questions in the round. How many were right the first time; the misses put right when they came back; and what's
 * still to fix (by topic), which comes first if you keep going.
 */
export function roundText(answers: SessionAnswer[], total: number, topicOf: (k: string) => string = () => ''): { lines: string[]; still: number } {
  const first = new Map<string, boolean | null>();
  const last = new Map<string, boolean | null>();
  for (const a of answers) {
    if (!first.has(a.k) && !a.r) first.set(a.k, a.ok);
    if (a.ok != null || !last.has(a.k)) last.set(a.k, a.ok);
  }
  const right = [...first.values()].filter((ok) => ok === true).length;
  const missed = [...first].filter(([, ok]) => ok === false).map(([k]) => k);
  const fixed = missed.filter((k) => last.get(k) === true);
  const still = missed.filter((k) => last.get(k) !== true);
  const n = total || first.size;
  const lines = [right >= n && n > 0 ? `All ${n} right the first time.` : `${right} of ${n} right the first time.`];
  const qs = (x: number) => `${x} ${x === 1 ? 'question' : 'questions'}`;
  if (fixed.length) lines.push(fixed.length === missed.length ? (fixed.length === 1 ? 'The one you missed, you got right when it came back.' : `The ${fixed.length} you missed, you got right when they came back.`) : `You put ${fixed.length} of the ${missed.length} you missed right when ${fixed.length === 1 ? 'it' : 'they'} came back.`);
  if (still.length) {
    const topics = [...new Set(still.map(topicOf).filter(Boolean))];
    const where = topics.length ? ` (${topics.length > 3 ? `${topics.slice(0, 3).join(', ')} and ${topics.length - 3} more` : topics.join(', ')})` : '';
    lines.push(`To practise again: ${qs(still.length)}${where}. Keep going and ${still.length === 1 ? 'it comes' : 'they come'} first.`);
  } else lines.push(missed.length ? 'Nothing left to practise again this round. Keep going for another round in a new order, or stop here.' : 'Keep going for another round in a new order, or stop here.');
  return { lines, still: still.length };
}

// ---------- A saved lesson after a miss ----------
/** A lesson as saved (Lesson, loosely): what it was asked for. */
export interface SavedLesson {
  focus?: string;
  asked?: { dunno: boolean; answer: unknown; right: boolean | null; hide?: boolean };
}
/** The subject Teach is opened about, loosely. */
export interface LessonAbout {
  answer: unknown;
  right: boolean | null;
  dunno: boolean;
  hide?: boolean;
}
/**
 * The lesson to offer on this answer, with no AI to write a new one: one written for this very answer, else, after any
 * miss, the newest lesson on the question written for a miss or "I don't know" (it teaches the same idea). Returns the
 * subject to open it with (adjusted so `fits` finds that lesson), or null. A lesson that hides the answer is offered
 * only while the answer is hidden; one written after a right answer, never for a miss.
 */
export function savedLessonFor<S extends LessonAbout>(lessons: SavedLesson[], subject: S | null, fits: (l: SavedLesson, s: S) => boolean): S | null {
  if (!subject || !lessons.length) return null;
  if (lessons.some((l) => fits(l, subject))) return subject;
  const miss = subject.right === false || subject.dunno;
  if (!miss || subject.hide) return null;
  const l = [...lessons].reverse().find((x) => !x.focus && !x.asked?.hide && x.asked?.right !== true);
  if (!l) return null;
  const about: S = l.asked ? { ...subject, dunno: l.asked.dunno, answer: l.asked.dunno ? null : (l.asked.answer as S['answer']), right: false } : { ...subject, dunno: true, answer: null, right: false };
  return fits(l, about) ? about : null;
}
