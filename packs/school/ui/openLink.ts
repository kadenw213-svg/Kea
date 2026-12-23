// "Open in Kea" from Google Calendar (Kea 0.194, owner 2026-12-22: "make google the calendar" but keep opening
// assignments in Kea). Each item Kea copies to Google Calendar links to the Kea account server's /open page, which
// hands over to kea://open?i=<item>&d=<day>; Kea then shows that item's own panel on its calendar, as Home's Up next does.
import { api, type ScholarItem } from '../../../src/core/packs/api/app';
import { toast } from '../../../src/core/packs/api/store';
import { openItem } from '../../../src/components/home/homeData';
import { isoDay } from '../../../src/components/home/upNextRules';

/** The item and its day from a kea://open link, or null. */
export function parseOpenLink(link: string): { id: string; day: string | null } | null {
  const m = /^kea:\/\/open\/?\?(.*)$/i.exec(String(link || '').trim());
  if (!m) return null;
  const q = new URLSearchParams(m[1]);
  const id = (q.get('i') || '').slice(0, 120);
  const day = q.get('d') || '';
  return id ? { id, day: /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null } : null;
}

// (The id Google Calendar got: calendarShare.cjs cleans it the same way.)
const cleanId = (id: string) => String(id).replace(/[^\w.:@+-]/g, '_').slice(0, 120);

async function take(link: string | null) {
  const want = link ? parseOpenLink(link) : null;
  if (!want) return;
  const at = want.day ? new Date(`${want.day}T12:00:00`) : new Date();
  const shift = (n: number) => isoDay(new Date(at.getFullYear(), at.getMonth(), at.getDate() + n));
  // (A day either side: Google's day for a late-night item can be the next one.)
  const range = want.day ? { from: shift(-2), to: shift(2) } : { from: shift(-120), to: shift(240) };
  const items = await api.scholar.items(range).catch(() => [] as ScholarItem[]);
  const it = items.find((x) => cleanId(x.id) === want.id);
  if (it) openItem(it);
  else toast('That item isn’t in Kea anymore (it may have been removed from the class site).', 'info');
}

/** Listen for the links (the School pack's window entry, while the pack is on). Returns the way to stop. */
export function startOpenLinks(): () => void {
  try {
    api.openLinks?.pending().then(take, () => {});
    const off = api.openLinks?.onLink((l) => void take(l));
    return typeof off === 'function' ? off : () => {};
  } catch {
    return () => {};
  }
}
