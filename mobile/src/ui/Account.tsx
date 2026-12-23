// Signing in to the Kea account (Google or Microsoft; the first sign-in makes the account after one "Agree and
// continue"), the owner's two-step code, and the account's part of Settings: who's signed in, new terms to agree to,
// signing out. The logic is account.ts and hub.ts, unchanged by the rebuild.
import { useEffect, useState } from 'react';
import { Loader2, LogIn, LogOut } from 'lucide-react';
import { HubError, acceptTerms, accountChanged, hubMe, termsGate, termsUrl, type HubPlus, type TermsGate } from '../hub';
import { flushMine } from '../data/mine';
import { NOT_SET_UP, cancelSignIn, loadSignInClients, continueSignIn, currentTerms, oauthSignIn, openHere, signOut, status as accountStatus, type AccountStatus, type SignedIn } from '../account';
import { PROVIDERS, SIGN_IN_WAITS, signInWaits, type Provider } from '../accountCore';
import { oneStepAgreement } from '../../../src/core/account/profile';
import { Kea } from '../kea';
import { PairButton, PairPanel, usePairLink } from './Pair';

const errText = (e: any) => String(e?.message || e);
const providerList = (s: AccountStatus): Provider[] => (['google', 'microsoft'] as Provider[]).filter((p) => s.providers[p] && !(p === 'microsoft' && s.microsoftOnServer === false));

function useOnline(onDone: (s: AccountStatus) => void) {
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<'terms' | 'code' | null>(null);
  const [msg, setMsg] = useState('');
  const run = async (fn: () => Promise<SignedIn | AccountStatus>) => {
    setBusy(true);
    setMsg('');
    try {
      const r = await fn();
      setStep(null);
      onDone(r);
    } catch (e: any) {
      if (e instanceof HubError && e.data?.needsAccount) setStep('terms');
      else if (e instanceof HubError && e.data?.totpRequired) {
        if (step === 'code') setMsg(e.message);
        setStep('code');
      } else {
        setStep(null);
        setMsg(errText(e));
      }
    }
    setBusy(false);
  };
  return { busy, step, msg, run, cancel: () => (setStep(null), run(() => cancelSignIn())) };
}

/** Sign in with Google or Microsoft, and what that may still need (the terms for a new account, the owner's code). */
export function SignIn({ s, onDone }: { s: AccountStatus; onDone(s: AccountStatus): void }) {
  const o = useOnline(onDone);
  const [terms, setTerms] = useState<{ version: number; sections: { id: string; title: string }[] } | null>(null);
  const [code, setCode] = useState('');
  const step = o.step || (s.pending ? 'terms' : null);
  useEffect(() => {
    if (step === 'terms' && !terms) currentTerms().then(setTerms, () => {});
  }, [step]);
  const [checking, setChecking] = useState(false);
  // (Kea 0.136: "Sign in with your computer", when the account server can do it: no Google client needed on the phone.)
  // (Kea 0.138: Sign in with Google first; "Use my computer instead" scans the code the computer shows. A kea://pair
  // link that opened Kea goes straight to it.)
  const [link, dropLink] = usePairLink();
  const [pairing, setPairing] = useState(!!link);
  useEffect(() => {
    if (link) setPairing(true);
  }, [link]);
  const list = providerList(s);
  const waits = signInWaits(s);
  const canPair = s.pairOffer || s.pairing;

  if (step === 'terms')
    return (
      <div>
        <p style={{ marginBottom: 6 }}>
          <b>One last step</b>
          {s.pending?.email && <span className="muted small" style={{ display: 'block' }}>{s.pending.email}</span>}
        </p>
        <p className="small" style={{ marginBottom: 12 }}>
          By continuing you agree to the{' '}
          <a href={termsUrl(s.url)} onClick={(e) => (e.preventDefault(), Kea.open({ url: termsUrl(s.url) }))}>
            Kea terms
          </a>{' '}
          and confirm you’re 13 or older.
        </p>
        <button className="btn primary block" disabled={o.busy || !terms} onClick={() => o.run(() => continueSignIn(oneStepAgreement(terms!)))}>
          {o.busy && <Loader2 size={16} className="spin" />} {terms ? 'Agree and continue' : 'Getting the terms…'}
        </button>
        <button className="btn ghost block" disabled={o.busy} onClick={o.cancel}>
          Cancel
        </button>
        {o.msg && <p className="note warn">{o.msg}</p>}
      </div>
    );
  if (step === 'code')
    return (
      <div>
        <label className="field">
          <span>Two-step code</span>
          <input className="input" value={code} onChange={(e) => setCode(e.target.value)} inputMode="text" autoComplete="one-time-code" maxLength={12} />
        </label>
        <button className="btn primary block" disabled={o.busy || code.replace(/\s/g, '').length < 6} onClick={() => o.run(() => continueSignIn({ code }))}>
          {o.busy ? <Loader2 size={16} className="spin" /> : <LogIn size={16} />} Sign in
        </button>
        <button className="btn ghost block" disabled={o.busy} onClick={o.cancel}>
          Cancel
        </button>
        {o.msg && <p className="note warn">{o.msg}</p>}
      </div>
    );
  if (pairing)
    return (
      <PairPanel
        offer={s.pairOffer || !!link}
        link={link}
        onDone={(r) => {
          dropLink();
          setPairing(false);
          onDone(r);
        }}
        onCancel={() => (dropLink(), setPairing(false))}
      />
    );
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {!list.length && canPair && <PairButton primary disabled={o.busy || waits} onClick={() => setPairing(true)} />}
      {!list.length && !canPair && (
        <>
          <p className="muted small">{NOT_SET_UP}</p>
          {/* (Kea 0.128: the server may have been set up since this screen opened: asked again here, no restart.) */}
          <button className="btn ghost block" disabled={checking} onClick={() => (setChecking(true), loadSignInClients().then(() => accountStatus()).then(onDone, () => {}).finally(() => setChecking(false)))}>
            {checking ? <Loader2 size={16} className="spin" /> : null} Check again
          </button>
        </>
      )}
      {list.map((p) => (
        <button key={p} className="btn primary block" disabled={o.busy || waits} onClick={() => o.run(() => oauthSignIn({ provider: p }))}>
          {o.busy ? <Loader2 size={16} className="spin" /> : <LogIn size={16} />} Sign in with {PROVIDERS[p].label}
        </button>
      ))}
      {!!list.length && canPair && <PairButton primary={false} disabled={o.busy || waits} onClick={() => setPairing(true)} />}
      {waits && <p className="muted small">{SIGN_IN_WAITS}</p>}
      {s.known.length > 0 && s.state === 'none' && (
        <>
          <p className="muted small" style={{ marginTop: 6 }}>
            Or open one used on this phone before:
          </p>
          <div className="chips">
            {s.known.slice(0, 4).map((k) => (
              <button key={k.email} disabled={o.busy} onClick={() => o.run(() => openHere({ email: k.email }))}>
                {k.email}
              </button>
            ))}
          </div>
        </>
      )}
      {o.msg && <p className="note warn">{o.msg}</p>}
    </div>
  );
}

