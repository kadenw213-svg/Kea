// The event form: the person's own events on Kea's calendar, beside classes and work: birthdays, appointments,
// personal deadlines, bills, recertifications. They can last several days, repeat (every day, chosen weekdays,
// monthly, yearly, or on dates picked on a little month) and remind ahead of time (main/personalEvents.cjs).
// "Add event" is on the Calendar (the slot "calendar.add"); clicking one of them anywhere opens it here to change
// or delete (the pack's `opens.event`). The dialog itself is drawn once for the whole window (slot "app.dialogs").
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { CalendarPlus, ChevronLeft, ChevronRight, Trash2, X } from 'lucide-react';
import { api, type PersonalEvent } from '../../../src/core/packs/api/app';
import { toast } from '../../../src/core/packs/api/store';
import './personal.css';

const usePersonal = create<{ open: boolean; event: Partial<PersonalEvent> | null }>(() => ({ open: false, event: null }));

/** Open the form: a new event (on a date, if given), or an existing one by id. */
export async function openPersonalEvent(opts: { id?: string; date?: string } = {}) {
  if (opts.id) {
    const e = (await api.personal.list().catch(() => [])).find((x) => x.id === opts.id);
    if (e) return usePersonal.setState({ open: true, event: e });
  }
  usePersonal.setState({ open: true, event: { date: opts.date } });
}

export function AddEventButton({ date }: { date?: string }) {
  return (
    <button className="btn sm" title="Add a birthday, appointment, deadline or reminder to your Kea calendar" onClick={() => openPersonalEvent({ date })} data-testid="calendar-add">
      <CalendarPlus size={14} /> Add event
    </button>
  );
}

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const plusDay = (s: string) => {
  const d = new Date(`${s}T12:00`);
  d.setDate(d.getDate() + 1);
  return iso(d);
};
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((long) => ({ long, short: long.slice(0, 2) }));

