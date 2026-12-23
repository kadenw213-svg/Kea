// The Kea account on the phone: made and signed in to with Google or Microsoft (no passwords), only once the Kea
// account server answers; without one everything on the phone works. Once signed in it stays signed in here, offline
// too. An email-only account made by Kea 0.82 or older stays signed in and links on the same email; no new ones are
// made. Every answer comes from what's on the phone at once; the server is only checked in the background, never
// longer than a few seconds, and not reaching it is a normal state. The same rules as Kea on the computer
// (electron/core/account/hub.cjs).
//
// Where things are kept:
//   - the accounts: Android's encrypted storage (KeaPlugin.accountsRead/Write, Store.secure);
//   - the online session token: Android's encrypted storage too (Hub.java), never seen by this code;
//   - the address under Advanced: localStorage kea.accountUrl (the built-in DEFAULT_ACCOUNT_URL otherwise).
import { Kea } from './kea';
import {
  AccountError,
  DEFAULT_ACCOUNT_URL,
  PROVIDERS,
  SIGN_IN_WAITS,
  accountState,
  accountUrl,
  authorizeUrl,
  b64url,
  createStore,
  idTokenEmail,
  linkDecision,
  linkRefusal,
  normalizeAccountUrl,
  norm,
  oauthRequest,
  parseRedirect,
  pkceChallenge,
  randomBytes,
  serverKind,
  tokenRequest,
  type AccountState,
  type LocalAccount,
  type Provider,
  type ServerKind
} from './accountCore';
import { HubError, OFFLINE_MSG, accountChanged, hubCall, hubDropSession, hubNewAccount, hubSessionStarted, hubSignOut, reach } from './hub';
import { profileOf, type Profile, type ProfilePatch } from '../../src/core/account/profile';
import { normOfferCode, offerLink, pairOfferOn, pairingOn, phoneDescription, showPairCode } from '../../src/core/account/pairing';

const ADVANCED = 'kea.accountUrl';
const PENDING = 'kea.oauthPending';

// ---------- Google and Microsoft client ids (build config: none ship, and the buttons stay hidden without them) ----------
// Set in the environment of `vite build`: VITE_KEA_GOOGLE_CLIENT_ID (an OAuth client that allows the
// com.kea.scholar:/oauth redirect) and VITE_KEA_MICROSOFT_CLIENT_ID (an Azure app registration with the "Mobile and
// desktop" redirect com.kea.scholar:/oauth). Public clients: no secret, PKCE instead.
const env: Record<string, string | undefined> = (import.meta as any).env || {};
// Kea 0.114+: also from the Kea account (GET /v1/sign-in-clients: google.androidClientId, microsoft.clientId, KeaC
// 0.19+), kept on the phone, so an APK built without the owner's file can still sign in.
const CLIENTS = 'kea.signInClients';
const fetchedClients = (): { google?: string; microsoft?: string } => {
  try {
    return JSON.parse(localStorage.getItem(CLIENTS) || '{}') || {};
  } catch {
    return {};
  }
};
export const clientId = (p: Provider) => String((p === 'microsoft' ? env.VITE_KEA_MICROSOFT_CLIENT_ID || fetchedClients().microsoft : env.VITE_KEA_GOOGLE_CLIENT_ID || fetchedClients().google) || '').trim();
export const providers = () => ({ google: !!clientId('google'), microsoft: !!clientId('microsoft') });
/** Asks the Kea account for the phone's sign-in clients (quietly: none, or offline, leaves what's known). */
export async function loadSignInClients(): Promise<void> {
  try {
    const j: any = await hubCall('GET', '/v1/sign-in-clients', undefined, { auth: false, limit: 'status' });
    const google = String(j?.google?.androidClientId || '').trim();
    const microsoft = String(j?.microsoft?.clientId || '').trim();
    if (!google && !microsoft) return;
    const was = localStorage.getItem(CLIENTS);
    const now = JSON.stringify({ google, microsoft });
    localStorage.setItem(CLIENTS, now);
    if (was !== now) accountChanged();
  } catch {}
}
loadSignInClients();

// ---------- the address ----------
export const advancedUrl = () => {
  try {
    return localStorage.getItem(ADVANCED) || '';
  } catch {
    return '';
  }
};
export const currentUrl = () => accountUrl(advancedUrl(), DEFAULT_ACCOUNT_URL);
/**
 * The native side talks to the address in use. (A phone signed in before the address moved under Advanced keeps
 * the one it typed, as the Advanced address.) A different address signs the phone out online first (Hub.java).
 */
