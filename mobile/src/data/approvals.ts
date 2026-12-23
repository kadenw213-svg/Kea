// Approvals on the phone (2026-12-11): what a Kea computer asks the person to approve (a post, an email, a pipeline's
// checkpoint), from the feed's approvals.json (electron/core/tools/outbox/approvals/), and this phone's answers, signed and sent back in
// phone.json.
//
// Why signed: phone.json comes down into the computer's Kea folder, where anything could write it. So this phone makes
// its own key (ECDSA P-256 in WebCrypto, the private half not extractable, kept in IndexedDB), sends only the public
// half, and signs each answer over the request's id and its single-use nonce. The computer counts a phone's answers
// only after the person compares the phone's code (shown here) with the one on the PC and clicks Trust there.
// The signed text and the code match electron/core/tools/outbox/approvals/core.cjs (signedText, codeOf); a test checks both.

export interface ApprovalRow {
  key: string;
  title: string;
  fields: { label: string; value: string }[];
  media?: string[];
}
export interface ApprovalRequest {
  id: string;
  nonce: string;
  kind: string;
  title: string;
  message: string;
  rows: ApprovalRow[];
  urgent: boolean;
  reply: { label: string } | null;
  createdAt: number;
  expiresAt: number;
  status: 'waiting' | 'approved' | 'rejected' | 'timeout' | 'cancelled';
  decidedBy?: string;
  decidedAt?: number;
  source?: string;
}
export interface ApprovalFeed {
  schema: number;
  phones: string[];
  requests: ApprovalRequest[];
}
export interface PhoneAnswer {
  d: 'approve' | 'reject';
  nonce: string;
  reply: string;
  at: string;
  key: string;
  sig: string;
}

const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const b64 = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b)));
export const sha256Hex = async (s: string) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
export const signedText = async (id: string, nonce: string, d: string, reply: string) => `kea-approval/1|${id}|${nonce}|${d}|${await sha256Hex(reply || '')}`;
export async function codeOf(jwk: { x?: string; y?: string }) {
  const h = (await sha256Hex(`${jwk.x || ''}.${jwk.y || ''}`)).toUpperCase();
  return `${h.slice(0, 4)}-${h.slice(4, 8)}-${h.slice(8, 12)}`;
}

/** The feed file, read safely (an older computer has none). */
export function parseApprovals(text: string | undefined): ApprovalFeed | null {
  if (!text) return null;
  try {
    const j = JSON.parse(text);
    if (!j || j.schema !== 1 || !Array.isArray(j.requests)) return null;
    return { schema: 1, phones: Array.isArray(j.phones) ? j.phones.map(String) : [], requests: j.requests.filter((r: any) => r && typeof r.id === 'string') };
  } catch {
    return null;
  }
}

// ---------- This phone's key ----------
export interface KeyStore {
  get(): Promise<CryptoKeyPair | null>;
  put(k: CryptoKeyPair): Promise<void>;
  clear(): Promise<void>;
}
const DB = 'kea-approvals';
const idbKeys: KeyStore = {
  async get() {
    return run<CryptoKeyPair | null>('readonly', (s) => s.get('key')).then((v) => v || null);
  },
  async put(k) {
    await run('readwrite', (s) => s.put(k, 'key'));
  },
  async clear() {
    await run('readwrite', (s) => s.delete('key'));
  }
};
function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return new Promise((ok, fail) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('k');
    r.onerror = () => fail(r.error);
    r.onsuccess = () => {
      const t = r.result.transaction('k', mode);
      const q = fn(t.objectStore('k'));
      t.oncomplete = () => (r.result.close(), ok(q.result as T));
      t.onerror = () => fail(t.error);
    };
  });
}

export interface PhoneKey {
  jwk: { kty: 'EC'; crv: 'P-256'; x: string; y: string };
  code: string;
  sign(text: string): Promise<string>;
}
/** This phone's key, made once (the private half can't be read out, even by Kea). */
export async function phoneKey(store: KeyStore = idbKeys): Promise<PhoneKey> {
  let kp = await store.get().catch(() => null);
  if (!kp) {
    kp = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])) as CryptoKeyPair;
    await store.put(kp);
  }
  const j = await crypto.subtle.exportKey('jwk', kp.publicKey);
  const jwk = { kty: 'EC' as const, crv: 'P-256' as const, x: String(j.x), y: String(j.y) };
  const priv = kp.privateKey;
  return { jwk, code: await codeOf(jwk), sign: async (text) => b64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, priv, enc.encode(text))) };
}

/** This phone's answer to a request: signed over its id, nonce, the decision and the reply. */
export async function answer(key: PhoneKey, r: Pick<ApprovalRequest, 'id' | 'nonce'>, d: 'approve' | 'reject', reply = ''): Promise<PhoneAnswer> {
  const text = reply.trim().slice(0, 500);
  return { d, nonce: r.nonce, reply: text, at: new Date().toISOString(), key: key.code, sig: await key.sign(await signedText(r.id, r.nonce, d, text)) };
}

// ---------- Answers kept until the computer has them ----------
const K = 'kea.approvalAnswers';
export function keptAnswers(): Record<string, PhoneAnswer> {
  try {
    return JSON.parse(localStorage.getItem(K) || '{}') || {};
  } catch {
    return {};
  }
}
export function keepAnswer(id: string, a: PhoneAnswer) {
  const all = keptAnswers();
  all[id] = a;
  // (The newest 50: the computer drops decided requests from the feed within a day anyway.)
  const keep = Object.entries(all)
    .sort((x, y) => y[1].at.localeCompare(x[1].at))
    .slice(0, 50);
  try {
    localStorage.setItem(K, JSON.stringify(Object.fromEntries(keep)));
  } catch {}
}
export const forgetAnswers = () => localStorage.removeItem(K);

/** What the screen shows for a request: waiting for you, sent (waiting for the computer), or decided (by whom). */
export function stateOf(r: ApprovalRequest, mine: Record<string, PhoneAnswer>, now = Date.now()): { kind: 'waiting' | 'sent' | 'decided' | 'expired'; text: string } {
  if (r.status !== 'waiting') {
    const by = r.decidedBy === 'phone' ? 'on this phone' : r.decidedBy === 'pc' ? 'on your computer' : '';
    const what = r.status === 'approved' ? 'Approved' : r.status === 'rejected' ? 'Rejected' : r.status === 'timeout' ? 'No answer in time' : 'Withdrawn';
    return { kind: 'decided', text: by && (r.status === 'approved' || r.status === 'rejected') ? `${what} ${by}` : what };
  }
  const a = mine[r.id];
  if (a && a.nonce === r.nonce) return { kind: 'sent', text: `${a.d === 'approve' ? 'Approved' : 'Rejected'} here: waiting for your computer to see it` };
  if (r.expiresAt && r.expiresAt <= now) return { kind: 'expired', text: 'Time’s up' };
  return { kind: 'waiting', text: '' };
}
