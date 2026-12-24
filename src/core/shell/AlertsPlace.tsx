// Alerts (docs/contracts/stage5.md): a core place, there with every pack off. What needs you first (a background job
// waiting for an answer), then what's due today and tomorrow (from the dated items the packs provide), then the news
// from your Kea account. A pack with a fuller inbox of its own (School's) takes the place over while it is on.
import { useEffect, useState } from 'react';
import { jobs, type Job } from '../../lib/api/jobs';
import { timeAgo } from '../../lib/util';
import { refreshNotifications, useHubNotifications } from '../account/hubStore';
import { showJob } from '../chat/jobLines';
import { useDates } from './CalendarPlace';
import { goPlaceOn } from './nav';
import './shell.css';

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function AlertsPlace() {
  const news = useHubNotifications();
  const today = iso(new Date());
  const soon = (useDates(today, 1) || []).filter((d) => !d.done && d.kind !== 'class');
  const [waiting, setWaiting] = useState<Job[]>([]);
  useEffect(() => {
    // (The Kea account's news is kept by School's part of the main process: with School off there is none to ask for.)
    void Promise.resolve(refreshNotifications()).catch(() => {});
    if (!window.api.jobs) return;
    const read = () =>
      jobs
        .list({ all: false })
        .then((l) => setWaiting(l.filter((j) => j.waiting)))
        .catch(() => {});
    void read();
    return jobs.onEvent((ev) => ev.type !== 'activity' && void read());
  }, []);
  const list = news?.notifications || [];
  const nothing = !waiting.length && !soon.length && !list.length;
  return (
    <div className="agenda" data-testid="alerts-place">
      <div className="agenda-in">
        <h1>Alerts</h1>
        {nothing && <p className="muted">Nothing new. What needs you, what’s due soon and news from your Kea account show here.</p>}
        {waiting.length > 0 && (
          <section className="agenda-day">
            <h2>Waiting for you</h2>
            <div className="agenda-rows">
              {waiting.map((j) => (
                <button key={j.id} className="agenda-row need" onClick={() => void showJob(j)}>
                  <span className="agenda-title">{j.title}</span>
                  <span className="agenda-group">{j.question?.text || 'It has a question'}</span>
                </button>
              ))}
            </div>
          </section>
        )}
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
