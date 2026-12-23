// Pipelines: "Ask me on my phone" (2026-12-11). Any approval a pipeline asks for (an Approve checkpoint, a step's "Ask
// me before it sends" card) can also go to the person's phone: a notification with the title and the key details, and
// Approve / Reject (plus a short reply when the step asks for one) in the phone app. Whichever device answers first
// decides; the other shows it as already decided. The step waits up to its time limit, then does what its Advanced
// settings say (by default: reject and tell the person).
//
// The decision itself never happens in the page: the channel (electron/core/tools/outbox/approvals/index.cjs) takes it only from a real
// click on the PC's card or from the phone app's signed answer, so a pipeline, the AI or a file edit can't approve.
// Pure apart from the channel, which the app sets (lib/phoneApprovals.ts) and the tests replace.
import type { FieldSpec } from './types';
import { allSpecs, registerSpec } from './specs';

export interface PhoneOpts {
  urgent: boolean;
  /** Ask for a short reply with the answer. */
  reply: boolean;
  /** Minutes to wait (0: as long as it takes). */
  timeoutMin: number;
  onTimeout: 'reject' | 'stop' | 'wait';
}
/** A request as the channel gives it back once decided (electron/core/tools/outbox/approvals/core.cjs). */
export interface PhoneDecided {
  id: string;
  status: 'approved' | 'rejected' | 'timeout' | 'cancelled' | 'waiting';
  decided: null | { by: 'pc' | 'phone' | 'timeout' | 'cancel'; decision: 'approve' | 'reject' | 'stop' | 'cancel'; at: number; reply?: string; answer?: any; device?: string };
}
export interface PhoneChannel {
  open(input: { kind: string; title: string; message: string; rows: any[]; urgent: boolean; reply: boolean; timeoutMin: number; onTimeout: string; source: Record<string, any> }): Promise<{ id: string; phone: { ready: boolean; why?: string } }>;
  /** Resolves once the request is decided (by either device, the time limit, or cancel). */
  wait(id: string): Promise<PhoneDecided>;
  cancel(id: string): Promise<void> | void;
}
let channel: PhoneChannel | null = null;
export const setPhoneChannel = (c: PhoneChannel | null) => (channel = c);
export const phoneChannel = () => channel;

/** A step's phone settings, or null when it doesn't ask on the phone. */
export function phoneOptsOf(c: Record<string, any> | undefined): PhoneOpts | null {
  if (!c?.askPhone) return null;
  const t = Number(c.phoneTimeout);
  return {
    urgent: !!c.phoneUrgent,
    reply: !!c.phoneReply,
    timeoutMin: Number.isFinite(t) && t >= 0 ? Math.min(t, 60 * 24 * 14) : 60,
    onTimeout: c.phoneOnTimeout === 'stop' || c.phoneOnTimeout === 'wait' ? c.phoneOnTimeout : 'reject'
  };
}

/** Why the phone can't get it yet, in plain words (the PC card still works). */
export const phoneWhy = (why?: string) =>
  why === 'no-cloud'
    ? 'Your phone can’t get it: Kea cloud isn’t on for this PC.'
    : why === 'no-phone'
      ? 'No phone is set up for approvals yet: open Kea on your phone → Approvals, then trust it here.'
      : why
        ? 'Your phone can’t get it right now.'
        : '';

/** The settings: "Ask me on my phone" plus its Advanced options. `show`: when the switch itself shows. */
export function phoneFields(show: FieldSpec['showIf']): FieldSpec[] {
  const on = { key: 'askPhone', equals: true };
  return [
    {
      key: 'askPhone',
      type: 'toggle',
      label: 'Ask me on my phone',
      default: false,
      ...(show ? { showIf: show } : {}),
      help: 'Your phone gets a notification with what to approve, and Approve and Reject buttons in Kea. The card shows here too: whichever you answer first decides.'
    },
    { key: 'phoneUrgent', type: 'toggle', label: 'Urgent (notify even in quiet hours)', default: false, advanced: true, showIf: on, help: 'Off: during your phone’s quiet hours the notification waits until they end.' },
    { key: 'phoneReply', type: 'toggle', label: 'Let me add a short reply', default: false, advanced: true, showIf: on, help: 'A text box under Approve and Reject; what you type goes on with the items as approvalReply.' },
    { key: 'phoneTimeout', type: 'number', label: 'Wait this long (minutes)', default: 60, min: 0, max: 20160, advanced: true, showIf: on, help: '0: wait as long as it takes.' },
    {
      key: 'phoneOnTimeout',
      type: 'select',
      label: 'If there’s no answer in time',
      default: 'reject',
      advanced: true,
      showIf: on,
      options: [
        { value: 'reject', label: 'Reject it and tell me' },
        { value: 'stop', label: 'Stop the run' },
        { value: 'wait', label: 'Keep waiting' }
      ]
    }
  ];
}

