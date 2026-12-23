// The phone's sync (Kea 0.122, the rebuild; plans/kea/phone-rebuild.md): it reads the phone feed that any Kea computer
// publishes to Kea cloud (packs/school/main/phoneFeed.cjs) and writes the phone's own phone.json.
//
//   kea/Kea/<profile>/feed/...      written by Kea on a computer: classes, items by month, grades, inbox, study
//   kea/Kea/<profile>/phone.json    written by this phone: checkmarks, read, deleted, withdrawn, study progress, theme
//
// How it stays current while moving as little as possible:
// - Start: the journal's cursor first (GET /v1/file-changes?cursor=now), then one listing of the feed, fetching only the
//   files whose version differs from the copy kept here. Changes made between the two come with the next journal ask.
// - Then: the journal (long-polled while the app is open) names each changed file; only those are fetched.
// - `reset` (a cursor older than KeaC keeps) means list once more.
// - The profile is the one whose feed/meta.json is newest (an older folder may linger after a rename).
//
// Pure logic: the KeaC calls and the storage are passed in, so tests run it against a stand-in.
import { encodeSeg, toLocalSeg } from './paths';

export interface HubFile {
  path: string;
  size: number;
  version: number;
  sha256: string;
  updatedAt: number;
}
export interface Change {
  seq: number;
  path: string;
  op: string;
  version: number;
}
export interface FeedClient {
  list(prefix: string): Promise<HubFile[]>;
  changes(cursor: number | 'now', prefix: string, wait: number): Promise<{ cursor: number; changes: Change[]; reset?: boolean; more?: boolean }>;
  getText(path: string): Promise<{ text: string; version: number }>;
  putText(path: string, text: string, opts: { ifMatch?: number; ifNoneMatch?: boolean }): Promise<{ version: number }>;
}
/** Where the feed is kept on the phone: one record per file (its feed name → text and version). */
export interface FeedStore {
  all(): Promise<Record<string, { text: string; version: number }>>;
  /** Just these files (the ones a change named). */
  some?(names: string[]): Promise<Record<string, { text: string; version: number }>>;
  put(name: string, text: string, version: number): Promise<void>;
  remove(name: string): Promise<void>;
  clear(): Promise<void>;
}
export interface SyncState {
  profile: string;
  /** The journal's cursor; -1 for a Kea account server without one (before KeaC 0.20): then a listing each time. */
  cursor: number | null;
  /** phone.json's version on KeaC, as last written or seen. */
  phoneV: number;
  /** When the feed was last checked against KeaC (ms), whatever it found. */
  checkedAt: number;
  /** When the whole feed was last compared (a listing), so a file whose fetch failed is caught again. */
  fullAt?: number;
}
export interface SyncEvents {
  /** Feed files changed here (names), so the screens redraw. */
  changed(names: string[]): void;
  log?(m: string): void;
}

const ROOT = 'kea/Kea/';
// (KeaC journals a delete as 'del'.)
const isDelete = (op: string) => op === 'del' || op === 'delete';
const FEED = '/feed/';
/** "kea/Kea/<enc profile>/feed/items-2026-12.json" → { profile, name: "items-2026-12.json" } (null for anything else). */
export function feedName(path: string): { profile: string; name: string } | null {
  if (!path.startsWith(ROOT)) return null;
  const rest = path.slice(ROOT.length);
  const i = rest.indexOf(FEED);
  if (i <= 0) return null;
  const profile = toLocalSeg(rest.slice(0, i));
  const segs = rest.slice(i + FEED.length).split('/').map(toLocalSeg);
  if (profile == null || segs.some((s) => s == null || !s || s === '..')) return null;
  const name = segs.join('/');
  if (name.endsWith('.tmp')) return null;
  return { profile, name };
}
export const feedPrefix = (profile: string) => `${ROOT}${encodeSeg(profile)}${FEED}`;
export const phonePath = (profile: string) => `${ROOT}${encodeSeg(profile)}/phone.json`;

/** The profile whose feed/meta.json is newest, from a listing of kea/Kea/ ('' when no computer has published one). */
export function newestProfile(files: HubFile[]): string {
  let best = '';
  let at = -1;
  for (const f of files) {
    const n = feedName(f.path);
    if (n && n.name === 'meta.json' && f.updatedAt > at) {
      best = n.profile;
      at = f.updatedAt;
    }
  }
  return best;
}

