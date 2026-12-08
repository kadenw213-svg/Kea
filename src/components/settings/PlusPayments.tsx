// Settings → Accounts & cloud → Kea Plus → Payments setup: the owner's account only, on a Kea account server that offers
// it (feature "plusRemote"). Shows how Kea Plus payments stand in Stripe and lets the owner save the Stripe secret key,
// switch checkout, make the webhook again, or forget the keys from any PC (electron/plus.cjs → /v1/owner/plus*).
// The key lives only in this form's state until it's sent, then it's cleared; Kea never keeps it (a change waiting for
// "Sign in with Google again" holds it until it's sent or cancelled). On a Kea account server with "plusReauth" (KeaC
// 0.33) there are no codes: a change made more than 15 minutes after the last Google sign-in asks to sign in with
// Google again (one click, in the browser), then goes through. An older server needs a two-step code with every change
// (the code box shows then), and a code works once, so the code field is cleared after each change.
import { useCallback, useEffect, useState } from 'react';
import { CreditCard, Loader2, RefreshCw } from 'lucide-react';
import { api, type HubResult, type PlusOwnerResult, type PlusOwnerView } from '../../lib/api';
import { openSettings } from '../../lib/settings';
import { toast } from '../../store';

const GB = 1024 ** 3;
const when = (ms: number | null) => (ms ? new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '');
const STATUS: Record<string, string> = { active: 'On Plus', trialing: 'Trial', past_due: 'Payment failed', canceled: 'Ended', none: 'Not on Plus' };

type Busy = '' | 'load' | 'key' | 'checkout' | 'webhook' | 'forget' | 'price' | 'size' | 'reauth';
type Blocked = '' | 'twoStep' | 'mfa' | 'reauth';
type Send = (code: string) => Promise<HubResult<PlusOwnerResult>> | undefined;
/** A change the server held back until the owner signs in with Google again. */
type Waiting = { what: Busy; send: Send; done: string };
const REAUTH_ASK = 'Sign in with Google again to change payment settings. Google opens in your browser; after that, changes work for 15 minutes.';

/** One fact in the status grid. */
function Fact({ label, value, tone }: { label: string; value: string; tone?: 'ok' | 'warn' }) {
  return (
    <div className="plus-pay-fact">
      <span className="plus-pay-label">{label}</span>
      <span className={`plus-pay-value${tone ? ` ${tone}` : ''}`}>{value}</span>
    </div>
  );
}

