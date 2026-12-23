// "Use my computer instead" on the phone. Kea 0.138 (the account server's feature pairOffer): the computer shows a
// code and its QR (Settings → Account → Sign in a phone); this phone scans it with Play services' scanner (or the camera
// app opens a kea://pair?o= link, or the person types the 8 letters), then waits while the computer shows this phone's
// name and the person presses Approve there (account.ts pairClaim / pairWait). The phone never shows a QR.
// An older account server (devicePairing only): the phone shows its code to type on the computer, still no QR.
import { useEffect, useRef, useState } from 'react';
import { Loader2, Monitor, RefreshCw, ScanLine } from 'lucide-react';
import { pairCancel, pairClaim, pairStart, pairWait, type AccountStatus, type Pairing } from '../account';
import { normOfferCode, typedPairCode } from '../../../src/core/account/pairing';
import { Kea } from '../kea';

// ---------- kea://pair?o= links (the computer's QR scanned with the camera app) ----------
let pendingLink: string | null = null;
const linkSubs = new Set<(l: string) => void>();
let hooked = false;
/** Once, at start: a sign-in link that opened Kea, and any that arrive while it's open. */
export function hookPairLinks() {
  if (hooked) return;
  hooked = true;
  const got = (link?: string) => {
    if (!link || !normOfferCode(link)) return;
    pendingLink = link;
    linkSubs.forEach((f) => f(link));
  };
  Kea.takePair?.()
    .then((r) => got(r.link))
    .catch(() => {});
  Kea.addListener('pair', (p) => got(p.link)).catch(() => {});
}
/** The sign-in link waiting to be used (null once taken). */
export function usePairLink(): [string | null, () => void] {
  const [l, setL] = useState(pendingLink);
  useEffect(() => {
    const f = (x: string) => setL(x);
    linkSubs.add(f);
    return () => void linkSubs.delete(f);
  }, []);
  return [l, () => ((pendingLink = null), setL(null))];
}

const left = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const scanned = (e: any) => !/No code|cancel/i.test(String(e?.message || e));

/** Scan or type the computer's code, then wait for Approve there. `link`: a kea://pair link that opened Kea. */
export function PairPanel({ offer, link, onDone, onCancel }: { offer: boolean; link?: string | null; onDone(s: AccountStatus): void; onCancel(): void }) {
  return offer ? <ScanPanel link={link} onDone={onDone} onCancel={onCancel} /> : <ShowCodePanel onDone={onDone} onCancel={onCancel} />;
}

function ScanPanel({ link, onDone, onCancel }: { link?: string | null; onDone(s: AccountStatus): void; onCancel(): void }) {
  const [p, setP] = useState<Pairing | null>(null);
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState('');
  const [msg, setMsg] = useState('');
  const run = useRef(0);
  const claim = async (input: string) => {
    const mine = ++run.current;
    setBusy(true);
    setMsg('');
    try {
      const x = await pairClaim(input);
      if (mine !== run.current) return void pairCancel(x);
      setP(x);
      setBusy(false);
      const s = await pairWait(x, { stop: () => mine !== run.current });
      if (mine === run.current) onDone(s);
    } catch (e: any) {
      if (mine !== run.current || e?.data?.cancelled) return;
      setP(null);
      setBusy(false);
      setMsg(e?.data?.denied ? 'Turned down on the computer.' : e?.data?.expired ? 'That code ran out. Show a new one on the computer and scan it again.' : String(e?.message || e));
    }
  };
  const scan = async () => {
    setMsg('');
    try {
      const r = await Kea.scanCode!();
      if (!normOfferCode(r.text)) return setMsg('That QR isn’t a Kea sign-in code. Scan the one in Kea on your computer.');
      void claim(r.text);
    } catch (e) {
      if (scanned(e)) setMsg(String((e as any)?.message || e));
    }
  };
  useEffect(() => {
    if (link) void claim(link);
    return () => void run.current++;
  }, []);
  const cancel = () => {
    run.current++;
    if (p) void pairCancel(p);
    onCancel();
  };
  const t = typedPairCode(typed);
  if (p)
    return (
      <div className="pair">
        <p style={{ marginBottom: 6 }}>
          <b>Approve on your computer</b>
        </p>
        <p className="muted small" style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
          <Loader2 size={14} className="spin" /> Kea on your computer is asking whether this phone may sign in.
        </p>
        <button className="btn ghost block" onClick={cancel}>
          Cancel
        </button>
      </div>
    );
  return (
    <div className="pair">
      <p className="small" style={{ marginBottom: 12 }}>
        On your computer, open <b>Kea → Settings → Account → Sign in a phone</b>, then scan the code it shows.
      </p>
      {Kea.scanCode && (
        <button className="btn primary block" disabled={busy} onClick={scan}>
          {busy ? <Loader2 size={16} className="spin" /> : <ScanLine size={16} />} Scan the code
        </button>
      )}
      <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
        <input
          className="input"
          style={{ flex: 1, fontFamily: 'ui-monospace, monospace', letterSpacing: 2, textTransform: 'uppercase' }}
          value={t.shown}
          onChange={(e) => setTyped(e.target.value)}
          placeholder="Or type it: ABCD-EFGH"
          aria-label="The code on your computer"
          autoCapitalize="characters"
          autoComplete="off"
          onKeyDown={(e) => e.key === 'Enter' && t.ready && claim(t.shown)}
        />
        <button className={`btn ${Kea.scanCode ? '' : 'primary'}`} disabled={busy || !t.ready} onClick={() => claim(t.shown)}>
          Next
        </button>
      </div>
      {msg && <p className="note warn">{msg}</p>}
      <button className="btn ghost block" onClick={cancel} style={{ marginTop: 8 }}>
        Back
      </button>
    </div>
  );
}

