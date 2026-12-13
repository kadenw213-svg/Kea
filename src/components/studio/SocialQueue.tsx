// The post queue (2026-12-11), in Studio under "Waiting for you": every post Claude or a pipeline made, from every
// folder that has one, waiting for the person's Approve. Each card shows the video or picture, the caption and when it
// goes out, with one main action (Approve) and the rest in its ⋯ menu (Edit caption, Reschedule, Reject). "Approve
// all for <day>" approves that day's posts in one click, but only from a click here. Posted ones show their link and
// what they did; failed ones say why in plain words, with Try again.
//
// Approving only works from a real click or tap on these buttons: the main process checks that the press came from
// the person (electron/approvals/userAction.cjs), so nothing a pipeline, the AI or a script does here can approve.
// The phone's own approvals (and trusting a phone) are in the "Approvals on your phone" panel below the queue.
import { useEffect, useMemo, useState } from 'react';
import { CalendarClock, Check, ExternalLink, Film, Zap, MessageSquareReply, MoreHorizontal, Pencil, RotateCcw, Send, Smartphone, X } from 'lucide-react';
import { api, type SocialQueueItem, type ApprovalPhones, type SocialAutoGrant } from '../../lib/api';
import { MenuButton } from '../Popover';
import { ask, toast } from '../../store';
import './social.css';

const errText = (e: any) => String(e?.message || e).replace(/^Error: /, '');
const isVideo = (p: string) => /\.(mp4|mov|m4v|webm|mkv|avi)$/i.test(p);
const dayOf = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const dayLabel = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  const t = new Date(y, m - 1, d);
  const today = new Date();
  const diff = Math.round((t.getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 864e5);
  if (diff === 0) return 'today';
  if (diff === 1) return 'tomorrow';
  return t.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
};
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
/** For <input type="datetime-local">. */
const localInput = (iso: string) => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
const NAMES: Record<string, string> = { youtube: 'YouTube', instagram: 'Instagram', tiktok: 'TikTok', facebook: 'Facebook', threads: 'Threads', linkedin: 'LinkedIn', x: 'X' };
const STATUS: Record<SocialQueueItem['status'], string> = { waiting: 'Waiting for you', approved: 'Approved', posting: 'Posting…', posted: 'Posted', failed: 'Didn’t post', rejected: 'Rejected' };

type Row = SocialQueueItem & { folder: string };

function useQueue() {
  const [rows, setRows] = useState<Row[] | null>(null);
  useEffect(() => {
    if (!api.social) return;
    let live = true;
    const load = () =>
      api.social!.list().then((r) => {
        if (live && r.ok) setRows(r.value.flatMap((f) => f.items.map((it) => ({ ...it, folder: f.folder }))));
      });
    load();
    const off = api.social.onChanged(() => load());
    return () => {
      live = false;
      off();
    };
  }, []);
  return rows;
}

function Media({ it }: { it: Row }) {
  const path = it.media[0];
  const url = useMemo(() => {
    if (!path) return '';
    try {
      return api.video.mediaUrl(path);
    } catch {
      return '';
    }
  }, [path]);
  if (it.kind === 'reply')
    return (
      <span className="sq-thumb text" aria-hidden>
        <MessageSquareReply size={18} />
      </span>
    );
  if (!path && it.mediaUrls?.length) return <img className="sq-thumb" src={it.mediaUrls[0]} alt="" loading="lazy" />;
  if (!url)
    return (
      <span className="sq-thumb text" aria-hidden>
        <Send size={16} />
      </span>
    );
  return isVideo(path) ? <video className="sq-thumb" src={url} muted preload="metadata" aria-label="Video" /> : <img className="sq-thumb" src={url} alt="" loading="lazy" />;
}

/**
 * Posting without asking (Kea 0.167): the person lets one pipeline post to one platform and account by itself, up to a
 * number a day. Asked here, with a real click (the main process checks it), never by a pipeline or the AI.
 */
