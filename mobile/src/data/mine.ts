// What this phone changed (checkmarks, read and deleted Inbox items, withdrawn classes, the theme), kept here and sent
// to Kea on the computer in phone.json, which it merges the same way as before the rebuild (packs/school/main/index.cjs
// applyMarks): every change carries its time, and the newer change wins on either side.
export type DoneLog = Record<string, { on: boolean; at: string }>;
export type WithdrawnLog = Record<string, { on: boolean; at: string; by?: string; code?: string }>;

const K = { done: 'kea.doneLog', read: 'kea.read', deleted: 'kea.deleted', withdrawn: 'kea.withdrawn', study: 'kea.studyOut' };
const load = <T,>(k: string, fallback: T): T => {
  try {
    return JSON.parse(localStorage.getItem(k) || 'null') ?? fallback;
  } catch {
    return fallback;
  }
};
const store = (k: string, v: unknown) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {}
};

import { keptAnswers } from './approvals';

const listeners = new Set<() => void>();
export const onMineChange = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));
let sender: ((text: string) => Promise<void>) | null = null;
/** sync/live.ts: how phone.json goes up. */
export const setSender = (fn: (text: string) => Promise<void>) => (sender = fn);
let look: () => { theme: string; at: string } = () => ({ theme: 'dark', at: '' });
export const setLookSource = (fn: typeof look) => (look = fn);
/** The study progress to send (Study fills it in; the computer merges it with devices.mergeStudy). */
let studyOut: () => unknown = () => load(K.study, null);
export const setStudySource = (fn: typeof studyOut) => (studyOut = fn);

/** Approvals (2026-12-11): this phone's public key, once Approvals was opened here (data/approvals.ts). */
const APPROVAL_KEY = 'kea.approvalKeyPub';
export const setApprovalKey = (k: { jwk: unknown; name: string } | null) => {
  if (k) store(APPROVAL_KEY, k);
  else localStorage.removeItem(APPROVAL_KEY);
  sendSoon(0);
};
const approvalParts = () => {
  const key = load<{ jwk: unknown; name: string } | null>(APPROVAL_KEY, null);
  return key ? { approvalKey: key, approvals: keptAnswers() } : {};
};

export const mine = {
  done: () => load<DoneLog>(K.done, {}),
  read: () => load<string[]>(K.read, []),
  deleted: () => load<string[]>(K.deleted, []),
  withdrawn: () => load<WithdrawnLog>(K.withdrawn, {})
};

let timer: any = null;
let retry: any = null;
/** phone.json a moment after the last change (a burst of taps is one write); tried again in a minute if it can't go. */
export function sendSoon(delay = 1500) {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const text = JSON.stringify({
      at: new Date().toISOString(),
      done: mine.done(),
      read: mine.read().slice(-1000),
      deleted: mine.deleted().slice(-1000),
      study: studyOut(),
      look: look(),
      withdrawn: mine.withdrawn(),
      ...approvalParts()
    });
    timer = null;
    (sender ? sender(text) : Promise.reject(new Error('not signed in'))).then(
      () => {
        retry = null;
      },
      () => {
        clearTimeout(retry);
        retry = setTimeout(() => sendSoon(0), 60000);
      }
    );
  }, delay);
}
const changed = () => {
  for (const fn of [...listeners]) fn();
  sendSoon();
};

export function setDone(id: string, on: boolean) {
  const d = mine.done();
  d[id] = { on, at: new Date().toISOString() };
  store(K.done, d);
  changed();
}
export function setRead(ids: string[]) {
  const was = mine.read();
  const next = [...new Set([...was, ...ids])].slice(-2000);
  if (next.length === was.length) return;
  store(K.read, next);
  changed();
}
/** Inbox items are deleted by content (the phone's own checks name them differently from the computer). */
export const inboxKey = (i: { course: string; title: string; body: string }) => `${i.course}|${i.title}|${String(i.body || '').slice(0, 60)}`;
export function setDeleted(keys: string[]) {
  store(K.deleted, [...new Set([...mine.deleted(), ...keys])].slice(-2000));
  changed();
}
export function setWithdrawn(courseId: string, on: boolean, code = '') {
  const d = mine.withdrawn();
  d[courseId] = { on, at: new Date().toISOString(), by: 'student', code };
  store(K.withdrawn, d);
  changed();
}
/** An approval answer was kept (data/approvals.ts keepAnswer): send it now. */
export function approvalsChanged() {
  for (const fn of [...listeners]) fn();
  sendSoon(0);
}
export function saveStudyOut(v: unknown) {
  store(K.study, v);
  sendSoon();
}
/** Send what's waiting now (before signing out), so no checkmark made here is lost. */
export async function flushMine(): Promise<void> {
  if (!timer && !retry) return;
  clearTimeout(timer);
  clearTimeout(retry);
  timer = retry = null;
  const text = JSON.stringify({ at: new Date().toISOString(), done: mine.done(), read: mine.read().slice(-1000), deleted: mine.deleted().slice(-1000), study: studyOut(), look: look(), withdrawn: mine.withdrawn(), ...approvalParts() });
  if (sender) await sender(text).catch(() => {});
}
/** Everything this phone kept (signing out, another account). */
export function forgetMine() {
  clearTimeout(timer);
  clearTimeout(retry);
  timer = retry = null;
  for (const k of Object.values(K)) localStorage.removeItem(k);
  localStorage.removeItem(APPROVAL_KEY);
  localStorage.removeItem('kea.approvalAnswers');
  for (const fn of [...listeners]) fn();
}

/** An item's checkmark: the computer's, unless the phone changed it more recently. */
export function doneOf(it: { id: string; done: string | null }, pcLog: DoneLog | undefined, phone: DoneLog): string | null {
  const p = phone[it.id];
  const pc = pcLog?.[it.id];
  if (p && (!pc || p.at > pc.at)) return p.on ? p.at : null;
  return it.done;
}
/** The classes withdrawn from now (course id → when), the newer change winning. */
export function withdrawnNow(pcLog: WithdrawnLog | undefined, phone: WithdrawnLog): Map<string, { at: string; by: string }> {
  const out = new Map<string, { at: string; by: string }>();
  for (const id of new Set([...Object.keys(pcLog || {}), ...Object.keys(phone)])) {
    const p = phone[id];
    const pc = pcLog?.[id];
    const e = p && (!pc || p.at > pc.at) ? p : pc;
    if (e?.on) out.set(id, { at: e.at, by: e.by || 'student' });
  }
  return out;
}
