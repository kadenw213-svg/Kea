// The pack API, window side: what a pack's window entry is made with (docs/contracts/stage4.md, section 4).
import type { Live, PackDef } from '../types';

export type { Live, PackDef, PackInfo, PackManifest, PackSection } from '../types';
export { packOn, usePackOn, packHere, usePackHere, setPackOn, goPackPlace, usePackPlaces, usePackHomeCards, useLive } from '../registry';
// (A pack may draw one of the core's named slots inside its own piece of a core place: School's calendar has the
// same "calendar.add" as the core's agenda.)
export { PackSlot, usePackSlotFilled } from '../PackSlot';

/** A pack's window entry (the default export of packs/<id>/ui/index.tsx). */
export const definePack = (def: PackDef): PackDef => def;

/** A value the core follows: how to read it and how to hear that it changed. */
export const live = <T>(get: () => T, subscribe: (changed: () => void) => () => void): Live<T> => ({ get, subscribe });

/** A live value from a zustand-style store: `pick` reads it from the store's state. */
export function fromStore<S, T>(store: { getState(): S; subscribe(cb: () => void): () => void }, pick: (s: S) => T): Live<T> {
  return { get: () => pick(store.getState()), subscribe: (changed) => store.subscribe(changed) };
}
