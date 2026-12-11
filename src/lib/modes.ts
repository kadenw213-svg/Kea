// "How do you use Kea?": School and Work, either or both. Asked only in the first-run tour (Welcome.tsx); after that
// they turn on by themselves from what's connected (lib/autoModes.ts), and Settings → Kea account → Advanced can
// show or hide them by hand.
//
// - School: classes and study: class sites, Kea classes (a class code) and classes you make yourself.
// - Work: the Work area (an organization's classes, shifts and calendar), when this copy of Kea has it.
//
// The answers only turn parts of Kea on or off. Everything lives on one calendar and one class list (every class site,
// Kea classes, study and Work together); nothing is hidden or split by them.
//
// (Until 0.153 there was also "Personal", which meant School's study tools without School. It's folded into School:
// a saved `modes.personal: true` counts as School on, and lib/autoModesCore.ts turns it into `modes.school` once.)
import { useSettings } from './settings';
import { useTabs } from '../store';

export type KeaMode = 'school' | 'work';
export interface KeaModes {
  school: boolean;
  work: boolean;
  /** The person has answered "How do you use Kea?". */
  asked: boolean;
}

/** Before anyone answers, Kea behaves as it always has: School on unless it was turned off. */
function modesFrom(v: Record<string, any>): KeaModes {
  const asked = v['modes.asked'] === true;
  return {
    school: asked ? v['modes.school'] === true || v['modes.personal'] === true : v['scholar.enabled'] !== false,
    work: v['modes.work'] === true,
    asked,
  };
}

export function useKeaModes(): KeaModes {
  const key = useSettings((s) => JSON.stringify(modesFrom(s.values)));
  return JSON.parse(key);
}
export const keaModes = () => modesFrom(useSettings.getState().values);

/** Save the answer. (It turns parts of Kea on or off; it never moves or hides anyone's classes.) */
export async function setModes(m: { school: boolean; work: boolean }) {
  // (modes.personal is cleared so an old "Personal" can't keep School on after it's hidden by hand.)
  useSettings.getState().set({ 'modes.personal': false, 'modes.school': m.school, 'modes.work': m.work, 'modes.asked': true, 'scholar.enabled': m.school });
}

// ---------- Work ----------
// The Work area's screen is its own module (components/work/WorkScreen.tsx). Found at build time, so a copy of Kea
// without it simply has no Work button.
const workModules = import.meta.glob('../components/work/WorkScreen.tsx');
export const workAvailable = Object.keys(workModules).length > 0;
export const loadWorkScreen = () => {
  const load = Object.values(workModules)[0];
  return load ? (load() as Promise<{ WorkScreen: () => JSX.Element }>) : Promise.reject(new Error('Work is not in this copy of Kea.'));
};

/** The product audit tab (owner tool, off unless Settings → Home → Owner tools turns it on). */
export const useAuditOn = () => useSettings((s) => s.values['audit.enabled'] === true);
export function openAudit() {
  const tabs = useTabs.getState();
  const existing = tabs.tabs.find((t) => t.kind === 'audit');
  if (existing) tabs.setActive(existing.id);
  else tabs.addTab({ kind: 'audit', name: 'Audit', path: null, data: null });
}

export function openWork() {
  const tabs = useTabs.getState();
  const existing = tabs.tabs.find((t) => t.kind === 'work');
  if (existing) tabs.setActive(existing.id);
  else tabs.addTab({ kind: 'work', name: 'Work', path: null, data: null });
}