/** "On dates I pick": a month to click days on (each click adds or removes that day), and the chosen dates as chips. */
function DatePicker({ dates, onChange }: { dates: string[]; onChange(d: string[]): void }) {
  const first = dates[0] || today();
  const [month, setMonth] = useState(() => new Date(`${first.slice(0, 7)}-01T12:00`));
  const y = month.getFullYear();
  const m = month.getMonth();
  const lead = new Date(y, m, 1).getDay();
  const count = new Date(y, m + 1, 0).getDate();
  const cells = [...Array(lead).fill(null), ...Array.from({ length: count }, (_, i) => iso(new Date(y, m, i + 1)))];
  const toggle = (d: string) => onChange(dates.includes(d) ? dates.filter((x) => x !== d) : [...dates, d].sort());
  const shift = (n: number) => setMonth(new Date(y, m + n, 1, 12));
  const now = today();
  return (
    <div className="pe-pick">
      <div className="pe-pick-head">
        <button type="button" className="btn sm ghost" aria-label="Previous month" onClick={() => shift(-1)}>
          <ChevronLeft size={14} />
        </button>
        <b>{month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</b>
        <button type="button" className="btn sm ghost" aria-label="Next month" onClick={() => shift(1)}>
          <ChevronRight size={14} />
        </button>
      </div>
      <div className="pe-pick-grid" role="grid" aria-label="Click the days it happens on">
        {WEEKDAYS.map((w) => (
          <span key={w.long} className="pe-pick-wd">
            {w.short}
          </span>
        ))}
        {cells.map((d, i) =>
          d ? (
            <button key={d} type="button" className={`pe-pick-day ${dates.includes(d) ? 'on' : ''} ${d === now ? 'is-today' : ''}`} aria-pressed={dates.includes(d)} onClick={() => toggle(d)}>
              {Number(d.slice(8))}
            </button>
          ) : (
            <span key={`b${i}`} />
          )
        )}
      </div>
      <div className="pe-pick-list">
        {dates.length ? (
          dates.map((d) => (
            <span key={d} className="pe-pick-chip">
              {new Date(`${d}T12:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}
              <button type="button" aria-label={`Remove ${d}`} onClick={() => toggle(d)}>
                <X size={11} />
              </button>
            </span>
          ))
        ) : (
          <span className="muted">Click the days it happens on.</span>
        )}
      </div>
    </div>
  );
}

const REMIND = [
  { v: '', label: 'No reminder' },
  { v: '0', label: 'At the time' },
  { v: '60', label: '1 hour before' },
  { v: '1440', label: '1 day before' },
  { v: '10080', label: '1 week before' },
  { v: '43200', label: '30 days before' }
];

export function PersonalEventDialog() {
  const { open, event } = usePersonal();
  const [f, setF] = useState<Partial<PersonalEvent>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) setF({ allDay: true, repeat: 'none', remind: [], ...event, date: event?.date || today() });
  }, [open, event]);
  if (!open) return null;
  const close = () => usePersonal.setState({ open: false, event: null });
  const set = (p: Partial<PersonalEvent>) => setF((x) => ({ ...x, ...p }));
  const editing = !!event?.id;
  const pickDates = f.repeat === 'dates';
  const several = !!f.dateEnd;
  // Weekly with no days chosen is the event's own weekday.
  const weekdays = f.days?.length ? f.days : f.date ? [new Date(`${f.date}T12:00`).getDay()] : [];
  const toggleWeekday = (n: number) => {
    const next = weekdays.includes(n) ? weekdays.filter((d) => d !== n) : [...weekdays, n].sort();
    if (next.length) set({ days: next });
  };
  const setRepeat = (repeat: PersonalEvent['repeat']) =>
    set({
      repeat,
      // Picking dates starts from the date already chosen; leaving it keeps the earliest.
      ...(repeat === 'dates' ? { dates: f.dates?.length ? f.dates : f.date ? [f.date] : [], dateEnd: undefined } : f.repeat === 'dates' ? { date: f.dates?.[0] || f.date } : {})
    });
  const save = async () => {
    setBusy(true);
    try {
      await api.personal.save(f);
      toast(editing ? 'Event saved' : 'Added to your Kea calendar', 'success');
      close();
    } catch (err: any) {
      toast(String(err?.message || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'error');
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!event?.id) return;
    await api.personal.remove(event.id).catch(() => {});
    close();
  };
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="dialog pe-dialog" data-testid="event-form" role="dialog" aria-label={editing ? 'Event' : 'Add to Kea calendar'} onKeyDown={(e) => e.key === 'Escape' && close()}>
        <h2>{editing ? 'Event' : 'Add to Kea calendar'}</h2>
        <label className="field-label" htmlFor="pe-title">
          What
        </label>
        <input id="pe-title" className="input" autoFocus value={f.title || ''} placeholder="Mom’s birthday, dentist, car registration…" onChange={(e) => set({ title: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && save()} />
        <div className="pe-row">
          {!pickDates && (
            <div>
              <label className="field-label">{several ? 'First day' : 'Date'}</label>
              <input className="input" type="date" value={f.date || ''} onChange={(e) => set({ date: e.target.value, ...(f.dateEnd && e.target.value && f.dateEnd <= e.target.value ? { dateEnd: undefined } : {}) })} />
            </div>
          )}
          {!pickDates && several && (
            <div>
              <label className="field-label">Last day</label>
              <input className="input" type="date" min={f.date ? plusDay(f.date) : undefined} value={f.dateEnd || ''} onChange={(e) => set({ dateEnd: e.target.value || undefined })} />
            </div>
          )}
          <label className="pe-check">
            <input type="checkbox" checked={f.allDay !== false} onChange={(e) => set({ allDay: e.target.checked, ...(e.target.checked ? {} : { start: f.start || '09:00' }) })} /> All day
          </label>
          {!pickDates && (
            <label className="pe-check" title="A trip, a conference, a course over a weekend: on the calendar every day from the first to the last">
              <input type="checkbox" checked={several} onChange={(e) => set({ dateEnd: e.target.checked ? plusDay(f.date || today()) : undefined })} /> More than one day
            </label>
          )}
          {f.allDay === false && (
            <>
              <div>
                <label className="field-label">From</label>
                <input className="input" type="time" value={f.start || ''} onChange={(e) => set({ start: e.target.value })} />
              </div>
              <div>
                <label className="field-label">To</label>
                <input className="input" type="time" value={f.end || ''} onChange={(e) => set({ end: e.target.value })} />
              </div>
            </>
          )}
        </div>
        <div className="pe-row">
          <div>
            <label className="field-label">Repeats</label>
            <select className="select" value={f.repeat || 'none'} onChange={(e) => setRepeat(e.target.value as PersonalEvent['repeat'])}>
              <option value="none">Doesn’t repeat</option>
              <option value="daily">Every day</option>
              <option value="weekly">Every week</option>
              <option value="monthly">Every month</option>
              <option value="yearly">Every year</option>
              <option value="years">Every few years</option>
              <option value="dates">On dates I pick</option>
            </select>
          </div>
          {f.repeat === 'years' && (
            <div>
              <label className="field-label">Every</label>
              <select className="select" value={f.every || 2} onChange={(e) => set({ every: Number(e.target.value) })}>
                {[2, 3, 4, 5, 10].map((n) => (
                  <option key={n} value={n}>
                    {n} years
                  </option>
                ))}
              </select>
            </div>
          )}
          {f.repeat && f.repeat !== 'none' && f.repeat !== 'dates' && (
            <div>
              <label className="field-label">Until (optional)</label>
              <input className="input" type="date" value={f.until || ''} onChange={(e) => set({ until: e.target.value || undefined })} />
            </div>
          )}
          <div>
            <label className="field-label">Remind me</label>
            <select className="select" value={String(f.remind?.[0] ?? '')} onChange={(e) => set({ remind: e.target.value === '' ? [] : [Number(e.target.value)] })}>
              {REMIND.map((r) => (
                <option key={r.v} value={r.v}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>
        </div>
        {f.repeat === 'weekly' && (
          <div className="pe-days" role="group" aria-label="On these days">
            <span className="field-label">On</span>
            {WEEKDAYS.map((w, n) => (
              <button key={n} type="button" className={`pe-day ${weekdays.includes(n) ? 'on' : ''}`} aria-pressed={weekdays.includes(n)} title={w.long} onClick={() => toggleWeekday(n)}>
                {w.short}
              </button>
            ))}
          </div>
        )}
        {pickDates && <DatePicker dates={f.dates || []} onChange={(dates) => set({ dates, date: dates[0] || f.date })} />}
        <label className="field-label">Where (optional)</label>
        <input className="input" value={f.location || ''} onChange={(e) => set({ location: e.target.value })} />
        <label className="field-label" style={{ marginTop: 10 }}>
          Notes (optional)
        </label>
        <textarea className="input" rows={2} value={f.notes || ''} onChange={(e) => set({ notes: e.target.value })} />
        <div className="dialog-actions">
          {editing && (
            <button className="btn sm ghost" style={{ marginRight: 'auto' }} onClick={remove} title={f.repeat !== 'none' ? 'Deletes every repeat of it' : 'Delete'}>
              <Trash2 size={13} /> Delete
            </button>
          )}
          <button className="btn sm" onClick={close}>
            Cancel
          </button>
          <button className="btn primary sm" disabled={busy || !(f.title || '').trim() || (pickDates ? !f.dates?.length : !f.date)} onClick={save}>
            {editing ? 'Save' : 'Add'}
          </button>
        </div>
      </div>
    </div>
  );
}
