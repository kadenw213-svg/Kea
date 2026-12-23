// The approval card (Kea 0.137): what a step is about to send or write (emails, chat posts, web requests) or the items
// an Approve checkpoint asks about, each editable, to approve or reject one by one or all at once. Nothing is sent until
// the person approves. Shown in the Runs panel and, for background runs, in Studio (AskPanel in RunLog.tsx).
import { useEffect, useRef, useState } from 'react';
import { Check, FileText, Globe, ListChecks, Mail, MessageSquare, Smartphone, X } from 'lucide-react';
import { openPaths } from '../../../../src/core/packs/api/open';
import { api } from '../../../../src/core/packs/api/api';
import { toast } from '../../../../src/core/packs/api/store';
import { phoneWhy } from '../../lib/phoneApproval';
import type { PendingAsk } from '../../lib/runner';
import type { ApproveRow } from '../../lib/approval';

const fileName = (p: string) => p.split(/[\\/]/).pop() || p;
const ICON = { email: Mail, post: MessageSquare, http: Globe, items: ListChecks };
const SHOWN = 20;

export function ApprovalCard({ ask }: { ask: PendingAsk }) {
  const a = ask.approve!;
  const [on, setOn] = useState<Set<string>>(() => new Set(a.rows.map((r) => r.key)));
  const [edits, setEdits] = useState<Record<string, Record<string, string>>>({});
  const [all, setAll] = useState(a.rows.length <= SHOWN);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.scrollIntoView({ block: 'nearest' });
  }, []);
  const Icon = ICON[a.kind] || ListChecks;
  const valueOf = (r: ApproveRow, key: string) => edits[r.key]?.[key] ?? r.fields.find((f) => f.key === key)?.value ?? '';
  const edit = (r: ApproveRow, key: string, v: string) => setEdits((e) => ({ ...e, [r.key]: { ...(e[r.key] || {}), [key]: v } }));
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const answer = (approveKeys: Set<string>) => {
    const approval = { decisions: Object.fromEntries(a.rows.map((r) => [r.key, approveKeys.has(r.key) ? 'approve' : 'reject'])) as Record<string, 'approve' | 'reject'>, edits };
    if (!a.phone) return ask.answer({ files: [], approval });
    // (Also on the phone: the decision goes through Kea's approvals, which take it only from this real click, and the
    // first device to answer wins. The card closes when the decision comes back.)
    setBusy(true);
    api.approvals
      ?.decide(a.phone.id, { decision: approveKeys.size ? 'approve' : 'reject', answer: approval, ...(reply.trim() ? { reply: reply.trim() } : {}) })
      .then((r) => {
        if (!r.ok) toast(r.error, 'error');
        else if (!r.value.ok && r.value.request?.decided) toast(`Already decided ${r.value.request.decided.by === 'phone' ? 'on your phone' : 'here'}.`);
      })
      .finally(() => setBusy(false));
  };
  const chosen = a.each ? a.rows.filter((r) => on.has(r.key)).length : a.rows.length;
  const noun = a.kind === 'email' ? 'Send' : a.kind === 'post' ? 'Send' : 'Approve';
  return (
    <div className="fl-ask fl-approve" data-testid="flow-approve" ref={box} role="group" aria-label="Approve before it’s sent">
      <div className="fl-approve-head">
        <Icon size={15} />
        <b>{ask.message}</b>
      </div>
      <div className="fl-help">Nothing is sent until you approve. You can change anything below first{a.each ? ', and untick what shouldn’t go' : ''}.</div>
      {a.phone && (
        <div className="fl-approve-phone" data-testid="approve-phone">
          <Smartphone size={13} />
          <span>{a.phone.ready ? `Also on your phone${a.phone.urgent ? ' (urgent)' : ''}: whichever answers first decides.${a.phone.timeoutMin ? ` Waits ${a.phone.timeoutMin} min.` : ''}` : phoneWhy(a.phone.why)}</span>
        </div>
      )}
      <div className="fl-approve-rows">
        {(all ? a.rows : a.rows.slice(0, SHOWN)).map((r) => (
          <div key={r.key} className={`fl-approve-row ${a.each && !on.has(r.key) ? 'off' : ''}`} data-testid="approve-row">
            <div className="fl-approve-title">
              {a.each ? (
                <label className="fl-approve-pick">
                  <input
                    type="checkbox"
                    checked={on.has(r.key)}
                    onChange={(e) => {
                      const next = new Set(on);
                      e.target.checked ? next.add(r.key) : next.delete(r.key);
                      setOn(next);
                    }}
                  />
                  {r.title}
                </label>
              ) : (
                <span>{r.title}</span>
              )}
            </div>
            {r.fields.map((f) => (
              <label key={f.key} className={`fl-approve-field ${f.long ? 'long' : ''}`}>
                <span className="fl-approve-k">{f.label}</span>
                {!f.editable ? (
                  <span className="fl-approve-v">{f.value || <i className="fl-help">(empty)</i>}</span>
                ) : f.long ? (
                  <textarea className="input" rows={Math.min(10, Math.max(3, valueOf(r, f.key).split('\n').length + 1))} value={valueOf(r, f.key)} onChange={(e) => edit(r, f.key, e.target.value)} />
                ) : (
                  <input className="input sm" value={valueOf(r, f.key)} onChange={(e) => edit(r, f.key, e.target.value)} />
                )}
              </label>
            ))}
            {!!r.files?.length && (
              <div className="fl-approve-files">
                <span className="fl-approve-k">Attached</span>
                {r.files.map((p) => (
                  <button key={p} className="btn sm ghost" onClick={() => openPaths([p])} title={p}>
                    <FileText size={13} /> {fileName(p)}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
        {!all && (
          <button className="btn sm ghost" onClick={() => setAll(true)}>
            Show all {a.rows.length}
          </button>
        )}
      </div>
      {a.phone?.reply && <input className="input sm fl-approve-reply" placeholder="Reply (optional)" value={reply} onChange={(e) => setReply(e.target.value)} />}
      <div className="fl-ask-actions">
        {a.each && a.rows.length > 1 && (
          <button className="btn sm ghost" onClick={() => setOn(on.size === a.rows.length ? new Set() : new Set(a.rows.map((r) => r.key)))}>
            {on.size === a.rows.length ? 'Untick all' : 'Tick all'}
          </button>
        )}
        <span className="tb-spacer" />
        <button className="btn sm" disabled={busy} onClick={() => answer(new Set())} data-testid="approve-reject">
          <X size={13} /> {a.rows.length > 1 ? 'Reject all' : 'Reject'}
        </button>
        <button className="btn primary sm" disabled={!chosen || busy} onClick={() => answer(a.each ? on : new Set(a.rows.map((r) => r.key)))} data-testid="approve-yes">
          <Check size={13} /> {a.each && chosen < a.rows.length ? `${noun} ${chosen} of ${a.rows.length}` : a.rows.length > 1 ? `${noun} all ${a.rows.length}` : noun === 'Send' ? 'Approve and send' : 'Approve'}
        </button>
      </div>
    </div>
  );
}