async function ensureUrl(): Promise<void> {
  const h = await Kea.hubState().catch(() => null);
  try {
    const typed = h?.url ? accountUrl(h.url, '') : '';
    if (localStorage.getItem(ADVANCED) === null && typed && typed !== accountUrl(DEFAULT_ACCOUNT_URL, '')) localStorage.setItem(ADVANCED, typed);
  } catch {}
  const want = currentUrl();
  if (want && h && accountUrl(h.url, '') !== want) await Kea.hubSetUrl({ url: want }).catch(() => {});
}
/** The address under Advanced ('' goes back to the built-in one). */
export async function setAdvancedUrl(input: string) {
  const u = input.trim() ? normalizeAccountUrl(input) : '';
  try {
    // ('' rather than nothing: an address typed before this version isn't brought back.)
    localStorage.setItem(ADVANCED, u);
  } catch {}
  health = null;
  reach.at = 0;
  await ensureUrl();
  accountChanged();
  return status();
}

// ---------- the accounts on this phone ----------
let store: ReturnType<typeof createStore> | null = null;
const accounts = () =>
  (store ??= createStore({
    read: async () => (await Kea.accountsRead().catch(() => ({ text: '' }))).text || null,
    write: (text) => Kea.accountsWrite({ text })
  }));

const fail = (message: string, status: number, data: any = {}) => new HubError(message, status, data);
const needAddress = () => {
  if (!currentUrl()) throw fail('This copy of Kea has no Kea account address yet. Add it under Advanced, or keep using the account on this phone.', 0, { noAddress: true });
};

// ---------- what the server can do, and whether it answers ----------
let health: { kind: ServerKind; at: number; url: string; raw: any } | null = null;
async function serverInfo({ fresh = false }: { fresh?: boolean } = {}): Promise<ServerKind> {
  if (!fresh && health && health.url === currentUrl() && Date.now() - health.at < 10 * 60e3) return health.kind;
  const h = await hubCall('GET', '/v1/health', undefined, { auth: false, limit: 'status' });
  health = { kind: serverKind(h), at: Date.now(), url: currentUrl(), raw: h };
  return health.kind;
}
/** The account server's /v1/health as last read (read again when it's older than ten minutes), or null offline. */
export async function serverHealth(): Promise<any | null> {
  try {
    await serverInfo();
  } catch {}
  return health && health.url === currentUrl() ? health.raw : null;
}

export interface AccountStatus {
  state: AccountState;
  url: string;
  advancedUrl: string;
  defaultUrl: string;
  account: { id: string; email: string; name: string; linked: boolean; provider: string | null } | null;
  known: { email: string; name: string }[];
  providers: { google: boolean; microsoft: boolean };
  /** A Google or Microsoft sign-in waiting for the terms (a new account) or the owner's two-step code. */
  pending: { email: string; name: string | null; provider: Provider } | null;
  signedIn: boolean;
  reachable: boolean;
  checked: boolean;
  /** The server can take Microsoft sign-in (the Kea account server; a Kea Hub 0.5 takes Google only). */
  microsoftOnServer: boolean | null;
  /** The server can sign this phone in from a computer (feature devicePairing; an older server can't). */
  pairing: boolean;
  /** Kea 0.138: the computer shows the code and this phone scans it (feature pairOffer). */
  pairOffer: boolean;
}

