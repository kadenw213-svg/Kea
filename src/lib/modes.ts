// "How do you use Kea?": the parts of Kea that are their own workspaces, any mix. Asked only in the first-run tour
// (Welcome.tsx); Settings → Kea account → Advanced can show or hide them by hand.
//
// A part is a pack with a premade workspace (School: core/packs/registry.ts; its switch is the pack's own,
// `packs.<id>.on`), or, until its pack (stage4-b), Work: the Work area (an organization's classes, shifts and
// calendar), when this copy of Kea has it, which turns on by itself when an organization is joined (lib/autoModes.ts).
//
// The answers only turn parts of Kea on or off; nothing a person has is moved or deleted by them.
import { useSettings } from '../core/settings';
import { packOn, setPackOn, usePackStore } from '../core/packs/registry';
import { useTabs } from '../store';

/** A pack's id, or 'work'. */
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

// ---------- Work (until its pack, stage4-b) ----------
export interface KeaModes {
  work: boolean;
}
const modesFrom = (v: Record<string, any>): KeaModes => ({ work: v['modes.work'] === true });
export function useKeaModes(): KeaModes {
  const work = useSettings((s) => s.values['modes.work'] === true);
  return { work };
}
export const keaModes = () => modesFrom(useSettings.getState().values);

/** Which parts are on now, by id. */
export const modesNow = (): Record<KeaMode, boolean> => ({
  ...Object.fromEntries(usePackStore.getState().list.filter((p) => p.manifest?.workspace).map((p) => [p.id, packOn(p.id)])),
  work: keaModes().work
});
/** Follows the parts that are on, in a component. */
export function useModesNow(): Record<KeaMode, boolean> {
  const list = usePackStore((s) => s.list);
  const defs = usePackStore((s) => s.defs);
  const work = useKeaModes().work;
  return { ...Object.fromEntries(list.filter((p) => p.manifest?.workspace).map((p) => [p.id, !!defs[p.id]])), work };
}

/** Save the answer. (It turns parts of Kea on or off; it never moves or hides anyone's classes.) */
export async function setModes(m: Record<KeaMode, boolean>) {
  for (const [id, on] of Object.entries(m)) {
    if (id === 'work') continue;
    if (packOn(id) !== on) await setPackOn(id, on).catch(() => {});
  }
  useSettings.getState().set({ 'modes.work': m.work === true, 'modes.asked': true });
}

// The Work area's screen is its own module (components/work/WorkScreen.tsx). Found at build time, so a copy of Kea
// without it simply has no Work button.
const workModules = import.meta.glob('../../packs/work/ui/WorkScreen.tsx');
export const workAvailable = Object.keys(workModules).length > 0;
export const loadWorkScreen = () => {
  const load = Object.values(workModules)[0];
  return load ? (load() as Promise<{ WorkScreen: () => JSX.Element }>) : Promise.reject(new Error('Work is not in this copy of Kea.'));
};

export function openWork() {
  const tabs = useTabs.getState();
  const existing = tabs.tabs.find((t) => t.kind === 'work');
  if (existing) tabs.setActive(existing.id);
  else tabs.addTab({ kind: 'work', name: 'Work', path: null, data: null });
}
