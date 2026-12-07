// Settings → Account → Sign in a phone. Kea 0.138 (feature pairOffer): Show a code → a code and QR here that the phone
// scans; the phone never shows a QR (the owner's call: the phone scans, the computer shows). Below, for a phone with an
// older Kea: Kea 0.136 (the account server's feature devicePairing): the code the phone
// shows (typed, pasted, or its QR scanned with the computer's camera app, which opens a kea://pair link), which phone
// asked, a plain warning, then Approve or Not mine. The phone then signs in to this account by itself. Shown only when
// the account server can do it and this computer is signed in online; an older server shows nothing here.
import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, Loader2, Smartphone } from 'lucide-react';
import qrcode from 'qrcode-generator';
import { api, HubPairing, HubPairOffer, HubStatus } from '../../lib/api';
import { toast } from '../../store';
import { clientLabel, deviceLabel, normPairCode, pairProblem, typedPairCode } from '../../lib/pairing';
import { openAccount } from './hubStore';

// A kea://pair link Kea was opened with (or got while open): kept here until the account page takes it.
let linked: string | null = null;
const linkSubs = new Set<(code: string) => void>();
function takeLink(link: string | null) {
  const code = link ? normPairCode(link) : '';
  if (!code) return;
  linked = code;
  linkSubs.forEach((f) => f(code));
  openAccount();
}
/** Once, from the app: kea://pair links open Settings → Account with the code filled in. */
export function watchPairLinks() {
  api.hub.pendingPair?.().then(takeLink, () => {});
  return api.hub.onPairLink?.(takeLink) ?? (() => {});
}

const ago = (ms: number) => {
  const m = Math.round((Date.now() - ms) / 60_000);
  return m < 1 ? 'just now' : m === 1 ? '1 minute ago' : `${m} minutes ago`;
};