/** The account signed in here, also for a phone signed in before it kept accounts (sign-in only, Kea 0.70). */
async function activeAccount(h: { signedIn: boolean; email: string }): Promise<LocalAccount | null> {
  const S = accounts();
  let a = await S.active();
  if (!a && h.signedIn && h.email) a = await S.attachOnline({ email: h.email, hubId: null, url: currentUrl() });
  return a;
}
/** Where things stand, from the phone alone (never the network). */
export async function local(): Promise<AccountStatus> {
  await ensureUrl();
  const h = await Kea.hubState().catch(() => ({ url: '', signedIn: false, email: '', root: '' }));
  const a = await activeAccount(h);
  const state = accountState({ active: a, hasToken: h.signedIn });
  return {
    state,
    url: currentUrl(),
    advancedUrl: advancedUrl(),
    defaultUrl: DEFAULT_ACCOUNT_URL,
    account: a ? { id: a.id, email: a.email, name: a.name, linked: !!a.hub, provider: a.hub?.provider || null } : null,
    known: (await accounts().list()).map((x) => ({ email: x.email, name: x.name })),
    providers: providers(),
    pending: pending && Date.now() - pending.at < PENDING_MS ? { email: pending.email, name: pending.name, provider: pending.provider } : null,
    signedIn: h.signedIn,
    reachable: reach.reachable,
    checked: reach.at > 0,
    microsoftOnServer: health && health.url === currentUrl() ? health.kind.microsoft : null,
    pairing: !!health && health.url === currentUrl() && pairingOn(health.raw),
    pairOffer: !!health && health.url === currentUrl() && pairOfferOn(health.raw)
  };
}
/** What local() says, after a short background check of the server (a few seconds at most). */
export async function status(): Promise<AccountStatus> {
  await ensureUrl();
  if (!currentUrl()) return local();
  try {
    // (Not answering last time: asked again now, so Kea catches up as soon as it's back.)
    await serverInfo({ fresh: !reach.reachable });
  } catch {}
  const h = await Kea.hubState().catch(() => null);
  if (h?.signedIn && reach.reachable) {
    try {
      const me = await hubCall<{ account: { id: string; email: string; displayName?: string } }>('GET', '/v1/me', undefined, { limit: 'status' });
      const a = await accounts().active();
      if (me?.account?.email && (!a || norm(a.email) !== norm(me.account.email) || a.hub?.id !== me.account.id))
        await accounts().attachOnline({ email: me.account.email, name: me.account.displayName, hubId: me.account.id, url: currentUrl() });
      if (me?.account?.email) await seenProfile(me.account.email, await flushProfile(me.account.email, me));
    } catch {
      // (Offline, the terms gate, or the session ended: still signed in here, working from what Kea last knew.)
    }
  }
  return local();
}

/** An online sign-in's answer (Hub 0.5: { account }; the Kea account server: { me: { account } }). */
const onlineAccountOf = (r: any) => r?.account || r?.me?.account || null;
export type SignedIn = AccountStatus & { needsTerms?: boolean };
/**
 * After any online sign-in (the token is already kept natively): the account on this phone for that email (made if
 * there's none, linked, signed in).
 */
async function signedIn(r: any, { provider = null }: { provider?: string | null } = {}): Promise<SignedIn> {
  const acc = onlineAccountOf(r);
  if (acc?.email) {
    const was = await accounts().active();
    // (Another account's classes and sync state are never shown to this one.)
    if (was && norm(was.email) !== norm(acc.email)) hubNewAccount();
    await accounts().attachOnline({ email: acc.email, name: acc.displayName, hubId: acc.id ?? null, url: currentUrl(), provider });
    askProfileFor(acc.email);
  }
  hubSessionStarted();
  pending = null;
  accountChanged();
  return { ...(await local()), needsTerms: !!(r?.terms?.needsAgreement || r?.me?.terms?.needsAgreement) };
}
/** Before signing in online as `email`: another account's online session here ends (one account at a time). */
async function switchingTo(email: string) {
  const was = await accounts().active();
  if (was && norm(was.email) !== norm(email) && (await Kea.hubState().catch(() => null))?.signedIn) await hubDropSession();
}

// ---------- signing in ----------
// No passwords: a Kea account signs in with Google or Microsoft, and only then is it made. Nothing makes one here.
/**
 * An account already on this phone (signed out here before), opened again with no connection needed. Never makes one:
 * an email with no account here is refused.
 */
export async function openHere({ email }: { email: string }): Promise<AccountStatus> {
  pending = null;
  try {
    const was = await accounts().active();
    if ((await Kea.hubState().catch(() => null))?.signedIn && (!was || norm(was.email) !== norm(email))) await hubDropSession();
    await accounts().reopen({ email });
  } catch (e: any) {
    if (e instanceof AccountError) throw fail(e.message, e.noAccount ? 404 : 400, { field: e.field, noAccount: e.noAccount });
    throw e;
  }
  accountChanged();
  return local();
}
/** Before a Google or Microsoft sign-in: the Kea account server must answer (a few seconds at most), or nothing starts. */
async function serverAnswers() {
  try {
    await serverInfo({ fresh: true });
  } catch (e: any) {
    if (e?.status === 0) throw fail(SIGN_IN_WAITS, 0, { unreachable: true });
  }
}
/** Signed out on this phone: the online session ends too; the account stays (it opens again here, offline too). */
export async function signOut(): Promise<AccountStatus> {
  pending = null;
  await hubSignOut();
  await accounts().signOut();
  accountChanged();
  return local();
}

