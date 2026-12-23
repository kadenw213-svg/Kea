// The registry of settings: every section of the Settings window, added by sections.ts (the core’s) in the order they
// show. Each option is declared once (label, type, default, whether it’s "advanced") and the Settings window draws
// itself from that.
import type { Section } from './types';

/** Every section, in the order added. */
export const SECTIONS: Section[] = [];
/** Each setting’s default, by key. */
export const DEFAULTS: Record<string, any> = {};
const watchers: (() => void)[] = [];

/** Add a section to Settings (its fields’ defaults become the defaults). */
export function addSection(s: Section) {
  if (SECTIONS.some((x) => x.id === s.id)) throw new Error(`Settings already has a section "${s.id}"`);
  SECTIONS.push(s);
  for (const f of s.fields) DEFAULTS[f.key] = f.default;
  for (const w of watchers) w();
}
/** Called after each section is added (the store takes in its defaults). */
export const onSectionAdded = (cb: () => void) => void watchers.push(cb);
