// "Your note", "Check my note" and "Review your notes" (Kea 0.175): the shapes the screens share with
// electron/scholar/notes.cjs, and the rules that need no screen, so they can be tested alone
// (test/scholar/phaseG.test.mjs):
//   - writing a note: the lesson stays hidden; "Peek" shows it and the note is saved "with a peek";
//   - reviewing notes is cover and recall: the idea's name, then "Show my note", then "Got it" or "Not quite";
//   - "Review your notes" is offered on a test's card and its chapters when the test is at most 14 days away.
export interface InkStroke {
  tool: 'pen' | 'eraser';
  width: number;
  points: [number, number][];
}
export interface NoteDrawing {
  file: string;
  /** The PNG as a data URL ('' when the file isn't on this computer yet). */
  src: string;
  size: [number, number] | null;
  strokes: InkStroke[];
  missing?: boolean;
}
export interface NoteCheck {
  day: string;
  right: string[];
  missing: string[];
  wrong: string[];
}
export interface StudyNote {
  text: string;
  day: string;
  peek: boolean;
  drawing: NoteDrawing | null;
  check: NoteCheck | null;
}
/** Which idea a note is on. */
export interface NoteTarget {
  code: string;
  chapter: string;
  conceptId: string;
}
export interface NoteInfo {
  ok: boolean;
  error?: string;
  concept?: { id: string; name: string; chapter: string; code: string };
  heading?: string;
  notebook?: string;
  note?: StudyNote | null;
  /** The "Your note" step shows by itself at the end of the lesson. */
  offer?: boolean;
  canSave?: boolean;
}
export interface NoteListItem extends NoteTarget {
  label: string;
  name: string;
  heading: string;
  day: string;
}

// ---------- Writing a note ----------
/** What the note step holds while a note is written. */
export interface NoteDraft {
  mode: 'type' | 'draw';
  text: string;
  /** The lesson is showing under the note right now. */
  peeking: boolean;
  /** The lesson was shown at some point while this note was written: it is saved "with a peek". */
  peeked: boolean;
}
export const newDraft = (note?: StudyNote | null): NoteDraft => ({ mode: note?.drawing && !note.text ? 'draw' : 'type', text: note?.text || '', peeking: false, peeked: false });
/** "Peek" pressed (or pressed again to hide the lesson): once peeked, the note stays marked. */
export const peek = (d: NoteDraft): NoteDraft => ({ ...d, peeking: !d.peeking, peeked: true });
/** Whether there is anything to save. */
export const canSave = (d: NoteDraft, strokes: number, kept: boolean) => !!d.text.trim() || strokes > 0 || kept;

// ---------- Review your notes: cover and recall ----------
export const REVIEW_DAYS = 14;
/** Whether a test on `date` (YYYY-MM-DD) is close enough to offer "Review your notes" (today up to 14 days away). */
export function testSoon(date: string, today: string, days = REVIEW_DAYS): boolean {
  if (!/^\d{4}-\d{2}-\d{2}/.test(date) || !/^\d{4}-\d{2}-\d{2}/.test(today)) return false;
  const gap = Math.round((Date.parse(`${date.slice(0, 10)}T00:00:00Z`) - Date.parse(`${today.slice(0, 10)}T00:00:00Z`)) / 864e5);
  return gap >= 0 && gap <= days;
}
/** The chapters of tests at most 14 days away. */
export const chaptersSoon = (tests: { date: string; chapters: string[] }[], today: string): string[] => [...new Set(tests.filter((t) => testSoon(t.date, today)).flatMap((t) => t.chapters))];

/**
 * Where a review stands: which note (`at`), whether it is still covered, and how each one went.
 * 'covered': only the idea's name shows and the student recalls. 'shown': their note shows, with Got it / Not quite.
 * 'done': every note has been rated.
 */
export interface ReviewState {
  at: number;
  phase: 'covered' | 'shown' | 'done';
  results: (boolean | null)[];
}
export const startReview = (count: number): ReviewState => ({ at: 0, phase: count > 0 ? 'covered' : 'done', results: Array.from({ length: count }, () => null) });
/** "Show my note": only from covered. */
export const showNote = (s: ReviewState): ReviewState => (s.phase === 'covered' ? { ...s, phase: 'shown' } : s);
/** "Got it" (true) or "Not quite" (false): only once the note is shown; the next note opens covered. */
export function rate(s: ReviewState, got: boolean): ReviewState {
  if (s.phase !== 'shown') return s;
  const results = s.results.map((r, i) => (i === s.at ? got : r));
  const next = s.at + 1;
  return next >= results.length ? { at: s.at, phase: 'done', results } : { at: next, phase: 'covered', results };
}
/** "3 of 4 got" at the end. */
export const reviewTally = (s: ReviewState) => ({ got: s.results.filter((r) => r === true).length, notQuite: s.results.filter((r) => r === false).length, total: s.results.length });
