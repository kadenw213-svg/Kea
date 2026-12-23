// Pipelines: approvals before anything leaves Kea (Kea 0.137, the business steps). Pure: no app imports, so the tests
// load it directly.
//
// The owner's rule: nothing may ever send without the person's visible approval, unless they turned approval off for
// that step themselves. So:
// - Every step that sends or writes outside Kea (Send email, the chat posts, a Zapier/Make webhook, an HTTP request
//   that writes) has "Ask me before it sends" (ASK_FIRST_FIELD), on by default. A real run then pauses with an approval
//   card: one row per email or post, editable, approved or rejected one by one or all at once.
// - A Checkpoint in "Approve" mode (nodes/approve.ts) shows the same card for what comes in, or for what the next
//   sending step will send, and routes each item to its Approve or Reject output.
// - Items a Checkpoint approved for a sending step carry a signature of exactly what was approved (APPROVED_KEY), so that
//   step sends them without asking a second time; anything changed in between is asked about again.
// - A test run never sends and never waits: sending steps show what they would send.
import type { Item } from './types';
import type { FieldSpec } from './types';

/** One field of a row on the approval card ("To", "Subject", "Body"). */
export interface ApproveField {
  key: string;
  label: string;
  value: string;
  /** A multi-line box. */
  long?: boolean;
  /** The person can change it before approving. */
  editable?: boolean;
}
/** One thing to approve: an email, a post, a request, an item. */
export interface ApproveRow {
  key: string;
  title: string;
  fields: ApproveField[];
  /** Files it carries (attachments). */
  files?: string[];
}
export interface ApproveAsk {
  /** The step that asks, and what it would do ("Send 3 emails"). */
  step: string;
  what: string;
  kind: 'email' | 'post' | 'http' | 'items';
  rows: ApproveRow[];
  /** Rows can be approved one by one (otherwise all or nothing). */
  each: boolean;
  /** Who may approve. Today always the person running the pipeline; org roles slot in here later. */
  who: Approver;
  /** Also sent to the phone (phoneApproval.ts): the channel's request; the card's buttons decide through it. */
  phone?: { id: string; ready: boolean; why: string; timeoutMin: number; urgent: boolean; reply: boolean };
}
export interface ApproveAnswer {
  /** By row key. A row with no decision counts as rejected. */
  decisions: Record<string, 'approve' | 'reject'>;
  /** Changed field values, by row key then field key. */
  edits?: Record<string, Record<string, string>>;
}
export interface Approver {
  kind: 'runner' | 'role' | 'person';
  /** An org role or person id (later). */
  id?: string;
}
export const RUNNER: Approver = { kind: 'runner' };

/**
 * Who may approve (the hook for org roles later): today the person running the pipeline always may. An org build
 * replaces this with a check against the org's roles.
 */
let approverCheck: (who: Approver) => boolean = (who) => who.kind === 'runner';
export function setApproverCheck(fn: ((who: Approver) => boolean) | null) {
  approverCheck = fn || ((who) => who.kind === 'runner');
}
export const canApprove = (who: Approver = RUNNER) => approverCheck(who);

/** The standard "Ask me before it sends" setting every outbound step has. */
export const ASK_FIRST_FIELD: FieldSpec = {
  key: 'askFirst',
  type: 'toggle',
  label: 'Ask me before it sends',
  default: true,
  help: 'On: each real run stops and shows you exactly what will be sent, to approve, change or reject. Off: it sends without asking. A test run never sends.'
};
/** Is approval on for a step? (On unless the person turned it off: a missing setting counts as on.) */
export const asksFirst = (config: Record<string, any> | undefined) => config?.askFirst !== false;

/** The decisions applied: each row with its edited values, approved or not. */
export function decide(rows: ApproveRow[], answer: ApproveAnswer | undefined): { row: ApproveRow; values: Record<string, string>; approved: boolean }[] {
  return rows.map((row) => {
    const edits = answer?.edits?.[row.key] || {};
    const values: Record<string, string> = {};
    for (const f of row.fields) values[f.key] = f.editable && typeof edits[f.key] === 'string' ? edits[f.key] : f.value;
    return { row, values, approved: answer?.decisions?.[row.key] === 'approve' };
  });
}

