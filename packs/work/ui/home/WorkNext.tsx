// Work on Home's "Up next": the time clock, the next shift and the to-do box (signed in), or one plain line saying how
// to see them. Under another pack's Up next (a student who also works) it is one line: the next shift.
import { useEffect, useState } from 'react';
import { ChevronRight, Clock, LogIn } from 'lucide-react';
import { api, type WorkEvent } from '../../../../src/core/packs/api/api';
import { signInWithGoogle, useHubStatus } from '../../../../src/core/packs/api/hubStore';
import { useSetting } from '../../../../src/core/packs/api/settings';
import { HomeClock } from '../TimeClock';
import { openWork } from '../nav';
import type { TodoItem } from '../types';

interface WorkHome {
  todo: TodoItem[];
  next: WorkEvent | null;
  offline: boolean;
}
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

/** Work's to-do box and next shift (only asked for when signed in). */
function useWorkHome(on: boolean) {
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

/** "Today", "Tomorrow", "Mon" (within a week), or "Dec 18", then the hours. */
function shiftWhen(e: WorkEvent, now = new Date()) {
  const s = new Date(e.start);
  const end = new Date(e.end);
  const t = (d: Date) => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const day = new Date(s.getFullYear(), s.getMonth(), s.getDate());
  const days = Math.round((day.getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 86400_000);
  const label = days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : days === -1 ? 'Yesterday' : days > 1 && days < 7 ? day.toLocaleDateString(undefined, { weekday: 'short' }) : day.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return `${label} · ${t(s)}–${t(end)}`;
}

function Next({ compact }: { compact: boolean }) {
  const status = useHubStatus();
  const signedIn = !!status?.signedIn;
  const data = useWorkHome(signedIn);
  if (status && !signedIn)
    return (
      <button className="kh-line" data-nav onClick={() => signInWithGoogle()}>
        <LogIn size={14} /> Sign in to see your shifts and to-do
      </button>
    );
  if (!data)
    return compact ? null : (
      <div className="kh-skel" aria-hidden>
        <div className="kh-skel-row" />
        <div className="kh-skel-row" />
      </div>
    );
  if (data.offline && !data.next && !data.todo.length) return <div className="kh-note">Can’t reach your organization right now. Your shifts show here when it’s back.</div>;
  return (
    <>
      {!compact && <HomeClock />}
      {data.next ? (
        <button className="kh-line" data-nav onClick={openWork}>
          <Clock size={14} />
          <span className="kh-ell">
            Next shift: {data.next.title} · {shiftWhen(data.next)}
            {data.next.location ? ` · ${data.next.location}` : ''}
          </span>
        </button>
      ) : (
        !compact && <div className="kh-note">No shifts in the next three weeks.</div>
      )}
      {!compact && data.todo.length > 0 && (
        <ul className="kh-list" aria-label="To do">
          {data.todo.slice(0, 4).map((t, i) => (
            <li key={t.key}>
              <button className="kh-row" data-nav tabIndex={i === 0 ? 0 : -1} onClick={openWork}>
                <span className={`kh-dot ${t.overdue ? 'bad' : ''}`} />
                <span className="kh-name">{t.title}</span>
                <span className="kh-meta">{t.orgName}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/**
 * Work's card in Home's "Up next". `compact`: another pack's Up next is above it, so only the next shift shows and
 * there is no heading of its own. Hidden by Settings → Home → Show Work.
 */
export function WorkNext({ compact = false }: { compact?: boolean }) {
  const show = useSetting<boolean>('home.showWork') !== false;
  if (!show) return null;
  if (compact) return <Next compact />;
  return (
    <>
      <div className="kh-head">
        <h2>Up next</h2>
        <button className="kh-link" data-nav onClick={openWork}>
          Open Work <ChevronRight size={14} />
        </button>
      </div>
      <Next compact={false} />
    </>
  );
}
