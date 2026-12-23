// Settings → Accounts & cloud → Kea Plus: what Plus gives, what the $5 supports, and getting, waiting for, or managing
// it (electron/core/account/plus.cjs; Stripe's own pages open in the browser). Also PlusUpsell, the short card shown in Settings →
// AI & tools → AI when someone wants to connect their own AI without Plus.
import { useEffect, useState } from 'react';
import { Check, ExternalLink, Heart, Loader2, RefreshCw } from 'lucide-react';
import type { PlusState } from '../../lib/api';
import { api } from '../../lib/api';
import { openSettings } from '../../core/settings';
import { getPlusLabel, usePlus } from '../../core/account/plus';
import { cancelPlusWait, checkoutPlus, loadPlus, portalPlus } from '../../core/account/plusUi';
import { PlusPayments } from './PlusPayments';

const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
const ago = (ms: number) => {
  const m = Math.round((Date.now() - ms) / 60_000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : day(ms);
};

/** What Kea Plus gives (the page and the upsell say the same). */
function Gives() {
  return (
    <ul className="plus-gives">
      <li>
        <Check size={14} /> <span>Connect any AI of your own: an API key from any provider (Claude, OpenAI, Gemini and more), your own Claude plan, or a model running on your PC.</span>
      </li>
      <li>
        <Check size={14} /> <span>A supporter badge next to your name in classes and organizations.</span>
      </li>
      <li>
        <Check size={14} /> <span>10 GB of Kea cloud instead of 5 GB.</span>
      </li>
    </ul>
  );
}

/** What the $5 supports: honest and short (the owner's wording brief, 2026-12-07). */
function Supports() {
  return (
    <div className="plus-supports" data-testid="plus-supports">
      <div className="plus-h">What your $5 supports</div>
      <p>Kea is made and kept up by one person. Your $5 a month pays for keeping Kea updated, keeping its tools useful and relevant, fixing what breaks and building what comes next.</p>
      <p>It also keeps Kea’s own AI free for everyone. Nothing else in Kea is locked: Plus only adds the three things above.</p>
    </div>
  );
}

/** The one line that says where this account stands, and what can be done. */
function StatusPart({ s }: { s: PlusState }) {
  const busy = usePlus((x) => x.busy);
  if (s.owner || s.status === 'owner')
    return (
      <div className="plus-status on" data-testid="plus-owner">
        <Heart size={15} /> Kea Plus: included (owner)
      </div>
    );
  if (s.waiting)
    return (
      <div className="plus-wait" data-testid="plus-waiting">
        <div className="plus-status">
          <Loader2 size={15} className="spin" /> Waiting for the payment…
        </div>
        <p className="muted acct-note">Finish paying on Stripe’s page in your browser. This page notices by itself within a few seconds; Kea keeps checking until {new Date(s.waiting.until).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}.</p>
        <div className="acct-actions">
          <button className="btn sm" onClick={() => cancelPlusWait()}>
            Stop waiting
          </button>
        </div>
      </div>
    );
  if (s.active) {
    const line =
      s.status === 'canceled' && s.endsAt
        ? `Kea Plus is on until ${day(s.endsAt)}. It won’t renew.`
        : s.status === 'past_due'
          ? 'Kea Plus is on, but the last payment didn’t go through. Stripe tries again; you can change the card under Manage or cancel.'
          : s.endsAt
            ? `Kea Plus is on until ${day(s.endsAt)}.`
            : s.renews
              ? `Kea Plus is on. It renews on ${day(s.renews)}.`
              : 'Kea Plus is on.';
    return (
      <div className="plus-wait" data-testid="plus-active">
        <div className="plus-status on">
          <Heart size={15} /> {line}
        </div>
        <p className="muted acct-note">Thank you for supporting Kea.</p>
        <div className="acct-actions">
          <button className="btn primary sm" onClick={() => openSettings('assistant')}>
            Set up your own AI
          </button>
          <button className="btn sm" disabled={busy === 'portal'} onClick={() => portalPlus()}>
            <ExternalLink size={13} /> {busy === 'portal' ? 'Opening…' : 'Manage or cancel'}
          </button>
        </div>
      </div>
    );
  }
  if (s.serverHasPlus === false || s.available === false)
    return (
      <div className="plus-wait" data-testid="plus-unavailable">
        <div className="plus-status">Kea Plus isn’t available yet.</div>
        {s.allowed && (s.why === 'oldServer' || s.why === 'notSold') && <p className="muted acct-note">Until it is, connecting your own AI works without it.</p>}
      </div>
    );
  return (
    <div className="plus-wait" data-testid="plus-get">
      {s.status === 'canceled' && <div className="plus-status">Your Kea Plus has ended{s.endsAt ? ` (${day(s.endsAt)})` : ''}.</div>}
      {s.unreachable && s.serverHasPlus == null && <p className="hub-warn">Can’t reach the Kea account server right now. Kea tries again by itself.</p>}
      <div className="acct-actions">
        <button className="btn primary" disabled={busy === 'checkout'} onClick={() => checkoutPlus()} data-testid="plus-get-btn">
          {busy === 'checkout' ? 'Opening the payment page…' : getPlusLabel(s)}
        </button>
      </div>
      <p className="muted acct-note">Opens Stripe’s payment page in your browser. Cancel any time.</p>
      {s.lastWait === 'timeout' && <p className="muted acct-note">Kea stopped waiting for the payment. If you paid, press Check again now under Advanced.</p>}
    </div>
  );
}

export function PlusPanel() {
  const s = usePlus((x) => x.state);
  const error = usePlus((x) => x.error);
  const busy = usePlus((x) => x.busy);
  const [adv, setAdv] = useState(false);
  // (The page open: ask the server now, and every minute while it stays open.)
  useEffect(() => {
    loadPlus(true);
    const t = setInterval(() => loadPlus(true), 60_000);
    return () => clearInterval(t);
  }, []);
  if (!api.plus) return <p className="hub-warn">This copy of Kea can’t show Kea Plus yet. Restart Kea to finish its update.</p>;
  return (
    <div className="acct-page plus-page" data-testid="plus-panel">
      <div className="acct-card">
        <h3 className="hub-title plus-title">
          <Heart size={17} /> Kea Plus
        </h3>
        <p className="plus-lead">Everything in Kea is free, Kea’s own AI included. Kea Plus is {s?.price || '$5 a month'} and adds:</p>
        <Gives />
        {!s ? (
          <p className="muted acct-note">Loading…</p>
        ) : !s.signedIn ? (
          <div className="plus-wait" data-testid="plus-signed-out">
            <div className="plus-status">Sign in to your Kea account to get Kea Plus.</div>
            <div className="acct-actions">
              <button className="btn sm" onClick={() => openSettings('account')}>
                Go to Kea account
              </button>
            </div>
          </div>
        ) : (
          <StatusPart s={s} />
        )}
        {error && <p className="hub-warn">{error}</p>}
      </div>
      {s?.signedIn && (s.owner || s.status === 'owner') && <PlusPayments />}
      <div className="acct-card">
        <Supports />
      </div>
      <div className="acct-card hub-advanced-card">
        <div className="acct-row">
          <span className="acct-row-main">
            <b>Advanced</b>
          </span>
          <button className="btn link sm" onClick={() => setAdv(!adv)}>
            {adv ? 'Hide' : 'Show'}
          </button>
        </div>
        {adv && s && (
          <>
            <div className="acct-row">
              <span className="acct-row-main muted">
                {s.checkedAt ? `Last checked ${ago(s.checkedAt)}` : 'Not checked yet'}
                {s.unreachable ? ' · the Kea account server can’t be reached right now' : ''}
              </span>
              <button className="btn sm" disabled={busy === 'check'} onClick={() => loadPlus(true)} data-testid="plus-check">
                <RefreshCw size={13} /> {busy === 'check' ? 'Checking…' : 'Check again now'}
              </button>
            </div>
            <p className="muted acct-note">
              Once Kea has seen Kea Plus on for your account, it keeps working on this PC while you’re offline or the Kea account server can’t be reached. It turns off only when the server says it has ended.
              {s.problem ? ` Last problem: ${s.problem}` : ''}
            </p>
          </>
        )}
      </div>
    </div>
  );
}

/** Settings → AI: connecting your own AI without Kea Plus. */
export function PlusUpsell() {
  const s = usePlus((x) => x.state);
  const busy = usePlus((x) => x.busy);
  const ready = !!s?.signedIn && s.serverHasPlus !== false && s.available !== false && !s.waiting;
  return (
    <div className="plus-upsell" data-testid="plus-upsell">
      <div className="plus-h">
        <Heart size={14} /> Connecting your own AI is part of Kea Plus
      </div>
      <p className="pl-sub">Kea Plus is {s?.price || '$5 a month'}: your own AI of any kind, a supporter badge, and 10 GB of Kea cloud. It keeps Kea updated and Kea’s own AI free for everyone. Kea’s own AI keeps working without it.</p>
      {s?.waiting && (
        <p className="pl-sub">
          <Loader2 size={12} className="spin" /> Waiting for the payment…
        </p>
      )}
      <div className="pl-row-acts">
        {ready && (
          <button className="btn primary sm" disabled={busy === 'checkout'} onClick={() => checkoutPlus()}>
            {busy === 'checkout' ? 'Opening the payment page…' : getPlusLabel(s)}
          </button>
        )}
        <button className="btn sm" onClick={() => openSettings('plus')}>
          {s && !s.signedIn ? 'Sign in and get Kea Plus' : 'About Kea Plus'}
        </button>
      </div>
    </div>
  );
}
