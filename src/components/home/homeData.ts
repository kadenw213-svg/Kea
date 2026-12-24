// Home's data (2026-12-03 redesign): School's items for Up next, and where a row leads.
import { useEffect, useState } from 'react';
import { api, ScholarCourse, ScholarItem } from '../../lib/api';
import { openScholar, useScholar } from '../../../packs/school/ui/scholarStore';
import { isDone, isMissing } from '../../../packs/school/ui/kinds';
import { openStudyForItem } from '../../../packs/school/ui/openStudyFor';
import { isoDay, missingSince } from './upNextRules';
import { goPlace } from '../../core/shell/nav';

const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

export interface SchoolHome {
  courses: ScholarCourse[];
  /** From the start of the term to the look-ahead's end. */
  items: ScholarItem[];
}

/** School's classes and items for Home. null while loading (Home shows fixed-height placeholders, never "Nothing due"). */
export function useSchoolHome(on: boolean, days: number) {
  const version = useScholar((s) => s.version);
  const [data, setData] = useState<SchoolHome | null>(null);
  useEffect(() => {
    if (!on) return setData(null);
    let live = true;
    (async () => {
      const courses = await api.scholar.courses().catch(() => [] as ScholarCourse[]);
      if (!courses.length) return live && setData({ courses, items: [] });
      const now = new Date();
      // One read, from the start of the term (for the missing count, the same as the calendar's) to the look-ahead.
      // (At least three weeks ahead: Up next's "next exam" line and Continue studying look past the week. upNextRules.ts.)
      const items = await api.scholar.items({ from: missingSince(courses, isoDay(now)), to: isoDay(addDays(now, Math.max(0, Math.max(days, 21) - 1))) }).catch(() => [] as ScholarItem[]);
      if (live) setData({ courses, items });
    })();
    return () => {
      live = false;
    };
  }, [on, days, version]);
  return data;
}

/**
 * Open one item: the calendar, with the item's own panel open. The calendar reads `focusItem` from School's store
 * (wired in ScholarScreen.tsx); until then it opens on the calendar's current week, where the item is.
 */
export function openItem(it: ScholarItem) {
  goPlace('calendar');
  useScholar.setState({ focusItem: it });
}

/** Study for a quiz or test: its own Study page, its chapters ticked, with how ready you are (openStudyFor.ts). */
export function studyFor(it: ScholarItem) {
  openScholar({ name: 'class', courseId: it.courseId });
  // (A made-by-you class goes to its mastery path instead.)
  void openStudyForItem(it);
}

export { isDone, isMissing };
