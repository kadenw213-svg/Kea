// A real class is studied by week (owner, 2026-12-15): "Week 3 · Jan 20–26", with the chapters taught that week under
// it. The rules for the Study page (StudyHub.tsx), with no React, so packs/school/test/scholar/weeks.test.mjs checks them directly.
//
//   - The weeks come from the class calendar (each week's reading names its chapters).
//   - This week is first and open (between weeks, or before the class starts: the next week is the open one).
//   - Then the weeks ahead, soonest first; then the weeks already over, latest first (folded as "Earlier weeks").
//   - A chapter taught over two weeks is listed under its first week only, with "also Week 4" beside it.
//   - A chapter no week names goes in a last group, "Other chapters".
//   - A class with no week that names any of the page's chapters has no groups at all (null): the plain chapter list.
//
// Classes the student made are self-paced and have no weeks, so they stay by chapter.

export interface WeekIn {
  id: string;
  title?: string | null;
  /** Its first day, "2027-01-20". */
  date: string;
  /** Its last day (not given: six days after the first). */
  dateEnd?: string | null;
  /** The chapters taught that week, as the calendar names them. */
  chapters: string[];
}
export interface WeekTest {
  id: string;
  title: string;
  date: string;
}
export interface StudyWeek {
  id: string;
  /**
   * Its number in the class: the teacher's own ("Week 3" in its title). A week the teacher gave no number ("Spring
   * Break") has 0 and goes by its name; it never shifts the numbers of the weeks after it. Only a calendar where no
   * week has a number is counted by place.
   */
  n: number;
  /** What to call it: "Week 3", or the teacher's own name for a week with no number ("Spring Break"; "" when it has none). */
  name: string;
  date: string;
  end: string;
  /** "Week 3 · Jan 20–26"; a week with no number of its own: "Spring Break · Mar 22–28" */
  label: string;
  when: 'now' | 'ahead' | 'past';
  /** The chapters listed under it: the ones first taught this week, in the page's order. */
  chapters: string[];
  /** Chapters carried on from an earlier week (listed under that week), each with that week's number. */
  continued: { chapter: string; n: number }[];
  /** What ticking the week ticks: its own chapters, or the carried-on ones when it has none of its own. */
  study: string[];
  tests: WeekTest[];
}
export interface WeekGroups {
  /** This week, then the weeks ahead. */
  current: StudyWeek[];
  /** The weeks already over, latest first. */
  past: StudyWeek[];
  /** Chapters no week names, in the page's order. */
  other: string[];
  /** The week that starts open (null: the class is over). */
  open: string | null;
  /** The later weeks a chapter is also taught in, by chapter: [4] reads "also Week 4". */
  also: Record<string, number[]>;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const parts = (iso: string) => iso.slice(0, 10).split('-').map(Number);
/** A day six days on, and so on, without the time zone moving it. */
export function addDays(iso: string, n: number) {
  const [y, m, d] = parts(iso);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
/** "Jan 20–26", or "Jan 27–Feb 2" over a month's end. */
export function weekDates(from: string, to: string) {
  const [, m1, d1] = parts(from);
  const [, m2, d2] = parts(to);
  if (!m1 || !d1) return '';
  if (!m2 || !d2 || to <= from) return `${MONTHS[m1 - 1]} ${d1}`;
  return m1 === m2 ? `${MONTHS[m1 - 1]} ${d1}–${d2}` : `${MONTHS[m1 - 1]} ${d1}–${MONTHS[m2 - 1]} ${d2}`;
}
/** "Test 2 on Thu" */
export function testWords(t: WeekTest) {
  const [y, m, d] = parts(t.date);
  return `${t.title} on ${DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}`;
}
/** "also Week 4", "also Weeks 4 and 5" */
export function alsoWords(all: number[]) {
  // (A week with no number of its own, 0, has no "Week N" to name.)
  const ns = all.filter((n) => n > 0);
  if (!ns.length) return '';
  return ns.length === 1 ? `also Week ${ns[0]}` : `also Weeks ${ns.slice(0, -1).join(', ')} and ${ns[ns.length - 1]}`;
}

/** A chapter label reduced to what identifies it ("Chapter 3", "Ch 3" and "3" are one chapter), as studyReady does. */
const idOf = (label: string) => {
  const s = String(label || '').trim().toLowerCase();
  const m = /^(?:chapter|chap\.?|ch\.?)\s*([0-9]+[a-z]?)\b/.exec(s) || /^([0-9]+[a-z]?)$/.exec(s);
  return m ? `ch${m[1]}` : s;
};

/**
 * The page's chapters grouped under the class's weeks, or null when the calendar has no week naming any of them.
 * `chapters`: the page's chapters in curriculum order. `tests`: the class's tests (any dates). `today`: "2027-01-22".
 */
export function groupWeeks(weeksIn: WeekIn[], chapters: string[], tests: WeekTest[], today: string): WeekGroups | null {
  // ("Chapter 33" and a stray "33" in the class's list are one chapter: the fuller label stands for both.)
  const page = new Map<string, string>();
  for (const ch of chapters) {
    const id = idOf(ch);
    const had = page.get(id);
    if (had === undefined || (!/[a-z]{2}/i.test(had) && /[a-z]{2}/i.test(ch))) page.set(id, ch);
  }
  const day = (s: string) => String(s || '').slice(0, 10);
  const sorted = weeksIn.filter((w) => /^\d{4}-\d{2}-\d{2}/.test(w.date || '')).sort((a, b) => a.date.localeCompare(b.date));
  if (!sorted.length) return null;
  // (The teacher's own numbers whenever any week has one and no two weeks share one: a row without a number, a break
  // or a review week, keeps its name and counts for nothing. Counted by place only when no week is numbered.)
  const titled = sorted.map((w) => Number((/\bweek\s*(\d{1,2})\b/i.exec(w.title || '') || [])[1] || 0));
  const numbered = titled.filter((n) => n > 0);
  const own = numbered.length > 0 && new Set(numbered).size === numbered.length;
  const first = new Map<string, number>();
  const also: Record<string, number[]> = {};
  const all: StudyWeek[] = sorted.map((w, i) => {
    const n = own ? titled[i] : i + 1;
    const date = day(w.date);
    const end = w.dateEnd && day(w.dateEnd) >= date ? day(w.dateEnd) : addDays(w.date, 6);
    const name = String(w.title || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    const mine: string[] = [];
    const continued: { chapter: string; n: number }[] = [];
    for (const raw of w.chapters || []) {
      const ch = page.get(idOf(raw));
      if (!ch || mine.includes(ch) || continued.some((c) => c.chapter === ch)) continue;
      if (first.has(ch)) {
        continued.push({ chapter: ch, n: first.get(ch)! });
        also[ch] = [...(also[ch] || []), n];
      } else {
        first.set(ch, n);
        mine.push(ch);
      }
    }
    const order = (l: string[]) => chapters.filter((ch) => l.includes(ch));
    const list = order(mine);
    return {
      id: w.id,
      n,
      name: n > 0 ? `Week ${n}` : name,
      date,
      end,
      label: n > 0 ? `Week ${n} · ${weekDates(date, end)}` : name ? `${name} · ${weekDates(date, end)}` : weekDates(date, end),
      when: end < day(today) ? 'past' : date <= day(today) ? 'now' : 'ahead',
      chapters: list,
      continued,
      // (What the week's tick and bar cover: its new chapters and the ones carried on into it.)
      study: order([...list, ...continued.map((c) => c.chapter)]),
      // (By the day: a test due "2027-03-28T23:59" is on the 28th, the week's last day included.)
      tests: tests.filter((t) => day(t.date) >= date && day(t.date) <= end).sort((a, b) => a.date.localeCompare(b.date))
    };
  });
  if (!first.size) return null;
  // (A week with nothing new and no test is left out, unless it is this week.)
  const shown = all.filter((w) => w.chapters.length || w.tests.length || w.when === 'now');
  const current = shown.filter((w) => w.when !== 'past');
  return {
    current,
    past: shown.filter((w) => w.when === 'past').reverse(),
    // (Not a second label of a chapter that is under a week: "33" beside "Chapter 33".)
    other: chapters.filter((ch) => !first.has(ch) && page.get(idOf(ch)) === ch),
    open: current[0]?.id || null,
    also
  };
}

/** A tick box's state over the keys it stands for. */
export function tickState(keys: string[], ticked: Set<string>): 'none' | 'some' | 'all' {
  const on = keys.filter((k) => ticked.has(k)).length;
  return !on ? 'none' : on === keys.length ? 'all' : 'some';
}
/**
 * Ticking a week: every key of its chapters goes on (or, when all are on already, off). The other ticks stay.
 * `keysOf`: a chapter's tick keys (one per topic, or the chapter itself when it has no questions yet).
 */
export function tickWeek(week: Pick<StudyWeek, 'study'>, ticked: Set<string>, keysOf: (chapter: string) => string[]): Set<string> {
  const keys = week.study.flatMap(keysOf);
  const next = new Set(ticked);
  const on = tickState(keys, ticked) !== 'all';
  for (const k of keys) on ? next.add(k) : next.delete(k);
  return next;
}
