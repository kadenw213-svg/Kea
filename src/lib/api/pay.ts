// window.api.pay: purchases the person approves (electron/core/logins/checkout.cjs; docs/contracts/stage15.md,
// section 10). Kea pays only after the person's own press on Approve, in this window. Nothing here carries a card:
// the window and the AI only ever get a card's brand and last four digits.

/** A saved card as it may be shown: its brand and last four digits. */
export interface SavedCard {
  id: string;
  brand: string;
  last4: string;
  /** Kea keeps this card's security code (the person chose to), so it isn't asked for at each purchase. */
  keepsCvc: boolean;
  expired: boolean;
}
/** What the person types to save or change a card. It goes to the password store and is never handed back. */
export interface CardInput {
  number?: string;
  exp?: string;
  name?: string;
  cvc?: string;
  keepCvc?: boolean;
  address?: { line1?: string; line2?: string; city?: string; region?: string; postal?: string; country?: string };
}
/** One purchase waiting for the person, or how it ended. */
export interface Purchase {
  id: string;
  state: 'waiting' | 'queued' | 'paying' | 'paid' | 'declined' | 'cancelled';
  /** Where its card is drawn: in the chat that asked, in a Connect run, or under "Waiting for you" (queued). */
  origin: 'chat' | 'connect' | 'queue';
  chat: string;
  /** Who is paid: the site's address, read from the page's own address. */
  vendor: string;
  item: string;
  /** The price as Kea read it from the page: "$20.00". */
  price: string;
  every: '' | 'month' | 'year' | 'week';
  /** What the page says is charged later, after today's price: a free trial's "then $20.00 a month". */
  then?: { price: string; every: '' | 'month' | 'year' | 'week' };
  /** The checkout has boxes for a card (and for its security code). */
  needsCard: boolean;
  needsCvc: boolean;
  card?: { brand: string; last4: string };
  /** The page asks for the card in a part Kea doesn't recognise: Kea won't fill it in, and this can't be approved. */
  unknownCard?: boolean;
  /** Who asked, for a queued one: "the pipeline “Weekly order”". */
  from?: string;
  why?: string;
  at: number;
}
type Answer<T> = { ok: true; value: T } | { ok: false; error: string; notUser?: boolean };

/** This module’s part of window.api. */
export interface PayPart {
  pay?: {
    list(): Promise<Answer<Purchase[]>>;
    get(id: string): Promise<Answer<Purchase | null>>;
    /** The person's answer. Approve is taken only with their own press on the button just before it. */
    decide(id: string, d: { approve: boolean; card?: string; cvc?: string }): Promise<Answer<Purchase>>;
    /**
     * The card is on screen in the chat it belongs to. With `box`: where its Approve button is in the window (the
     * page's own units) and whether it has the keyboard's focus. Approve is taken only from a press on that button.
     */
    shown(id: string, box?: { x: number; y: number; w: number; h: number; focused: boolean }): Promise<Answer<boolean>>;
    history(): Promise<Answer<any[]>>;
    onChanged(cb: (p: Purchase) => void): () => void;
  };
}
