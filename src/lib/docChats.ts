// Each document's sidebar conversation, kept on this PC (Kea 0.152; electron/core/chat/docChats.cjs): reopening a document (after
// closing it, or Kea restarting) brings its chat back, and the next message carries on. On the person's own Claude plan
// it continues the same session while that's cheap, or starts a new one from a recap (docChatCore.ts decideStart).
// Unsaved documents keep theirs only while the tab is open; it's kept from their first save. Never synced: it stays in
// this PC's Kea profile. Settings → AI → Advanced: "Keep each document's AI conversation" (on).
import { api } from './api';
import { setting } from '../core/settings';
import { useTabs } from '../store';
import { remoteKey } from './cloudProviders';
import { chatOf, patchChat, NOT_A_FILE } from '../components/assistant/assistantStore';
import { fileKey } from './assignmentContext';
import { recapOf, START_DEFAULTS, type StartPolicy } from './docChatCore';

declare module './api' {
  interface KeaApi {
    docChats?: (op: 'get' | 'put' | 'move' | 'forget' | 'list' | 'forgetAll', args?: any) => Promise<any>;
  }
}

export const docChatsOn = () => setting('assistant.docChats') !== false;

/** The thresholds from Settings → AI → Advanced. */
export function startPolicy(): Partial<StartPolicy> {
  const mode = String(setting('assistant.docChatStart') || 'auto');
  return {
    mode: mode === 'resume' || mode === 'fresh' ? mode : 'auto',
    warmMinutes: Number(setting('assistant.docChatWarmMinutes') ?? START_DEFAULTS.warmMinutes),
    maxWarmTokens: Number(setting('assistant.docChatMaxWarmK') ?? START_DEFAULTS.maxWarmTokens / 1000) * 1000,
    maxColdTokens: Number(setting('assistant.docChatMaxColdK') ?? START_DEFAULTS.maxColdTokens / 1000) * 1000
  };
}

/** A tab's lasting key (its path, or a Google file's id), or '' while it has none (a new, unsaved document). */
function keyOf(tabId: string) {
  const t = useTabs.getState().tabs.find((x) => x.id === tabId);
  if (!t || NOT_A_FILE.has(t.kind)) return '';
  const k = fileKey(tabId);
  return k.startsWith('tab:') ? '' : k;
}

const looked = new Set<string>(); // tabs whose kept conversation was already looked up
/** Bring back a document's kept conversation into its tab (only when the tab's chat is still empty). */
export async function restoreDocChat(tabId: string) {
  if (!docChatsOn() || !api.docChats || looked.has(tabId)) return;
  const key = keyOf(tabId);
  if (!key) return;
  looked.add(tabId);
  const rec = await api.docChats('get', { key }).catch(() => null);
  if (!rec || !Array.isArray(rec.items)) return;
  const cur = chatOf(tabId);
  if (cur.items.length || cur.busy) return;
  patchChat(tabId, {
    items: rec.items,
    planSession: rec.planSession,
    planAt: rec.planAt,
    planTokens: rec.planTokens,
    forkNext: rec.forkNext,
    via: rec.via,
    assignmentSent: rec.assignmentSent,
    memorySent: rec.memorySent,
    notesSent: rec.notesSent,
    cardsSent: rec.cardsSent,
    lastModel: rec.lastModel,
    usage: rec.usage || { input: 0, output: 0, cached: 0 },
    // (Kea 0.188: on routes other than the plan the whole conversation comes back and goes on as it was.)
    ...(Array.isArray(rec.messages) && rec.messages.length ? { messages: rec.messages } : {}),
    restored: true
  });
}

const timers = new Map<string, ReturnType<typeof setTimeout>>();
/** Keep a tab's conversation (after each message, and when it's cleared: an empty one is forgotten). */
export function saveDocChat(tabId: string) {
  if (!docChatsOn() || !api.docChats) return;
  clearTimeout(timers.get(tabId));
  timers.set(
    tabId,
    setTimeout(() => {
      timers.delete(tabId);
      const key = keyOf(tabId);
      if (!key) return;
      const c = chatOf(tabId);
      if (c.busy) return; // (saved again when the message ends)
      const rec = { items: c.items.filter((i) => i.kind !== 'thinking'), planSession: c.planSession, planAt: c.planAt, planTokens: c.planTokens, forkNext: c.forkNext, via: c.via, assignmentSent: c.assignmentSent, memorySent: c.memorySent, notesSent: c.notesSent, cardsSent: c.cardsSent, lastModel: c.lastModel, usage: c.usage, recap: recapOf(c.items), ...(c.via === 'api' && c.messages.length ? { messages: c.messages } : {}) };
      void api.docChats!('put', { key, rec }).catch(() => {});
    }, 250)
  );
}

// Tabs opened on a document bring its conversation back; a document saved for the first time keeps its conversation
// from then on; Save as gives the copy the conversation too (branching off at its next message). Kea's own Rename moves
// it in the main process (electron/editors/openSave.cjs, file:rename) before the tab's path changes, so that move is a no-op here.
const keyOfTab = (t: { id: string; path: string | null; remote?: { id: string; provider?: string } }) => t.path || (t.remote ? remoteKey(t.remote) : `tab:${t.id}`);
useTabs.subscribe((s, prev) => {
  if (s.tabs === prev.tabs) return;
  for (const t of s.tabs) {
    if (NOT_A_FILE.has(t.kind)) continue;
    const before = prev.tabs.find((x) => x.id === t.id);
    if (!before) {
      if (t.path || t.remote) void restoreDocChat(t.id);
      continue;
    }
    const from = keyOfTab(before);
    const to = keyOfTab(t);
    if (from === to || !docChatsOn() || !api.docChats) continue;
    looked.add(t.id);
    if (from.startsWith('tab:')) saveDocChat(t.id);
    else
      void api.docChats('move', { from, to, copy: true }).then((copied) => {
        // (A copy: this tab's conversation now belongs to the new document and branches off at its next message.)
        if (copied && chatOf(t.id).planSession) patchChat(t.id, { forkNext: true });
        if (!copied) saveDocChat(t.id);
      }, () => {});
  }
});
// (Tabs restored when Kea starts.)
setTimeout(() => {
  for (const t of useTabs.getState().tabs) if (!NOT_A_FILE.has(t.kind) && (t.path || t.remote)) void restoreDocChat(t.id);
}, 0);
