// Home's "Up next" (2026-12-03 redesign): what to do next, decided in one place. Plain TypeScript with no React or
// window, so the rules are tested on their own (test/home/upNext.test.mjs). The screen is src/components/home/UpNext.tsx.
//
// The rules (each is a test):
//  1. At most ONE big action: study for the nearest quiz or test (within `studyDays`), else finish the work due
//     soonest, else review missing work, else nothing.
//  2. "Due" lists only work to hand in (never lectures, labs or other class sessions), soonest first, at most `max`.
//  3. One "Next class" line: the next class session that hasn't ended yet.
//  5. "Next exam": the nearest exam, midterm, final or lab practical within `examDays` (21 by default), even past the
//     week's look-ahead, so a midterm nine days out is suggested next to this week's quiz (2026-12-13 review).
//  4. The missing count is the calendar's: every item since the start of the term that `isMissing` says is missing
//     (not just the last few weeks).
import type { ScholarItem } from '../../lib/api';

/** Class sessions: shown as one "Next class" line, never in Due. */
export const MEETING = new Set(['lecture', 'lab', 'recitation', 'seminar', 'class_session']);
/** Quizzes and tests: what "Study for…" is offered for. */
export const TEST_KINDS = new Set(['exam', 'final_exam', 'midterm', 'lab_practical', 'quiz']);
/** The big tests: offered as "Next exam" beside the week's quiz, from further ahead. */
export const EXAM_KINDS = new Set(['exam', 'final_exam', 'midterm', 'lab_practical']);
/** Work to hand in (itemRules.COUNTS_AS_DUE: to-dos without reminders and readings). */
export const DUE_KINDS = new Set(['exam', 'final_exam', 'midterm', 'lab_practical', 'quiz', 'assignment', 'discussion', 'project', 'presentation', 'paper', 'draft', 'peer_review', 'pre_lab_quiz', 'lab_handout']);

const pad = (n: number) => String(n).padStart(2, '0');
export const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const hm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

/**
 * How far back missing work is looked for: the start of the term (the earliest class start), so work still missing
 * from five weeks ago never drops off. Half a year when no class says when it started. The same rule as the calendar
 * (ScholarScreen.tsx `missingSince`), so Home and the calendar always show the same count.
 */
export function missingSince(courses: { start: string | null }[], day = isoDay(new Date())) {
  const starts = courses.map((c) => c.start).filter((s): s is string => !!s && s <= day).sort();
  const floor = isoDay(addDays(parse(day), -366));
  return starts[0] && starts[0] > floor ? starts[0] : isoDay(addDays(parse(day), -183));
}

/** How many items are missing: one count for Home and the calendar. */
export function countMissing(items: ScholarItem[], isMissing: (it: ScholarItem) => boolean) {
  let n = 0;
  for (const it of items) if (isMissing(it)) n++;
  return n;
}

/** "Today", "Tomorrow", "Mon" (within a week), or "Dec 18". */
export function dayLabel(date: string, now = new Date()) {
  const days = Math.round((parse(date).getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 86400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days === -1) return 'Yesterday';
  if (days > 1 && days < 7) return parse(date).toLocaleDateString(undefined, { weekday: 'short' });
  return parse(date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export interface UpNextPlan {
  /** The one big action, or null when there's nothing to do. */
  action: { kind: 'study' | 'finish' | 'missing'; item: ScholarItem | null } | null;
  /** Work to hand in, soonest first (without the action's own item). */
  due: ScholarItem[];
  /** More due work than is listed (for "N more this week"). */
  moreDue: number;
  nextClass: ScholarItem | null;
  missing: number;
  /** The next big test (exam, midterm, final, lab practical) within `examDays`, when it isn't the action already. */
  exam: ScholarItem | null;
  /** Whole days from today to the exam (0 today). */
  examIn: number | null;
}

const when = (it: ScholarItem) => it.date + ' ' + (it.due || it.start || '23:59');

/**
 * Plan Home's Up next from the student's items (from the start of the term to `days` ahead).
 * `isMissing` and `isDone` come from scholar/kinds.tsx (passed in so this file stays free of React).
 */
export function planUpNext(
  items: ScholarItem[],
  opts: { now?: Date; days?: number; studyDays?: number; examDays?: number; max?: number; study?: boolean; isMissing: (it: ScholarItem) => boolean; isDone?: (it: ScholarItem) => boolean }
): UpNextPlan {
  const now = opts.now || new Date();
  const today = isoDay(now);
  const nowHm = hm(now);
  const days = opts.days ?? 7;
  const last = isoDay(addDays(now, Math.max(0, days - 1)));
  const studyLast = isoDay(addDays(now, Math.max(0, (opts.studyDays ?? 7) - 1)));
  const max = opts.max ?? 5;
  const done = opts.isDone || ((it: ScholarItem) => !!it.done);
  const live = items.filter((i) => !done(i) && !i.withdrawn);

  const missing = countMissing(items, opts.isMissing);
  // Due: to hand in, today or later (not already past due today), within the look-ahead.
  const due = live
    .filter((i) => DUE_KINDS.has(i.type) && !i.optional && i.date >= today && i.date <= last && !opts.isMissing(i))
    .sort((a, b) => when(a).localeCompare(when(b)));
  const nextClass =
    live
      .filter((i) => MEETING.has(i.type) && i.date >= today && i.date <= last && !(i.date === today && (i.end || i.start || '23:59') < nowHm))
      .sort((a, b) => when(a).localeCompare(when(b)))[0] || null;

  let action: UpNextPlan['action'] = null;
  const test = opts.study === false ? null : due.find((i) => TEST_KINDS.has(i.type) && i.date <= studyLast);
  if (test) action = { kind: 'study', item: test };
  else if (due.length) action = { kind: 'finish', item: due[0] };
  else if (missing > 0) action = { kind: 'missing', item: null };

  const rest = action?.item ? due.filter((i) => i.id !== action!.item!.id) : due;
  const examLast = isoDay(addDays(now, Math.max(0, (opts.examDays ?? 21) - 1)));
  const exam =
    opts.study === false
      ? null
      : live
          .filter((i) => EXAM_KINDS.has(i.type) && !i.optional && i.date >= today && i.date <= examLast && !opts.isMissing(i) && i.id !== action?.item?.id)
          .sort((a, b) => when(a).localeCompare(when(b)))[0] || null;
  const examIn = exam ? Math.round((parse(exam.date).getTime() - parse(today).getTime()) / 86400_000) : null;
  return { action, due: rest.slice(0, max), moreDue: Math.max(0, rest.length - max), nextClass, missing, exam, examIn };
}