/** Add the phone settings to the Checkpoint (Approve mode) and to every step with "Ask me before it sends". */
export function addPhoneFields() {
  for (const s of allSpecs()) {
    if (s.fields.some((f) => f.key === 'askPhone')) continue;
    // (The card says so too: "… · also on your phone".)
    const summary = s.summary && ((c: Record<string, any>) => `${s.summary!(c)}${c.askPhone && (s.type === 'checkpoint' ? c.mode === 'approve' : c.askFirst !== false) ? ' · also on your phone' : ''}`);
    if (s.type === 'checkpoint') registerSpec({ ...s, summary, fields: [...s.fields, ...phoneFields({ key: 'mode', equals: 'approve' })] });
    else if (s.fields.some((f) => f.key === 'askFirst')) registerSpec({ ...s, summary, fields: [...s.fields, ...phoneFields({ key: 'askFirst', equals: true })] });
  }
}

// ---------- At run time ----------
type Ask = (req: any) => Promise<any>;
/** What the step's card answer becomes when the decision came from the channel. */
export function answerOf(r: PhoneDecided, rows: { key: string }[], opts: PhoneOpts) {
  const d = r.decided;
  if (!d || r.status === 'cancelled') throw new Error('Stopped.');
  if (d.by === 'timeout') {
    if (d.decision === 'stop') throw new Error(`No answer within ${opts.timeoutMin} minutes, so the run stopped.`);
    return { files: [], approval: { decisions: Object.fromEntries(rows.map((x) => [x.key, 'reject'])) }, phone: { by: 'timeout' } };
  }
  if (d.by === 'pc' && d.answer?.decisions) return { files: [], approval: d.answer, phone: { by: 'pc', ...(d.reply ? { reply: d.reply } : {}) } };
  const v = d.decision === 'approve' ? 'approve' : 'reject';
  return { files: [], approval: { decisions: Object.fromEntries(rows.map((x) => [x.key, v])) }, phone: { by: d.by, ...(d.reply ? { reply: d.reply } : {}), ...(d.device ? { device: d.device } : {}) } };
}

/**
 * A step's ctx.ask that also asks on the phone when the step says so: approval cards only (other questions, such as
 * a file to attach, stay on the PC). The card on the PC carries the request's id, so its buttons decide through the
 * channel too; only the channel's decision counts.
 */
export function phoneAware(ask: Ask, config: Record<string, any> | undefined, step: string): Ask {
  const opts = phoneOptsOf(config);
  if (!opts) return ask;
  return async (req) => {
    const ch = channel;
    if (!req?.approve || !ch) return ask(req);
    const a = req.approve;
    const opened = await ch.open({ kind: a.kind, title: `${step}: ${a.what}`, message: req.message, rows: a.rows, urgent: opts.urgent, reply: opts.reply, timeoutMin: opts.onTimeout === 'wait' ? 0 : opts.timeoutMin, onTimeout: opts.onTimeout, source: { type: 'pipeline', step } });
    const askP = ask({ ...req, approve: { ...a, phone: { id: opened.id, ready: opened.phone.ready, why: opened.phone.why || '', timeoutMin: opts.onTimeout === 'wait' ? 0 : opts.timeoutMin, urgent: opts.urgent, reply: opts.reply } } });
    askP.catch(() => {});
    let r: PhoneDecided;
    try {
      r = await Promise.race([ch.wait(opened.id), askP.then(() => ch.wait(opened.id))]);
    } catch (e) {
      await Promise.resolve(ch.cancel(opened.id)).catch(() => {});
      throw e;
    }
    return answerOf(r, a.rows, opts);
  };
}
