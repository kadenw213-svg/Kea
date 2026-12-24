// The class page's lists (2026-12-13 usability review: Study sat ~3,270 px down a class page, below the feedback and
// 34 missing rows). Long lists fold after a few rows ("Show all 34"), and a class with no weeks built shows what's
// coming up in it instead of an empty panel. Plain TypeScript: packs/school/test/scholar/classPage.test.mjs runs it directly.
import type { ScholarItem } from '../../../src/core/packs/api/app';

/** Rows shown before a list folds. */
export const FOLD_AT = 5;

/** The rows to show, and how many more are folded away (0 when open or short enough). */
export function foldList<T>(list: T[], open: boolean, at = FOLD_AT): { shown: T[]; hidden: number } {
  // (One more row than the limit isn't worth a "Show all": it would take the same room.)
  if (open || list.length <= at + 1) return { shown: list, hidden: 0 };
  return { shown: list.slice(0, at), hidden: list.length - at };
}

/**
 * What's coming up in a class, for a class with no weeks built yet: work to hand in and tests from today on, not done,
 * soonest first (class sessions and week overviews left out), at most `max`.
 */
export function comingUp(items: ScholarItem[], today: string, isTodo: (it: ScholarItem) => boolean, max = 8): ScholarItem[] {
  const when = (it: ScholarItem) => `${it.date} ${it.due || it.start || '23:59'}`;
  return items
    .filter((i) => i.date >= today && !i.done && !i.withdrawn && i.type !== 'weekly_reading' && isTodo(i))
    .sort((a, b) => when(a).localeCompare(when(b)))
    .slice(0, max);
}

/** The words on a class's count badge in the class list: "2 due" (it had only the number). */
export const dueBadge = (n: number) => `${n} due`;

/** The book's own chapter number in a reading label: "… go to Ch 26: …" or "… - Ch 22: …". */
export function bookChapter(label?: string | null): string | null {
  if (!label) return null;
  const m = /go to Ch(?:apter)?\.?\s*(\d+)/i.exec(label) || /(?:^|[-–:]\s*)Ch(?:apter)?\.?\s*(\d+)\s*:/i.exec(label);
  return m ? m[1] : null;
}
