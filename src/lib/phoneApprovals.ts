// "Ask me on my phone" in the app (2026-12-11): the pipelines' phone channel (pipelines/phoneApproval.ts) connected to
// the main process (electron/core/tools/outbox/approvals/index.cjs). When either device decides, the run's card on the PC is answered
// with that decision (so it closes), and a request that ran out of time is told about ("Reject it and tell me").
import { api, type ApprovalRequest } from './api';
import { toast } from '../store';
import { setPhoneChannel, type PhoneDecided } from '../../packs/pipelines/lib/phoneApproval';
import { usePipelineRuns } from '../../packs/pipelines/lib/runner';
import { addTold } from '../../packs/pipelines/lib/waiting';

const unwrap = <T,>(r: { ok: true; value: T } | { ok: false; error: string }) => {
  if (!r.ok) throw new Error(r.error);
  return r.value;
};

const waiting = new Map<string, ((r: PhoneDecided) => void)[]>();
let wired = false;

export function wirePhoneApprovals() {
  if (wired || !api.approvals) return;
  wired = true;
  const A = api.approvals;
  A.onDecided((r: ApprovalRequest) => {
    for (const fn of waiting.get(r.id) || []) fn(r as PhoneDecided);
    waiting.delete(r.id);
    // The card on the PC closes with the decision (whoever made it); only the channel's decision counts.
    for (const run of Object.values(usePipelineRuns.getState().runs)) {
      const ask = run.ask;
      if (ask?.approve?.phone?.id === r.id) ask.answer({ files: [] });
    }
    if (r.status === 'timeout' && r.source?.type === 'pipeline') {
      const what = r.onTimeout === 'stop' ? 'the run stopped' : 'it was rejected';
      addTold({ title: 'No answer in time', message: `${r.title}: nobody answered on the phone or here, so ${what}.`, files: [], tabId: '' });
      toast(`${r.title}: no answer in time, so ${what}.`);
    }
  });
  setPhoneChannel({
    open: async (input) => unwrap(await A.open(input)),
    wait: (id) =>
      new Promise<PhoneDecided>((resolve) => {
        waiting.set(id, [...(waiting.get(id) || []), resolve]);
        // (Decided before this listened: ask once.)
        A.get(id)
          .then((r) => {
            if (r.ok && r.value && r.value.status !== 'waiting') {
              waiting.delete(id);
              resolve(r.value as PhoneDecided);
            }
          })
          .catch(() => {});
      }),
    cancel: async (id) => {
      await A.cancel(id).catch(() => {});
    }
  });
}
