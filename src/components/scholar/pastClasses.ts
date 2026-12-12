// Classes that have ended leave the School list (Kea 0.163, owner 2026-12-12): only current classes show. A finished
// class keeps everything (work, grades, files) and opens from "Past classes" at the bottom of the list, where the
// student can also delete it for good. Settings → School: scholar.hidePastClasses, scholar.pastClassDays (Advanced).

/** The day after which a class counts as past: its end date plus `graceDays`. null: it has no end date (never past). */
export function pastAfter(end: string | null | undefined, graceDays = 0): string | null {
  const d = String(end || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
  const t = new Date(`${d}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() + Math.max(0, Math.floor(graceDays) || 0));
  return t.toISOString().slice(0, 10);
}

/** Whether a class has ended (by more than `graceDays`) as of `today` (YYYY-MM-DD). */
export function isPastClass(c: { end?: string | null }, today: string, graceDays = 0): boolean {
  const last = pastAfter(c.end, graceDays);
  return !!last && last < today;
}

type Listed = { end?: string | null; withdrawn?: unknown; archived?: unknown };
/**
 * Whether a class goes under Past classes: one the student moved there (archived, always), one they dropped, or one
 * that has ended (those two only while hiding is on: `graceDays` not null). Kea 0.166: dropped classes no longer stay
 * stuck in the list.
 */
export function isPastListed(c: Listed, today: string, graceDays: number | null): boolean {
  if (c.archived) return true;
  if (graceDays == null) return false;
  return !!c.withdrawn || isPastClass(c, today, graceDays);
}

/**
 * The class list split into current and past. `graceDays` null: hiding is off, every class but an archived one is
 * current. A list where every class is past (between terms) still splits: the list then shows only "Past classes".
 */
export function splitPast<T extends Listed>(courses: T[], today: string, graceDays: number | null): { current: T[]; past: T[] } {
  const current: T[] = [];
  const past: T[] = [];
  for (const c of courses) (isPastListed(c, today, graceDays) ? past : current).push(c);
  return { current, past };
}
