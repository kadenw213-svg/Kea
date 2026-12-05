// Settings → Account → Sign in a phone (Kea 0.136, the account server's feature devicePairing): the code the phone
// shows (typed, pasted, or its QR scanned with the computer's camera app, which opens a kea://pair link), which phone
// asked, a plain warning, then Approve or Not mine. The phone then signs in to this account by itself. Shown only when
// the account server can do it and this computer is signed in online; an older server shows nothing here.
import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, Loader2, Smartphone } from 'lucide-react';
import { api, HubPairing, HubStatus } from '../../lib/api';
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

export function PhonePair({ status, onChanged }: { status: HubStatus; onChanged?(): void }) {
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
    <div className="acct-row-block phone-pair">
      <div className="acct-row">
        <Smartphone size={16} />
        <span className="acct-row-main">
          <b>Sign in a phone</b>{' '}
          <span className="muted">On the phone, tap Sign in with your computer, then type the code it shows here.</span>
        </span>
      </div>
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
