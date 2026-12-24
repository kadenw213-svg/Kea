// Kea's chats in the window (docs/contracts/stage5.md): the list on the left, opening one, starting one, and keeping
// each conversation on this PC as it grows (electron/core/chats). A conversation lives in the window under the id of
// the tab it shows in (core/chat/store.ts): a chat's own tab (kind 'chat'), or the file it is beside. What is kept is
// the same either way: a chat with a project, a title, and, for a document's chat, the file it is about.
//
// A document's chat comes back when the document is opened again, and the next message carries on (lib/docChatCore.ts
// decides how). Unsaved documents keep theirs only while the tab is open; it is kept from their first save. Settings
// → AI → Advanced: "Keep each chat" (on).
import { create } from 'zustand';
import { chats, type ChatAbout, type ChatMeta, type ChatRecord } from '../../lib/api/chats';
import { vault } from '../../lib/api/vault';
import { setting } from '../settings';
import { editorRegistry, useTabs, type Tab } from '../../store';
import { remoteKey } from '../../lib/cloudProviders';
import { fileKey } from '../../lib/fileKey';
import { recapOf, START_DEFAULTS, type StartPolicy } from '../../lib/docChatCore';
import { activeSpaceName, spaceOfPath, useSpaces } from '../../lib/spaces';
import { chatOf, patchChat, useAssistant, NOT_A_FILE, type Chat } from './store';

export const chatsKept = () => setting('assistant.docChats') !== false;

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

// ---------- The list on the left ----------
export const useChatList = create<{ list: ChatMeta[]; loaded: boolean }>(() => ({ list: [], loaded: false }));
let listing: Promise<void> | null = null;
/** Read the list again (after a chat was kept, renamed or forgotten). */
export function refreshChats(): Promise<void> {
  listing ||= chats
    .list()
    .then((list) => useChatList.setState({ list, loaded: true }))
    .catch(() => useChatList.setState({ loaded: true }))
    .finally(() => {
      listing = null;
    });
  return listing;
}
let watching = false;
/** Start following the kept chats (once, when the shell mounts). */
export function watchChats() {
  if (watching) return;
  watching = true;
  void refreshChats();
  chats.on(() => void refreshChats());
}

// ---------- Which project a conversation is in ----------
const tabOf = (id: string) => useTabs.getState().tabs.find((t) => t.id === id);
const isChatTab = (t?: Tab) => !!t && t.kind === 'chat';
/** A tab's lasting file key (its path, or a cloud file's id), or '' while it has none (a chat's tab; a new, unsaved document). */
function keyOf(tabId: string) {
  const t = tabOf(tabId);
  if (!t || NOT_A_FILE.has(t.kind)) return '';
  const k = fileKey(tabId);
  return k.startsWith('tab:') ? '' : k;
}
/**
 * The project a conversation is in: the one its chat was started in; a file's: the workspace the file is in, else the
 * folder it was given, else Home. '' is Home.
 */
export function projectOf(tabId: string): string {
  const c = useAssistant.getState().chats[tabId];
  if (typeof c?.project === 'string') return c.project;
  const t = tabOf(tabId);
  if (isChatTab(t)) return t!.project ?? activeSpaceName();
  if (t?.path) return spaceOfPath(t.path)?.name || '';
  return activeSpaceName();
}
/** The folder a project's files are in ('' Home: none; a workspace: its folder; a project folder: itself). */
export function spaceDirOf(project: string): string {
  if (!project) return '';
  if (/^([a-zA-Z]:[\\/]|\\\\|\/)/.test(project)) return project;
  return useSpaces.getState().spaces.find((s) => s.name.toLowerCase() === project.toLowerCase())?.dir || '';
}
/** The project's name as the person reads it ('' is Home; a folder elsewhere by its last part). */
export function projectName(project: string): string {
  if (!project) return 'Home';
  if (/^([a-zA-Z]:[\\/]|\\\\|\/)/.test(project)) return project.split(/[\\/]/).filter(Boolean).pop() || project;
  return useSpaces.getState().spaces.find((s) => s.name.toLowerCase() === project.toLowerCase())?.name || project;
}

