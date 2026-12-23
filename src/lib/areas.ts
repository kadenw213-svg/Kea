import { useSettings } from '../core/settings';
import { api } from './api';
import { packFacts } from '../core/packs/registry';

/**
 * Documents: Kea's own files part (docs, sheets, slides, PDFs, your files and drives), which a person who only uses a
 * pack (School) can hide from the rail and Home. The packs are switched on their own (core/packs); (staffing, time
 * clock and payroll are a separate app, KeaS).
 */

export type AreaId = 'documents';
const KEY = 'areas.documents';

/** The areas that are on. */
export function useAreas(): AreaId[] {
  const on = useSettings((s) => s.values[KEY] !== false);
  return on ? ['documents'] : [];
}
export const areaOn = (_id: AreaId = 'documents') => useSettings.getState().values[KEY] !== false;

/** Turn Documents on or off (the first-run screen and Settings). */
export function setAreas(on: Partial<Record<AreaId, boolean>>) {
  if (on.documents !== undefined) useSettings.getState().set({ [KEY]: on.documents });
}

export const useSetupDone = () => useSettings((s) => s.loaded && s.values['areas.setupDone'] === true);

/**
 * People who used Kea before the first-run screen existed shouldn't be asked what they use it for: if they have
 * classes or saved settings, keep what they had and skip it.
 */
let inferring: Promise<boolean> | null = null;
export function inferSetup(): Promise<boolean> {
  // One check at a time (React runs effects twice in development).
  return (inferring ??= runInfer().finally(() => (inferring = null)));
}
async function runInfer(): Promise<boolean> {
  const s = useSettings.getState();
  if (!s.loaded || s.values['areas.setupDone'] === true) return true;
  // (What the packs that are on know: School says whether there are classes.)
  const hasClasses = (await packFacts().catch(() => ({} as Record<string, unknown>))).classes === true;
  let hasFiles = false;
  try {
    hasFiles = (await api.getRecent()).length > 0;
  } catch {
    // No recent list yet.
  }
  if (!hasClasses && !hasFiles) return false;
  // The person may have answered the first-run question while this was checking: their answer wins.
  if (useSettings.getState().values['areas.setupDone'] === true) return true;
  useSettings.getState().set({ 'areas.setupDone': true });
  return true;
}
