// Kea for Android keeps itself up to date from Kea's GitHub releases (the same releases Kea on the PC updates from;
// which version is newest comes from your Kea account first, GitHub's API second):
// a check when the app opens (and every six hours while it stays open), the newer app downloaded in the background, then one tap to
// install it. Android always asks the student to confirm an install; it can't happen silently.
import { useEffect, useState } from 'react';
import { Kea } from './kea';

const LATEST = 'https://api.github.com/repos/kadenw213-svg/Kea/releases/latest';
/** Every Kea release carries the phone app under this name (scripts/release.cjs). */
const apkOf = (version: string) => `https://github.com/kadenw213-svg/Kea/releases/download/v${version}/Kea-Android.apk`;

/**
 * The newest Kea, as your Kea account says (its /v1/health `latest.kea`; no sign-in needed). Asked first: GitHub's API
 * allows only 60 unsigned checks an hour per network, which a school's Wi-Fi shares. '' when it can't say.
 */
async function latestFromAccount(): Promise<string> {
  try {
    const r = await Kea.hubRequest({ method: 'GET', path: '/v1/health', auth: false, connectMs: 4000, readMs: 6000 });
    if (r.status !== 200) return '';
    const v = JSON.parse(r.body || '{}')?.latest?.kea;
    if (typeof v !== 'string' || !VERSION_RE.test(v)) return '';
    noteAdvertised('account', v);
    return v.replace(/^v/, '');
  } catch {
    return '';
  }
}

/** The newest Kea and its phone app from GitHub (when the Kea account can't say). */
async function latestFromGitHub(): Promise<{ next: string; apk: string | null }> {
  const r = await fetch(LATEST, { cache: 'no-store', headers: { Accept: 'application/vnd.github+json' } });
  if (r.status === 403 || r.status === 429) throw new Error('GitHub is limiting update checks on this network right now. Kea tries again later.');
  if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
  const rel = await r.json();
  const apk = (rel.assets || []).find((a: any) => /\.apk$/i.test(a.name));
  return { next: String(rel.tag_name || '').replace(/^v/, ''), apk: apk?.browser_download_url || null };
}
const LAST = 'kea.updateChecked';
export const AUTO = 'kea.autoUpdate';

export type UpdateState =
  | { status: 'idle' | 'checking' | 'current'; version: string; error?: string; latest?: string; checked?: number }
  | { status: 'downloading'; version: string; next: string; percent: number }
  | { status: 'ready'; version: string; next: string; needsPermission?: boolean };

/** "0.52.0" newer than "0.51.3"? */
export const newer = (a: string, b: string) => {
  const x = a.replace(/^v/, '').split('.').map(Number);
  const y = b.replace(/^v/, '').split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
};

let state: UpdateState = { status: 'idle', version: '' };
const subs = new Set<(s: UpdateState) => void>();
const set = (s: UpdateState) => {
  state = s;
  subs.forEach((f) => f(s));
};

/** Look for a newer Kea and download it. `force`: now, even if it looked recently or updates are set to manual. */
export async function checkForUpdate(force = false) {
  if (state.status === 'checking' || state.status === 'downloading') return;
  // (Downloaded and waiting for its install: nothing more to fetch.)
  if (!force && state.status === 'ready') return;
  const version = state.version || (await Kea.appInfo().catch(() => ({ version: '' }))).version;
  noteOwnVersion(version);
  if (!force) {
    if (localStorage.getItem(AUTO) === 'off') return set({ status: 'idle', version });
    if (Date.now() - Number(localStorage.getItem(LAST) || 0) < 6 * 3600e3 && state.status !== 'idle') return;
  }
  set({ status: 'checking', version });
  try {
    // Your Kea account first; GitHub when it can't say (signed out of it, or offline from it).
    const fromAccount = await latestFromAccount();
    const found = fromAccount ? { next: fromAccount, apk: apkOf(fromAccount) } : await latestFromGitHub();
    const next = found.next;
    localStorage.setItem(LAST, String(Date.now()));
    if (!next || !version) throw new Error('Kea couldn’t tell which version is newest');
    if (!newer(next, version)) return set({ status: 'current', version, latest: next, checked: Date.now() });
    // A newer Kea without the phone app attached: say so rather than "up to date".
    if (!found.apk) throw new Error(`Kea ${next} is out, but its phone app isn’t attached yet`);
    set({ status: 'downloading', version, next, percent: 0 });
    const sub = await Kea.addListener('update', (p) => p.total > 0 && set({ status: 'downloading', version, next, percent: Math.round((p.received / p.total) * 100) }));
    try {
      await Kea.downloadUpdate({ url: found.apk });
    } catch (e: any) {
      // (Its release is out but the phone app isn't on it yet: GitHub answers 404.)
      throw new Error(/\b404\b/.test(String(e?.message || e)) ? `Kea ${next} is out, but its phone app isn’t attached yet` : String(e?.message || e));
    } finally {
      sub.remove();
    }
    set({ status: 'ready', version, next });
  } catch (e: any) {
    set({ status: 'idle', version, error: String(e?.message || e) });
  }
}