async function allowAuto(it: Row) {
  const name = NAMES[it.platform] || it.platform;
  const pick = await ask(
    `Let “${it.madeBy?.name}” post to ${name} without asking?`,
    `Its ${name} posts${it.account ? ` on ${it.account}` : ''} will be approved as they arrive and posted at their time, without waiting for you. You can stop this any time under Post queue → Posting without asking. How many a day at most?`,
    [
      { id: 'no', label: 'Cancel' },
      { id: '3', label: '3 a day' },
      { id: '10', label: '10 a day', primary: true },
      { id: '30', label: '30 a day' }
    ]
  );
  if (!pick || pick === 'no' || !api.social?.allowAuto) return;
  await act(api.social.allowAuto({ pipeline: it.madeBy!.name!, platform: it.platform, account: it.account, perDay: Number(pick) }), `“${it.madeBy?.name}” now posts to ${name} without asking, up to ${pick} a day. Posts already waiting still need your Approve.`);
}

async function act(p: Promise<{ ok: boolean; error?: string }>, done?: string) {
  try {
    const r = await p;
    if (!r.ok) toast(r.error || 'That didn’t work.', 'error');
    else if (done) toast(done);
  } catch (e) {
    toast(errText(e), 'error');
  }
}

function Card({ it }: { it: Row }) {
  const [edit, setEdit] = useState<null | 'caption' | 'time'>(null);
  const [caption, setCaption] = useState(it.caption);
  const [at, setAt] = useState(localInput(it.scheduledAt));
  const s = api.social!;
  const name = NAMES[it.platform] || it.platform;
  const fmt = it.kind === 'reply' ? 'reply' : it.format;
  const media = it.media.length > 1 ? ` · ${it.media.length} files` : '';
  const past = Date.parse(it.scheduledAt) <= Date.now();
  return (
    <div className={`sq-card ${it.status}`} data-testid="social-item" data-status={it.status}>
      <Media it={it} />
      <div className="sq-body">
        <div className="sq-top">
          <b>
            {name} {fmt}
          </b>
          <span className={`sq-chip ${it.status}`}>{STATUS[it.status]}</span>
          <span className="sq-when" title={new Date(it.scheduledAt).toLocaleString()}>
            {it.status === 'posted' && it.result?.at ? `${dayLabel(dayOf(it.result.at))}, ${timeOf(it.result.at)}` : past && (it.status === 'waiting' || it.status === 'approved') ? 'as soon as approved' : `${dayLabel(dayOf(it.scheduledAt))}, ${timeOf(it.scheduledAt)}`}
            {media}
          </span>
        </div>
        {it.kind === 'reply' && it.replyTo && (
          <div className="sq-reply-to">
            Reply to {it.replyTo.author || 'a comment'}: “{it.replyTo.text}”
          </div>
        )}
        {edit === 'caption' ? (
          <div className="sq-edit">
            <textarea value={caption} onChange={(e) => setCaption(e.target.value)} rows={3} aria-label="Caption" autoFocus />
            <div className="sq-edit-row">
              <button className="btn sm primary" onClick={() => (setEdit(null), act(s.editCaption(it.folder, it.id, caption), 'Caption saved. It waits for your Approve again.'))}>
                Save
              </button>
              <button className="btn sm ghost" onClick={() => (setEdit(null), setCaption(it.caption))}>
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <p className="sq-caption" title={it.caption}>
            {it.title ? <b>{it.title} · </b> : null}
            {it.caption || <i>No caption</i>}
          </p>
        )}
        {edit === 'time' && (
          <div className="sq-edit-row">
            <input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} aria-label="Post at" />
            <button className="btn sm primary" onClick={() => (setEdit(null), act(s.reschedule(it.folder, it.id, new Date(at).toISOString()), 'Moved.'))}>
              Move
            </button>
            <button className="btn sm ghost" onClick={() => setEdit(null)}>
              Cancel
            </button>
          </div>
        )}
        <div className="sq-meta">
          <span>
            {it.madeBy?.name ? `Made by ${it.madeBy.name}` : 'Added by you'}
            {it.account ? ` · ${it.account}` : ''}
            {it.approval?.by ? ` · approved ${it.approval.by === 'phone' ? 'on your phone' : it.approval.by === 'auto' ? 'by itself (you let this pipeline post without asking)' : 'here'}` : ''}
          </span>
          {it.problem && it.status !== 'posted' && it.status !== 'rejected' && <span className="sq-problem">{it.problem}</span>}
          {it.status === 'failed' && it.result?.error && <span className="sq-problem sq-error">{it.result.error}</span>}
          {it.status === 'posted' && it.result?.url && (
            <a className="sq-link" href={it.result.url} target="_blank" rel="noreferrer">
              <ExternalLink size={12} /> Open the post
            </a>
          )}
        </div>
      </div>
      <div className="sq-actions">
        {it.status === 'waiting' && (
          <button className="btn sm primary" onClick={() => act(s.approve(it.folder, it.id), past ? 'Approved. Posting now.' : 'Approved.')} data-testid="social-approve">
            <Check size={13} /> Approve
          </button>
        )}
        {it.status === 'failed' && (
          <button className="btn sm primary" onClick={() => act(s.retry(it.folder, it.id))}>
            <RotateCcw size={13} /> Try again
          </button>
        )}
        {(it.status === 'waiting' || it.status === 'approved' || it.status === 'failed') && (
          <MenuButton
            align="right"
            title="More"
            button={() => (
              <button className="icon-btn sm" aria-label="More">
                <MoreHorizontal size={15} />
              </button>
            )}
          >
            {(close) => (
              <>
                <button className="menu-item" onClick={() => (close(), setEdit('caption'))}>
                  <Pencil size={15} /> Edit caption
                </button>
                <button className="menu-item" onClick={() => (close(), setEdit('time'))}>
                  <CalendarClock size={15} /> Reschedule
                </button>
                <button className="menu-item" onClick={() => (close(), act(s.reject(it.folder, it.id), 'Rejected. It won’t be posted.'))}>
                  <X size={15} /> Reject
                </button>
                {it.madeBy?.kind === 'pipeline' && it.madeBy.name && s.allowAuto && (
                  <button className="menu-item" onClick={() => (close(), void allowAuto(it))} data-testid="social-allow-auto">
                    <Zap size={15} /> Let this pipeline post without asking…
                  </button>
                )}
              </>
            )}
          </MenuButton>
        )}
      </div>
    </div>
  );
}

