// "How do you use Kea?": the parts of Kea that are their own workspaces, any mix. Asked only in the first-run tour
// (Welcome.tsx); Settings → Kea account → Advanced can show or hide them by hand.
//
// A part is a pack with a premade workspace (School, Work: core/packs/registry.ts); its switch is the pack's own,
// `packs.<id>.on`, the same one Settings → Packs shows.
//
// The answers only turn parts of Kea on or off; nothing a person has is moved or deleted by them.
import { useSettings } from '../core/settings';
import { packOn, setPackOn, usePackStore } from '../core/packs/registry';

/** A pack's id. */
export type KeaMode = string;

/** The parts that can be chosen: the packs in this copy of Kea that have a workspace of their own. */
export interface ModeChoice {
  id: KeaMode;
  label: string;
  blurb: string;
  icon: string;
}
export function usePackChoices(): ModeChoice[] {
  const list = usePackStore((s) => s.list);
  return list.filter((p) => p.canRun && p.manifest?.workspace).map((p) => ({ id: p.id, label: p.manifest!.label || p.name, blurb: p.about, icon: p.manifest!.workspace!.icon }));
}

/** Which parts are on now, by id. */
export const modesNow = (): Record<KeaMode, boolean> => ({
  ...Object.fromEntries(usePackStore.getState().list.filter((p) => p.manifest?.workspace).map((p) => [p.id, packOn(p.id)]))
});
/** Follows the parts that are on, in a component. */
export function useModesNow(): Record<KeaMode, boolean> {
  const list = usePackStore((s) => s.list);
  const defs = usePackStore((s) => s.defs);
  return Object.fromEntries(list.filter((p) => p.manifest?.workspace).map((p) => [p.id, !!defs[p.id]]));
}

/** Save the answer. (It turns parts of Kea on or off; it never moves or hides anyone's classes.) */
export async function setModes(m: Record<KeaMode, boolean>) {
  for (const [id, on] of Object.entries(m)) if (packOn(id) !== on) await setPackOn(id, on).catch(() => {});
  useSettings.getState().set({ 'modes.asked': true });
}