// ---------- Keeping a conversation ----------
const aboutOf = (tabId: string): ChatAbout | null => {
  const key = keyOf(tabId);
  const t = tabOf(tabId);
  return key && t ? { kind: 'file', key, path: t.path || key, name: t.name } : null;
};
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const saving = new Map<string, Promise<unknown>>();
/**
 * Keep a tab's conversation (after each message, when it starts, and when it is cleared: an empty one is forgotten).
 * `now`: without the short wait (a chat's first message, so it is in the list at once).
 */
export function saveChat(tabId: string, now = false) {
  if (!chatsKept() || !window.api.chats) return;
  clearTimeout(timers.get(tabId));
  const run = () => {
    timers.delete(tabId);
    const t = tabOf(tabId);
    if (!t) return;
    const about = aboutOf(tabId);
    // (A document not saved yet has nowhere to be found again: kept from its first save.)
    if (!isChatTab(t) && !about) return;
    const c = chatOf(tabId);
    const rec = { items: c.items.filter((i) => i.kind !== 'thinking'), planSession: c.planSession, sessionEngine: c.sessionEngine, planAt: c.planAt, planTokens: c.planTokens, forkNext: c.forkNext, via: c.via, assignmentSent: c.assignmentSent, vaultSent: c.vaultSent, lastModel: c.lastModel, usage: c.usage, recap: recapOf(c.items), ...(c.via !== 'plan' ? { messages: c.messages } : {}) };
    const prev = saving.get(tabId) || Promise.resolve();
    const next = prev
      .catch(() => {})
      .then(() => chats.put({ ...(chatOf(tabId).chatId ? { id: chatOf(tabId).chatId } : {}), rec, project: projectOf(tabId), about, ...(c.title ? { title: c.title, named: true } : {}) }))
      .then((m) => {
        if (!tabOf(tabId)) return;
        patchChat(tabId, { chatId: m?.id });
        const tab = tabOf(tabId)!;
        if (!m || !isChatTab(tab)) return;
        // (A chat stays in the project it was started in, whichever workspace is picked later; its tab is named after
        // what was first said in it, and the files it makes go into the project's folder.)
        if (chatOf(tabId).project === undefined) patchChat(tabId, { project: m.project });
        const dir = spaceDirOf(m.project);
        if (tab.name !== m.title || (dir && !tab.folder)) useTabs.getState().updateTab(tabId, { name: m.title, ...(dir && !tab.folder ? { folder: dir } : {}) });
      })
      .catch(() => {});
    saving.set(tabId, next);
  };
  if (now) run();
  else timers.set(tabId, setTimeout(run, 250));
}

const fill = (rec: ChatRecord): Partial<Chat> => ({
  items: rec.items,
  messages: Array.isArray(rec.messages) ? rec.messages : [],
  planSession: rec.planSession,
  sessionEngine: rec.sessionEngine,
  planAt: rec.planAt,
  planTokens: rec.planTokens,
  forkNext: rec.forkNext,
  via: rec.via,
  assignmentSent: rec.assignmentSent,
  vaultSent: rec.vaultSent,
  lastModel: rec.lastModel,
  usage: rec.usage || { input: 0, output: 0, cached: 0 },
  restored: true,
  chatId: rec.id,
  project: rec.project,
  ...(rec.named ? { title: rec.title } : {})
});

const looked = new Set<string>(); // tabs whose kept chat was already looked up
/** Bring a document's kept chat back into its tab (only when the tab's conversation is still empty). */
export async function restoreFileChat(tabId: string) {
  if (!chatsKept() || !window.api.chats || looked.has(tabId)) return;
  const key = keyOf(tabId);
  if (!key) return;
  looked.add(tabId);
  const rec = await chats.forFile(key).catch(() => null);
  if (!rec || !Array.isArray(rec.items)) return;
  const cur = chatOf(tabId);
  if (cur.items.length || cur.busy) return;
  // (Its project is where the file is now, not where the chat was kept.)
  patchChat(tabId, { ...fill(rec), project: undefined });
}

