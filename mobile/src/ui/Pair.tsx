// "Sign in with your computer" on the phone (account.ts pairStart / pairWait): a short code and its QR, how long it
// lasts, and what to do on the computer. The phone waits by itself; Approve on the computer signs it in.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Monitor, RefreshCw } from 'lucide-react';
import qrcode from 'qrcode-generator';
import { pairCancel, pairStart, pairWait, type AccountStatus, type Pairing } from '../account';

/** The QR as one SVG path (no HTML strings). */
function Qr({ text, size = 168 }: { text: string; size?: number }) {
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
    <svg width={size} height={size} viewBox={`0 0 ${n + 4} ${n + 4}`} role="img" aria-label="QR code of the sign-in code" style={{ background: '#fff', borderRadius: 8, display: 'block' }}>
      <path d={d} fill="#000" shapeRendering="crispEdges" />
    </svg>
  );
}

const left = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export function PairPanel({ onDone, onCancel }: { onDone(s: AccountStatus): void; onCancel(): void }) {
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
            <Qr text={p.link} />
            <span className="muted small">
              <Loader2 size={12} className="spin" style={{ verticalAlign: -1, marginRight: 4 }} />
              Waiting for the computer · code lasts {left(p.expiresAt - now)}
            </span>
          </div>
          <p className="muted small" style={{ marginBottom: 10 }}>
            Or scan the QR with the computer’s camera app. Only you should approve it.
          </p>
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

/** The button that opens it (only when the account server can do it: AccountStatus.pairing). */
export function PairButton({ primary, onClick, disabled }: { primary: boolean; onClick(): void; disabled?: boolean }) {
  return (
    <button className={`btn ${primary ? 'primary' : ''} block`} disabled={disabled} onClick={onClick}>
      <Monitor size={16} /> Sign in with your computer
    </button>
  );
}
