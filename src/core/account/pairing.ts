// "Sign in with your computer" (Kea account feature devicePairing; the Kea account server's server/pairing.mjs): the
// pieces Kea on the computer (Settings → Account → Sign in a phone) and Kea on the phone share. The phone shows a short
// code and a QR (a kea://pair?c=… link); the computer takes the code typed or the link scanned, shows which phone asked,
// and approves it.

/** The code's letters: no 0/O, 1/I/L, so it reads and types without doubt (the server's PAIR_ALPHABET). */
export const PAIR_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const PAIR_CODE_LENGTH = 8;

/** The account server can do it (its /v1/health features). An older server can't: the buttons stay hidden. */
export const pairingOn = (health: { features?: unknown } | null | undefined) => Array.isArray(health?.features) && health!.features.includes('devicePairing');

/**
 * What someone typed, pasted or scanned → the 8 code characters, or '' while it isn't one. Spaces, dashes and case
 * don't matter; a kea://pair?c=… link (the phone's QR) works too.
 */
export function normPairCode(input: string): string {
  let s = String(input ?? '').trim();
  const m = /^kea:\/\/pair\?(?:.*&)?c=([^&#]+)/i.exec(s);
  if (m) {
    try {
      s = decodeURIComponent(m[1]);
    } catch {
      return '';
    }
  }
  s = s.toUpperCase().replace(/[\s-]/g, '');
  return s.length === PAIR_CODE_LENGTH && [...s].every((ch) => PAIR_ALPHABET.includes(ch)) ? s : '';
}
/**
 * Kea 0.138 (the account server's feature pairOffer): the other way round. The computer shows a code and its QR
 * (kea://pair?o=…); the phone scans it, or the person types it; the computer then shows which phone and approves it.
 */
export const pairOfferOn = (health: { features?: unknown } | null | undefined) => Array.isArray(health?.features) && health!.features.includes('pairOffer');
/** What the phone scanned or someone typed → the computer's 8 code characters, or ''. (A phone's own kea://pair?c= link isn't one.) */
export function normOfferCode(input: string): string {
  const s = String(input ?? '').trim();
  const m = /^kea:\/\/pair\?(?:.*&)?o=([^&#]+)/i.exec(s);
  if (m) {
    try {
      return normPairCode(decodeURIComponent(m[1]));
    } catch {
      return '';
    }
  }
  return /^kea:/i.test(s) ? '' : normPairCode(s);
}
export const offerLink = (code: string) => `kea://pair?o=${code.replace(/-/g, '')}`;
/** ABCDEFGH → ABCD-EFGH. */
export const showPairCode = (c: string) => (c.length === PAIR_CODE_LENGTH ? `${c.slice(0, 4)}-${c.slice(4)}` : c);

/**
 * The box on the computer as someone types: the code shown in two groups as it grows (letters it can't contain
 * dropped), and whether it's whole. A pasted or scanned link becomes its code.
 */
export function typedPairCode(input: string): { shown: string; ready: boolean } {
  const whole = normPairCode(input);
  if (whole) return { shown: showPairCode(whole), ready: true };
  const raw = String(input ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .split('')
    .filter((ch) => PAIR_ALPHABET.includes(ch))
    .join('')
    .slice(0, PAIR_CODE_LENGTH);
  return { shown: raw.length > 4 ? `${raw.slice(0, 4)}-${raw.slice(4)}` : raw, ready: false };
}

export interface PairDevice {
  name: string | null;
  model: string | null;
  client?: string | null;
}
/** "Sam’s Pixel (Google Pixel 8)", "Google Pixel 8", or "A phone" when it said nothing. */
export function deviceLabel(d: PairDevice | null | undefined): string {
  const name = (d?.name || '').trim();
  const model = (d?.model || '').trim();
  if (name && model && name.toLowerCase() !== model.toLowerCase()) return `${name} (${model})`;
  return name || model || 'A phone';
}
/** "Kea-Phone/0.136.0" → "Kea 0.136.0 for Android"; anything else as it came; nothing → ''. */
export function clientLabel(c: string | null | undefined): string {
  const m = /^Kea-Phone\/(\d+\.\d+\.\d+)/.exec(String(c || ''));
  if (m) return `Kea ${m[1]} for Android`;
  return String(c || '').replace('/', ' ');
}

/** What the computer's approve screen says about a failed check or approval (the server's words, or plainer ones). */
export function pairProblem(r: { status: number | null; error: string; data?: any }): string {
  if (r.status === 0) return 'Can’t reach your Kea account right now. Check the connection and try again.';
  if (r.data?.locked) return r.error || 'Too many wrong codes. Wait a few minutes and try again.';
  if (r.data?.wrongCode) return 'No phone is waiting with that code. Check the code on the phone: each one lasts 10 minutes and works once.';
  if (r.data?.expired) return 'That code ran out or was already used. Get a new one on the phone.';
  return r.error || 'That didn’t work. Try again.';
}

/** The phone's model from its browser's words (when the app can't say): "…Android 14; Pixel 8 Build/…" → "Pixel 8". */
export function modelFromUserAgent(ua: string): string {
  const m = /Android [\d.]+;\s*([^;)]+?)(?:\s+Build\/[^;)]*)?[;)]/.exec(String(ua || ''));
  const model = (m?.[1] || '').trim();
  return model && model !== 'K' && !/^wv$/i.test(model) ? model : '';
}
/** What the phone tells the computer about itself: its name and model (each '' when unknown). */
export function phoneDescription(info: { deviceName?: string; manufacturer?: string; model?: string } | null | undefined, ua = ''): { name: string; model: string } {
  const maker = (info?.manufacturer || '').trim();
  let model = (info?.model || '').trim();
  if (model && maker && !model.toLowerCase().startsWith(maker.toLowerCase())) model = `${maker[0].toUpperCase()}${maker.slice(1)} ${model}`;
  if (!model) model = modelFromUserAgent(ua);
  const name = (info?.deviceName || '').trim();
  return { name: name || (model ? '' : 'Android phone'), model };
}