/** Open Android's installer for the downloaded update (the first time, Android asks to allow Kea to install updates). */
export async function installUpdate() {
  if (state.status !== 'ready') return;
  const r = await Kea.installUpdate().catch(() => null);
  if (r?.needsPermission) set({ ...state, needsPermission: true });
}

// ---------- what the PC and the servers say (docs/protocol.md section 0) ----------
// So the phone never falls behind without saying so: the newest Kea the Kea account server or an organization's
// server knows of (their /v1/health `latest.kea`), the version Kea on the PC is (kea-data.json `keaVersion`), and a
// server that turned this phone away as too old (426). Kept in localStorage, so it's there after a restart.
const NOTES = 'kea.versionNotes';
export type VersionFrom = 'pc' | 'account' | `org:${string}`;
export interface VersionNotes {
  /** This phone's Kea version, once known. */
  version: string;
  /** Newer versions others say exist: { from: { version, at } }. */
  latest: Record<string, { version: string; at: number }>;
  /** Servers that turned this phone away: { from: { error, minVersion, updateUrl, at } }. */
  tooOld: Record<string, { error: string; minVersion: string | null; updateUrl: string | null; at: number }>;
}
const readNotes = (): VersionNotes => {
  try {
    const j = JSON.parse(localStorage.getItem(NOTES) || '{}');
    return { version: String(j.version || ''), latest: j.latest && typeof j.latest === 'object' ? j.latest : {}, tooOld: j.tooOld && typeof j.tooOld === 'object' ? j.tooOld : {} };
  } catch {
    return { version: '', latest: {}, tooOld: {} };
  }
};
let notes = readNotes();
const noteSubs = new Set<(n: VersionNotes) => void>();
const saveNotes = (n: VersionNotes) => {
  notes = n;
  try {
    localStorage.setItem(NOTES, JSON.stringify(n));
  } catch {}
  noteSubs.forEach((f) => f(n));
};
const VERSION_RE = /^v?\d+\.\d+\.\d+/;
/** This phone's version (Kea.appInfo), for comparing with what others say. */
export function noteOwnVersion(version: string) {
  if (VERSION_RE.test(version) && version !== notes.version) saveNotes({ ...notes, version });
}
/** The PC's Kea version, or a server's health (`latest.kea`). Anything unreadable is ignored. */
export function noteAdvertised(from: VersionFrom, version: unknown) {
  if (typeof version !== 'string' || !VERSION_RE.test(version)) return;
  const v = version.replace(/^v/, '');
  if (notes.latest[from]?.version === v) return;
  saveNotes({ ...notes, latest: { ...notes.latest, [from]: { version: v, at: Date.now() } } });
}
/** A server answered 426 (`body`: { error, minVersion, updateUrl }). */
export function noteTooOld(from: VersionFrom, body: any) {
  const x = { error: String(body?.error || 'Update Kea to keep using your Kea account.'), minVersion: typeof body?.minVersion === 'string' ? body.minVersion : null, updateUrl: typeof body?.updateUrl === 'string' ? body.updateUrl : null, at: Date.now() };
  if (notes.tooOld[from]?.error === x.error && notes.tooOld[from]?.minVersion === x.minVersion) return;
  saveNotes({ ...notes, tooOld: { ...notes.tooOld, [from]: x } });
}
/** That server answered normally: its refusal is over. */
export function noteServed(from: VersionFrom) {
  if (!notes.tooOld[from]) return;
  const { [from]: _gone, ...rest } = notes.tooOld;
  saveNotes({ ...notes, tooOld: rest });
}

