// What waits for the person, the same wherever alerts are shown (docs/contracts/stage11.md, section 9): a background
// job with a question, a purchase a pipeline or a job queued (its approval card: core/pay/PurchaseCard.tsx), and the
// outbox: everything Kea won't send without a yes. Each outbox item says who it goes to
// and shows the words (which can be changed while it waits), with Approve and Reject as real buttons: the main process
// takes a yes only from a real click on this window (or the trusted phone), never from the AI or a script.
// One that failed says why, with Retry. A queued post's time is a button that moves it, and a day with several posts
// waiting has one "Approve all" for that day (both were the post queue's own screen until the rebuild's Stage 12).
// Nothing is drawn when nothing waits.
import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { ask, toast } from '../../store';
import { jobs, type Job } from '../../lib/api/jobs';
import { outbox, type OutboxItem } from '../../lib/api/brain';
import { timeAgo } from '../../lib/util';
import { showJob } from '../chat/jobLines';
import { act as tell, OutboxSetup, platformName } from './OutboxSetup';
import { usePay } from '../pay/store';
import { PurchaseCard } from '../pay/PurchaseCard';
import './shell.css';

const said = (e: any) => toast(String(e?.message || e).replace(/^Error: /, ''), 'error');
/** The ones still in front of the person: waiting for a yes, going out, approved for later, or failed. */
const OPEN = new Set<OutboxItem['status']>(['waiting', 'sending', 'approved', 'failed']);

/** Jobs with a question and the outbox, read once and followed. `count`: how many need the person now. */
export function useNeeds(): { waiting: Job[]; items: OutboxItem[]; purchases: string[]; count: number; read: () => void } {
  // (Purchases a pipeline or a background job queued: each waits for the person's own Approve. core/pay.)
  const all = usePay((s) => s.byId);
  const purchases = Object.values(all).filter((p) => p.origin === 'queue' && (p.state === 'queued' || p.state === 'paying')).sort((a, b) => a.at - b.at).map((p) => p.id);
  const [waiting, setWaiting] = useState<Job[]>([]);
  const [items, setItems] = useState<OutboxItem[]>([]);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    if (window.api.jobs)
      void jobs
        .list({ all: false })
        .then((l) => live && setWaiting(l.filter((j) => j.waiting)))
        .catch(() => {});
    if (window.api.outbox)
      void outbox
        .list()
        .then((l) => live && setItems(l.filter((i) => OPEN.has(i.status))))
        .catch(() => {});
    return () => {
      live = false;
    };
  }, [tick]);
  useEffect(() => {
    const again = () => setTick((n) => n + 1);
    const offJobs = jobs.onEvent((ev) => ev.type !== 'activity' && again());
    const offOutbox = outbox.onEvent(again);
    // (A queued post changes on the post queue's own channel.)
    const offSocial = window.api.social?.onChanged?.(again);
    return () => {
      offJobs();
      offOutbox();
      offSocial?.();
    };
  }, []);
  return { waiting, items, purchases, count: waiting.length + purchases.length + items.filter((i) => i.status === 'waiting' || i.status === 'failed').length, read: () => setTick((n) => n + 1) };
}

