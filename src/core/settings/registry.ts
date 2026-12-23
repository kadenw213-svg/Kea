// The registry of settings: every section of the Settings window, added by sections.ts (the core’s) in the order they
// show, and by each loaded pack (core/packs/registry.ts). Each option is declared once (label, type, default, whether it’s "advanced") and the Settings window draws
// itself from that.
import type { Section } from './types';

/** Every section, in the order added. */
export const SECTIONS: Section[] = [];
/** Each setting’s default, by key. */
export const DEFAULTS: Record<string, any> = {};
const watchers: (() => void)[] = [];

/**
 * Add a section to Settings (its fields’ defaults become the defaults). `after`: the section it follows (a pack’s
 * section takes its place in the list); without it, or when that section isn’t there, it goes last.
 */
export function addSection(s: Section, o: { after?: string } = {}) {
  if (SECTIONS.some((x) => x.id === s.id)) throw new Error(`Settings already has a section "${s.id}"`);
  const at = o.after ? SECTIONS.findIndex((x) => x.id === o.after) : -1;
  if (at >= 0) SECTIONS.splice(at + 1, 0, s);
  else SECTIONS.push(s);
  for (const f of s.fields) DEFAULTS[f.key] = f.default;
  for (const w of watchers) w();
}
/** Take a section out again (a pack turned off). Its settings keep their stored values; their defaults go. */
export function removeSection(id: string) {
  const at = SECTIONS.findIndex((x) => x.id === id);
  if (at < 0) return;
  const [s] = SECTIONS.splice(at, 1);
  for (const f of s.fields) delete DEFAULTS[f.key];
  for (const w of watchers) w();
}
/** Called after each section is added (the store takes in its defaults). */
export const onSectionAdded = (cb: () => void) => void watchers.push(cb);
