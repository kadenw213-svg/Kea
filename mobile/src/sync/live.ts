// The sync running in the app: the feed engine (feedSync.ts) over Kea account calls and IndexedDB, the journal followed
// while the app is open, and a React hook for the screens. When the app is in the background, nothing runs here: the
// native check (CheckWorker.java) does announcements and grades, and the feed catches up on the next open.
import { useEffect, useState } from 'react';
import { HubError, hubCall, hubInfo, onAccountChange, onAccountReset } from '../hub';
import { Kea } from '../kea';
import { createFeedSync, type FeedClient, type HubFile, type SyncState } from './feedSync';
import { idbStore } from './idb';
import { feedOf, modelOf, type Model } from '../data/model';
import { forgetMine, onMineChange, setSender } from '../data/mine';
import type { ScholarInboxItem } from '../../../src/lib/api';

const STATE = 'kea.feedSync';
const enc = (p: string) => p.split('/').map(encodeURIComponent).join('/');
const parse = (t: string) => {
  try {
    return t ? JSON.parse(t) : {};
  } catch {
    return {};
  }
};

const client: FeedClient = {
  async list(prefix) {
    const r = await hubCall<{ files: HubFile[] }>('GET', `/v1/files?prefix=${encodeURIComponent(prefix)}`, undefined, { limit: 'auth' });
    return r.files || [];
  },
  changes(cursor, prefix, wait) {
    return hubCall('GET', `/v1/file-changes?cursor=${cursor}&prefix=${encodeURIComponent(prefix)}&wait=${wait}`, undefined, { readMs: (wait + 15) * 1000 });
  },
  async getText(path) {
    let r: { status: number; body: string; version?: string };
    try {
      r = await Kea.hubRequest({ method: 'GET', path: `/v1/files/${enc(path)}`, readMs: 30000 });
    } catch (e: any) {
      throw new HubError('offline', 0);
    }
    if (r.status !== 200) throw new HubError(parse(r.body).error || `Your Kea account answered ${r.status}.`, r.status, parse(r.body));
    return { text: r.body, version: Number(r.version) || 0 };
  },
  async putText(path, text, opts) {
    const r = await Kea.hubRequest({ method: 'PUT', path: `/v1/files/${enc(path)}`, body: text, contentType: 'application/octet-stream', ifMatch: opts.ifMatch ? String(opts.ifMatch) : undefined, ifNoneMatch: !!opts.ifNoneMatch });
    const data = parse(r.body);
    if (r.status >= 300) throw new HubError(data.error || `Your Kea account answered ${r.status}.`, r.status, data);
    return { version: Number(data.version) || 0 };
  }
};

// ---------- What the screens see ----------
export interface SyncStatus {
  signedIn: boolean | null;
  /** The last time the feed was compared with Kea cloud (ms), and whether it's doing that now. */
  checkedAt: number;
  busy: boolean;
  offline: boolean;
  problem: string | null;
}
let files: Record<string, string> = {};
let loaded = false;
let phoneInbox: ScholarInboxItem[] = [];
let model: Model = modelOf(feedOf({}));
let status: SyncStatus = { signedIn: null, checkedAt: 0, busy: false, offline: false, problem: null };
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const rebuild = () => {
  model = modelOf(feedOf(files), phoneInbox);
  emit();
};
const setStatus = (p: Partial<SyncStatus>) => {
  status = { ...status, ...p };
  emit();
};

const engine = createFeedSync({
  client,
  store: idbStore,
  load: () => {
    try {
      return JSON.parse(localStorage.getItem(STATE) || 'null') as SyncState | null;
    } catch {
      return null;
    }
  },
  save: (s) => {
    try {
      localStorage.setItem(STATE, JSON.stringify(s));
    } catch {}
  },
  events: {
    async changed(names) {
      const all = await idbStore.all();
      for (const n of names) {
        if (all[n]) files[n] = all[n].text;
        else delete files[n];
      }
      rebuild();
    },
    log: (m) => console.warn(m)
  }
});
setSender((text) => engine.pushPhone(text));
onMineChange(rebuild);
onAccountReset(() => {
  files = {};
  engine.forget().catch(() => {});
  forgetMine();
  rebuild();
});

