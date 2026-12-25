// The approval card for one purchase (electron/core/logins/checkout.cjs; docs/contracts/stage15.md, section 10):
// who is paid, what for, how much, how often, and which saved card (brand and last four digits), with Approve and
// Don't. Kea buys it only on the person's own press on Approve here: the main process takes the answer only with a
// real press on this window just before it, so nothing an AI does, nothing typed or said in the chat and nothing a
// web page says approves. Each purchase has its own card; there is no "always allow".
// It is drawn in the chat that asked (AskCard.tsx), in a Connect run (ConnectRun.tsx) and, for a purchase a
// pipeline or a background job queued, under "Waiting for you" (shell/NeedsYou.tsx).
import { useEffect, useRef, useState } from 'react';
import { Check, CreditCard } from 'lucide-react';
import { api } from '../../lib/api';
import type { Purchase } from '../../lib/api/pay';
import { CardForm } from './CardForm';
import { cardWords, endWords, loadCards, priceWords, usePay } from './store';
import './pay.css';

export function PurchaseCard({ id, ended }: { id: string; ended?: string }) {
  const p = usePay((s) => s.byId[id]) as Purchase | undefined;
  const cards = usePay((s) => s.cards);
  const [picked, setPicked] = useState('');
  const [cvc, setCvc] = useState('');
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const live = !!p && (p.state === 'waiting' || p.state === 'queued');
  // Where the Approve button is, said to the main process: it takes Approve only from a press on this button (the
  // mouse coming up inside it, or Enter while it has the focus), not from a press anywhere else in the window.
  const approve = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const b = approve.current;
    if (!live || !b || !api.pay) return;
    const tell = () => {
      const r = b.getBoundingClientRect();
      void api.pay!.shown(id, { x: r.left, y: r.top, w: r.width, h: r.height, focused: document.activeElement === b });
    };
    tell();
    const on = ['pointerdown', 'focus', 'blur'] as const;
    for (const ev of on) b.addEventListener(ev, tell);
    return () => {
      for (const ev of on) b.removeEventListener(ev, tell);
      // (Gone from the screen: no press counts for it until it is drawn again.)
      void api.pay!.shown(id, { x: 0, y: 0, w: 0, h: 0, focused: false });
    };
  }, [id, live]);
  useEffect(() => {
    // (A card drawn before this window heard of its purchase asks once.)
    if (!p && !ended) void api.pay?.get(id).then((r) => r.ok && r.value && usePay.setState((s) => ({ byId: { ...s.byId, [id]: r.value! } })));
    if (cards === null) void loadCards();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  if (!p || !live) {
    const paying = p?.state === 'paying';
    return (
      <div className={`as-ask done pay-card ${p?.state || 'ended'}`} data-testid="purchase-card" data-state={p?.state || 'ended'}>
        <p className="as-ask-q">
          <CreditCard size={13} /> {p ? p.item : 'A purchase'}
        </p>
        <p className="as-ask-a">{paying ? 'Paying…' : p ? <>{p.state === 'paid' && <Check size={13} />} {endWords(p)}</> : ended || 'This approval has ended. Nothing more is paid from it.'}</p>
      </div>
    );
  }
  const usable = (cards || []).filter((c) => !c.expired);
  const card = usable.find((c) => c.id === picked) || usable[0] || null;
  const needCvc = !!card && p.needsCvc && !card.keepsCvc;
  const mustAdd = p.needsCard && !card;
  const answer = async (approve: boolean) => {
    setBusy(true);
    setError('');
    const r = await api.pay!.decide(id, { approve, ...(approve && card ? { card: card.id, ...(needCvc ? { cvc } : {}) } : {}) }).catch((e) => ({ ok: false as const, error: String(e?.message || e) }));
    setBusy(false);
    setCvc('');
    if (!r.ok) setError(r.error);
  };
  return (
    <div className="as-ask pay-card" role="group" aria-label="A purchase to approve" data-testid="purchase-card" data-state={p.state}>
      <p className="as-ask-q pay-item">
        <CreditCard size={14} /> {p.item}
      </p>
      <p className="pay-price" data-testid="purchase-price">
        <b>{p.price}</b>
        {p.then ? (
          <>
            {' today, then '}
            <b>{p.then.price}</b>
            {p.then.every ? ` a ${p.then.every}` : ''}
          </>
        ) : p.every ? (
          ` a ${p.every}`
        ) : (
          ', charged once'
        )}{' '}
        <span className="pay-vendor">to {p.vendor}</span>
      </p>
      {p.from && <p className="pay-from">Asked for by {p.from}.</p>}
      {p.unknownCard ? (
        <p className="pay-error" data-testid="purchase-unknown-part">
          This page asks for your card in a part Kea doesn’t recognise, so Kea won’t fill it in.
        </p>
      ) : (adding || mustAdd) && cards !== null ? (
        <CardForm
          askCvc={p.needsCvc}
          onSaved={(c, typed) => {
            setPicked(c.id);
            setCvc(typed);
            setAdding(false);
          }}
          onCancel={mustAdd ? undefined : () => setAdding(false)}
        />
      ) : (
        card && (
          <div className="pay-with">
            {usable.length > 1 ? (
              <select className="input sm" value={card.id} onChange={(e) => setPicked(e.target.value)} aria-label="The card to pay with" data-testid="purchase-pick">
                {usable.map((c) => (
                  <option key={c.id} value={c.id}>
                    {cardWords(c)}
                  </option>
                ))}
              </select>
            ) : (
              <span data-testid="purchase-with">{cardWords(card)}</span>
            )}
            {!p.needsCard && <span className="pay-note">used only if {p.vendor} asks for a card</span>}
            {needCvc && <input className="input sm pay-cvc" value={cvc} onChange={(e) => setCvc(e.target.value.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" autoComplete="off" placeholder="Security code" aria-label="The card’s security code" data-testid="purchase-cvc" />}
            <button className="link-btn" onClick={() => setAdding(true)} data-testid="purchase-add-card">
              Add a card
            </button>
          </div>
        )
      )}
      {error && (
        <p className="pay-error" role="alert" data-testid="purchase-error">
          {error}
        </p>
      )}
      <div className="pay-actions">
        {/* (Only the person's own press: a click a script made is dropped here, and the main process checks again.) */}
        <button ref={approve} className="btn primary sm" disabled={busy || adding || mustAdd || !!p.unknownCard || (needCvc && cvc.length < 3)} onClick={(e) => e.nativeEvent.isTrusted && void answer(true)} data-testid="purchase-approve">
          Approve
        </button>
        <button className="btn sm" disabled={busy} onClick={() => void answer(false)} data-testid="purchase-decline">
          Don’t
        </button>
      </div>
    </div>
  );
}