/** The QR as one SVG path (black on white so any phone camera reads it, in either theme). */
function Qr({ text, size = 156 }: { text: string; size?: number }) {
  const { n, d } = useMemo(() => {
    const q = qrcode(0, 'M');
    q.addData(text);
    q.make();
    const n = q.getModuleCount();
    let d = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + 2} ${r + 2}h1v1h-1z`;
    return { n, d };
  }, [text]);
  return (
    <svg width={size} height={size} viewBox={`0 0 ${n + 4} ${n + 4}`} role="img" aria-label="QR code for signing in a phone" style={{ background: '#fff', borderRadius: 8, display: 'block', flex: 'none' }}>
      <path d={d} fill="#000" shapeRendering="crispEdges" />
    </svg>
  );
}
const left = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * Kea 0.138 (the account server's feature pairOffer): Show a code → a code and its QR here; the phone scans it ("Use my
 * computer instead" on the phone); this shows which phone, with Approve and Not mine. A phone with an older Kea that
 * shows its own code still has the typed box below it.
 */
export function PhonePair({ status, onChanged }: { status: HubStatus; onChanged?(): void }) {
  const [offerOn, setOfferOn] = useState(false);
  useEffect(() => {
    api.hub.pairOfferInfo?.().then((r) => r.ok && setOfferOn(r.value.offer), () => {});
  }, [status.signedIn]);
  if (!offerOn) return <TypedPair status={status} onChanged={onChanged} />;
  return <OfferPair status={status} onChanged={onChanged} />;
}

function OfferPair({ status, onChanged }: { status: HubStatus; onChanged?(): void }) {
  const [offer, setOffer] = useState<HubPairOffer | null>(null);
  const [claimed, setClaimed] = useState<HubPairing['device'] | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok?: boolean } | null>(null);
  const [typedOpen, setTypedOpen] = useState(false);
  const [now, setNow] = useState(Date.now());
  const run = useRef(0);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearInterval(t);
      run.current++;
    };
  }, []);
  // (Leaving the page with a code showing: the server forgets it.)
  const live = useRef<HubPairOffer | null>(null);
  live.current = offer;
  useEffect(() => () => void (live.current && api.hub.pairOfferCancel?.(live.current.id)), []);
  const show = async () => {
    const mine = ++run.current;
    if (offer) void api.hub.pairOfferCancel?.(offer.id);
    setBusy(true);
    setMsg(null);
    setClaimed(null);
    const r = await api.hub.pairOffer!();
    setBusy(false);
    if (mine !== run.current) return r.ok && void api.hub.pairOfferCancel?.(r.value.id);
    if (!r.ok) return setMsg({ text: pairProblem(r) });
    const o = { ...r.value, expiresAt: Date.now() + Number(r.value.expiresIn || 600) * 1000 };
    setOffer(o);
    // Waits for a phone to scan it (long polls; a dropped connection tries again).
    while (mine === run.current) {
      if (Date.now() > o.expiresAt) {
        setOffer(null);
        setMsg({ text: 'That code ran out. Show a new one when the phone is ready.' });
        return;
      }
      const w = await api.hub.pairOfferWait!(o.id, Math.min(25, o.wait || 0));
      if (mine !== run.current) return;
      if (!w.ok) {
        if (w.status === 0) {
          await new Promise((res) => setTimeout(res, 3000));
          continue;
        }
        setOffer(null);
        setMsg({ text: w.data?.expired ? 'That code ran out. Show a new one when the phone is ready.' : pairProblem(w) });
        return;
      }
      if (w.value.status === 'claimed' && w.value.device) return setClaimed(w.value.device);
      if (!o.wait) await new Promise((res) => setTimeout(res, 2000));
    }
  };
  const decide = async (yes: boolean) => {
    if (!offer || !claimed) return;
    setBusy(true);
    const r = await api.hub.pairOfferDecide!(offer.id, yes);
    setBusy(false);
    run.current++;
    setOffer(null);
    setClaimed(null);
    if (!r.ok) return setMsg({ text: pairProblem(r) });
    if (yes) {
      setMsg({ text: `${deviceLabel(claimed)} is signing in to your Kea account. It opens by itself in a few seconds.`, ok: true });
      toast('Phone approved.', 'success');
      setTimeout(() => onChanged?.(), 4000);
    } else setMsg({ text: 'Turned down. That phone isn’t signed in.' });
  };
  const stop = () => {
    run.current++;
    if (offer) void api.hub.pairOfferCancel?.(offer.id);
    setOffer(null);
    setClaimed(null);
  };
  return (
    <div className="acct-row-block phone-pair">
      <div className="acct-row">
        <Smartphone size={16} />
        <span className="acct-row-main">
          <b>Sign in a phone</b> <span className="muted">The easiest way is Sign in with Google on the phone. Or show a code here and scan it with the phone.</span>
        </span>
        {!offer && (
          <button className="btn sm" disabled={busy} onClick={show}>
            {busy ? <Loader2 size={13} className="spin" /> : null} Show a code
          </button>
        )}
      </div>
      {offer && !claimed && (
        <div className="acct-sub phone-pair-offer" style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
          <Qr text={offer.link} />
          <div style={{ minWidth: 180, flex: 1 }}>
            <p className="muted" style={{ margin: '0 0 6px' }}>
              On the phone, open Kea, tap <b>Use my computer instead</b>, then <b>Scan the code</b>. Or type:
            </p>
            <div style={{ fontFamily: 'ui-monospace, monospace', fontSize: 22, fontWeight: 700, letterSpacing: 2 }}>{offer.code}</div>
            <p className="muted acct-note" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Loader2 size={12} className="spin" /> Waiting for the phone · {left(offer.expiresAt - now)}
            </p>
            <button className="btn sm ghost" onClick={stop}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {offer && claimed && (
        <div className="acct-sub phone-pair-found">
          <div className="acct-row">
            <Smartphone size={18} />
            <span className="acct-row-main">
              <b>{deviceLabel(claimed)}</b> <span className="muted">{[clientLabel(claimed.client), 'scanned your code'].filter(Boolean).join(' · ')}</span>
            </span>
          </div>
          <p className="hub-warn phone-pair-warn">
            <AlertTriangle size={13} /> Only approve a phone you’re holding. Approving signs it in to your Kea account{status.me?.account.email ? ` (${status.me.account.email})` : ''}: whoever has it sees your classes, files and messages.
          </p>
          <div className="acct-actions">
            <button className="btn sm primary" disabled={busy} onClick={() => decide(true)}>
              {busy ? <Loader2 size={13} className="spin" /> : <Check size={13} />} Approve
            </button>
            <button className="btn sm" disabled={busy} onClick={() => decide(false)}>
              Not mine
            </button>
          </div>
        </div>
      )}
      {msg && <p className={msg.ok ? 'muted acct-note' : 'hub-warn'}>{msg.text}</p>}
      {!offer && (
        <div className="acct-sub">
          {typedOpen ? (
            <TypedPair status={status} onChanged={onChanged} bare />
          ) : (
            <button className="btn sm ghost" onClick={() => setTypedOpen(true)}>
              The phone shows a code instead (older Kea on the phone)
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** A phone showing its own code (Kea 0.136–0.137 on the phone): typed or pasted here, then Approve. */
function TypedPair({ status, onChanged, bare = false }: { status: HubStatus; onChanged?(): void; bare?: boolean }) {
  const [available, setAvailable] = useState(false);
  const [typed, setTyped] = useState('');
  const [found, setFound] = useState<{ code: string; pairing: HubPairing } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok?: boolean } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    api.hub.pairInfo?.().then((r) => r.ok && setAvailable(r.value.available), () => {});
  }, [status.signedIn]);
  const look = async (raw: string) => {
    const code = normPairCode(raw);
    if (!code) return;
    setBusy(true);
    setMsg(null);
    const r = await api.hub.pairCheck(code);
    setBusy(false);
    if (r.ok) setFound({ code, pairing: r.value.pairing });
    else setMsg({ text: pairProblem(r) });
  };
  // A scanned QR: the code filled in and looked up.
  useEffect(() => {
    const use = (code: string) => {
      linked = null;
      setTyped(typedPairCode(code).shown);
      setFound(null);
      void look(code);
    };
    if (linked && available) use(linked);
    if (!available) return;
    linkSubs.add(use);
    return () => void linkSubs.delete(use);
  }, [available]);
  if (!available) return null;
  const t = typedPairCode(typed);
  const decide = async (yes: boolean) => {
    if (!found) return;
    setBusy(true);
    const r = yes ? await api.hub.pairApprove(found.code) : await api.hub.pairDeny(found.code);
    setBusy(false);
    if (!r.ok) {
      setFound(null);
      setMsg({ text: pairProblem(r) });
      return;
    }
    setFound(null);
    setTyped('');
    if (yes) {
      setMsg({ text: `${deviceLabel(found.pairing.device)} is signing in to your Kea account. It opens by itself in a few seconds.`, ok: true });
      toast('Phone approved.', 'success');
      setTimeout(() => onChanged?.(), 4000);
    } else setMsg({ text: 'Turned down. That phone isn’t signed in.' });
  };
  return (
    <div className={bare ? '' : 'acct-row-block phone-pair'}>
      {!bare && (
        <div className="acct-row">
          <Smartphone size={16} />
          <span className="acct-row-main">
            <b>Sign in a phone</b> <span className="muted">The easiest way is Sign in with Google on the phone. Or tap Sign in with your computer there, then type the code it shows here.</span>
          </span>
        </div>
      )}
      {!found ? (
        <form
          className="acct-form acct-sub"
          onSubmit={(e) => {
            e.preventDefault();
            void look(typed);
          }}
        >
          <label>
            <span>Code on the phone</span>
            <input
              ref={input}
              className="phone-pair-code"
              value={t.shown}
              onChange={(e) => (setTyped(e.target.value), setMsg(null))}
              onPaste={(e) => {
                const link = e.clipboardData.getData('text');
                if (normPairCode(link)) (e.preventDefault(), setTyped(typedPairCode(link).shown), void look(link));
              }}
              placeholder="ABCD-EFGH"
              autoComplete="off"
              spellCheck={false}
              maxLength={40}
              style={{ fontFamily: 'ui-monospace, monospace', letterSpacing: 2, textTransform: 'uppercase', width: 160 }}
            />
          </label>
          <div className="acct-actions">
            <button className="btn sm primary" type="submit" disabled={busy || !t.ready}>
              {busy ? <Loader2 size={13} className="spin" /> : null} Next
            </button>
          </div>
        </form>
      ) : (
        <div className="acct-sub phone-pair-found">
          <div className="acct-row">
            <Smartphone size={18} />
            <span className="acct-row-main">
              <b>{deviceLabel(found.pairing.device)}</b>{' '}
              <span className="muted">
                {[clientLabel(found.pairing.device.client), `asked ${ago(found.pairing.createdAt)}`].filter(Boolean).join(' · ')}
              </span>
            </span>
          </div>
          <p className="hub-warn phone-pair-warn">
            <AlertTriangle size={13} /> Only approve a phone you’re holding. Approving signs it in to your Kea account{status.me?.account.email ? ` (${status.me.account.email})` : ''}: whoever has it sees your classes, files and messages. If someone asked you for this code, press Not mine.
          </p>
          <div className="acct-actions">
            <button className="btn sm primary" disabled={busy} onClick={() => decide(true)}>
              {busy ? <Loader2 size={13} className="spin" /> : <Check size={13} />} Approve
            </button>
            <button className="btn sm" disabled={busy} onClick={() => decide(false)}>
              Not mine
            </button>
          </div>
        </div>
      )}
      {msg && <p className={msg.ok ? 'muted acct-note' : 'hub-warn'}>{msg.text}</p>}
    </div>
  );
}
