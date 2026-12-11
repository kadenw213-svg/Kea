// The rule behind lib/autoModes.ts, pure (no imports) so the tests load it directly.
export interface ModeSignals {
  /** Class sites set up (with a home page). */
  sites: number;
  /** Classes in Scholar (any source). */
  courses: number;
  /** Kea classes joined with a code. */
  keaClasses: number;
  /** Organizations joined. */
  orgs: number;
}

/**
 * The settings to change for these signals, or null. `v` is the settings values. `seen` (settings 'modes.autoSeen') is
 * what was already acted on, so a part turned off by hand isn't turned back on for the same class site or organization:
 * only a new one (a higher count) turns it on again.
 */
export function autoModePatch(v: Record<string, any>, s: ModeSignals, canWork = true): Record<string, any> | null {
  const seen = (v['modes.autoSeen'] || {}) as Partial<Record<'school' | 'work', number>>;
  const schoolNow = s.sites + s.courses + s.keaClasses;
  const asked = v['modes.asked'] === true;
  const schoolOn = asked ? v['modes.school'] === true : v['scholar.enabled'] !== false;
  const patch: Record<string, any> = {};
  const nextSeen = { ...seen };
  // "Personal" (before 0.153) is folded into School: someone who had it on gets School on, once, so nothing they used
  // is hidden. (Hiding School by hand afterwards clears modes.personal, so this runs only for the old setting.)
  if (v['modes.personal'] === true) {
    Object.assign(patch, { 'modes.personal': false });
    if (!schoolOn) Object.assign(patch, { 'modes.school': true, 'scholar.enabled': true });
  }
  if (schoolNow > (seen.school ?? 0)) {
    nextSeen.school = schoolNow;
    if (!schoolOn) Object.assign(patch, { 'modes.school': true, 'scholar.enabled': true });
  }
  if (canWork && s.orgs > (seen.work ?? 0)) {
    nextSeen.work = s.orgs;
    if (v['modes.work'] !== true) patch['modes.work'] = true;
  }
  const seenChanged = nextSeen.school !== seen.school || nextSeen.work !== seen.work;
  if (!Object.keys(patch).length && !seenChanged) return null;
  // (Turning a part on counts as answered: the defaults no longer apply.)
  if (Object.keys(patch).length && !asked) Object.assign(patch, { 'modes.asked': true, 'modes.school': patch['modes.school'] ?? schoolOn, 'modes.work': patch['modes.work'] ?? v['modes.work'] === true });
  return seenChanged ? { ...patch, 'modes.autoSeen': nextSeen } : patch;
}

