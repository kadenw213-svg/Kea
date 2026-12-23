// The Start card (prompt audit 2026-12-14 H5; the owner: pipeline runs and research runs start "only from a button the
// person clicks", or from a start time or trigger they set). When the builder wants a real run or a research run, the
// tool shows a card in the chat with what would start (the estimate, or the research proposal) and waits here. Only a
// real click on the card's Start button answers it: the model has no input that starts anything, and a message typed
// in the chat doesn't count as the click either (the item isn't an ask_person question, so the message box never
// answers it). Scheduled and triggered runs don't come through here.
import { uid } from '../../../src/core/packs/api/util';
import { patchChat } from '../../../src/core/packs/api/assistantStore';

export interface StartSpec {
  kind: 'run' | 'research';
  /** The card's heading ("Run “Daily ads”?"). */
  title: string;
  /** What would start, in short lines (the estimate; the topic and angles). */
  lines: string[];
  /** A grey line under them (what it uses or costs). */
  note?: string;
  state: 'waiting' | 'started' | 'cancelled' | 'expired';
}
export type StartAnswer = 'start' | 'cancel' | 'stopped';

const waiting = new Map<string, (a: StartAnswer) => void>();
const MAX_WAIT_MS = 25 * 60_000;

/** Show the card and wait for the person. Resolves 'stopped' when the chat is stopped or nobody answers for 25 minutes. */
export function askToStart(tabId: string, spec: Omit<StartSpec, 'state'>, isStopped?: () => boolean): Promise<StartAnswer> {
  const id = uid();
  const clean: StartSpec = { kind: spec.kind, title: String(spec.title || '').slice(0, 200), lines: (spec.lines || []).map((l) => String(l || '').trim().slice(0, 400)).filter(Boolean).slice(0, 14), ...(spec.note ? { note: String(spec.note).slice(0, 400) } : {}), state: 'waiting' };
  patchChat(tabId, (c) => ({ items: [...c.items, { id, kind: 'start', text: clean.title, start: clean }] }));
  return new Promise((resolve) => {
    waiting.set(id, resolve);
    const t0 = Date.now();
    const tick = setInterval(() => {
      if (!waiting.has(id)) return clearInterval(tick);
      if (isStopped?.() || Date.now() - t0 > MAX_WAIT_MS) {
        clearInterval(tick);
        waiting.delete(id);
        patchChat(tabId, (c) => ({ items: c.items.map((i) => (i.id === id && i.start ? { ...i, start: { ...i.start, state: 'expired' } } : i)) }));
        resolve('stopped');
      }
    }, 500);
  });
}

/**
 * The person pressed Start or Not now. `trusted`: the click event's own isTrusted, so a click made by a script (a page
 * shown in Kea, the AI's own window tools) never starts anything. A card nobody is waiting on any more does nothing.
 */
export function answerStart(tabId: string, itemId: string, answer: 'start' | 'cancel', trusted: boolean): boolean {
  if (answer === 'start' && !trusted) return false;
  const done = waiting.get(itemId);
  if (!done) return false;
  waiting.delete(itemId);
  patchChat(tabId, (c) => ({ items: c.items.map((i) => (i.id === itemId && i.start ? { ...i, start: { ...i.start, state: answer === 'start' ? 'started' : 'cancelled' } } : i)) }));
  done(answer);
  return true;
}
/** Whether a card is still waiting for its click (a card from an earlier session isn't). */
export const startWaiting = (itemId: string) => waiting.has(itemId);
