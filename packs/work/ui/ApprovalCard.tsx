// The approval card for an approval an organization's pipeline assigned to me (PipelineAsk.tsx): what a step is about
// to send or write, or the items a checkpoint asks about, each editable, to approve or reject one by one or all at
// once. Nothing is sent until the person approves. (It was the pipeline editor's card until the rebuild's Stage 12;
// organizations whose runner PC has an older Kea still send these, so the card lives on here.)
import { useEffect, useRef, useState } from 'react';
import { Check, FileText, Globe, ListChecks, Mail, MessageSquare, X } from 'lucide-react';
import { openPaths } from '../../../src/core/packs/api/open';
import './approval.css';

/** One field of a row on the card ("To", "Subject", "Body"). */
export interface ApproveField {
  key: string;
  label: string;
  value: string;
  long?: boolean;
  editable?: boolean;
}
/** One thing to approve: an email, a post, a request, an item. */
export interface ApproveRow {
  key: string;
  title: string;
  fields: ApproveField[];
  files?: string[];
}
export interface ApproveAnswer {
  /** By row key. A row with no decision counts as rejected. */
  decisions: Record<string, 'approve' | 'reject'>;
  /** Changed field values, by row key then field key. */
  edits?: Record<string, Record<string, string>>;
}
export interface PendingAsk {
  message: string;
  approve: { step: string; what: string; kind: 'email' | 'post' | 'http' | 'items'; rows: ApproveRow[]; each: boolean };
  answer(a: { approval: ApproveAnswer }): void;
}

const fileName = (p: string) => p.split(/[\\/]/).pop() || p;
const ICON = { email: Mail, post: MessageSquare, http: Globe, items: ListChecks };
const SHOWN = 20;

export function ApprovalCard({ ask }: { ask: PendingAsk }) {
  const a = ask.approve;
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
  const answer = (approveKeys: Set<string>) =>
    ask.answer({ approval: { decisions: Object.fromEntries(a.rows.map((r) => [r.key, approveKeys.has(r.key) ? 'approve' : 'reject'])) as Record<string, 'approve' | 'reject'>, edits } });
  const chosen = a.each ? a.rows.filter((r) => on.has(r.key)).length : a.rows.length;
  const noun = a.kind === 'email' ? 'Send' : a.kind === 'post' ? 'Send' : 'Approve';
  return (
    <div className="fl-ask fl-approve" data-testid="flow-approve" ref={box} role="group" aria-label="Approve before it’s sent">
      <div className="fl-approve-head">
        <Icon size={15} />
        <b>{ask.message}</b>
      </div>
      <div className="fl-help">Nothing is sent until you approve. You can change anything below first{a.each ? ', and untick what shouldn’t go' : ''}.</div>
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
      <div className="fl-ask-actions">
        {a.each && a.rows.length > 1 && (
          <button className="btn sm ghost" onClick={() => setOn(on.size === a.rows.length ? new Set() : new Set(a.rows.map((r) => r.key)))}>
            {on.size === a.rows.length ? 'Untick all' : 'Tick all'}
          </button>
        )}
        <span className="tb-spacer" />
        <button className="btn sm" onClick={() => answer(new Set())} data-testid="approve-reject">
          <X size={13} /> {a.rows.length > 1 ? 'Reject all' : 'Reject'}
        </button>
        <button className="btn primary sm" disabled={!chosen} onClick={() => answer(a.each ? on : new Set(a.rows.map((r) => r.key)))} data-testid="approve-yes">
          <Check size={13} /> {a.each && chosen < a.rows.length ? `${noun} ${chosen} of ${a.rows.length}` : a.rows.length > 1 ? `${noun} all ${a.rows.length}` : noun === 'Send' ? 'Approve and send' : 'Approve'}
        </button>
      </div>
    </div>
  );
}
