// Handing the vault the notes older Keas kept in the window's own storage, which the main process can't read: the
// person's own notes (`kea.personalNotes`) and the notes about files outside any folder (`kea.docFacts`). The vault
// folds them in (electron/core/vault/fold.cjs; docs/contracts/stage6.md, section 7): each line once, by its id.
// The stored notes stay where they are while the sidebar still writes them (src/lib/contextNotes.ts), so this runs at
// each start and sends them only when they changed since the last time. It goes when those two keys do.
import { vault } from '../../lib/api/vault';

const SENT = 'kea.vaultHandedOver';
const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return `${(h >>> 0).toString(36)}.${s.length}`;
};
const read = <T,>(k: string, d: T): T => {
  try {
    return JSON.parse(localStorage.getItem(k) || 'null') ?? d;
  } catch {
    return d;
  }
};

/** Send the stored notes to the vault when there are any and they changed. Never throws. */
export async function handOverNotes(): Promise<void> {
  try {
    if (!window.api.vault) return;
    const me = read<string>('kea.personalNotes', '');
    const docs = read<Record<string, string>>('kea.docFacts', {});
    if (!(typeof me === 'string' && me.trim()) && !Object.values(docs || {}).some((v) => typeof v === 'string' && v.trim())) return;
    const mark = hash(JSON.stringify([me, docs]));
    if (localStorage.getItem(SENT) === mark) return;
    await vault.fold({ local: { me: typeof me === 'string' ? me : '', docs: docs && typeof docs === 'object' ? docs : {} } });
    localStorage.setItem(SENT, mark);
  } catch {}
}