/**
 * What the phone says about falling behind: a server that needs a newer Kea (the account server's first), or the
 * newest version the PC or a server has that's newer than this phone. null when it's up to date as far as anyone says.
 */
export function behind(n: VersionNotes = notes): { kind: 'required'; text: string; minVersion: string | null; updateUrl: string | null } | { kind: 'behind'; text: string; version: string; from: string } | null {
  const own = n.version;
  const refusals = Object.entries(n.tooOld).filter(([, x]) => !own || !x.minVersion || newer(x.minVersion, own));
  const r = refusals.find(([f]) => f === 'account') || refusals[0];
  if (r) return { kind: 'required', text: r[1].error, minVersion: r[1].minVersion, updateUrl: r[1].updateUrl };
  if (!own) return null;
  let best: { version: string; from: string } | null = null;
  for (const [from, x] of Object.entries(n.latest)) if (newer(x.version, own) && (!best || newer(x.version, best.version))) best = { version: x.version, from };
  if (!best) return null;
  const who = best.from === 'pc' ? 'Your PC has' : best.from === 'account' ? 'Your Kea account says' : 'Your organization’s server says';
  return { kind: 'behind', version: best.version, from: best.from, text: best.from === 'pc' ? `${who} Kea ${best.version}; this phone has ${own}.` : `${who} Kea ${best.version} is out; this phone has ${own}.` };
}

export function useVersionNotes() {
  const [n, setN] = useState(notes);
  useEffect(() => {
    noteSubs.add(setN);
    return () => void noteSubs.delete(setN);
  }, []);
  return n;
}

export function useUpdate() {
  const [s, setS] = useState(state);
  useEffect(() => {
    subs.add(setS);
    return () => void subs.delete(setS);
  }, []);
  return s;
}

// ---------- the update card (the sign-in screen, Kea 0.136: nothing may stand between someone and an update) ----------
export type UpdateAction = 'install' | 'download' | 'check' | null;
export interface UpdateView {
  /** "Kea 0.123.0 on this phone". */
  title: string;
  line: string;
  action: UpdateAction;
  label: string;
  /** A newer Kea is out (or needed): the card stands out. */
  available: boolean;
}
/**
 * What the update card says, from the updater's state and what the account server or the PC said: the version on this
 * phone, and a newer one with its Install (downloaded) or Download button. Never empty: up to date, checking, or a
 * problem with Try again.
 */
export function updateView(s: UpdateState, n: VersionNotes = notes): UpdateView {
  const version = s.version || n.version;
  const title = version ? `Kea ${version} on this phone` : 'Kea on this phone';
  const b = behind({ ...n, version: version || n.version });
  if (s.status === 'ready')
    return { title, available: true, action: 'install', label: 'Install', line: s.needsPermission ? `Kea ${s.next} is downloaded. Allow Kea to install updates when Android asks, then tap Install again.` : `Kea ${s.next} is downloaded and ready to install.` };
  if (s.status === 'downloading') return { title, available: true, action: null, label: '', line: `Downloading Kea ${s.next}… ${s.percent}%` };
  if (s.status === 'checking') return { title, available: false, action: null, label: '', line: 'Checking for a newer Kea…' };
  if (b) return { title, available: true, action: 'download', label: 'Download', line: b.kind === 'required' ? b.text : `Kea ${b.version} is out.` };
  if (s.status === 'current') return { title, available: false, action: 'check', label: 'Check', line: 'Up to date.' };
  if (s.status === 'idle' && s.error) return { title, available: false, action: 'check', label: 'Try again', line: s.error };
  return { title, available: false, action: 'check', label: 'Check', line: 'Checks for a newer Kea by itself.' };
}
