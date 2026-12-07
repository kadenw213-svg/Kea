// The phone's link to the online Kea account (the same account as Kea on the PC): requests, the terms gate, the
// session, and the account's notifications. The class data itself syncs in sync/feedSync.ts, over hubCall.
//
// Requests go through native code (KeaPlugin.hubRequest, Hub.java), which holds the session token in Android's
// encrypted storage and adds it to each request: the web code never sees the token.
import { Kea } from './kea';
import { noteAdvertised, noteServed, noteTooOld } from './update';
import { normalizeAccountUrl } from './accountCore';

const ON = 'kea.hubOn';
// (What else forgets this account's data when the session ends or another account signs in: the feed's copy.)
const resetHooks = new Set<() => void>();
export const onAccountReset = (fn: () => void) => (resetHooks.add(fn), () => void resetHooks.delete(fn));
const resetData = () => {
  for (const fn of [...resetHooks]) {
    try {
      fn();
    } catch {}
  }
};

export class HubError extends Error {
  constructor(
    message: string,
    public status: number,
    public data: any = {}
  ) {
    super(message);
  }
}

/** What someone types → the account server's https origin (accountCore.normalizeAccountUrl, as a HubError). */
export function normalizeHubUrl(input: string): string {
  try {
    return normalizeAccountUrl(input);
  } catch (e: any) {
    throw new HubError(String(e?.message || e), 400);
  }
}

/** Not reaching the server is a normal answer (status 0): the app shows "offline", never an error screen. */
export const OFFLINE_MSG = 'Can’t reach your Kea account right now. Everything on this phone still works; Kea tries again by itself.';
/** How long a request may take (connecting, then reading): background checks are short, files may be big. */
export const LIMITS = { status: { connectMs: 4000, readMs: 4000 }, auth: { connectMs: 8000, readMs: 20000 } } as const;

// ---------- whether the server answered lately (this run of the app) ----------
export const reach = { reachable: false, at: 0 };
const listeners = new Set<() => void>();
/** Something about the account changed by itself (the session ended, the server came back): tell the screens. */
export function onAccountChange(fn: () => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
export function accountChanged() {
  for (const fn of [...listeners]) {
    try {
      fn();
    } catch {}
  }
}
function seen(ok: boolean) {
  const was = reach.reachable;
  reach.reachable = ok;
  reach.at = Date.now();
  if (was !== ok) accountChanged();
}

const enc = (p: string) => p.split('/').map(encodeURIComponent).join('/');
const parse = (text: string) => {
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return {};
  }
};

/**
 * One API call; throws HubError (with the server's own message) for anything but 2xx. `limit`: how long it may take
 * (LIMITS; files keep the native default). `reauth`: the route asks for a fresh Google or Microsoft sign-in, so a 401
 * is about that, not that the sign-in ended.
 */
export async function hubCall<T = any>(method: string, path: string, body?: unknown, opts: { auth?: boolean; keepToken?: boolean; limit?: keyof typeof LIMITS; reauth?: boolean; readMs?: number } = {}): Promise<T> {
  let r: { status: number; body: string };
  const auth = opts.auth !== false;
  try {
    r = await Kea.hubRequest({ method, path, body: body === undefined ? undefined : JSON.stringify(body), auth, keepToken: opts.keepToken, ...(opts.limit ? LIMITS[opts.limit] : {}), ...(opts.readMs ? { readMs: opts.readMs } : {}) });
  } catch (e: any) {
    seen(false);
    throw new HubError(OFFLINE_MSG, 0, { unreachable: true, detail: String(e?.message || e) });
  }
  seen(true);
  const data = parse(r.body);
  // Too old for the Kea account server (docs/protocol.md section 0): said plainly with an Update button (update.ts),
  // never a half-working account. A normal answer means it's over; its health says the newest Kea.
  if (r.status === 426) {
    noteTooOld('account', data);
    throw new HubError(data.error || 'Update Kea to keep using your Kea account.', 426, { ...data, upgradeRequired: true });
  }
  if (r.status < 500) noteServed('account');
  if (r.status >= 200 && r.status < 300 && path === '/v1/health') noteAdvertised('account', data?.latest?.kea);
  if (r.status >= 200 && r.status < 300) return data as T;
  if (r.status === 401 && auth && !data.totpRequired && !opts.reauth && (await Kea.hubState().catch(() => null))?.signedIn) {
    // The online session ended (signed out elsewhere, suspended). The account stays signed in on
    // this phone; only what needs it online waits for "Sign in online".
    await hubDropSession({ keepProfile: true });
    accountChanged();
  }
  throw new HubError(data.error || `Your Kea account answered ${r.status}.`, r.status, data);
}

/** Plain words for why syncing through the Hub stopped. */
export function hubProblem(e: any): string {
  const s = e?.status;
  if (s === 401) return 'Your Kea account sign-in ended. Sign in again under Settings → Kea account.';
  if (s === 428) return 'The Kea terms have changed. Open Settings → Kea account to read what changed and agree.';
  if (s === 426) return String(e?.message || 'Update Kea to keep using your Kea account.');
  if (s === 0) return 'Couldn’t reach your Kea account. Check your connection; your classes from last time are shown.';
  return String(e?.message || e);
}