// ---------- Opening and starting chats ----------
/** The tab a kept chat is open in, if it is. */
export const tabOfChat = (id: string) => {
  const s = useAssistant.getState().chats;
  return useTabs.getState().tabs.find((t) => s[t.id]?.chatId === id) || null;
};
/** A new chat's tab in a project ('' Home; left out: the picked workspace). It is empty until something is said in it. */
export function newChatTab(project = activeSpaceName()): string {
  const dir = spaceDirOf(project);
  const id = useTabs.getState().addTab({ kind: 'chat', name: 'New chat', path: null, data: null, project, ...(dir ? { folder: dir } : {}) });
  patchChat(id, { project });
  void vault.chatProject(id, project).catch(() => {});
  return id;
}
/** Run `fn` once a chat tab's tools are there (its page registers them when it mounts). */
export function whenReady(tabId: string, fn: () => void, n = 0) {
  if (editorRegistry.get(tabId)?.ai) fn();
  else if (n < 80) setTimeout(() => whenReady(tabId, fn, n + 1), 50);
}
/** Open a kept chat: its document with the chat beside it, or the chat's own page. */
export async function openChat(id: string) {
  const open = tabOfChat(id);
  if (open) return void useTabs.getState().setActive(open.id);
  const rec = await chats.get(id).catch(() => null);
  if (!rec) return void refreshChats();
  if (rec.about?.kind === 'file' && /^([a-zA-Z]:[\\/]|\\\\|\/)/.test(rec.about.path)) {
    const { openPaths } = await import('../../lib/open');
    await openPaths([rec.about.path]);
    return;
  }
  const dir = spaceDirOf(rec.project);
  const tab = useTabs.getState().addTab({ kind: 'chat', name: rec.title || 'Chat', path: null, data: null, project: rec.project, ...(dir ? { folder: dir } : {}) });
  patchChat(tab, fill(rec));
  void vault.chatProject(tab, rec.project).catch(() => {});
}
/** What stops and empties a conversation: lib/assistant.ts's clear(), handed over when it loads (it imports this file). */
let clearRun: (tabId: string) => void = () => {};
export const onClear = (fn: (tabId: string) => void) => void (clearRun = fn);
/** Forget a chat (its tab, when open, is closed; a document's chat is cleared beside it). */
export async function removeChat(id: string) {
  const open = tabOfChat(id);
  if (open) {
    clearRun(open.id);
    patchChat(open.id, { chatId: undefined, title: undefined });
    if (open.kind === 'chat') useTabs.getState().closeTab(open.id);
  }
  await chats.remove(id).catch(() => {});
  void refreshChats();
}
/** The person's own name for a chat. */
export async function renameChat(id: string, title: string) {
  const m = await chats.rename(id, title).catch(() => null);
  const open = tabOfChat(id);
  if (open && m) {
    patchChat(open.id, { title: m.named ? m.title : undefined });
    if (open.kind === 'chat') useTabs.getState().updateTab(open.id, { name: m.title });
  }
  void refreshChats();
}

// Tabs opened on a document bring its chat back; a document saved for the first time keeps its chat from then on;
// Save as gives the copy the conversation too (branching off at its next message). Kea's own Rename moves it in the
// main process (electron/editors/openSave.cjs, file:rename) before the tab's path changes, so that move is a no-op here.
const keyOfTab = (t: { id: string; path: string | null; remote?: { id: string; provider?: string } }) => t.path || (t.remote ? remoteKey(t.remote) : `tab:${t.id}`);
useTabs.subscribe((s, prev) => {
  if (s.tabs === prev.tabs) return;
  for (const t of s.tabs) {
    if (NOT_A_FILE.has(t.kind)) continue;
    const before = prev.tabs.find((x) => x.id === t.id);
    if (!before) {
      if (t.path || t.remote) void restoreFileChat(t.id);
      continue;
    }
    const from = keyOfTab(before);
    const to = keyOfTab(t);
    if (from === to || !chatsKept() || !window.api.chats) continue;
    looked.add(t.id);
    if (from.startsWith('tab:')) saveChat(t.id);
    else
      void chats.fileMoved(from, to, true).then(
        async (copied) => {
          // (A copy: this tab's conversation now belongs to the new document, as a chat of its own that branches off at
          // its next message. Not copied: Kea's Rename moved it already, and the chat goes on as it is.)
          if (copied) {
            const rec = await chats.forFile(to).catch(() => null);
            patchChat(t.id, { chatId: rec?.id, ...(chatOf(t.id).planSession ? { forkNext: true } : {}) });
          } else saveChat(t.id);
        },
        () => {}
      );
  }
});
// (Tabs restored when Kea starts.)
setTimeout(() => {
  for (const t of useTabs.getState().tabs) if (!NOT_A_FILE.has(t.kind) && (t.path || t.remote)) void restoreFileChat(t.id);
}, 0);
