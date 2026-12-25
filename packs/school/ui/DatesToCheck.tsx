// A class's dates that need a look: one quiet line on the class page, and the short list behind it.
//
// From class reading beside the scan (packs/school/main/reading): a date Kea read from a class page and did not put
// on the calendar by itself, with the page's own words and why. Nothing shows when the list is empty, and nothing at
// all unless its Advanced setting is on.
import { useEffect, useState } from 'react';
import { api, ReadingFlag } from '../../../src/core/packs/api/app';
import { useScholar } from './scholarStore';
import './styles/datesToCheck.css';

const day = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });

export function DatesToCheck({ code }: { code: string }) {
  const version = useScholar((s) => s.version);
  const [count, setCount] = useState(0);
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<ReadingFlag[] | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    api.scholar
      .readingStatus()
      .then((s) => live && setCount(s[code]?.look || 0))
      .catch(() => live && setCount(0));
    return () => {
      live = false;
    };
  }, [code, version]);
  useEffect(() => {
    if (!open) return;
    let live = true;
    api.scholar
      .readingFlags(code)
      .then((f) => live && (setList(f), setCount(f.length)))
      .catch(() => live && setList([]));
    return () => {
      live = false;
    };
  }, [open, code, version]);

  if (!count) return null;
  const settle = async (f: ReadingFlag, action: 'confirm' | 'dismiss', pick?: string) => {
    setBusy(f.id);
    setError('');
    try {
      const r = await api.scholar.readingSettle(code, f.id, action, pick);
      if (!r.ok) setError(r.error || 'That didn’t save.');
      const next = await api.scholar.readingFlags(code);
      setList(next);
      setCount(next.length);
    } catch {
      setError('That didn’t save.');
    } finally {
      setBusy('');
    }
  };
  return (
    <div className="dtc">
      <button className="link-btn sm dtc-line" aria-expanded={open} onClick={() => setOpen(!open)}>
        {count} date{count === 1 ? '' : 's'} need{count === 1 ? 's' : ''} a look
      </button>
      {open && (
        <ul className="dtc-list">
          {list === null && <li className="muted">Loading…</li>}
          {(list || []).map((f) => (
            <li key={f.id} className="dtc-item">
              <div className="dtc-what">
                {f.title && <b>{f.title}</b>}
                <span className="muted">{f.why}</span>
              </div>
              {f.wording && <div className="dtc-words">{f.wording}</div>}
              <div className="dtc-foot">
                <span className="muted dtc-doc">{f.document}</span>
                {f.confirm &&
                  (f.code === 'two_dates' ? (
                    f.dates.map((d) => (
                      <button key={d} className="link-btn sm" disabled={busy === f.id} onClick={() => settle(f, 'confirm', d)}>
                        It’s {day(d)}
                      </button>
                    ))
                  ) : (
                    <button className="link-btn sm" disabled={busy === f.id} onClick={() => settle(f, 'confirm')}>
                      Put it on {f.dates[0] ? day(f.dates[0]) : 'the calendar'}
                    </button>
                  ))}
                <button className="link-btn sm" disabled={busy === f.id} onClick={() => settle(f, 'dismiss')}>
                  Not work for the calendar
                </button>
              </div>
            </li>
          ))}
          {error && <li className="qc-err">{error}</li>}
        </ul>
      )}
    </div>
  );
}
