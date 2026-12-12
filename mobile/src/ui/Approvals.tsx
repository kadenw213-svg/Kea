// Approvals (2026-12-11): what Kea on the computer asks you to approve (posts in the post queue, emails a pipeline
// wants to send, a pipeline's "Ask me on my phone" checkpoint), with Approve and Reject, and a short reply when the
// step asks for one. Details are read-only here; edit on the computer. Whichever device answers first decides: an item
// already decided on the computer says so.
//
// The first time, this screen makes the phone's own key and shows its code; Kea on the computer shows the same code
// with a Trust button. Until it's trusted there, answers from this phone don't count.
import { useEffect, useState } from 'react';
import { Check, Loader2, ShieldCheck, Smartphone, X } from 'lucide-react';
import type { Model } from '../data/model';
import { answer, keepAnswer, keptAnswers, phoneKey, stateOf, type ApprovalRequest, type PhoneKey } from '../data/approvals';
import { approvalsChanged, onMineChange, setApprovalKey } from '../data/mine';
import { Empty, Screen, Section } from './parts';
import { toast } from '../ui';

const KIND: Record<string, string> = { post: 'Post', email: 'Email', http: 'Request', items: 'Checkpoint', reply: 'Reply' };
const when = (t: number) => new Date(t).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' });
const left = (t: number, now = Date.now()) => {
  const m = Math.round((t - now) / 60000);
  return m <= 0 ? '' : m < 60 ? `${m} min left` : m < 48 * 60 ? `${Math.round(m / 60)} h left` : '';
};

export function Approvals({ m, onClose }: { m: Model; onClose(): void }) {
  const [key, setKey] = useState<PhoneKey | null>(null);
  const [, redraw] = useState(0);
  useEffect(() => {
    phoneKey()
      .then((k) => {
        setKey(k);
        setApprovalKey({ jwk: k.jwk, name: 'Kea on Android' });
      })
      .catch((e) => toast(e));
    return onMineChange(() => redraw((n) => n + 1));
  }, []);
  const f = m.feed.approvals;
  const mine = keptAnswers();
  const trusted = !!(key && f?.phones.includes(key.code));
  const list = (f?.requests || []).slice().sort((a, b) => b.createdAt - a.createdAt);
  const waiting = list.filter((r) => stateOf(r, mine).kind === 'waiting' || stateOf(r, mine).kind === 'sent');
  const done = list.filter((r) => !waiting.includes(r));
  return (
    <Screen title="Approvals" sub={waiting.length ? `${waiting.length} waiting` : 'Nothing waiting'} onClose={onClose}>
      {!trusted && (
        <div className="card ap-trust" data-testid="approvals-trust">
          <ShieldCheck size={20} />
          <div>
            <b>Trust this phone on your computer</b>
            <p className="muted">
              In Kea on your computer, open Pipelines: it asks to trust a phone, with a code. Click Trust only if it’s this code:
            </p>
            <div className="ap-code">{key ? key.code : <Loader2 size={16} className="spin" />}</div>
            <p className="muted">Until then, answers you give here don’t count. Kea cloud carries everything between the two.</p>
          </div>
        </div>
      )}
      {!f && <Empty title="No approvals yet">When a pipeline or the post queue on your computer needs your OK, it shows up here.</Empty>}
      {waiting.length > 0 && <Section title="Waiting for you" count={waiting.length} />}
      {waiting.map((r) => (
        <Request key={r.id} r={r} k={key} trusted={trusted} />
      ))}
      {done.length > 0 && <Section title="Decided" />}
      {done.slice(0, 20).map((r) => (
        <Request key={r.id} r={r} k={key} trusted={trusted} />
      ))}
      <p className="muted ap-foot">
        <Smartphone size={13} /> Whichever answers first, this phone or the computer, decides.
      </p>
    </Screen>
  );
}

function Request({ r, k, trusted }: { r: ApprovalRequest; k: PhoneKey | null; trusted: boolean }) {
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const st = stateOf(r, keptAnswers());
  const go = async (d: 'approve' | 'reject') => {
    if (!k) return;
    setBusy(true);
    try {
      keepAnswer(r.id, await answer(k, r, d, reply));
      approvalsChanged();
    } catch (e) {
      toast(e);
    } finally {
      setBusy(false);
    }
  };
  const timeLeft = r.expiresAt ? left(r.expiresAt) : '';
  return (
    <div className={`card ap-req ${st.kind}`} data-testid="approval">
      <div className="ap-head">
        <span className="chip">{KIND[r.kind] || 'Approve'}</span>
        {r.urgent && <span className="chip ap-urgent">Urgent</span>}
        <span className="muted ap-when">{timeLeft || when(r.createdAt)}</span>
      </div>
      <b className="ap-title">{r.title}</b>
      {r.message && <p className="muted ap-msg">{r.message}</p>}
      {r.rows.slice(0, 10).map((row) => (
        <div key={row.key} className="ap-row">
          {r.rows.length > 1 && <b>{row.title}</b>}
          {row.fields.map((x, i) => (
            <div key={i} className="ap-field">
              <span className="muted">{x.label}</span>
              <span>{x.value}</span>
            </div>
          ))}
        </div>
      ))}
      {r.rows.length > 10 && <p className="muted">And {r.rows.length - 10} more: see them on your computer.</p>}
      {st.kind === 'waiting' ? (
        <>
          {r.reply && <input className="input ap-reply" value={reply} onChange={(e) => setReply(e.target.value)} placeholder={r.reply.label || 'A short reply (optional)'} maxLength={500} />}
          <div className="ap-actions">
            <button className="btn ghost" disabled={busy || !k} onClick={() => go('reject')} data-testid="approval-reject">
              <X size={16} /> Reject
            </button>
            <button className="btn primary" disabled={busy || !k} onClick={() => go('approve')} data-testid="approval-approve">
              {busy ? <Loader2 size={16} className="spin" /> : <Check size={16} />} Approve
            </button>
          </div>
          {!trusted && <p className="muted">This phone isn’t trusted on your computer yet, so an answer from here won’t count.</p>}
        </>
      ) : (
        <p className={`ap-state ${st.kind}`}>{st.text}</p>
      )}
    </div>
  );
}
