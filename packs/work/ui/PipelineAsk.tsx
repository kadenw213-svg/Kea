// An approval a pipeline assigned to me (Kea 0.138): opened from the to-do box (or an Alerts notification). It shows the
// same approval card as a run on this PC (ApprovalCard), filled from the organization's server; my decision goes back
// there (POST /v1/orgs/:id/pipelines/asks/:aid/decide) and the run on the organization's runner PC goes on.
import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { api } from '../../../src/core/packs/api/api';
import { toast } from '../../../src/core/packs/api/store';
import { ApprovalCard } from '../../pipelines/ui/flow/ApprovalCard';
import { RUNNER, type ApproveAnswer } from '../../pipelines/lib/approval';
import '../../pipelines/ui/flow/flow.css';

export interface AskRef {
  orgId: string;
  askId: string;
}
const open = new Set<(r: AskRef) => void>();
let pending: AskRef | null = null;
/** Open the approval card for one assigned approval (kept until the to-do box shows, when Work isn't open yet). */
export const openPipelineAsk = (r: AskRef) => {
  if (open.size) open.forEach((f) => f(r));
  else pending = r;
};

export function PipelineAskHost({ onDone }: { onDone?: () => void }) {
  const [ref, setRef] = useState<AskRef | null>(null);
  const [ask, setAsk] = useState<any>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const f = (r: AskRef) => setRef(r);
    open.add(f);
    if (pending) (setRef(pending), (pending = null));
    const onEvent = (e: Event) => f((e as CustomEvent).detail);
    window.addEventListener('kea:pipeline-ask', onEvent);
    return () => (open.delete(f), window.removeEventListener('kea:pipeline-ask', onEvent));
  }, []);
  useEffect(() => {
    if (!ref) return;
    setAsk(null);
    setError('');
    api.hubOrg
      .call('GET', `/v1/orgs/${encodeURIComponent(ref.orgId)}/pipelines/asks/${encodeURIComponent(ref.askId)}`)
      .then((r) => (r.ok ? setAsk(r.value.ask) : setError(r.status === 404 ? 'This approval isn’t there any more, or your organization’s server needs an update.' : r.error)))
      .catch((e) => setError(String(e?.message || e)));
  }, [ref]);
  if (!ref) return null;
  const close = () => (setRef(null), onDone?.());
  const decide = async (a: ApproveAnswer) => {
    const r = await api.hubOrg.call('POST', `/v1/orgs/${encodeURIComponent(ref.orgId)}/pipelines/asks/${encodeURIComponent(ref.askId)}/decide`, { decisions: a.decisions, edits: a.edits || {} });
    if (!r.ok) return toast(r.error, 'error');
    const n = Object.values(a.decisions).filter((d) => d === 'approve').length;
    toast(n ? `${rows.length > 1 ? `Approved ${n} of ${rows.length}.` : 'Approved.'} The pipeline goes on.` : 'Rejected. The pipeline takes its Rejected path.', 'success');
    close();
  };
  const rows = ask?.rows?.length ? ask.rows : [{ key: '_', title: ask?.step || 'This step', fields: [] }];
  return (
    <div className="scrim" role="dialog" aria-modal="true" aria-label="Approve a pipeline step" data-testid="pipeline-ask" onClick={(e) => e.target === e.currentTarget && close()}>
      <div className="dialog wk-plask" style={{ maxWidth: 640, width: 'min(640px, calc(100vw - 32px))', maxHeight: '85vh', overflow: 'auto' }}>
        <header className="wk-plask-head" style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
          <b>{ask ? `${ask.pipeline || 'A pipeline'}: ${ask.step || 'approval'}` : 'Approval'}</b>
          <span className="tb-spacer" />
          <button className="icon-btn sm" aria-label="Close" onClick={close}>
            <X size={15} />
          </button>
        </header>
        {error && <p className="fl-help bad">{error}</p>}
        {!ask && !error && <p className="fl-help">Loading…</p>}
        {ask && ask.status !== 'waiting' && <p className="fl-help">{ask.why === 'deadline' ? 'Its deadline passed, so it was rejected.' : ask.status === 'cancelled' ? 'The run stopped, so this isn’t needed any more.' : `Already decided by ${ask.decidedByName || 'someone'}.`}</p>}
        {ask && ask.status === 'waiting' && (
          <>
            <p className="fl-help">
              {ask.to?.kind === 'role' ? `For ${ask.to.name}. ` : ''}
              {ask.deadlineAt ? `Please decide by ${new Date(ask.deadlineAt).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}.` : ''}
            </p>
            <ApprovalCard
              ask={{
                nodeId: '',
                message: ask.message || 'Check and approve.',
                approve: { step: ask.step, what: ask.message, kind: 'items', rows, each: !!ask.each && rows.length > 1, who: RUNNER },
                answer: (a) => {
                  if (a.approval) decide(rows[0].key === '_' ? { decisions: { _: a.approval.decisions._ } } : a.approval);
                }
              }}
            />
          </>
        )}
      </div>
    </div>
  );
}