/** The queue: waiting posts by day (each day with "Approve all"), then the rest. */
export function SocialQueue() {
  const rows = useQueue();
  const [showDone, setShowDone] = useState(false);
  if (!api.social || !rows) return null;
  // (No posts yet: only the phone panel, and only once a phone asks to be trusted or is.)
  if (!rows.length) return <PhonePanel quiet />;
  const open = rows.filter((r) => r.status === 'waiting' || r.status === 'approved' || r.status === 'posting' || r.status === 'failed').sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
  const done = rows.filter((r) => r.status === 'posted' || r.status === 'rejected').sort((a, b) => (b.result?.at || b.scheduledAt).localeCompare(a.result?.at || a.scheduledAt));
  const days = new Map<string, Row[]>();
  for (const r of open) {
    const d = Date.parse(r.scheduledAt) <= Date.now() ? dayOf(new Date().toISOString()) : dayOf(r.scheduledAt);
    days.set(d, [...(days.get(d) || []), r]);
  }
  const waiting = open.filter((r) => r.status === 'waiting').length;
  return (
    <section className="sq" data-testid="social-queue">
      <h3 className="sd-h">
        <Film size={15} /> Post queue
        {waiting > 0 && <span className="sq-count">{waiting} waiting</span>}
      </h3>
      <p className="sq-lead">Posts wait here until you approve them, here or on your phone, unless you let their pipeline post without asking (⋯ on a post). Kea posts each at its time from this PC.</p>
      {[...days].map(([day, list]) => {
        const wait = list.filter((r) => r.status === 'waiting');
        const folders = [...new Set(wait.map((r) => r.folder))];
        return (
          <div key={day} className="sq-day">
            <div className="sq-day-head">
              <span>{dayLabel(day)[0].toUpperCase() + dayLabel(day).slice(1)}</span>
              {wait.length > 1 && (
                <button className="btn sm ghost" onClick={() => folders.forEach((f) => act(api.social!.approveDay(f, day), `Approved ${wait.length} posts for ${dayLabel(day)}.`))} data-testid="social-approve-day">
                  <Check size={13} /> Approve all {wait.length} for {dayLabel(day)}
                </button>
              )}
            </div>
            {list.map((it) => (
              <Card key={`${it.folder}|${it.id}`} it={it} />
            ))}
          </div>
        );
      })}
      {done.length > 0 && (
        <button className="btn sm ghost sq-more" onClick={() => setShowDone(!showDone)}>
          {showDone ? 'Hide' : 'Show'} posted and rejected ({done.length})
        </button>
      )}
      {showDone && done.slice(0, 30).map((it) => <Card key={`${it.folder}|${it.id}`} it={it} />)}
      <AutoPanel />
      <PhonePanel />
    </section>
  );
}