/**
 * Kea Plus on the phone: read only (it's bought and managed on the computer, never sold in the phone app). Shown only
 * when the Kea account server sells it.
 */
export function PlusLine({ plus }: { plus: HubPlus | null }) {
  if (!plus) return null;
  const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
  const on = plus.active ? (plus.status === 'owner' ? 'Kea Plus: included (owner).' : plus.status === 'canceled' && plus.endsAt ? `Kea Plus is on until ${day(plus.endsAt)}.` : plus.renews ? `Kea Plus is on. It renews on ${day(plus.renews)}.` : 'Kea Plus is on.') : 'Kea Plus isn’t on for this account.';
  return (
    <p className="muted small" style={{ marginBottom: 12 }} data-testid="phone-plus">
      {on} Manage Kea Plus on your computer: Settings → Accounts & cloud → Kea Plus.
    </p>
  );
}

/** Settings → Kea account. */
export function AccountPart({ s, onChange }: { s: AccountStatus; onChange(s: AccountStatus): void }) {
  const [gate, setGate] = useState<TermsGate | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [plus, setPlus] = useState<HubPlus | null>(null);
  useEffect(() => {
    if (s.state !== 'online') return;
    hubMe()
      .then((m) => setPlus(m.plus))
      .catch(() => {});
  }, [s.state]);
  // (New terms waiting: the sync stops with 428 until they're agreed to here.)
  useEffect(() => {
    if (s.state !== 'online') return;
    termsGate()
      .then((g) => setGate(g.sections.length ? g : null))
      .catch(() => {});
  }, [s.state]);
  const agree = async () => {
    if (!gate) return;
    setBusy(true);
    try {
      await acceptTerms(gate);
      setGate(null);
      onChange(await accountStatus());
      // (Syncing stopped on the terms: it starts again now.)
      accountChanged();
    } catch (e) {
      setMsg(errText(e));
    }
    setBusy(false);
  };
  const out = async () => {
    setBusy(true);
    await flushMine();
    onChange(await signOut());
    setBusy(false);
  };
  if (s.state === 'none') return <SignIn s={s} onDone={onChange} />;
  return (
    <div>
      <p style={{ marginBottom: 2 }}>
        <b>{s.account?.name || s.account?.email}</b>
      </p>
      <p className="muted small" style={{ marginBottom: 12 }}>
        {s.account?.email}
        {s.state !== 'online' && ' · signed out online'}
      </p>
      {s.state === 'online' && <PlusLine plus={plus} />}
      {s.state !== 'online' && (
        <>
          <p className="note warn">Sign in again so your classes keep syncing. Everything on this phone stays.</p>
          <SignIn s={s} onDone={onChange} />
        </>
      )}
      {gate && (
        <div className="note warn">
          <p style={{ marginBottom: 6 }}>
            <b>The Kea terms have changed.</b> {gate.summary}
          </p>
          <p className="small" style={{ marginBottom: 8 }}>
            {gate.sections.map((x) => x.title).join(', ')} ·{' '}
            <a href={termsUrl(s.url, gate.version)} onClick={(e) => (e.preventDefault(), Kea.open({ url: termsUrl(s.url) }))}>
              read them
            </a>
          </p>
          <button className="btn primary" disabled={busy} onClick={agree}>
            Agree and continue
          </button>
        </div>
      )}
      <button className="btn ghost danger" disabled={busy} onClick={out} style={{ marginTop: 8 }}>
        <LogOut size={16} /> Sign out
      </button>
      {msg && <p className="note warn">{msg}</p>}
    </div>
  );
}
