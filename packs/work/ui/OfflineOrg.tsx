// An organization whose owner's PC is off: my part of the saved copy the Kea account server keeps (my shifts, whether
// I'm clocked in), and the three things that can wait for it: a clock punch and a time-off request are saved there and
// reach my manager when their computer is back on. Everything else comes back with it.
import { useState } from 'react';
import { CloudOff } from 'lucide-react';
import { toast } from '../../../src/core/packs/api/store';
import { clock, fmtDay, fmtWhen, post, todayIso } from './workStore';
import { refreshOrgs } from './OrgAdmin';
import type { Org } from './types';
import { Card, Field } from './ui';

const WAITING: Record<string, (b: any) => string> = {
  punch: (b) => (b.type === 'in' ? 'Clock in' : 'Clock out'),
  'time-off': (b) => `Time off, ${fmtDay(b.startDate)}${b.endDate && b.endDate !== b.startDate ? ` to ${fmtDay(b.endDate)}` : ''}`,
  availability: () => 'Availability'
};

export function OfflineOrg({ org }: { org: Org }) {
  const s = org.standby ?? null;
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState(s?.timeOffKinds[0] ?? 'vacation');
  const [from, setFrom] = useState(todayIso());
  const [to, setTo] = useState(todayIso());
  const send = async (path: string, body: unknown) => {
    setBusy(true);
    try {
      const r = await post<{ queued?: boolean; message?: string }>(`/v1/orgs/${org.id}/${path}`, body);
      toast(r.message ?? 'Sent.');
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
      refreshOrgs();
    }
  };
  return (
    <div className="wk-stack wk-narrow">
      <div className="wk-offline">
        <CloudOff size={18} />
        <span className="wk-row-main">
          <span className="wk-row-title">Your manager’s computer is offline.</span>
          <span className="wk-row-sub">
            {s
              ? `This is your schedule as it was saved ${fmtWhen(s.savedAt, s.org.tz)}. Clocking in or out and time-off requests are saved, and reach your manager when their computer is back on.`
              : org.unreachable ?? 'Kea has no saved copy of your schedule yet. Everything comes back when their computer is on.'}
          </span>
        </span>
        <button className="btn sm" onClick={() => refreshOrgs()}>
          Check again
        </button>
      </div>
      {s && (
        <>
          {s.me.canClock && (
            <Card title="Time clock">
              <div className="wk-actions">
                <span className="wk-row-main">{s.me.clockedIn ? 'You’re clocked in.' : 'You’re clocked out.'}</span>
                <button className="btn primary wk-clock-btn" disabled={busy} onClick={() => send('clock', { type: s.me.clockedIn ? 'out' : 'in' })}>
                  {s.me.clockedIn ? 'Clock out' : 'Clock in'}
                </button>
              </div>
            </Card>
          )}
          <Card title="Your shifts">
            {!s.me.shifts.length && <p className="muted">No shifts coming up.</p>}
            {s.me.shifts.map((x) => (
              <div key={x.id} className="wk-row">
                <span className="wk-row-main">
                  <span className="wk-row-title">
                    {fmtDay(x.date)}, {clock(x.start, s.org.tz)} to {clock(x.end, s.org.tz)}
                  </span>
                  <span className="wk-row-sub">{x.position}</span>
                </span>
              </div>
            ))}
          </Card>
          {s.queued.length > 0 && (
            <Card title="Waiting for your manager’s computer">
              {s.queued.map((q) => (
                <div key={q.seq} className="wk-row">
                  <span className="wk-row-main">
                    <span className="wk-row-title">{(WAITING[q.kind] ?? (() => 'Saved'))(q.body)}</span>
                    <span className="wk-row-sub">{fmtWhen(q.at, s.org.tz)}</span>
                  </span>
                </div>
              ))}
            </Card>
          )}
          {s.timeOffKinds.length > 0 && (
            <Card title="Ask for time off">
              <div className="wk-form-grid">
                <Field label="Kind">
                  <select className="input" value={kind} onChange={(e) => setKind(e.target.value)}>
                    {s.timeOffKinds.map((k) => (
                      <option key={k} value={k}>
                        {k[0].toUpperCase() + k.slice(1)}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="First day">
                  <input className="input" type="date" min={todayIso()} value={from} onChange={(e) => (setFrom(e.target.value), to < e.target.value && setTo(e.target.value))} />
                </Field>
                <Field label="Last day">
                  <input className="input" type="date" min={from} value={to} onChange={(e) => setTo(e.target.value)} />
                </Field>
              </div>
              <div className="wk-actions">
                <button className="btn" disabled={busy || !from || to < from} onClick={() => send('time-off', { kind, startDate: from, endDate: to })}>
                  Ask
                </button>
              </div>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