// ---------- Google and Microsoft ----------
// A sign-in waiting for one more thing: the terms (the first sign-in makes the account) or, for the owner's account
// only, its two-step code. Its ID token stays in this page's memory for a few minutes and goes again with that; the
// Kea account server uses it up only when it signs in.
type Pending = { provider: Provider; idToken: string; email: string; name: string | null; at: number };
let pending: Pending | null = null;
const PENDING_MS = 10 * 60e3;
/** Signing in with a provider's ID token: the Kea account server at /v1/auth/oauth, a Kea Hub 0.5 at /v1/auth/google. */
async function oauthLogin(provider: Provider, idToken: string, extra: Record<string, unknown> = {}) {
  let kind: ServerKind;
  try {
    kind = await serverInfo();
  } catch (e: any) {
    throw e?.status === 0 ? fail(OFFLINE_MSG, 0, { unreachable: true }) : e;
  }
  let req;
  try {
    req = oauthRequest(kind, provider, idToken, extra);
  } catch (e: any) {
    throw fail(String(e?.message || e), 400, { unsupported: true });
  }
  return hubCall('POST', req.path, req.body, { auth: false, keepToken: true, limit: 'auth' });
}
async function trySignIn(p: Omit<Pending, 'at'>, extra: Record<string, unknown> = {}): Promise<SignedIn> {
  await switchingTo(p.email);
  let r;
  try {
    r = await oauthLogin(p.provider, p.idToken, extra);
  } catch (e: any) {
    if (e?.status === 404 && e?.data?.needsAccount) {
      pending = { ...p, email: e.data.email || p.email, name: e.data.name || null, at: Date.now() };
      throw fail(`Create your Kea account for ${pending.email}: agree to the terms first.`, 404, { needsAccount: true, email: pending.email, name: pending.name });
    }
    if (e?.data?.totpRequired) {
      pending = { ...p, at: Date.now() };
      throw e;
    }
    pending = null;
    // (An older Kea account server that can't make accounts this way.)
    if (e?.status === 404) throw fail(`There’s no online Kea account for ${p.email || 'that email'} yet.`, 404, { noAccount: true });
    throw e;
  }
  return signedIn(r, { provider: p.provider });
}
/**
 * Sign in with Google or Microsoft: signs in to the online Kea account for that email, made now if there's none (the
 * screen then shows the terms, and continueSignIn finishes). Only once the Kea account server answers: otherwise
 * nothing opens and nothing is made. The account on this phone with the same email is linked (kept here when it's
 * new); everything already on the phone stays.
 */
export async function oauthSignIn({ provider }: { provider: Provider }, given?: string): Promise<SignedIn> {
  needAddress();
  await ensureUrl();
  pending = null;
  if (!given) {
    if (!clientId(provider)) await loadSignInClients();
    if (!clientId(provider)) throw fail(NOT_SET_UP, 503, { notSetUp: true });
    await serverAnswers();
  }
  const idToken = given || (await idTokenFor(provider, undefined, { purpose: 'signin' }));
  return trySignIn({ provider, idToken, email: idTokenEmail(idToken).email, name: idTokenEmail(idToken).name });
}
/**
 * Taking the account on this phone online (or signing in online again): a Google or Microsoft sign-in with the same
 * email. A different email never links: nothing is sent and nothing here changes. Nothing on the phone is deleted.
 */
