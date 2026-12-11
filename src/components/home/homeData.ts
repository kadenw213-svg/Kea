// Home's data (2026-12-03 redesign): School's items for Up next, Work's to-do and next shift, and where a row leads.
import { useEffect, useState } from 'react';
import { api, ScholarCourse, ScholarItem, WorkEvent } from '../../lib/api';
import { openScholar, useScholar } from '../scholar/scholarStore';
import { isDone, isMissing } from '../scholar/kinds';
import { studyChapters } from '../scholar/itemRules';
import { openStudyFor } from '../scholar/openStudyFor';
import { isoDay, missingSince } from './upNextRules';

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
      const items = await api.scholar.items({ from: missingSince(courses, isoDay(now)), to: isoDay(addDays(now, Math.max(0, days - 1))) }).catch(() => [] as ScholarItem[]);
      if (live) setData({ courses, items });
    })();
    return () => {
      live = false;
    };
  }, [on, days, version]);
  return data;
}

export interface TodoItem {
  key: string;
  title: string;
  orgName: string;
  overdue: boolean;
  msLeft: number | null;
}
export interface WorkHome {
  todo: TodoItem[];
  next: WorkEvent | null;
  offline: boolean;
}
/** Work's to-do box and next shift (only asked for when signed in with Work on). */
export function useWorkHome(on: boolean) {
  const [data, setData] = useState<WorkHome | null>(null);
  useEffect(() => {
    if (!on) return setData(null);
    let live = true;
    (async () => {
      const now = new Date();
      const [todo, ev] = await Promise.all([api.hubOrg.call<{ items: TodoItem[] }>('GET', '/v1/todo').catch(() => null), api.hubOrg.events(now.toISOString(), addDays(now, 21).toISOString()).catch(() => null)]);
      if (!live) return;
      const events = ev && ev.ok ? ev.value.events : [];
      setData({
        todo: todo && todo.ok ? todo.value.items : [],
        next: events.filter((e) => e.kind === 'shift' && e.end > now.toISOString()).sort((a, b) => (a.start < b.start ? -1 : 1))[0] || null,
        offline: !(todo && todo.ok) && todo?.ok === false && todo.status === 0
      });
    })();
    return () => {
      live = false;
    };
  }, [on]);
  return data;
}

/**
 * Open one item: the calendar, with the item's own panel open. The calendar reads `focusItem` from School's store
 * (wired in ScholarScreen.tsx); until then it opens on the calendar's current week, where the item is.
 */
export function openItem(it: ScholarItem) {
  openScholar({ name: 'calendar' });
  useScholar.setState({ focusItem: it });
}

/** Study for a quiz or test: its chapters when it names them, otherwise the whole class. */
export function studyFor(it: ScholarItem) {
  openScholar({ name: 'class', courseId: it.courseId });
  const chapters = studyChapters(it);
  // (A made-by-you class goes to its mastery path instead: openStudyFor.)
  void openStudyFor({ courseId: it.courseId, code: it.courseCode, title: it.title, chapters, itemId: it.id, ...(chapters.length ? {} : { whole: true }) });
}

export { isDone, isMissing };