export function PlusPayments() {
  const b = api.plus;
  const [res, setRes] = useState<PlusOwnerResult | null>(null);
  const [blocked, setBlocked] = useState<Blocked>('');
  const [busy, setBusy] = useState<Busy>('load');
  const [error, setError] = useState('');
  const [key, setKey] = useState('');
  const [code, setCode] = useState('');
  const [confirmForget, setConfirmForget] = useState(false);
  const [showMembers, setShowMembers] = useState(false);
  const [adv, setAdv] = useState(false);
  const [price, setPrice] = useState('');
  const [size, setSize] = useState('');
  const [waiting, setWaiting] = useState<Waiting | null>(null);

  const load = useCallback(async () => {
    if (!b?.owner) return;
    setBusy('load');
    try {
      const r = await b.owner();
      if (r.ok) {
        setRes(r.value);
        setBlocked('');
        setError('');
      } else if (r.data?.reauthRequired) setBlocked('reauth');
      else if (r.data?.ownerTotpRequired) setBlocked('twoStep');
      else if (r.data?.mfaRequired) setBlocked('mfa');
      else if (r.status === 404) setRes({ supported: false });
      else setError(r.error);
    } catch {}
    setBusy('');
  }, [b]);
  useEffect(() => {
    void load();
  }, [load]);

  /** "Sign in with Google": Google in the browser, then the server counts this sign-in as fresh for 15 minutes. */
  async function signInAgain() {
    if (!b?.ownerReauth) return false;
    setBusy('reauth');
    setError('');
    let ok = false;
    try {
      const r = await b.ownerReauth();
      if (r.ok) ok = true;
      else setError(r.error || 'Google sign-in didn’t finish. Try again.');
    } catch (e: any) {
      setError(String(e?.message || e));
    }
    setBusy('');
    return ok;
  }

  // (An older Kea main, a server without the feature, or not the owner: nothing shows.)
  if (!b?.owner || !res || !res.supported) {
    if (blocked)
      return (
        <div className="acct-card plus-pay" data-testid="plus-payments">
          <h3 className="hub-title plus-title">
            <CreditCard size={17} /> Payments setup
          </h3>
          <p className="hub-warn">{blocked === 'reauth' ? 'Sign in with Google again to see the payment settings.' : blocked === 'twoStep' ? 'Turn on two-step sign-in first. Payment settings need its code.' : 'Sign in again with your two-step code to see the payment settings.'}</p>
          <div className="acct-actions">
            {blocked === 'reauth' && b?.ownerReauth ? (
              <button className="btn primary sm" disabled={!!busy && busy !== 'load'} onClick={async () => (await signInAgain()) && void load()} data-testid="plus-pay-reauth-load">
                {busy === 'reauth' ? 'Waiting for Google…' : 'Sign in with Google'}
              </button>
            ) : (
              <button className="btn sm" onClick={() => openSettings('account')}>
                Go to Kea account
              </button>
            )}
          </div>
          {error && <p className="hub-warn">{error}</p>}
        </div>
      );
    return null;
  }
  const v: PlusOwnerView = res.view;
  // The server asks for a recent Google sign-in instead of codes (plusReauth).
  const reauth = !!res.reauth;

  /**
   * Sends one change (with the code an older server needs); the code (and the key) are cleared whatever the answer. A
   * server asking for a recent Google sign-in keeps the change waiting for "Sign in with Google".
   */
  async function change(what: Busy, send: Send, done: string, noCode = false) {
    const c = reauth ? '' : code.trim();
    if (!c && !noCode && !reauth) {
      setError('Enter the two-step code first: the newest 6-digit code from your authenticator app, or a backup code.');
      return false;
    }
    setBusy(what);
    setError('');
    setWaiting(null);
    let ok = false;
    try {
      const r = await send(c);
      if (r?.ok && r.value) {
        // (Keep knowing the server asks for a Google sign-in, not codes, even if an answer leaves it out.)
        setRes(r.value.supported && res?.supported ? { ...r.value, reauth: r.value.reauth ?? res.reauth } : r.value);
        toast(done, 'success');
        ok = true;
      } else if (r && !r.ok && r.data?.reauthRequired && b?.ownerReauth) setWaiting({ what, send, done });
      else if (r && !r.ok) setError(r.error || 'That didn’t work. Try again.');
    } catch (e: any) {
      setError(String(e?.message || e));
    }
    setCode('');
    setBusy('');
    return ok;
  }
  /** Signs in with Google again, then sends the change that was waiting. */
  async function signInAndRetry() {
    const w = waiting;
    if (!w || !(await signInAgain())) return;
    setWaiting(null);
    await change(w.what, w.send, w.done, true);
  }
  const saveKey = async () => {
    const k = key;
    setKey('');
    await change('key', (c) => b.ownerKey?.(reauth ? { key: k } : { key: k, code: c, first: !v.keySet }), 'The Stripe key works and is saved on your Kea account server.', reauth || !v.keySet);
  };
  const webhookState = !v.keySet ? 'Not set up' : v.webhook.problem ? 'Needs you' : v.webhook.secretSet ? 'Ready' : 'Not set up';
  const portalState = !v.portal.known ? 'Not reported' : v.portal.ready ? (v.portal.isDefault ? 'Ready (your Stripe default)' : 'Ready') : 'Not set up yet';
  const members = v.members.filter((m) => !m.deleted || m.active);

  return (
    <div className="acct-card plus-pay" data-testid="plus-payments">
      <div className="acct-row">
        <h3 className="hub-title plus-title acct-row-main">
          <CreditCard size={17} /> Payments setup
        </h3>
        <button className="btn sm" disabled={!!busy} onClick={() => void load()} title="Check again">
          {busy === 'load' ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />}
        </button>
      </div>
      <p className="muted acct-note">You’re the owner, so you choose how people pay for Kea Plus. Payments go to your own Stripe account.</p>

      <div className="plus-pay-grid" data-testid="plus-pay-facts">
        <Fact label="Stripe" value={v.mode === 'live' ? 'Live: real payments' : v.mode === 'test' ? 'Test: no real money' : 'Not set up'} tone={v.mode === 'live' ? 'ok' : v.mode === 'test' ? 'warn' : undefined} />
        <Fact label="Secret key" value={v.keySet ? 'Saved' : 'Not saved'} tone={v.keySet ? 'ok' : undefined} />
        <Fact label="Webhook" value={webhookState} tone={webhookState === 'Ready' ? 'ok' : webhookState === 'Needs you' ? 'warn' : undefined} />
        <Fact label="Manage page" value={portalState} tone={v.portal.ready ? 'ok' : undefined} />
        <Fact label="Checkout" value={v.available ? 'On' : v.keySet && v.checkout ? 'On, waiting for setup' : 'Off'} tone={v.available ? 'ok' : undefined} />
        <Fact label="Plus members" value={`${v.counts.active} now · ${v.counts.all} ever`} />
      </div>
      {v.stripeAccount && (
        <p className="muted acct-note">
          Stripe account: {v.stripeAccount}
          {v.checkedAt ? ` · key checked ${when(v.checkedAt)}` : ''}
        </p>
      )}
      {v.webhook.problem && <p className="hub-warn">{v.webhook.problem}</p>}
      {v.portal.problem && <p className="hub-warn">{v.portal.problem}</p>}

      <div className="plus-pay-section">
        <label className="plus-pay-field">
          <span className="plus-pay-label">{v.keySet ? 'Add or replace the Stripe secret key' : 'Add the Stripe secret key'}</span>
          <input
            className="input"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={key}
            placeholder={v.keySet ? 'Saved. Paste a new key to replace it' : 'sk_live_… or sk_test_…'}
            onChange={(e) => setKey(e.target.value)}
            data-testid="plus-pay-key"
          />
        </label>
        <p className="muted acct-note">Your secret key goes straight to your Kea account server, encrypted there. Kea doesn’t keep it. In Stripe it’s under Developers, API keys. Try a test key (sk_test_) first.</p>
      </div>

      <div className="plus-pay-section">
        {reauth ? (
          <p className="muted acct-note">Changing payment settings asks you to sign in with Google again when your last Google sign-in was more than 15 minutes ago. No codes.</p>
        ) : (
          <>
            <label className="plus-pay-field plus-pay-code">
              <span className="plus-pay-label">Two-step code</span>
              <input className="input" inputMode="numeric" autoComplete="one-time-code" value={code} placeholder="123456" maxLength={24} onChange={(e) => setCode(e.target.value)} data-testid="plus-pay-code" />
            </label>
            <p className="muted acct-note">{v.keySet ? 'Every change here needs the newest code from your authenticator app (or a backup code). Each code works once.' : 'Your first key needs no code. After it is saved, every change here needs the newest code from your authenticator app (or a backup code).'}</p>
          </>
        )}
        <div className="acct-actions plus-pay-actions">
          <button className="btn primary sm" disabled={!!busy || !key.trim() || (!reauth && v.keySet && !code.trim())} onClick={() => void saveKey()} data-testid="plus-pay-save-key">
            {busy === 'key' ? 'Checking with Stripe…' : 'Save key'}
          </button>
          {v.keySet && (
            <button className="btn sm" disabled={!!busy} onClick={() => void change('checkout', (c) => b.ownerSettings?.({ checkout: !v.checkout, code: c }), v.checkout ? 'Checkout is off: nobody new can join. Members keep Plus.' : 'Checkout is on.')}>
              {busy === 'checkout' ? 'Saving…' : v.checkout ? 'Turn checkout off' : 'Turn checkout on'}
            </button>
          )}
          {v.keySet && (
            <button className="btn sm" disabled={!!busy} onClick={() => void change('webhook', (c) => b.ownerWebhook?.({ code: c }), 'The webhook and manage page were checked.')}>
              {busy === 'webhook' ? 'Working…' : 'Make the webhook again'}
            </button>
          )}
          {v.keySet && !confirmForget && (
            <button className="btn sm danger" disabled={!!busy} onClick={() => setConfirmForget(true)}>
              Forget the Stripe keys…
            </button>
          )}
        </div>
        {confirmForget && (
          <div className="plus-pay-confirm" data-testid="plus-pay-forget">
            <p className="acct-note">Forget the Stripe keys? Checkout closes and your Kea account server stops hearing from Stripe. Members keep Plus as it is now; their subscriptions keep running in Stripe until you cancel them there.</p>
            <div className="acct-actions">
              <button
                className="btn sm danger"
                disabled={!!busy}
                onClick={async () => {
                  if (await change('forget', (c) => b.ownerForget?.({ code: c }), 'The Stripe keys are forgotten.')) setConfirmForget(false);
                }}
              >
                {busy === 'forget' ? 'Forgetting…' : 'Forget them'}
              </button>
              <button className="btn sm" onClick={() => setConfirmForget(false)}>
                Keep them
              </button>
            </div>
          </div>
        )}
        {waiting && (
          <div className="plus-pay-confirm" data-testid="plus-pay-reauth">
            <p className="acct-note">{REAUTH_ASK}</p>
            <div className="acct-actions">
              <button className="btn primary sm" disabled={!!busy} onClick={() => void signInAndRetry()}>
                {busy === 'reauth' ? 'Waiting for Google…' : 'Sign in with Google'}
              </button>
              <button className="btn sm" disabled={busy === 'reauth'} onClick={() => setWaiting(null)}>
                Cancel
              </button>
            </div>
          </div>
        )}
        {error && <p className="hub-warn">{error}</p>}
      </div>

      <div className="plus-pay-section">
        <div className="acct-row">
          <span className="acct-row-main">
            <b>Plus members</b> <span className="muted">({members.length})</span>
          </span>
          {members.length > 0 && (
            <button className="btn link sm" onClick={() => setShowMembers(!showMembers)}>
              {showMembers ? 'Hide' : 'Show'}
            </button>
          )}
        </div>
        {members.length === 0 && <p className="muted acct-note">Nobody has joined Kea Plus yet.</p>}
        {showMembers && (
          <ul className="plus-pay-members" data-testid="plus-pay-members">
            {members.map((m) => (
              <li key={m.id}>
                <span className="plus-pay-who">
                  <b>{m.name || 'No name'}</b>
                  <span className="muted">{m.email || ''}</span>
                </span>
                <span className={`plus-pay-value${m.status === 'past_due' ? ' warn' : m.active ? ' ok' : ''}`}>
                  {!m.active && m.endsAt ? `Ended ${day(m.endsAt)}` : `${STATUS[m.status] || m.status}${m.endsAt ? ` · ends ${day(m.endsAt)}` : m.renews ? ` · renews ${day(m.renews)}` : ''}`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="plus-pay-section">
        <div className="acct-row">
          <span className="acct-row-main">
            <b>Advanced</b>
          </span>
          <button className="btn link sm" onClick={() => setAdv(!adv)}>
            {adv ? 'Hide' : 'Show'}
          </button>
        </div>
        {adv && (
          <div className="plus-pay-adv" data-testid="plus-pay-advanced">
            <p className="muted acct-note">
              Price: {v.price.text}
              {v.price.id ? ` (${v.price.id}${v.price.override ? ', your own' : ''})` : ''}. Webhook address: {v.webhook.url || 'not known yet'}
              {v.webhook.lastEventAt ? ` · last event ${when(v.webhook.lastEventAt)} (${v.webhook.lastEventType})` : ''}.
            </p>
            <label className="plus-pay-field">
              <span className="plus-pay-label">Price id of your own (empty: the $5 monthly price your Kea account server found or made)</span>
              <span className="plus-pay-inline">
                <input className="input" value={price} placeholder={v.price.override || v.price.found || 'price_…'} onChange={(e) => setPrice(e.target.value)} />
                <button
                  className="btn sm"
                  disabled={!!busy}
                  onClick={async () => {
                    if (await change('price', (c) => b.ownerSettings?.({ priceId: price.trim() || null, code: c }), price.trim() ? 'Your price is saved.' : 'Back to the price that was found.')) setPrice('');
                  }}
                >
                  {busy === 'price' ? 'Saving…' : 'Save price'}
                </button>
              </span>
            </label>
            <label className="plus-pay-field">
              <span className="plus-pay-label">Kea cloud size for Plus members, in GB (now {v.quotaBytes != null ? Math.round((v.quotaBytes / GB) * 10) / 10 : 10} GB)</span>
              <span className="plus-pay-inline">
                <input className="input" inputMode="decimal" value={size} placeholder={String(v.defaultQuotaBytes ? v.defaultQuotaBytes / GB : 10)} onChange={(e) => setSize(e.target.value)} />
                <button
                  className="btn sm"
                  disabled={!!busy || !size.trim() || !Number.isFinite(Number(size)) || Number(size) < 0}
                  onClick={async () => {
                    if (await change('size', (c) => b.ownerSettings?.({ quotaGb: Number(size), code: c }), 'The Plus storage size is saved.')) setSize('');
                  }}
                >
                  {busy === 'size' ? 'Saving…' : 'Save size'}
                </button>
              </span>
            </label>
            <p className="muted acct-note">{reauth ? '' : 'Both use the two-step code above. '}The webhook signing secret pasted by hand and the public address stay in the Kea account app on the server PC.</p>
          </div>
        )}
      </div>
    </div>
  );
}
