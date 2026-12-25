// One Connect, wherever it is pressed (Settings → Connections, a pipeline step, the AI's card in the chat): Kea opens
// its own browser window and connects the service by itself. Here: the button, then one short line of what Kea is
// doing or what it is waiting on the person for, and the result. A failure says what happened and offers to try again.
// "Enter a key by hand" stays out of the way: with Advanced on, or after Kea couldn't do it.
// An AI program that needs a paid plan ends as one card: what is needed, and one button to the maker's plan page
// (Kea never pays); "Check again" finishes once the plan is there.
import { useEffect, useState, type ReactNode } from 'react';
import { Check, ExternalLink, Loader2, Plug } from 'lucide-react';
import { useSettings } from '../settings';
import { useConnect, type ConnectInput, type ConnectResult } from './connectFlow';
import { PurchaseCard } from '../pay/PurchaseCard';

export function ConnectRun({ input, label, autoStart = false, onDone, byHand, again = false, onSwitch }: { input: ConnectInput; label: string; autoStart?: boolean; onDone?: (r: ConnectResult & { ok: true }) => void; byHand?: ReactNode; again?: boolean; onSwitch?: (engine: string) => void }) {
  const c = useConnect(input, onDone);
  const advanced = useSettings((s) => !!s.values['ui.showAdvanced']);
  const [hand, setHand] = useState(false);
  const [typed, setTyped] = useState('');
  useEffect(() => {
    if (autoStart) c.start(again ? { again: true } : {});
    // (Once, when it is shown.)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const busy = c.state === 'working' || c.state === 'waiting';
  const failed = c.state === 'failed';
  const bad = failed && c.result && !c.result.ok ? c.result : null;
  const buy = bad?.needsPurchase || null;
  const offerHand = !!byHand && !busy && c.state !== 'done' && (advanced || failed);
  return (
    <div className="qc-run" data-testid="connect-run" data-state={c.state}>
      {c.state === 'idle' && (
        <button className="btn sm primary" onClick={() => c.start(again ? { again: true } : {})} data-testid="connect-go">
          <Plug size={13} /> Connect {label}
        </button>
      )}
      {busy && (
        <span className={`qc-run-line ${c.state}`} role="status">
          <Loader2 size={14} className="spin" /> <span data-testid="connect-line">{c.line}</span>
          <button className="btn link sm" onClick={c.stop} data-testid="connect-stop">
            Stop
          </button>
        </span>
      )}
      {/* (What is being connected needs a paid plan: the approval card. Kea buys it only on the person's Approve.) */}
      {c.purchase && <PurchaseCard id={c.purchase} />}
      {busy && c.ask && (
        <form
          className="qc-row"
          onSubmit={(e) => {
            e.preventDefault();
            if (typed.trim()) c.answer(typed.trim());
          }}
        >
          <input className="input" autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} aria-label={c.ask.question} data-testid="connect-answer" />
          <button className="btn primary sm" type="submit" disabled={!typed.trim()}>
            Continue
          </button>
        </form>
      )}
      {c.state === 'done' && (
        <span className="qc-inline ok" data-testid="connect-done">
          <Check size={12} className="conn-ok" /> {c.line}
        </span>
      )}
      {failed && buy && (
        <span className="qc-run-line failed" data-testid="connect-purchase">
          <span data-testid="connect-error">
            {c.line}
            {buy.plan ? ` ${buy.vendor}’s ${buy.plan.replace(/^a paid /, '')}${buy.price ? ` is ${buy.price}` : ''}. Kea never pays for you.` : ''}
          </span>
          {bad?.switchTo && onSwitch ? (
            <button className="btn sm primary" onClick={() => onSwitch(bad.switchTo!)} data-testid="connect-switch">
              Use Antigravity
            </button>
          ) : (
            buy.url && (
              <a className="btn sm primary" style={{ textDecoration: 'none' }} href={buy.url} target="_blank" rel="noreferrer" data-testid="connect-plans">
                <ExternalLink size={13} /> See {buy.vendor}’s plans
              </a>
            )
          )}
          <button className="btn sm" onClick={() => c.start(again ? { again: true } : {})} data-testid="connect-retry">
            Check again
          </button>
        </span>
      )}
      {failed && !buy && (
        <span className="qc-run-line failed">
          <span className="qc-err" data-testid="connect-error">
            {c.line}
          </span>
          <button className="btn sm" onClick={() => c.start(again ? { again: true } : {})} data-testid="connect-retry">
            Try again
          </button>
        </span>
      )}
      {failed && !buy && bad?.link && advanced && (
        <a className="btn link sm qc-run-hand" href={bad.link} target="_blank" rel="noreferrer" data-testid="connect-manual">
          Set it up yourself
        </a>
      )}
      {offerHand && !hand && (
        <button className="btn link sm qc-run-hand" onClick={() => setHand(true)} data-testid="connect-by-hand">
          Enter a key by hand
        </button>
      )}
      {offerHand && hand && byHand}
    </div>
  );
}