/** A post's day as the post queue names it (the PC's own date), and a time for a datetime-local box. */
const dayOf = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const localInput = (iso: string) => `${dayOf(iso)}T${String(new Date(iso).getHours()).padStart(2, '0')}:${String(new Date(iso).getMinutes()).padStart(2, '0')}`;
const isPost = (it: OutboxItem) => it.id.startsWith('social:') && !!it.when;
const whenOf = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function Item({ it, onChange }: { it: OutboxItem; onChange: () => void }) {
  const [text, setText] = useState(it.text);
  const [busy, setBusy] = useState(false);
  // (A queued post: the time it goes out, while the person is moving it.)
  const [at, setAt] = useState<string | null>(null);
  useEffect(() => setText(it.text), [it.text]);
  const waits = it.status === 'waiting';
  const movable = isPost(it) && (waits || it.status === 'approved' || it.status === 'failed') && !!window.api.social?.reschedule;
  const move = () => {
    const iso = at && !Number.isNaN(Date.parse(at)) ? new Date(at).toISOString() : '';
    setAt(null);
    if (iso && iso !== it.when) void act(async () => {
      const r = await window.api.social!.reschedule(it.folder || '', it.id.slice(7), iso);
      if (!r.ok) throw new Error(r.error);
    });
  };
  const keep = async () => {
    if (!waits || !it.canEdit || text.trim() === it.text.trim() || !text.trim()) return;
    await outbox.edit(it, text.trim());
  };
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      said(e);
    }
    setBusy(false);
    onChange();
  };
  // (The words as changed go out: they are kept first, then the yes is for those words.)
  const decide = (decision: 'approve' | 'reject') => act(async () => (decision === 'approve' && (await keep()), outbox.decide(it, { decision })));
  /**
   * Posting without asking (Kea 0.167): the person lets one pipeline post to one platform and account by itself, up
   * to a number a day. Asked here, with a real click (the main process checks it), never by a pipeline or the AI.
   */
  const allowAuto = async () => {
    const name = platformName(it.platform || '');
    const pick = await ask(`Let “${it.pipeline}” post to ${name} without asking?`, `Its ${name} posts will be approved as they arrive and posted at their time, without waiting for you. You can stop this any time under the outbox. How many a day at most?`, [
      { id: 'no', label: 'Cancel', primary: true },
      { id: '3', label: '3 a day' },
      { id: '10', label: '10 a day' },
      { id: '30', label: '30 a day' }
    ]);
    if (!pick || pick === 'no') return;
    await tell(window.api.social!.allowAuto!(it.folder || '', it.id.slice(7), Number(pick)), `“${it.pipeline}” now posts to ${name} without asking, up to ${pick} a day. Posts already waiting still need your Approve.`);
    onChange();
  };
  const by = it.playbookTitle ? `By the playbook “${it.playbookTitle}”` : it.why || '';
  return (
    <div className={`ob ${it.status}`} data-testid="outbox-item" data-status={it.status}>
      <div className="ob-head">
        <span className="ob-title">{it.title}</span>
        {it.to && <span className="ob-to">to {it.to}</span>}
        {at !== null ? (
          <span className="ob-when ob-move">
            <input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} aria-label="Goes out at" autoFocus />
            <button className="btn sm" onClick={move} data-testid="outbox-move">
              Move
            </button>
          </span>
        ) : movable ? (
          <button className="link-btn ob-when" title="Move it to another time" onClick={() => setAt(localInput(it.when!))} data-testid="outbox-when">
            goes out {whenOf(it.when!)}
          </button>
        ) : (
          <span className="ob-when">{it.when ? `goes out ${whenOf(it.when)}` : timeAgo(it.createdAt)}</span>
        )}
      </div>
      {waits && it.canEdit ? (
        <textarea className="ob-text" value={text} rows={Math.min(8, Math.max(2, text.split('\n').length))} onChange={(e) => setText(e.target.value)} onBlur={() => void keep().then(onChange).catch(said)} aria-label="The words that go out" data-testid="outbox-text" />
      ) : (
        it.text && <div className="ob-text read">{it.text}</div>
      )}
      <div className="ob-foot">
        {waits && (
          <>
            <button className="btn primary sm" disabled={busy} onClick={() => void decide('approve')} data-testid="outbox-approve">
              Approve
            </button>
            <button className="btn sm" disabled={busy} onClick={() => void decide('reject')} data-testid="outbox-reject">
              Reject
            </button>
          </>
        )}
        {it.status === 'failed' && (
          <>
            <span className="ob-why">{it.problem || it.result || 'It didn’t go out.'}</span>
            <button className="btn sm" disabled={busy} onClick={() => void act(() => outbox.retry(it))} data-testid="outbox-retry">
              Retry
            </button>
            {it.from === 'outbox' && (
              <button className="icon-btn sm" title="Take it out of the list" aria-label="Remove" disabled={busy} onClick={() => void act(() => outbox.remove(it.id))}>
                <X size={13} />
              </button>
            )}
          </>
        )}
        {it.status === 'sending' && <span className="ob-by">Going out…</span>}
        {it.status === 'approved' && <span className="ob-by">Approved</span>}
        {by && it.status !== 'failed' && <span className="ob-by">{by}</span>}
        {waits && it.pipeline && window.api.social?.allowAuto && (
          <button className="link-btn ob-by ob-auto" onClick={() => void allowAuto()} data-testid="outbox-allow-auto">
            Let it post without asking…
          </button>
        )}
      </div>
    </div>
  );
}

/** "Waiting for you" (jobs with a question) and "Outbox". `needs`: from useNeeds(), when the page already has it. */
export function NeedsYou({ needs }: { needs?: ReturnType<typeof useNeeds> }) {
  const own = useNeeds();
  const { waiting, items, purchases, read } = needs || own;
  if (!waiting.length && !items.length && !purchases.length) return <OutboxSetup />;
  // Queued posts waiting, by the day they go out: a day with several gets one yes for all of them.
  const days = new Map<string, OutboxItem[]>();
  for (const it of items) {
    if (!isPost(it) || it.status !== 'waiting') continue;
    const d = Date.parse(it.when!) <= Date.now() ? dayOf(new Date().toISOString()) : dayOf(it.when!);
    days.set(d, [...(days.get(d) || []), it]);
  }
  const approveDay = async (day: string, list: OutboxItem[]) => {
    try {
      for (const folder of [...new Set(list.map((i) => i.folder || ''))]) {
        const r = await window.api.social!.approveDay(folder, day);
        if (!r.ok) throw new Error(r.error);
      }
    } catch (e) {
      said(e);
    }
    read();
  };
  return (
    <>
      {waiting.length > 0 && (
        <section className="agenda-day" data-testid="needs-jobs">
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
      {purchases.length > 0 && (
        <section className="agenda-day" data-testid="needs-purchases">
          <h2>Purchases to approve</h2>
          <div className="agenda-rows">
            {purchases.map((id) => (
              <PurchaseCard key={id} id={id} />
            ))}
          </div>
        </section>
      )}
      {items.length > 0 && (
        <section className="agenda-day" data-testid="outbox">
          <h2>Outbox</h2>
          {[...days]
            .filter(([, list]) => list.length > 1)
            .map(([day, list]) => (
              <button key={day} className="link-btn ob-day" onClick={(e) => e.nativeEvent.isTrusted && void approveDay(day, list)} data-testid="outbox-approve-day">
                Approve all {list.length} posts for {new Date(`${day}T12:00`).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}
              </button>
            ))}
          <div className="agenda-rows">
            {items.map((it) => (
              <Item key={it.id} it={it} onChange={read} />
            ))}
          </div>
        </section>
      )}
      <OutboxSetup />
    </>
  );
}
