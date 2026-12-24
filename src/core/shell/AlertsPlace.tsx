// Alerts (docs/contracts/stage5.md): a core place, there with every pack off. What needs you first (a background job
// waiting for an answer, and the outbox: NeedsYou.tsx), then what's due today and tomorrow (from the dated items the
// packs provide), then the news from your Kea account. It is always the core's place, a tab of its own. A pack with
// a fuller inbox (School's: class news, grades, messages) draws it here through the slot "alerts.view", with the
// same "needs you" part at its top, and adds its unread count to the place's (PackDef.badges).
import { Suspense, useEffect } from 'react';
import { timeAgo } from '../../lib/util';
import { refreshNotifications, useHubNotifications } from '../account/hubStore';
import { usePackParts } from '../packs/registry';
import { useDates } from './CalendarPlace';
import { goPlaceOn } from './nav';
import { NeedsYou, useNeeds } from './NeedsYou';
import './shell.css';

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function AlertsPlace() {
  const View = usePackParts('alerts.view')[0]?.Part;
  if (!View) return <Alerts />;
  return (
    <div className="place-fill" data-testid="alerts-place">
      <Suspense fallback={null}>
        <View />
      </Suspense>
    </div>
  );
}

function Alerts() {
  const news = useHubNotifications();
  const today = iso(new Date());
  const soon = (useDates(today, 1) || []).filter((d) => !d.done && d.kind !== 'class');
  const needs = useNeeds();
  useEffect(() => {
    // (The Kea account's news is kept by School's part of the main process: with School off there is none to ask for.)
    void Promise.resolve(refreshNotifications()).catch(() => {});
  }, []);
  const list = news?.notifications || [];
  const nothing = !needs.waiting.length && !needs.items.length && !soon.length && !list.length;
  return (
    <div className="agenda" data-testid="alerts-place">
      <div className="agenda-in">
        <h1>Alerts</h1>
        {nothing && <p className="muted">Nothing new. What needs you, what’s due soon and news from your Kea account show here.</p>}
        <NeedsYou needs={needs} />
        {soon.length > 0 && (
          <section className="agenda-day">
            <h2>Today and tomorrow</h2>
            <div className="agenda-rows">
              {soon.map((it) => (
                <button key={`${it.pack}:${it.id}`} className="agenda-row" disabled={!it.open?.place} onClick={() => it.open?.place && void goPlaceOn(it.open.place, it.open.args)}>
                  <span className="agenda-time">{it.date === today ? 'Today' : 'Tomorrow'}</span>
                  <span className="agenda-title">{it.title}</span>
                  {it.group && <span className="agenda-group">{it.group}</span>}
                </button>
              ))}
            </div>
          </section>
        )}
        {list.length > 0 && (
          <section className="agenda-day">
            <h2>From your Kea account</h2>
            <div className="agenda-rows">
              {list.map((n) => (
                <div key={n.id} className={`agenda-row static ${n.readAt ? 'done' : ''}`}>
                  <span className="agenda-title">{n.title}</span>
                  {n.body && <span className="agenda-group">{n.body}</span>}
                  <span className="agenda-time">{timeAgo(n.createdAt)}</span>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