export async function link({ provider }: { provider: Provider }, given?: string): Promise<SignedIn> {
  const label = PROVIDERS[provider]?.label;
  if (!label) throw fail('Pick Google or Microsoft.', 400);
  const rec = await accounts().active();
  if (!rec) throw fail('Sign in on this phone first.', 401);
  needAddress();
  await ensureUrl();
  pending = null;
  if (!given) {
    if (!clientId(provider)) await loadSignInClients();
    if (!clientId(provider)) throw fail(NOT_SET_UP, 503, { notSetUp: true });
    await serverAnswers();
  }
  const idToken = given || (await idTokenFor(provider, rec.email, { purpose: 'link' }));
  const who = idTokenEmail(idToken);
  const d = linkDecision(rec, who.email);
  if (!d.link) throw fail(linkRefusal(d, label), 409, { mismatch: true, ...d });
  return trySignIn({ provider, idToken, email: who.email, name: who.name });
}
/** The waiting sign-in, finished: with the terms agreed (a new account), or the owner's two-step code. */
export async function continueSignIn(o: { code?: string; termsVersion?: number; termsSections?: string[]; age13?: boolean }): Promise<SignedIn> {
  const p = pending;
  if (!p || Date.now() - p.at > PENDING_MS) {
    pending = null;
    throw fail('That sign-in timed out. Sign in with Google again.', 408, { expired: true });
  }
  if (o.code) {
    const code = o.code.replace(/\s+/g, '');
    try {
      return await trySignIn(p, { code });
    } catch (e: any) {
      // (A Kea Hub 0.5 uses the Google sign-in up before it asks for the code: one more sign-in, the code with it.)
      if (!(e?.status === 401 && /already used/i.test(String(e?.message)))) throw e;
      return trySignIn({ ...p, idToken: await idTokenFor(p.provider, p.email || undefined, { purpose: 'signin' }) }, { code });
    }
  }
  if (o.age13 !== true) throw fail('Kea accounts are for people 13 and older.', 400, { field: 'age13' });
  return trySignIn(p, { termsVersion: o.termsVersion, termsSections: o.termsSections || [], age13: true });
}
export function cancelSignIn(): Promise<AccountStatus> {
  pending = null;
  return local();
}
/** The current terms (for making the online account): the version and every section id. */
export async function currentTerms(): Promise<{ version: number; sections: { id: string; title: string; body: string }[] }> {
  needAddress();
  await ensureUrl();
  const r = await hubCall<{ terms: { version: number; sections: { id: string; title: string; body: string }[] } }>('GET', '/v1/terms', undefined, { auth: false, limit: 'auth' });
  return r.terms;
}
// ---------- the ID token: Custom Tabs + PKCE, back through com.kea.scholar:/oauth ----------
type Waiting = { state: string; provider: Provider; verifier: string; resolve(t: string): void; reject(e: any): void; timer: ReturnType<typeof setTimeout> };
let waiting: Waiting | null = null;
let listening = false;

function listen() {
  if (listening) return;
  listening = true;
  Kea.addListener('oauth', ({ url }) => void onRedirect(url)).catch(() => (listening = false));
}
async function onRedirect(url: string) {
  const w = waiting;
  if (!w) return;
  const back = parseRedirect(url, w.state, PROVIDERS[w.provider].label);
  if ('error' in back) {
    // (Another attempt's answer: keep waiting for this one.)
    if (/older attempt/.test(back.error)) return;
    return done(w, fail(back.error, 400, { cancelled: !!back.cancelled }));
  }
  try {
    done(w, null, await exchange(w.provider, back.code, w.verifier));
  } catch (e) {
    done(w, e);
  }
}
function done(w: Waiting, err: any, token?: string) {
  clearTimeout(w.timer);
  if (waiting === w) waiting = null;
  try {
    localStorage.removeItem(PENDING);
  } catch {}
  if (err) w.reject(err);
  else w.resolve(token!);
}
async function exchange(provider: Provider, code: string, verifier: string): Promise<string> {
  const label = PROVIDERS[provider].label;
  const t = tokenRequest(provider, { clientId: clientId(provider), code, verifier });
  let r;
  try {
    r = await Kea.oauthToken({ provider, body: t.body });
  } catch {
    throw fail(`Can’t reach ${label} right now.`, 0, { unreachable: true });
  }
  let j: any = {};
  try {
    j = JSON.parse(r.body || '{}');
  } catch {}
  if (r.status < 200 || r.status >= 300 || !j.id_token) throw fail(j.error_description || `${label} sign-in failed.`, 400);
  return j.id_token;
}
export const NOT_SET_UP = 'Phone sign-in isn’t set up on your Kea account server yet, so there’s nothing to sign in with. Whoever runs it needs to add the phone’s Google sign-in. Everything on this phone still works meanwhile.';
async function idTokenFor(provider: Provider, loginHint: string | undefined, { purpose }: { purpose: 'signin' | 'link' }): Promise<string> {
  const label = PROVIDERS[provider]?.label || provider;
  if (!clientId(provider)) await loadSignInClients();
  if (!clientId(provider)) throw fail(NOT_SET_UP, 503, { notSetUp: true });
  if (waiting) done(waiting, fail('Replaced by a newer sign-in.', 409));
  listen();
  const verifier = b64url(randomBytes(48));
  const state = b64url(randomBytes(16));
  const url = authorizeUrl(provider, { clientId: clientId(provider), challenge: await pkceChallenge(verifier), state, loginHint });
  // (Kept for a few minutes in case Android closes Kea while the sign-in page is open: see resumeOauth.)
  try {
    localStorage.setItem(PENDING, JSON.stringify({ provider, verifier, state, purpose, at: Date.now() }));
  } catch {}
  return new Promise<string>((resolve, reject) => {
    const w: Waiting = { state, provider, verifier, resolve, reject, timer: setTimeout(() => done(w, fail(`${label} sign-in timed out.`, 408)), 5 * 60e3) };
    waiting = w;
    Kea.oauthOpen({ url }).catch((e) => done(w, fail(`Couldn’t open ${label}’s sign-in page: ${String(e?.message || e)}`, 400)));
  });
}
/**
 * Android closed Kea while Google's or Microsoft's page was open, and the sign-in came back to a fresh start: it is
 * finished here (signing in, or linking the account on this phone). null when there was nothing to finish.
 */
