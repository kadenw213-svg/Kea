// What waits for the person, the same wherever alerts are shown (docs/contracts/stage11.md, section 9): a background
// job with a question, and the outbox: everything Kea won't send without a yes. Each outbox item says who it goes to
// and shows the words (which can be changed while it waits), with Approve and Reject as real buttons: the main process
// takes a yes only from a real click on this window (or the trusted phone), never from the AI or a script.
// One that failed says why, with Retry. Nothing is drawn when nothing waits.
import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { toast } from '../../store';
import { jobs, type Job } from '../../lib/api/jobs';
import { outbox, type OutboxItem } from '../../lib/api/brain';
import { timeAgo } from '../../lib/util';
import { showJob } from '../chat/jobLines';
import './shell.css';

const said = (e: any) => toast(String(e?.message || e).replace(/^Error: /, ''), 'error');
/** The ones still in front of the person: waiting for a yes, going out, approved for later, or failed. */
const OPEN = new Set<OutboxItem['status']>(['waiting', 'sending', 'approved', 'failed']);

/** Jobs with a question and the outbox, read once and followed. `count`: how many need the person now. */
export function useNeeds(): { waiting: Job[]; items: OutboxItem[]; count: number; read: () => void } {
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
  return { waiting, items, count: waiting.length + items.filter((i) => i.status === 'waiting' || i.status === 'failed').length, read: () => setTick((n) => n + 1) };
}

const whenOf = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function Item({ it, onChange }: { it: OutboxItem; onChange: () => void }) {
  const [text, setText] = useState(it.text);
  const [busy, setBusy] = useState(false);
  useEffect(() => setText(it.text), [it.text]);
  const waits = it.status === 'waiting';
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
  const by = it.playbookTitle ? `By the playbook “${it.playbookTitle}”` : it.why || '';
  return (
    <div className={`ob ${it.status}`} data-testid="outbox-item" data-status={it.status}>
      <div className="ob-head">
        <span className="ob-title">{it.title}</span>
        {it.to && <span className="ob-to">to {it.to}</span>}
        <span className="ob-when">{it.when ? `goes out ${whenOf(it.when)}` : timeAgo(it.createdAt)}</span>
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
      </div>
    </div>
  );
}

/** "Waiting for you" (jobs with a question) and "Outbox". `needs`: from useNeeds(), when the page already has it. */
export function NeedsYou({ needs }: { needs?: ReturnType<typeof useNeeds> }) {
  const own = useNeeds();
  const { waiting, items, read } = needs || own;
  if (!waiting.length && !items.length) return null;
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
      {items.length > 0 && (
        <section className="agenda-day" data-testid="outbox">
          <h2>Outbox</h2>
          <div className="agenda-rows">
            {items.map((it) => (
              <Item key={it.id} it={it} onChange={read} />
            ))}
          </div>
        </section>
      )}
    </>
  );
}
