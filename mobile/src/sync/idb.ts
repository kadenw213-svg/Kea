// The feed's copy on the phone, in the web view's IndexedDB (room for every study set; localStorage would run out).
import type { FeedStore } from './feedSync';

const DB = 'kea-feed';
const OS = 'files';
let opening: Promise<IDBDatabase> | null = null;
const db = () =>
  (opening ||= new Promise<IDBDatabase>((ok, fail) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(OS);
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  }));
const tx = async <T,>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> => {
  const d = await db();
  return new Promise((ok, fail) => {
    const t = d.transaction(OS, mode);
    const req = fn(t.objectStore(OS));
    t.oncomplete = () => ok(req ? (req.result as T) : undefined);
    t.onerror = () => fail(t.error);
    t.onabort = () => fail(t.error);
  });
};

export const idbStore: FeedStore = {
  async all() {
    const d = await db();
    return new Promise((ok, fail) => {
      const out: Record<string, { text: string; version: number }> = {};
      const c = d.transaction(OS, 'readonly').objectStore(OS).openCursor();
      c.onsuccess = () => {
        const cur = c.result;
        if (!cur) return ok(out);
        out[String(cur.key)] = cur.value;
        cur.continue();
      };
      c.onerror = () => fail(c.error);
    });
  },
  async some(names) {
    const d = await db();
    return new Promise((ok, fail) => {
      const out: Record<string, { text: string; version: number }> = {};
      const t = d.transaction(OS, 'readonly');
      const s = t.objectStore(OS);
      for (const n of names) {
        const r = s.get(n);
        r.onsuccess = () => r.result && (out[n] = r.result);
      }
      t.oncomplete = () => ok(out);
      t.onerror = () => fail(t.error);
    });
  },
  async put(name, text, version) {
    await tx('readwrite', (s) => s.put({ text, version }, name));
  },
  async remove(name) {
    await tx('readwrite', (s) => s.delete(name));
  },
  async clear() {
    await tx('readwrite', (s) => s.clear());
  }
};