export async function resumeOauth(): Promise<SignedIn | null> {
  const r = await Kea.takeOauth().catch(() => ({}) as { url?: string });
  if (!r.url) return null;
  let p: any = null;
  try {
    p = JSON.parse(localStorage.getItem(PENDING) || 'null');
    localStorage.removeItem(PENDING);
  } catch {}
  if (!p || Date.now() - Number(p.at) > 10 * 60e3 || !PROVIDERS[p.provider as Provider]) return null;
  const back = parseRedirect(r.url, p.state, PROVIDERS[p.provider as Provider].label);
  if ('error' in back) throw fail(back.error, 400);
  await ensureUrl();
  const idToken = await exchange(p.provider, back.code, p.verifier);
  return p.purpose === 'link' ? link({ provider: p.provider }, idToken) : oauthSignIn({ provider: p.provider }, idToken);
}

// ---------- Sign in with your computer (feature devicePairing; the server's server/pairing.mjs) ----------
// No Google or Microsoft on the phone: the phone shows a short code (and a QR of it), Kea on a computer signed in to the
// account approves it (Settings → Account → Sign in a phone), and the server hands this phone its own session. The
// answer has a sign-in's shape ({ token, me, account, terms }), so the native side keeps the token exactly where it
// keeps any sign-in's (keepToken: Android's encrypted storage, Hub.java); this code never sees it.
export interface Pairing {
  id: string;
  /** ABCD-EFGH, as shown. */
  code: string;
  /** Only this phone has it: polling needs it, so the code alone gets nobody a session. */
  secret: string;
  /** kea://pair?c=… (the QR). */
  link: string;
  /** When it runs out, by this phone's clock. */
  expiresAt: number;
  /** How long each poll may wait on the server (seconds). */
  wait: number;
}
/** A new code. The account signed in here before (signed out online) is the only one that may approve it. */
export async function pairStart(): Promise<Pairing> {
  needAddress();
  await ensureUrl();
  pending = null;
  try {
    await serverInfo({ fresh: true });
  } catch (e: any) {
    if (e?.status === 0) throw fail(SIGN_IN_WAITS, 0, { unreachable: true });
    throw e;
  }
  if (!pairingOn(health?.raw)) throw fail('Your Kea account server can’t sign phones in from a computer yet. Update it, or sign in with Google.', 501, { unsupported: true });
  const info: any = await Kea.appInfo().catch(() => ({}));
  const me = await accounts().active();
  const body = { ...phoneDescription(info, typeof navigator === 'object' ? navigator.userAgent : ''), ...(me?.email ? { email: me.email } : {}) };
  const r = await hubCall<any>('POST', '/v1/pair/start', body, { auth: false, limit: 'auth' });
  return { id: r.id, code: r.code, secret: r.secret, link: r.link, expiresAt: Date.now() + Number(r.expiresIn || 600) * 1000, wait: Math.min(25, Math.max(0, Number(r.wait) || 0)) };
}
/**
 * Waits for the computer's answer (long polls; offline for a while just keeps trying). Signed in when it's approved;
 * a HubError otherwise: 410 { expired } (ran out: get a new code), 403 { denied } (turned down on the computer),
 * 499 { cancelled } (`stop()` said so).
 */
