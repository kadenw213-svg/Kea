// Adding or changing a payment card (Settings → AI & tools → Kea browser → Advanced, and "Add a card" on a
// purchase's approval card). What is typed goes straight to the password store in the main process
// (keaBrowser('saveCard'), electron/core/logins/cards.cjs) and is never handed back: after it is saved Kea shows the
// brand and the last four digits only. The security code is kept only when the person ticks that.
import { useState } from 'react';
import { api } from '../../lib/api';
import type { CardInput, SavedCard } from '../../lib/api/pay';
import { loadCards } from './store';
import './pay.css';

/**
 * `card`: the one being changed (a box left empty keeps what it had). `askCvc`: this purchase needs the security
 * code, so the box is there even when it isn't kept. `onSaved(card, cvc)`: the code typed, for this purchase only.
 */
export function CardForm({ card, askCvc = false, onSaved, onCancel }: { card?: SavedCard; askCvc?: boolean; onSaved(card: SavedCard, cvc: string): void; onCancel?(): void }) {
  const [v, setV] = useState({ number: '', exp: '', cvc: '', name: '', line1: '', line2: '', city: '', region: '', postal: '', country: '' });
  const [keep, setKeep] = useState(!!card?.keepsCvc);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV((x) => ({ ...x, [k]: e.target.value }));
  const keepHint = card ? 'Leave empty to keep' : '';
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const input: CardInput = { number: v.number, exp: v.exp, name: v.name, keepCvc: keep, ...(keep ? { cvc: v.cvc } : {}), address: { line1: v.line1, line2: v.line2, city: v.city, region: v.region, postal: v.postal, country: v.country } };
    const r = await api.keaBrowser!('saveCard', { card: input, ...(card ? { id: card.id } : {}) }).catch((err) => ({ ok: false as const, error: String(err?.message || err) }));
    setBusy(false);
    if (!r.ok) return setError(r.error);
    const cvc = v.cvc.replace(/\D/g, '');
    setV((x) => ({ ...x, number: '', cvc: '' }));
    await loadCards();
    onSaved(r.value, cvc);
  };
  const box = (k: keyof typeof v, label: string, o: { ac?: string; mode?: 'numeric'; ph?: string; cls?: string } = {}) => (
    <label className={`pay-field ${o.cls || ''}`}>
      <span>{label}</span>
      <input className="input sm" value={v[k]} onChange={set(k)} autoComplete={o.ac || 'off'} inputMode={o.mode} placeholder={o.ph ?? keepHint} spellCheck={false} data-testid={`card-${k}`} />
    </label>
  );
  return (
    <form className="pay-form" onSubmit={save} data-testid="card-form" aria-label={card ? `Change ${card.brand} ending ${card.last4}` : 'Add a card'}>
      <div className="pay-grid">
        {box('number', 'Card number', { ac: 'cc-number', mode: 'numeric', ph: card ? `•••• ${card.last4}: leave empty to keep` : '', cls: 'wide' })}
        {box('exp', 'Expiry', { ac: 'cc-exp', ph: card ? keepHint : 'MM/YY' })}
        {(keep || askCvc) && box('cvc', 'Security code', { ac: 'off', mode: 'numeric', ph: card?.keepsCvc && keep ? keepHint : 'CVC' })}
        {box('name', 'Name on the card', { ac: 'cc-name', cls: 'wide' })}
        {box('line1', 'Billing address', { ac: 'address-line1', cls: 'wide' })}
        {box('line2', 'Apartment or suite', { ac: 'address-line2', cls: 'wide' })}
        {box('city', 'City', { ac: 'address-level2' })}
        {box('region', 'State or province', { ac: 'address-level1' })}
        {box('postal', 'Postal code', { ac: 'postal-code' })}
        {box('country', 'Country', { ac: 'country-name' })}
      </div>
      <label className="pay-keep">
        <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} data-testid="card-keep-cvc" /> Keep the security code with the card
      </label>
      {error && (
        <p className="pay-error" role="alert" data-testid="card-error">
          {error}
        </p>
      )}
      <div className="pay-actions">
        <button className="btn primary sm" type="submit" disabled={busy} data-testid="card-save">
          {card ? 'Save changes' : 'Save card'}
        </button>
        {onCancel && (
          <button className="btn sm" type="button" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