/** The phone's own class-site finds (announcements, grades, messages from CheckWorker), laid in with the feed. */
export async function refreshPhoneInbox() {
  try {
    phoneInbox = (await Kea.phoneInbox()).items || [];
    rebuild();
  } catch {}
}

function problemOf(e: any): { offline: boolean; problem: string | null } {
  const s = e?.status;
  if (s === 0) return { offline: true, problem: null };
  if (s === 401) return { offline: false, problem: 'Your Kea account sign-in ended. Sign in again in Settings.' };
  if (s === 428) return { offline: false, problem: 'The Kea terms have changed. Open Settings to read what changed and agree.' };
  if (s === 426) return { offline: false, problem: String(e?.message || 'Update Kea to keep syncing.') };
  console.warn('Kea cloud sync:', e?.message || e);
  return { offline: false, problem: 'Couldn’t sync just now. Kea tries again by itself.' };
}

// ---------- The loop while the app is open ----------
let running = false;
let wake: (() => void) | null = null;
const FULL_EVERY = 10 * 60_000;
async function loop() {
  if (running) return;
  running = true;
  let backoff = 5000;
  try {
    while (!document.hidden) {
      const info = await hubInfo().catch(() => null);
      setStatus({ signedIn: !!info?.signedIn });
      if (!info?.signedIn) break;
      try {
        const st = engine.state();
        const fullDue = st.cursor == null || Date.now() - st.checkedAt > FULL_EVERY;
        setStatus({ busy: fullDue });
        if (fullDue) await engine.refresh();
        else if (engine.noJournal()) {
          // (An older Kea account server with no change journal: a listing a minute, the changed files only.)
          await new Promise<void>((ok) => {
            const t = setTimeout(ok, 60_000);
            wake = () => (clearTimeout(t), ok());
          });
          wake = null;
          await engine.follow(0);
        } else await engine.follow(25);
        setStatus({ busy: false, offline: false, problem: null, checkedAt: engine.state().checkedAt });
        backoff = 5000;
      } catch (e: any) {
        setStatus({ busy: false, ...problemOf(e) });
        if (e?.status === 401 || e?.status === 426 || e?.status === 428) break;
        await new Promise<void>((ok) => {
          const t = setTimeout(ok, backoff);
          wake = () => (clearTimeout(t), ok());
        });
        wake = null;
        backoff = Math.min(backoff * 2, 120_000);
      }
    }
  } finally {
    running = false;
  }
}

/** Start: the copy kept here at once, then Kea cloud. */
export async function startSync() {
  if (!loaded) {
    loaded = true;
    try {
      const all = await idbStore.all();
      files = Object.fromEntries(Object.entries(all).map(([k, v]) => [k, v.text]));
    } catch {}
    setStatus({ checkedAt: engine.state().checkedAt });
    rebuild();
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        refreshPhoneInbox();
        loop();
      }
    });
    onAccountChange(() => loop());
  }
  refreshPhoneInbox();
  loop();
}
/** Pull to refresh: compare everything now, and check the class site from the phone too. */
export async function refreshNow() {
  setStatus({ busy: true });
  try {
    await Promise.all([engine.refresh(), Kea.checkNow().catch(() => null).then(refreshPhoneInbox)]);
    setStatus({ busy: false, offline: false, problem: null, checkedAt: engine.state().checkedAt });
  } catch (e) {
    setStatus({ busy: false, ...problemOf(e) });
  }
  wake?.();
  loop();
}

export function useModel(): [Model, SyncStatus] {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    subs.add(f);
    return () => void subs.delete(f);
  }, []);
  return [model, status];
}
export const currentModel = () => model;