export async function pairWait(p: Pairing, { stop = () => false, retryMs = 3000 }: { stop?: () => boolean; retryMs?: number } = {}): Promise<SignedIn> {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  for (;;) {
    if (stop()) throw fail('Cancelled.', 499, { cancelled: true });
    if (Date.now() > p.expiresAt + 5000) throw fail('That code ran out. Get a new one.', 410, { expired: true });
    let r: any;
    try {
      r = await hubCall('POST', `/v1/pair/${encodeURIComponent(p.id)}/poll`, { secret: p.secret, wait: p.wait }, { auth: false, keepToken: true, readMs: (p.wait + 15) * 1000 });
    } catch (e: any) {
      if (e?.status === 0) {
        await sleep(retryMs);
        continue;
      }
      throw e;
    }
    if (stop() && r?.status !== 'approved') throw fail('Cancelled.', 499, { cancelled: true });
    // (The token is already kept natively; signedIn makes or links the account here, and a different account than the
    // one signed in here before never sees that one's classes.)
    if (r?.status === 'approved') return signedIn(r, { provider: null });
    if (!p.wait) await sleep(retryMs);
  }
}
/**
 * Kea 0.138 (feature pairOffer): the code the computer shows, scanned or typed here. The computer then shows this
 * phone's name and the person approves it there; pairWait waits for that as before. 404 { wrongCode } for a code no
 * computer is showing; 409 when another phone scanned it first.
 */
export async function pairClaim(input: string): Promise<Pairing> {
  needAddress();
  await ensureUrl();
  pending = null;
  const code = normOfferCode(input);
  if (!code) throw fail('That isn’t a Kea sign-in code. It’s 8 letters and numbers, like ABCD-EFGH.', 400, { wrongCode: true });
  try {
    await serverInfo({ fresh: true });
  } catch (e: any) {
    if (e?.status === 0) throw fail(SIGN_IN_WAITS, 0, { unreachable: true });
    throw e;
  }
  if (!pairOfferOn(health?.raw)) throw fail('Your Kea account server can’t do this yet. Sign in with Google instead.', 501, { unsupported: true });
  const info: any = await Kea.appInfo().catch(() => ({}));
  const body = { code, ...phoneDescription(info, typeof navigator === 'object' ? navigator.userAgent : '') };
  const r = await hubCall<any>('POST', '/v1/pair/claim', body, { auth: false, limit: 'auth' });
  const expiresAt = Number(r.expiresAt) > Date.now() ? Number(r.expiresAt) : Date.now() + 10 * 60_000;
  return { id: r.id, code: showPairCode(code), secret: r.secret, link: offerLink(code), expiresAt, wait: Math.min(25, Math.max(0, Number(r.wait) || 0)) };
}
/** The phone gave up on this code (Cancel, or a new code): the server forgets it. */
export async function pairCancel(p: Pairing): Promise<void> {
  await hubCall('POST', `/v1/pair/${encodeURIComponent(p.id)}/cancel`, { secret: p.secret }, { auth: false, limit: 'status' }).catch(() => {});
}

