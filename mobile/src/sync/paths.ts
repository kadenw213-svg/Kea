// Names on Kea cloud: characters it doesn't allow are written as ~<hex>~, the same encoding as Kea on the computer
// (electron/core/account/hubsync.cjs encodeSeg/decodeSeg).
const ALLOWED = /[\p{L}\p{N} ._()+@,'&!-]/u;
export const encodeSeg = (s: string) => [...s].map((c) => (ALLOWED.test(c) ? c : `~${c.codePointAt(0)!.toString(16)}~`)).join('');
/** One name as the computer wrote it, or null when a ~hex~ in it can't be a character. */
export const toLocalSeg = (s: string): string | null => {
  let bad = false;
  const out = s.replace(/~([0-9a-f]+)~/g, (_, h: string) => {
    const n = h.length <= 6 ? parseInt(h, 16) : Infinity;
    if (!(n <= 0x10ffff)) {
      bad = true;
      return '';
    }
    return String.fromCodePoint(n);
  });
  return bad ? null : out;
};
