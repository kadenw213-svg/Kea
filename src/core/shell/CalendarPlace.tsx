// The Calendar (docs/contracts/stage5.md): a core place over the dated items every pack that is on provides
// (window.api.dates: what's due, classes, exams, shifts, your own events). It is there with every pack off. A pack
// with a fuller calendar of its own (School's month and week views) takes the place over while it is on
// (core/shell/nav.ts); this is the agenda everyone has: day by day, from today.
import { useEffect, useMemo, useState } from 'react';
import { Check } from 'lucide-react';
import type { DatedItem } from '../../lib/api/dates';
import { goPlaceOn } from './nav';
import './shell.css';

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const KIND: Record<string, string> = { due: 'Due', exam: 'Exam', class: 'Class', shift: 'Shift', event: '' };
const timeOf = (it: DatedItem) => (it.allDay || !/T\d\d:\d\d/.test(it.start) ? '' : new Date(it.start).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }));

/** The dated items from `from` for `days` days, kept current as the packs' items change. null while loading. */
export function useDates(from: string, days: number): DatedItem[] | null {
  const [items, setItems] = useState<DatedItem[] | null>(null);
  useEffect(() => {
    let live = true;
    const read = () =>
      window.api.dates
        ?.items({ from, to: iso(addDays(new Date(`${from}T12:00:00`), days)) })
        .then((l) => live && setItems(l))
        .catch(() => live && setItems([]));
    void read();
    const off = window.api.dates?.onChanged(() => void read());
    return () => {
      live = false;
      off?.();
    };
  }, [from, days]);
  return items;
}

export function CalendarPlace() {
  const today = iso(new Date());
  const [weeks, setWeeks] = useState(4);
  const items = useDates(today, weeks * 7);
  const days = useMemo(() => {
    const by = new Map<string, DatedItem[]>();
    for (const it of items || []) {
      const day = it.date < today ? today : it.date;
      by.set(day, [...(by.get(day) || []), it]);
    }
    return [...by.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [items, today]);
  const label = (day: string) => {
    const d = new Date(`${day}T12:00:00`);
    const name = day === today ? 'Today' : day === iso(addDays(new Date(), 1)) ? 'Tomorrow' : d.toLocaleDateString(undefined, { weekday: 'long' });
    return `${name} · ${d.toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}`;
  };
  return (
    <div className="agenda" data-testid="calendar-place">
      <div className="agenda-in">
        <h1>Calendar</h1>
        {items && !days.length && <p className="muted">Nothing dated in the next {weeks} weeks. What’s due in your classes, your shifts and your own events show here.</p>}
        {days.map(([day, list]) => (
          <section key={day} className="agenda-day">
            <h2>{label(day)}</h2>
            <div className="agenda-rows">
              {list
                .sort((a, b) => a.start.localeCompare(b.start))
                .map((it) => (
                  <button key={`${it.pack}:${it.id}`} className={`agenda-row ${it.done ? 'done' : ''}`} disabled={!it.open?.place} onClick={() => it.open?.place && void goPlaceOn(it.open.place, it.open.args)} data-testid="agenda-row">
                    <span className="agenda-time">{timeOf(it) || KIND[it.kind] || ''}</span>
                    <span className="agenda-title">{it.title}</span>
                    {it.group && <span className="agenda-group">{it.group}</span>}
                    {it.done && <Check size={14} />}
                  </button>
                ))}
            </div>
          </section>
        ))}
        {items && (
          <button className="files-all" onClick={() => setWeeks((w) => w + 4)}>
            Show four more weeks
          </button>
        )}
      </div>
    </div>
  );
}