/** An older account server: this phone shows a code to type on the computer (no QR). */
function ShowCodePanel({ onDone, onCancel }: { onDone(s: AccountStatus): void; onCancel(): void }) {
  const [p, setP] = useState<Pairing | null>(null);
  const [problem, setProblem] = useState<{ text: string; again: boolean } | null>(null);
  const [now, setNow] = useState(Date.now());
  const run = useRef(0);
  const begin = async () => {
    const mine = ++run.current;
    setProblem(null);
    setP(null);
    try {
      const x = await pairStart();
      if (mine !== run.current) return void pairCancel(x);
      setP(x);
      const s = await pairWait(x, { stop: () => mine !== run.current });
      if (mine === run.current) onDone(s);
    } catch (e: any) {
      if (mine !== run.current || e?.data?.cancelled) return;
      setP(null);
      setProblem({ text: String(e?.message || e), again: e?.status !== 501 });
    }
  };
  useEffect(() => {
    begin();
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearInterval(t);
      run.current++;
    };
  }, []);
  const cancel = () => {
    run.current++;
    if (p) void pairCancel(p);
    onCancel();
  };
  return (
    <div className="pair">
      {p ? (
        <>
          <p className="small" style={{ marginBottom: 10 }}>
            On a computer signed in to your Kea account, open <b>Kea → Settings → Account → Sign in a phone</b> and type this code.
          </p>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, margin: '6px 0 12px' }}>
            <div className="pair-code" style={{ fontSize: 34, fontWeight: 700, letterSpacing: 3, fontFamily: 'ui-monospace, monospace' }}>
              {p.code}
            </div>
            <span className="muted small">
              <Loader2 size={12} className="spin" style={{ verticalAlign: -1, marginRight: 4 }} />
              Waiting for the computer · code lasts {left(p.expiresAt - now)}
            </span>
          </div>
        </>
      ) : problem ? (
        <>
          <p className="note warn">{problem.text}</p>
          {problem.again && (
            <button className="btn primary block" onClick={begin}>
              <RefreshCw size={16} /> Get a new code
            </button>
          )}
        </>
      ) : (
        <p className="muted small" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Loader2 size={14} className="spin" /> Getting a code…
        </p>
      )}
      <button className="btn ghost block" onClick={cancel}>
        Cancel
      </button>
    </div>
  );
}

/** Opens it: a quiet link under Sign in with Google, or the main button when Google isn't set up. */
export function PairButton({ primary, onClick, disabled }: { primary: boolean; onClick(): void; disabled?: boolean }) {
  return primary ? (
    <button className="btn primary block" disabled={disabled} onClick={onClick}>
      <Monitor size={16} /> Sign in with your computer
    </button>
  ) : (
    <button className="btn ghost block" disabled={disabled} onClick={onClick}>
      Use my computer instead
    </button>
  );
}