/** The words for "N things" on the card and in the run log. */
export const countWords = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Ask the person to approve rows (a real run only: a test run never asks). Resolves with each row's decision and
 * values. `ask` is the step's ctx.ask.
 */
export async function askApproval(
  ask: (req: { message: string; approve: ApproveAsk }) => Promise<{ approval?: ApproveAnswer; phone?: { by: string; reply?: string; device?: string } }>,
  a: Omit<ApproveAsk, 'who'> & { who?: Approver; message?: string }
): Promise<ReturnType<typeof decide> & { by?: string; reply?: string; device?: string }> {
  const who = a.who || RUNNER;
  if (!canApprove(who)) throw new Error('You can’t approve this step. Ask the person it’s assigned to.');
  if (!a.rows.length) return [];
  const answer = await ask({ message: a.message || `Check and approve: ${a.what}.`, approve: { step: a.step, what: a.what, kind: a.kind, rows: a.rows, each: a.each, who } });
  // (Who decided, when it also went to the phone: 'pc', 'phone' or 'timeout', and the short reply typed with it.)
  return Object.assign(decide(a.rows, answer.approval), answer.phone ? { by: answer.phone.by, ...(answer.phone.reply ? { reply: answer.phone.reply } : {}), ...(answer.phone.device ? { device: answer.phone.device } : {}) } : {});
}

// ---------- Approved upstream (an Approve checkpoint in front of a sending step) ----------
/** Where an Approve checkpoint marks an item it approved for a sending step: { step, sig, values }. */
export const APPROVED_KEY = '_approved';

/** A short, stable signature of what was approved (so a change after approval is noticed). */
export function signature(values: Record<string, any>): string {
  const s = JSON.stringify(Object.keys(values).sort().map((k) => [k, String(values[k] ?? '')]));
  let h1 = 0x811c9dc5;
  let h2 = 0;
  for (let i = 0; i < s.length; i++) {
    h1 = Math.imul(h1 ^ s.charCodeAt(i), 0x01000193) >>> 0;
    h2 = (h2 * 31 + s.charCodeAt(i)) >>> 0;
  }
  return `${h1.toString(36)}${h2.toString(36)}`;
}
// What was approved lives here, in this run's memory, never in the item alone: an item that arrives with a mark of its
// own (a webhook body with "_approved" in it) proves nothing, so it is asked about like any other.
const approved = new Map<string, Map<string, Record<string, string>>>();
const slot = (execId: string, step: string) => `${execId}\u0000${step}`;

/** Mark an item as approved for a step, with the values the person approved (and maybe changed). */
export function markApproved(it: Item, execId: string, step: string, values: Record<string, string>): Item {
  const sig = signature({ ...values, _n: Math.random().toString(36).slice(2) + Date.now().toString(36) });
  const k = slot(execId, step);
  if (!approved.has(k)) approved.set(k, new Map());
  approved.get(k)!.set(sig, { ...values });
  // (Keep the memory small: only the latest runs' approvals.)
  while (approved.size > 50) approved.delete(approved.keys().next().value as string);
  return { ...it, json: { ...it.json, [APPROVED_KEY]: { step, sig } } };
}
/** The values an item was approved with for this step in this run, or null (then it must be asked about). */
export function approvedValues(it: Item, execId: string, step: string): Record<string, string> | null {
  const a = it?.json?.[APPROVED_KEY];
  if (!a || typeof a !== 'object' || a.step !== step || typeof a.sig !== 'string') return null;
  return approved.get(slot(execId, step))?.get(a.sig) || null;
}
/** An item without the approval mark (what a step gives on, so the mark never travels past the step it was for). */
export function unmarked(it: Item): Item {
  if (!it?.json || !(APPROVED_KEY in it.json)) return it;
  const { [APPROVED_KEY]: _a, ...json } = it.json;
  return { ...it, json };
}
