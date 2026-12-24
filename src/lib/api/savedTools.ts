// window.api.savedTools, window.api.connectionLimits and window.api.gaps: the tools the AI built and saved, what
// each connection may do and spend, and what Kea couldn't do (electron/core/tools/saved, connect/caps.cjs,
// tools/gaps.cjs; docs/contracts/stage7.md). `savedTools.<op>()`, `connectionLimits.<op>()` and `gaps.<op>()` below
// are the typed calls.

export type SavedToolEffect = 'read' | 'write-local' | 'write-external' | 'public' | 'spends-money';
/** A saved tool as the window lists it (never its code: the folder holds that). */
export interface SavedTool {
  /** Its name: what the AI calls it by, and its folder's name in the vault's _tools. */
  id: string;
  /** ready: chats have it. untested: being tested on this PC. failed: its test fails here. broken: its folder can't be read as a tool. */
  state: 'ready' | 'untested' | 'failed' | 'broken';
  /** The state in words ("ready", "waiting for the connection “X”", "its test fails here: …"). */
  stateWords: string;
  title?: string;
  description?: string;
  effect?: SavedToolEffect;
  /** Every host its code may call. */
  hosts?: string[];
  /** The connections it signs requests with, by name. */
  connections?: string[];
  /** The most one call can cost, in dollars (a tool that spends money). */
  cost?: number | null;
  version?: number;
  savedAt?: number;
  input_schema?: { type: 'object'; properties?: Record<string, unknown>; required?: string[] };
  problem?: string;
  /** Its folder on this PC. */
  folder: string;
}

/** What a connection may do through Kea's tools, and its spending cap. */
export interface ConnectionLimits {
  /** The connection's name, as its saved key or sign-in is named. */
  name: string;
  /** read: look things up. change: also make and edit things. public: also send, post and delete (those still ask). */
  may: 'read' | 'change' | 'public';
  /** The hard spending cap; null: none, so nothing is spent through this connection. */
  cap: { usd: number; per: 'day' | 'month' | 'total' } | null;
  /** Spent in the cap's current period, in dollars. */
  spent: number;
  /** Dollars left under the cap (null without one). */
  left: number | null;
  capSetAt: number | null;
  /** The last few calls that spent: { at, usd, tool }. */
  last: { at: number; usd: number; tool: string }[];
}

/** Something Kea couldn't do. */
export interface Gap {
  id: string;
  at: number;
  chat: string;
  kind: 'chat' | 'job';
  /** What the person wanted. */
  wanted: string;
  /** What was missing. */
  missing: string;
  need: 'tool' | 'connection' | 'access' | 'other';
  /** Tools that failed on the way, by name. */
  tools: string[];
  engine: string;
  model: string;
  /** true: Kea noted it from the AI's answer; false: the AI noted it itself (report_gap). */
  auto: boolean;
  /** Whether it went to Kea's developer, and why not. */
  sent: boolean;
  why?: string;
}

type Answer<T> = Promise<{ ok: true; value: T } | { ok: false; error: string }>;
/** This module’s part of window.api. */
export interface SavedToolsPart {
  savedTools?: {
    list(): Answer<SavedTool[]>;
    remove(id: string): Answer<boolean>;
    /** Run its test again on this PC. */
    retest(id: string): Answer<SavedTool | null>;
    onEvent(cb: (ev: { type: 'changed' }) => void): () => void;
  };
  connectionLimits?: {
    /** Every connection (saved keys and sign-ins), with its limits. */
    list(): Answer<ConnectionLimits[]>;
    get(name: string): Answer<ConnectionLimits>;
    /** The person's own change, in Connections. `cap: null` takes the cap away. */
    set(name: string, change: { may?: ConnectionLimits['may']; cap?: { usd: number; per?: 'day' | 'month' | 'total' } | null }): Answer<ConnectionLimits>;
    onEvent(cb: (ev: { type: 'changed' }) => void): () => void;
  };
  gaps?: {
    /** `sharing`: owner (sent as written), optin (sent with personal details taken out), off (kept here only). */
    list(a?: { since?: number; limit?: number }): Answer<{ gaps: Gap[]; sharing: 'owner' | 'optin' | 'off' }>;
    remove(id: string): Answer<boolean>;
    onEvent(cb: (ev: { type: 'gap'; gap: Gap }) => void): () => void;
  };
}

async function take<T>(p: Answer<T>): Promise<T> {
  const r = await p;
  if (!r.ok) throw new Error(r.error);
  return r.value;
}
/** Saved tools, typed. Every call throws the main process's words when it fails. */
export const savedTools = {
  list: () => take(window.api.savedTools!.list()),
  remove: (id: string) => take(window.api.savedTools!.remove(id)),
  retest: (id: string) => take(window.api.savedTools!.retest(id)),
  onEvent: (cb: (ev: { type: 'changed' }) => void) => window.api.savedTools?.onEvent(cb) || (() => {})
};
/** Connection limits, typed. */
export const connectionLimits = {
  list: () => take(window.api.connectionLimits!.list()),
  get: (name: string) => take(window.api.connectionLimits!.get(name)),
  set: (name: string, change: { may?: ConnectionLimits['may']; cap?: { usd: number; per?: 'day' | 'month' | 'total' } | null }) => take(window.api.connectionLimits!.set(name, change)),
  onEvent: (cb: (ev: { type: 'changed' }) => void) => window.api.connectionLimits?.onEvent(cb) || (() => {})
};
/** What Kea couldn't do, typed. */
export const gaps = {
  list: (a?: { since?: number; limit?: number }) => take(window.api.gaps!.list(a)),
  remove: (id: string) => take(window.api.gaps!.remove(id)),
  onEvent: (cb: (ev: { type: 'gap'; gap: Gap }) => void) => window.api.gaps?.onEvent(cb) || (() => {})
};
