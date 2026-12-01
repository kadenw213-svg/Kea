// Calendar: a month of dots (one per item, in its class's colour) with breaks as a bar under their days, and the chosen
// day's items below. "Agenda" lists everything from today on, day by day. A class filter narrows both.
import { useMemo, useState } from 'react';
import { CalendarOff, ChevronLeft, ChevronRight } from 'lucide-react';
import type { ScholarItem } from '../../../src/lib/api';
import { MONTH_NAMES, addDays, dayName, monthView, shortDate, timeOf, ymd, type Model } from '../data/model';
import { ItemRow } from './parts';

const DOW = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const VIEW = 'kea.calView';

export function Calendar({ m, onItem }: { m: Model; onItem(it: ScholarItem): void }) {
  const now = new Date();
  const today = ymd(now);
  const [ym, setYm] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const [sel, setSel] = useState(today);
  const [only, setOnly] = useState<string | null>(null);
  const [view, setView] = useState<'month' | 'agenda'>(() => (localStorage.getItem(VIEW) === 'agenda' ? 'agenda' : 'month'));
  const items = useMemo(() => (only ? m.items.filter((it) => it.courseCode === only) : m.items), [m.items, only]);
  const month = useMemo(() => monthView(items, ym.y, ym.m), [items, ym.y, ym.m]);
  const pick = (v: 'month' | 'agenda') => {
    setView(v);
    try {
      localStorage.setItem(VIEW, v);
    } catch {}
  };
  const move = (by: number) => setYm(({ y, m: mm }) => ({ y: mm + by < 0 ? y - 1 : mm + by > 11 ? y + 1 : y, m: (mm + by + 12) % 12 }));
  const dayItems = (date: string) => items.filter((it) => it.date === date && it.type !== 'break' && it.type !== 'no_class').sort((a, b) => timeOf(a).localeCompare(timeOf(b)));
  const breaksOn = (date: string) => month.breaks.filter((b) => b.from <= date && date <= b.to);
  const row = (it: ScholarItem) => <ItemRow key={it.id} it={it} color={m.colors[it.courseCode]} onOpen={onItem} now={now} />;

  // Agenda: today and the next 60 days that have something.
  const agenda = useMemo(() => {
    if (view !== 'agenda') return [];
    const out: { date: string; items: ScholarItem[] }[] = [];
    const end = ymd(addDays(now, 60));
    const by = new Map<string, ScholarItem[]>();
    for (const it of items) if (it.date >= today && it.date <= end && it.type !== 'break' && it.type !== 'no_class') (by.get(it.date) || by.set(it.date, []).get(it.date)!).push(it);
    for (const [date, list] of [...by.entries()].sort(([a], [b]) => a.localeCompare(b))) out.push({ date, items: list.sort((a, b) => timeOf(a).localeCompare(timeOf(b))) });
    return out;
  }, [items, view, today]);

  return (
    <>
      <div className="cal-head">
        <h1>{view === 'month' ? `${MONTH_NAMES[ym.m]}${ym.y !== now.getFullYear() ? ` ${ym.y}` : ''}` : 'Agenda'}</h1>
        {view === 'month' && (
          <>
            <button className="icon-btn" onClick={() => move(-1)} aria-label="Previous month">
              <ChevronLeft size={20} />
            </button>
            <button className="icon-btn" onClick={() => move(1)} aria-label="Next month">
              <ChevronRight size={20} />
            </button>
          </>
        )}
      </div>
      <div className="scroll-x">
        <button className={`chip ${view === 'month' ? 'on' : ''}`} onClick={() => pick('month')}>
          Month
        </button>
        <button className={`chip ${view === 'agenda' ? 'on' : ''}`} onClick={() => pick('agenda')}>
          Agenda
        </button>
        <span style={{ width: 8, flex: 'none' }} />
        <button className={`chip ${!only ? 'on' : ''}`} onClick={() => setOnly(null)}>
          All classes
        </button>
        {m.courses.map((c) => (
          <button key={c.id} className={`chip class-chip ${only === c.code ? 'on' : ''}`} style={{ ['--c' as any]: m.colors[c.code] }} onClick={() => setOnly(only === c.code ? null : c.code)}>
            {c.code}
          </button>
        ))}
      </div>

      {view === 'month' ? (
        <>
          <div className="card cal-grid">
            {DOW.map((d, i) => (
              <div key={i} className="cal-dow">
                {d}
              </div>
            ))}
            {month.days.map((d) => (
              <button key={d.date} className={`cal-day ${d.inMonth ? '' : 'out'} ${d.date === today ? 'today' : ''} ${d.date === sel ? 'sel' : ''}`} onClick={() => setSel(d.date)}>
                <span className="n">{Number(d.date.slice(8))}</span>
                <span className="dots">
                  {d.items.slice(0, 6).map((it) => (
                    <i key={it.id} style={{ ['--c' as any]: m.colors[it.courseCode], opacity: it.done ? 0.35 : 1 }} />
                  ))}
                </span>
                {breaksOn(d.date).length > 0 && <span className="brk" />}
              </button>
            ))}
          </div>
          {month.breaks.length > 0 && (
            <div className="cal-breaks">
              {month.breaks.map((b) => (
                <button key={b.id} className="cal-break" style={{ width: '100%', border: 0, textAlign: 'left' }} onClick={() => onItem(b.item)}>
                  <CalendarOff size={16} className="warn" />
                  <span style={{ flex: 1 }}>
                    <b>{b.name}</b>
                    <span className="muted"> · {b.from === b.to ? shortDate(b.from) : `${shortDate(b.from)} – ${shortDate(b.to)}`}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
          <div className="agenda-day">{dayName(sel)}</div>
          {breaksOn(sel).map((b) => (
            <div key={b.id} className="cal-break">
              <CalendarOff size={16} className="warn" /> {b.name}
            </div>
          ))}
          {dayItems(sel).length ? <div className="card list">{dayItems(sel).map(row)}</div> : <p className="muted small" style={{ margin: '0 4px' }}>Nothing on this day.</p>}
        </>
      ) : agenda.length ? (
        agenda.map((d) => (
          <div key={d.date}>
            <div className="agenda-day">{dayName(d.date)}</div>
            <div className="card list">{d.items.map(row)}</div>
          </div>
        ))
      ) : (
        <p className="muted small">Nothing in the next two months.</p>
      )}
    </>
  );
}
