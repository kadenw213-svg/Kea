// The rule behind lib/autoModes.ts, pure (no imports) so the tests load it directly.
// (Work: until its pack, stage4-b.)
export interface ModeSignals {
  /** Organizations joined. */
  orgs: number;
}

/**
 * The settings to change for these signals, or null. `v` is the settings values. `seen` (settings 'modes.autoSeen') is
 * what was already acted on, so Work turned off by hand isn't turned back on for the same organization: only a new one
 * (a higher count) turns it on again.
 */
export function autoModePatch(v: Record<string, any>, s: ModeSignals, canWork = true): Record<string, any> | null {
  const seen = (v['modes.autoSeen'] || {}) as Partial<Record<'work', number>>;
  if (!canWork || s.orgs <= (seen.work ?? 0)) return null;
  return { ...(v['modes.work'] !== true ? { 'modes.work': true, 'modes.asked': true } : {}), 'modes.autoSeen': { ...seen, work: s.orgs } };
}
