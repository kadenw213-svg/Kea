// The week at a glance: one headline for the week, and for each class what the week is about ("Study for Exam 3 · Fri",
// "Essay 2 due Thu"), its readings and due work, and what it builds toward (the next test and what it covers). Worked out
// from the class's own items, so it is always current and costs nothing. Shared by the calendar's week and month views.
// Self-contained (type imports only) so the tests can load it directly.
import type { ScholarItem } from '../../../src/core/packs/api/app';

/** The item fields the plan reads. */
export type PlanItem = Pick<ScholarItem, 'id' | 'courseId' | 'courseCode' | 'type' | 'title' | 'date' | 'dateEnd' | 'done' | 'optional'> &
  Partial<Pick<ScholarItem, 'covered' | 'readings'>>;

const TESTS = ['final_exam', 'exam', 'midterm', 'lab_practical', 'quiz'];
const BIG = new Set(['paper', 'project', 'presentation', 'draft']);
const DUE = new Set(['exam', 'final_exam', 'midterm', 'lab_practical', 'quiz', 'assignment', 'discussion', 'project', 'presentation', 'paper', 'draft', 'peer_review', 'pre_lab_quiz', 'lab_handout']);
const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const at = (s: string) => new Date(`${s}T12:00`);
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const plus = (s: string, n: number) => {
  const d = at(s);
  d.setDate(d.getDate() + n);
  return iso(d);
};
const days = (a: string, b: string) => Math.round((at(b).getTime() - at(a).getTime()) / 864e5);
export const dayOf = (s: string) => DAY[at(s).getDay()];
export const dateOf = (s: string) => `${MON[at(s).getMonth()]} ${at(s).getDate()}`;
const rank = (t: string) => (TESTS.includes(t) ? TESTS.indexOf(t) : 99);
const isBreak = (t: string) => t === 'break' || t === 'no_class';
/** "Exam 3: Cells and Energy" or "Exam 3 (Ch 9–11)" → "Exam 3"; long titles are cut to fit a line. */
export const shortTitle = (t: string) => {
  const s = String(t || '').replace(/(?::\s|\s\().*$/, '').trim() || String(t || '').trim();
  return s.length > 34 ? `${s.slice(0, 33).trimEnd()}…` : s;
};
/** "Chapter 9" → "Ch 9"; a list of chapters "Ch 9–11" when they run on. */
export function chapters(list: string[]): string {
  const ch = [...new Set(list.map((c) => String(c).replace(/^Chapter\s+/i, 'Ch ').trim()).filter(Boolean))];
  const nums = ch.map((c) => c.match(/^Ch (\d+)$/)?.[1]).map(Number);
  if (ch.length >= 3 && nums.every((n) => n > 0) && nums.every((n, i) => !i || n === nums[i - 1] + 1)) return `Ch ${nums[0]}–${nums[nums.length - 1]}`;
  return ch.join(', ');
}

export interface ClassWeek {
  courseId: string;
  code: string;
  /** What the week is about, in a few words. */
  goal: string;
  /** test: a test this week; big: a paper or project due; soon: a test early next week to start on; work; reading; light; break. */
  kind: 'test' | 'big' | 'soon' | 'work' | 'reading' | 'light' | 'break';
  /** This week's chapters ("Ch 9, Ch 10"), and the chapter names as listed. */
  readings: { chapter: string; title: string }[];
  tests: PlanItem[];
  big: PlanItem[];
  /** Everything due this week, in date order (tests and big work included). */
  due: PlanItem[];
  done: number;
  /** The next test after this week (up to five weeks out) and how this week leads into it. */
  next: { item: PlanItem; inDays: number; covers: string; onIt: boolean } | null;
  /** The next paper or project after this week (up to five weeks out). */
  nextBig: PlanItem | null;
}

export interface WeekPlan {
  from: string;
  to: string;
  /** "Big week: BIO Exam 3 Fri, ENG Essay 2 Thu", "Steady week: 7 things due", "Light week", "Break". */
  headline: string;
  level: 'big' | 'steady' | 'light' | 'break';
  classes: ClassWeek[];
}

/**
 * The plan for the week `from`..`to` (inclusive dates). `items` must cover that week and, for "what's next", up to five
 * weeks after it; `courses` gives the order and the classes to show (a class with nothing this week still gets a line).
 */
export function weekPlan(items: PlanItem[], courses: { id: string; code: string }[], from: string, to: string): WeekPlan {
  const inWeek = (i: PlanItem) => i.date >= from && i.date <= to;
  const until = plus(to, 35);
  const classes = courses.map((c): ClassWeek => {
    const mine = items.filter((i) => i.courseId === c.id);
    const due = mine.filter((i) => inWeek(i) && DUE.has(i.type) && !i.optional).sort((a, b) => a.date.localeCompare(b.date) || rank(a.type) - rank(b.type));
    const tests = due.filter((i) => TESTS.includes(i.type)).sort((a, b) => rank(a.type) - rank(b.type) || a.date.localeCompare(b.date));
    const big = due.filter((i) => BIG.has(i.type));
    const readings = mine
      .filter((i) => i.type === 'weekly_reading' && i.date <= to && (i.dateEnd || plus(i.date, 6)) >= from)
      .flatMap((w) => (w.readings || []).map((r) => ({ chapter: r.chapter, title: r.title || '' })));
    const later = mine.filter((i) => i.date > to && i.date <= until && !i.optional).sort((a, b) => a.date.localeCompare(b.date));
    const nt = later.find((i) => TESTS.includes(i.type) && i.type !== 'quiz') || later.find((i) => i.type === 'quiz') || null;
    const covers = nt ? chapters(nt.covered || []) : '';
    const mineCh = new Set(readings.map((r) => r.chapter.replace(/^Chapter\s+/i, 'Ch ')));
    const next = nt ? { item: nt, inDays: days(to, nt.date), covers, onIt: (nt.covered || []).some((x) => mineCh.has(String(x).replace(/^Chapter\s+/i, 'Ch '))) } : null;
    const nextBig = later.find((i) => BIG.has(i.type)) || null;
    // A week the class is off for every school day it would meet (a break covering the whole week).
    const off = mine.some((i) => isBreak(i.type) && i.date <= plus(from, 1) && (i.dateEnd || i.date) >= plus(to, -1));
    const base = { courseId: c.id, code: c.code, readings, tests, big, due, done: due.filter((i) => !!i.done).length, next, nextBig };
    if (off && !due.length) return { ...base, goal: 'Break', kind: 'break' };
    if (tests.length) {
      const t = tests[0];
      const more = tests.length > 1 ? ` (+${tests.length - 1} more)` : '';
      // (A made-by-you class's pace target isn't a test to study for: "Chapter 3 test target · Fri".)
      const target = /\(target\)\s*$/i.test(t.title);
      return { ...base, goal: target ? `${shortTitle(t.title)} target · ${dayOf(t.date)}${more}` : `Study for ${shortTitle(t.title)} · ${dayOf(t.date)}${more}`, kind: 'test' };
    }
    if (big.length) return { ...base, goal: `${shortTitle(big[0].title)} due ${dayOf(big[0].date)}${big.length > 1 ? ` (+${big.length - 1} more)` : ''}`, kind: 'big' };
    if (next && next.inDays <= 7) return { ...base, goal: `Start on ${shortTitle(next.item.title)} · ${dayOf(next.item.date)} next week`, kind: 'soon' };
    if (due.length) {
      const open = due.filter((i) => !i.done);
      const first = open[0] || due[0];
      return { ...base, goal: due.length === 1 ? `${shortTitle(first.title)} · ${dayOf(first.date)}` : `${due.length} due · next ${shortTitle(first.title)} ${dayOf(first.date)}`, kind: 'work' };
    }
    if (readings.length) return { ...base, goal: `Reading ${chapters(readings.map((r) => r.chapter))}`, kind: 'reading' };
    return { ...base, goal: 'Nothing due', kind: 'light' };
  });
  const active = classes.filter((c) => c.kind !== 'break');
  // (Quizzes don't make a week big; exams, practicals, papers and projects do.)
  const majors = active.flatMap((c) => [...c.tests.filter((t) => t.type !== 'quiz').slice(0, 1), ...c.big.slice(0, 1)].map((i) => `${c.code} ${shortTitle(i.title)} ${dayOf(i.date)}`));
  const count = active.reduce((n, c) => n + c.due.length, 0);
  const soon = active.filter((c) => c.kind === 'soon' || (c.next && c.next.inDays <= 7 && c.next.item.type !== 'quiz'));
  const ahead = soon.length ? ` · next week: ${soon.map((c) => `${c.code} ${shortTitle(c.next!.item.title)}`).slice(0, 2).join(', ')}` : '';
  if (classes.length && !active.length) return { from, to, headline: 'Break', level: 'break', classes };
  if (majors.length) {
    const shown = majors.slice(0, 3).join(', ') + (majors.length > 3 ? ` +${majors.length - 3}` : '');
    return { from, to, headline: `Big week: ${shown}`, level: 'big', classes };
  }
  if (count >= 5) return { from, to, headline: `Steady week: ${count} things due${ahead}`, level: 'steady', classes };
  return { from, to, headline: `${count ? `Light week: ${count} thing${count === 1 ? '' : 's'} due` : 'Light week: nothing due'}${ahead}`, level: 'light', classes };
}
