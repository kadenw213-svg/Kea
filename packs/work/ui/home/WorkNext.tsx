// Work on the chat home: the next shift, as one quiet line.
import { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';
import { api, type WorkEvent } from '../../../../src/core/packs/api/api';
import { useHubStatus } from '../../../../src/core/packs/api/hubStore';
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

/**
 * Work's quiet card under the chat home's heading: the next shift, as one line that opens Work. Nothing at all when
 * there is no shift coming, or nobody is signed in (Work itself says how to sign in).
 */
export function WorkNext() {
  const status = useHubStatus();
  const data = useWorkHome(!!status?.signedIn);
  if (!data?.next) return null;
  return (
    <button className="kh-line" data-nav onClick={openWork}>
      <Clock size={14} />
      <span className="kh-ell">
        Next shift: {data.next.title} · {shiftWhen(data.next)}
        {data.next.location ? ` · ${data.next.location}` : ''}
      </span>
    </button>
  );
}
