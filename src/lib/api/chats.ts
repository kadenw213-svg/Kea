// window.api.chats: Kea's chats, kept on this PC by project (electron/core/chats, docs/contracts/stage5.md).
// `chats.<op>()` below are the typed calls.

/** What a chat is about: one file (the conversation that shows beside that document), or a page of Kea. */
export type ChatAbout = { kind: 'file'; key: string; path: string; name: string } | { kind: 'page'; page: string; name?: string };

/** A chat as the list shows it. */
export interface ChatMeta {
  id: string;
  /** '' (Home), a workspace's name, or a project folder's path. A document's chat is in the project its document is in. */
  project: string;
  title: string;
  /** The person named it themselves. */
  named: boolean;
  createdAt: number;
  updatedAt: number;
  /** How many messages the person has sent in it. */
  turns: number;
  about?: ChatAbout;
  movedFrom?: string;
}
/** A chat whole: what the list shows, and the conversation as the window keeps it (core/chat/store.ts Chat). */
export interface ChatRecord extends ChatMeta {
  items: any[];
  planSession?: string;
  sessionEngine?: string;
  planAt?: number;
  planTokens?: number;
  forkNext?: boolean;
  recap?: string;
  via?: 'plan' | 'api';
  messages?: any[];
  assignmentSent?: string;
  vaultSent?: string;
  lastModel?: string;
  usage?: { input: number; output: number; cached: number };
}
export type ChatsEvent = { type: 'changed'; id?: string };

/** This module’s part of window.api. */
export interface ChatsPart {
  chats?(op: string, args?: Record<string, any>): Promise<{ ok: true; value: any } | { ok: false; error: string }>;
  onChats?(cb: (ev: ChatsEvent) => void): () => void;
}

async function call<T>(op: string, args?: Record<string, any>): Promise<T> {
  if (!window.api.chats) throw new Error('Chats need a newer Kea.');
  const r = await window.api.chats(op, args);
  if (!r.ok) throw new Error(r.error);
  return r.value as T;
}

/** The chats, typed. Every call throws the main process's words when it fails. */
export const chats = {
  list: (a: { project?: string; limit?: number } = {}) => call<ChatMeta[]>('list', a),
  get: (id: string) => call<ChatRecord | null>('get', { id }),
  forFile: (key: string) => call<ChatRecord | null>('forFile', { key }),
  /** Keep a conversation. No `id`: a new chat. Null: it was empty, so nothing is kept (and a kept one is forgotten). */
  put: (a: { id?: string; rec: Record<string, any>; project?: string; title?: string; named?: boolean; about?: ChatAbout | null }) => call<ChatMeta | null>('put', a),
  rename: (id: string, title: string) => call<ChatMeta | null>('rename', { id, title }),
  move: (id: string, project: string) => call<ChatMeta | null>('move', { id, project }),
  remove: (id: string) => call<boolean>('remove', { id }),
  removeAll: (a: { about?: 'file' } = {}) => call<number>('removeAll', a),
  fileMoved: (from: string, to: string, copy = false) => call<boolean>('fileMoved', { from, to, copy }),
  on: (cb: (ev: ChatsEvent) => void) => window.api.onChats?.(cb) ?? (() => {})
};