// ---------- name and phone (PATCH /v1/me), saved later when the server can't be reached ----------
// localStorage: kea.profileSeen { [email]: Profile } (what Kea last saw), kea.profileQueue { [email]: { patch, at } }
// (a change waiting for the server), kea.profileAsked { ask: email | null, done: [email] } (the card after the first
// sign-in on this phone, once).
const SEEN = 'kea.profileSeen';
const QUEUE = 'kea.profileQueue';
const ASKED = 'kea.profileAsked';
const readJson = <T,>(k: string, empty: T): T => {
  try {
    const j = JSON.parse(localStorage.getItem(k) || 'null');
    return j && typeof j === 'object' ? (j as T) : empty;
  } catch {
    return empty;
  }
};
const writeJson = (k: string, v: unknown) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {}
};
async function seenProfile(email: string, me: any) {
  if (!me?.account) return;
  const all = readJson<Record<string, Profile>>(SEEN, {});
  all[norm(email)] = profileOf(me);
  writeJson(SEEN, all);
}
function setQueued(email: string, patch: ProfilePatch | null) {
  const all = readJson<Record<string, { patch: ProfilePatch; at: number }>>(QUEUE, {});
  if (patch) all[norm(email)] = { patch, at: Date.now() };
  else delete all[norm(email)];
  writeJson(QUEUE, all);
}
const queuedFor = (email: string) => readJson<Record<string, { patch: ProfilePatch }>>(QUEUE, {})[norm(email)]?.patch || null;
const merged = (base: Profile, q: ProfilePatch | null): Profile => (q ? { name: q.name ?? base.name, phone: 'phone' in q ? (q.phone ?? null) : base.phone, phoneShare: { ...base.phoneShare, ...(q.phoneShare || {}) } } : base);
/** A change that waited, sent now the server answers (refused: dropped, and said). The account after it. */
let profileNote: string | null = null;
async function flushProfile(email: string, me: any) {
  const q = queuedFor(email);
  if (!q) return me;
  try {
    const r = await hubCall<any>('PATCH', '/v1/me', q, { limit: 'status' });
    setQueued(email, null);
    return r?.account ? r : { ...me, ...q, phoneShare: { ...profileOf(me).phoneShare, ...(q.phoneShare || {}) } };
  } catch (e: any) {
    if (e?.status === 0 || e?.status === 401) return me;
    setQueued(email, null);
    profileNote = `Your earlier change to your name or phone wasn’t saved: ${errMsg(e)}`;
    return me;
  }
}
const errMsg = (e: any) => String(e?.message || e);
export type ProfileHere = Profile & { queued: boolean; note: string | null };
/** The name, phone and who sees it: from the server when it answers, else what the phone last saw; a waiting change on top. */
export async function profile(): Promise<ProfileHere | null> {
  const a = await accounts().active();
  if (!a || !(await Kea.hubState().catch(() => null))?.signedIn) return null;
  try {
    const me = await flushProfile(a.email, await hubCall<any>('GET', '/v1/me', undefined, { limit: 'status' }));
    await seenProfile(a.email, me);
  } catch {}
  const base = readJson<Record<string, Profile>>(SEEN, {})[norm(a.email)] || { name: a.name || '', phone: null, phoneShare: profileOf(null).phoneShare };
  const q = queuedFor(a.email);
  return { ...merged(base, q), queued: !!q, note: profileNote };
}
/**
 * Saves the name, phone and who sees it (PATCH /v1/me; a 400 says what's wrong). The server not answering is no
 * error: the change waits on the phone ({ queued }) and goes at the next check that reaches it.
 */
export async function saveProfile(patch: ProfilePatch): Promise<{ profile: ProfileHere; queued: boolean }> {
  const a = await accounts().active();
  if (!a || !(await Kea.hubState().catch(() => null))?.signedIn) throw fail('Sign in with Google to save your name and phone.', 401, { needsOnline: true });
  let queued = false;
  try {
    const me = await hubCall<any>('PATCH', '/v1/me', patch, { limit: 'status' });
    setQueued(a.email, null);
    profileNote = null;
    if (me?.account) await seenProfile(a.email, me);
    else {
      const all = readJson<Record<string, Profile>>(SEEN, {});
      all[norm(a.email)] = merged(all[norm(a.email)] || { name: a.name || '', phone: null, phoneShare: profileOf(null).phoneShare }, patch);
      writeJson(SEEN, all);
    }
  } catch (e: any) {
    if (e?.status !== 0) throw e;
    const was = queuedFor(a.email);
    setQueued(a.email, { ...(was || {}), ...patch, ...(was?.phoneShare || patch.phoneShare ? { phoneShare: { ...(was?.phoneShare || {}), ...(patch.phoneShare || {}) } } : {}) });
    queued = true;
  }
  if (patch.name) await accounts().setName(a.id, patch.name);
  accountChanged();
  return { profile: (await profile())!, queued };
}
function askProfileFor(email: string) {
  const s = readJson<{ ask: string | null; done: string[] }>(ASKED, { ask: null, done: [] });
  const e = norm(email);
  if ((s.done || []).includes(e) || s.ask === e) return;
  writeJson(ASKED, { ask: e, done: s.done || [] });
}
/** The "your name and phone" card is due for this account (once, after the first sign-in on this phone). */
export function profileDue(email: string | null | undefined): boolean {
  return !!email && readJson<{ ask: string | null }>(ASKED, { ask: null }).ask === norm(email);
}
/** The card was saved or skipped: it isn't shown again. */
export function profileAsked() {
  const s = readJson<{ ask: string | null; done: string[] }>(ASKED, { ask: null, done: [] });
  if (s.ask) writeJson(ASKED, { ask: null, done: [...new Set([...(s.done || []), s.ask])].slice(-50) });
}

/** Plain words for a failed account action (offline is calm, never an error screen). */
export const accountProblem = (e: any) => String(e?.message || e);