// ---------- sign-in state ----------
export interface HubInfo {
  url: string;
  signedIn: boolean;
  email: string;
  root: string;
}
/** Signed in online, as last known. */
export const hubOn = () => localStorage.getItem(ON) === '1';
export async function hubInfo(): Promise<HubInfo> {
  const s = await Kea.hubState().catch(() => ({ url: '', signedIn: false, email: '', root: '' }));
  try {
    localStorage.setItem(ON, s.signedIn ? '1' : '0');
  } catch {}
  return s;
}

export interface TermsSection {
  id: string;
  title: string;
  body: string;
}
export interface TermsGate {
  version: number;
  summary: string;
  /** Only what's new or changed since this account last agreed (everything, for an account that never did). */
  sections: (TermsSection & { kind: 'new' | 'changed' })[];
  removed: { id: string; title: string }[];
  /** Every section id of the current version (agreeing records them all; the rest were agreed to before). */
  allIds: string[];
}

/** What changed in the terms since this account last agreed. */
export async function termsGate(): Promise<TermsGate> {
  const [ch, cur] = await Promise.all([
    hubCall<{ to: number; summary: string; added: TermsSection[]; changed: { id: string; title: string; after: TermsSection }[]; removed: { id: string; title: string }[] }>('GET', '/v1/terms/changes'),
    hubCall<{ terms: { version: number; sections: TermsSection[] } }>('GET', '/v1/terms', undefined, { auth: false })
  ]);
  return {
    version: ch.to,
    summary: ch.summary || '',
    sections: [...ch.added.map((s) => ({ ...s, kind: 'new' as const })), ...ch.changed.map((c) => ({ ...c.after, kind: 'changed' as const }))],
    removed: ch.removed || [],
    allIds: cur.terms.sections.map((s) => s.id)
  };
}
export async function acceptTerms(g: TermsGate) {
  await hubCall('POST', '/v1/terms/accept', { termsVersion: g.version, termsSections: g.allIds });
}
/** The readable terms page on the Hub (only the changes, when `since` is given). */
export const termsUrl = (url: string, since?: number | null) => `${url}/terms${since ? `?since=${since}` : ''}`;

/**
 * The online session on this phone ends (another account signs in, the server ended it, or signing out): the token is
 * forgotten and the class data kept here is forgotten. `keepProfile`: the same account will sign in again, so
 * which classes it showed is kept.
 */
export async function hubDropSession({ keepProfile = false }: { keepProfile?: boolean } = {}) {
  await Kea.hubForget().catch(() => {});
  localStorage.removeItem(ON);
  if (!keepProfile) resetData();
}
/** A different account signed in online: the last one's classes and sync state are never shown to it. */
export function hubNewAccount() {
  resetData();
}
/** After an online sign-in: classes come through the account again. */
export function hubSessionStarted() {
  try {
    localStorage.setItem(ON, '1');
  } catch {}
}
/** Sign out: the server ends the session (if it can be reached soon), then the phone forgets it. */
export async function hubSignOut() {
  await hubCall('POST', '/v1/auth/logout', undefined, { limit: 'status' }).catch(() => {});
  await hubDropSession();
}

// ---------- the account: notifications, storage, supporter ----------
export interface HubNote {
  id: number;
  kind: string;
  title: string;
  body: string;
  note: string | null;
  createdAt: number;
  readAt: number | null;
}
/** Kea Plus as GET /v1/me says it (null: a server that doesn't sell Plus). Bought and managed on the computer only. */
export interface HubPlus {
  active: boolean;
  status: string;
  renews: number | null;
  endsAt: number | null;
}
export interface HubMeSummary {
  name: string;
  supporter: { active: boolean; until: number | null } | null;
  storage: { used: number; quota: number; over?: boolean };
  plus: HubPlus | null;
}
const msOf = (v: unknown) => (v == null || v === '' ? null : typeof v === 'number' ? (v < 1e11 ? v * 1000 : v) : Number.isFinite(Date.parse(String(v))) ? Date.parse(String(v)) : null);
/** The plus object from /v1/me, kept to what the phone shows. */
export function plusOf(p: any): HubPlus | null {
  if (!p || typeof p !== 'object') return null;
  return { active: p.active === true || p.status === 'owner', status: String(p.status || (p.active ? 'active' : 'none')), renews: msOf(p.renews), endsAt: msOf(p.endsAt) };
}
export async function hubMe(): Promise<HubMeSummary> {
  const r = await hubCall<{ account: { displayName: string; supporter?: { active: boolean; until: number | null }; plus?: unknown }; storage: HubMeSummary['storage']; plus?: unknown }>('GET', '/v1/me');
  return { name: r.account.displayName, supporter: r.account.supporter ?? null, storage: r.storage, plus: plusOf(r.plus ?? r.account.plus) };
}
/** This account's notifications, newest first, and how many are unread. */
export const hubNotes = () => hubCall<{ notifications: HubNote[]; unread: number }>('GET', '/v1/me/notifications?limit=50');
export const hubNotesRead = (a: { ids?: number[]; all?: boolean }) => hubCall<{ unread: number }>('POST', '/v1/me/notifications/read', a.all ? { all: true } : { ids: a.ids || [] });