export function createFeedSync({ client, store, load, save, events, now = Date.now }: { client: FeedClient; store: FeedStore; load(): SyncState | null; save(s: SyncState): void; events: SyncEvents; now?: () => number }) {
  let st: SyncState = load() || { profile: '', cursor: null, phoneV: 0, checkedAt: 0 };
  const keep = () => save(st);
  // The versions of the files kept here (filled from the store on first use).
  let versions: Map<string, number> | null = null;
  const have = async () => {
    if (!versions) versions = new Map(Object.entries(await store.all()).map(([k, v]) => [k, v.version]));
    return versions;
  };

  async function fetchFile(profile: string, name: string): Promise<boolean> {
    try {
      const { text, version } = await client.getText(feedPrefix(profile) + name.split('/').map(encodeSeg).join('/'));
      // (A file cut short or not JSON is left for the next change instead of breaking the screens.)
      JSON.parse(text);
      await store.put(name, text, version);
      (await have()).set(name, version);
      return true;
    } catch (e: any) {
      if (e?.status === 404) {
        await store.remove(name);
        (await have()).delete(name);
        return true;
      }
      if (e?.status === 0 || e?.status === 401 || e?.status === 426 || e?.status === 428) throw e;
      events.log?.(`Kea cloud: ${name} couldn't be read (${e?.message || e}); tried again with its next change.`);
      return false;
    }
  }

  /** Compare the whole feed with KeaC: fetch what differs, drop what's gone. Switches to a newer profile. */
  async function full(): Promise<string[]> {
    let start: { cursor: number };
    try {
      start = await client.changes('now', ROOT, 0);
    } catch (e: any) {
      if (e?.status !== 404) throw e;
      start = { cursor: -1 };
    }
    const all = await client.list(ROOT);
    const profile = newestProfile(all);
    const changed: string[] = [];
    if (profile !== st.profile) {
      // (Everything kept for the old profile goes, and the screens are told so it doesn't linger.)
      changed.push(...(await have()).keys());
      await store.clear();
      versions = new Map();
      st = { ...st, profile, phoneV: 0 };
    }
    if (profile) {
      const there = new Map<string, number>();
      for (const f of all) {
        const n = feedName(f.path);
        if (n && n.profile === profile) there.set(n.name, f.version);
      }
      const v = await have();
      // (meta.json last: it says the rest is in.)
      const names = [...there.keys()].sort((a, b) => Number(a === 'meta.json') - Number(b === 'meta.json'));
      for (const name of names) if (v.get(name) !== there.get(name) && (await fetchFile(profile, name))) changed.push(name);
      for (const name of [...v.keys()]) {
        if (!there.has(name)) {
          await store.remove(name);
          v.delete(name);
          changed.push(name);
        }
      }
      const phone = all.find((f) => f.path === phonePath(profile));
      if (phone) st.phoneV = phone.version;
    }
    st.cursor = start.cursor;
    st.checkedAt = now();
    st.fullAt = now();
    keep();
    return [...new Set(changed)];
  }

  /** One journal ask (waiting up to `wait` seconds for something new). Returns the feed files that changed here. */
  async function follow(wait: number): Promise<string[]> {
    if (st.cursor == null || st.cursor < 0) return full();
    // (No computer has published classes yet: wait on the journal for one to, instead of listing over and over.)
    if (!st.profile) {
      const r = await client.changes(st.cursor, ROOT, wait);
      st.cursor = r.cursor;
      st.checkedAt = now();
      keep();
      return r.reset || r.changes.some((c) => feedName(c.path)?.name === 'meta.json') ? full() : [];
    }
    const changed: string[] = [];
    let cursor: number = st.cursor;
    for (let round = 0; round < 20; round++) {
      const r = await client.changes(cursor, ROOT, round === 0 ? wait : 0);
      if (r.reset) return full();
      const latest = new Map<string, Change>();
      for (const c of r.changes) {
        // (Another profile's meta.json: a computer publishing under a new name. The next full pass picks it up.)
        const n = feedName(c.path);
        if (n && n.profile !== st.profile && n.name === 'meta.json') {
          st.cursor = r.cursor;
          keep();
          return [...changed, ...(await full())];
        }
        if (c.path === phonePath(st.profile) && !isDelete(c.op)) st.phoneV = Math.max(st.phoneV, c.version);
        if (n && n.profile === st.profile) latest.set(n.name, c);
      }
      const v = await have();
      const order = [...latest.keys()].sort((a, b) => Number(a === 'meta.json') - Number(b === 'meta.json'));
      for (const name of order) {
        const c = latest.get(name)!;
        if (isDelete(c.op)) {
          if (v.has(name)) {
            await store.remove(name);
            v.delete(name);
            changed.push(name);
          }
        } else if (v.get(name) !== c.version && (await fetchFile(st.profile, name))) changed.push(name);
      }
      cursor = r.cursor;
      if (!r.more) break;
    }
    st.cursor = cursor;
    st.checkedAt = now();
    keep();
    return changed;
  }

  /** Send phone.json (this phone is its only writer: a clash means an older copy of this phone, and this one wins). */
  async function pushPhone(text: string): Promise<void> {
    // (No classes published yet, so nowhere to put it: the change waits and is tried again.)
    if (!st.profile) throw Object.assign(new Error('No classes in Kea cloud yet.'), { status: 409 });
    const path = phonePath(st.profile);
    try {
      st.phoneV = (await client.putText(path, text, st.phoneV ? { ifMatch: st.phoneV } : { ifNoneMatch: true })).version;
    } catch (e: any) {
      if (e?.status !== 412) throw e;
      const cur = await client.getText(path).catch(() => null);
      st.phoneV = (await client.putText(path, text, cur ? { ifMatch: cur.version } : { ifNoneMatch: true })).version;
    }
    keep();
  }

  return {
    state: () => st,
    /** A full comparison now (opening the app, pull to refresh). */
    async refresh() {
      const c = await full();
      if (c.length) events.changed(c);
      return c;
    },
    async follow(wait = 0) {
      const c = await follow(wait);
      if (c.length) events.changed(c);
      return c;
    },
    pushPhone,
    /** No change journal on this Kea account server: the caller waits between listings. */
    noJournal: () => st.cursor === -1,
    /** Forget everything (signed out, another account). */
    async forget() {
      await store.clear();
      versions = new Map();
      st = { profile: '', cursor: null, phoneV: 0, checkedAt: 0 };
      keep();
    }
  };
}
export type FeedSync = ReturnType<typeof createFeedSync>;