/** The pipelines allowed to post without asking, each with Stop. */
function AutoPanel() {
  const [list, setList] = useState<SocialAutoGrant[]>([]);
  useEffect(() => {
    const load = () => api.social?.autoList?.().then((r) => r.ok && setList(r.value || [])).catch(() => {});
    load();
    return api.social?.onChanged(() => load());
  }, []);
  if (!list.length) return null;
  return (
    <div className="sq-auto" data-testid="social-auto">
      <h4>Posting without asking</h4>
      {list.map((g) => (
        <div key={g.id} className="sq-auto-row">
          <span>
            <b>{g.pipeline}</b> → {NAMES[g.platform] || g.platform}
            {g.account ? ` (${g.account})` : ''}, up to {g.perDay} a day
          </span>
          <button className="btn sm ghost" onClick={() => act(api.social!.stopAuto!(g.id), `“${g.pipeline}” asks again before posting.`)}>
            Stop
          </button>
        </div>
      ))}
    </div>
  );
}

/**
 * Approvals on your phone: which phones Kea trusts, and a new one waiting to be trusted. A phone is trusted only after
 * the person compares its code with the one in the phone app and clicks Trust here.
 */
export function PhonePanel({ quiet = false }: { quiet?: boolean }) {
  const [p, setP] = useState<ApprovalPhones | null>(null);
  useEffect(() => {
    if (!api.approvals) return;
    let live = true;
    const load = () => api.approvals!.phones().then((r) => live && r.ok && setP(r.value));
    load();
    const off = api.approvals.onChanged(() => load());
    const t = setInterval(load, 15000);
    return () => {
      live = false;
      off();
      clearInterval(t);
    };
  }, []);
  if (!p || (quiet && !p.trusted.length && !p.waiting.length)) return null;
  return (
    <div className="sq-phone" data-testid="phone-approvals">
      <Smartphone size={15} />
      <div className="sq-phone-text">
        {p.trusted.length ? (
          <span>
            Approvals also go to {p.trusted.map((x) => x.name || 'your phone').join(' and ')}.{' '}
            {p.trusted.map((x) => (
              <button key={x.id} className="link-btn" onClick={() => act(api.approvals!.forgetPhone(x.id), 'That phone can’t approve any more.')}>
                Stop using {x.name || 'it'}
              </button>
            ))}
          </span>
        ) : p.why === 'no-cloud' ? (
          <span>To approve on your phone, turn on Kea cloud (Settings → Kea cloud) and sign in to the Kea phone app.</span>
        ) : (
          <span>To approve on your phone, open Approvals in the Kea phone app. It shows a code to trust here.</span>
        )}
        {p.waiting.map((x) => (
          <span key={x.id} className="sq-phone-new">
            {x.name || 'A phone'} asks to approve for you, with the code <b>{x.id}</b>. Trust it only if your phone shows the same code.
            <button className="btn sm primary" onClick={() => act(api.approvals!.trustPhone(x.id), 'Trusted. Approvals go to that phone now.')} data-testid="phone-trust">
              Trust
            </button>
          </span>
        ))}
      </div>
    </div>
  );
}

