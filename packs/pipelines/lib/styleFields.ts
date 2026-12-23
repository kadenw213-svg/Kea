// The edit style as step settings (Kea 0.150): the choice of preset and its Advanced overrides, shared by Direct a
// video's "Edit the cut" and Assemble video. Kept apart so both spec files can use it without importing each other.
import type { FieldSpec } from './types';
import { STYLE_PRESETS } from '../../../src/core/packs/api/videoStylePresets';

/**
 * The edit style choice (stylePresets.ts). Kea 0.151: the default is free (no preset): the AI decides the format from
 * the brief and the guidelines; a preset is an optional starting point. ("auto" from older pipelines means free.)
 */
export const STYLE_OPTIONS = [{ value: 'free', label: 'Free: from the brief and guidelines' }, ...STYLE_PRESETS.map((x) => ({ value: x.id, label: `Start from: ${x.label}` }))];
/** Advanced overrides of the edit style, shared by Edit the cut and Assemble video. */
export const STYLE_FIELDS: FieldSpec[] = [
  { key: 'stTransitions', type: 'select', label: 'Transitions', default: 'style', advanced: true, options: [{ value: 'style', label: 'The style’s or the AI’s (hard cuts unless motivated, one kind, limited)' }, { value: 'cuts', label: 'Hard cuts only' }, { value: 'dissolve', label: 'Dissolves' }, { value: 'whip', label: 'Whips and zooms' }, { value: 'slide', label: 'Slides' }, { value: 'flash', label: 'Flashes' }] },
  { key: 'stPer30', type: 'number', label: 'Most stylised transitions per 30 s', default: '', min: 0, max: 12, advanced: true, placeholder: 'Default: the style’s' },
  { key: 'stPunch', type: 'select', label: 'Punch-ins and pushes', default: 'style', advanced: true, options: [{ value: 'style', label: 'The style’s' }, { value: 'off', label: 'None' }] },
  { key: 'stCaptions', type: 'select', label: 'Caption look', default: 'style', advanced: true, options: [{ value: 'style', label: 'The style’s' }, { value: 'clean', label: 'Clean (sentence case, soft shadow)' }, { value: 'karaoke', label: 'Karaoke (the word being said lights up)' }, { value: 'pop', label: 'Pop (each word pops)' }, { value: 'highlight', label: 'Highlight box behind the word' }, { value: 'reveal', label: 'Words appear as said' }, { value: 'boxed', label: 'White on a dark box' }, { value: 'subtitle', label: 'Plain subtitles' }] },
  { key: 'stWords', type: 'number', label: 'Words per caption', default: '', min: 1, max: 10, advanced: true, placeholder: 'Default: the style’s' },
  { key: 'stFinish', type: 'select', label: 'Finishing effects (grain, glow, leaks, shake)', default: 'style', advanced: true, options: [{ value: 'style', label: 'The style’s' }, { value: 'off', label: 'None' }] },
  { key: 'stGrain', type: 'number', label: 'Film grain (0–100)', default: '', min: 0, max: 100, advanced: true, placeholder: 'Default: the style’s' },
  { key: 'stLook', type: 'number', label: 'Colour look strength (%)', default: '', min: 0, max: 100, advanced: true, placeholder: 'Default: the style’s (40–80%)' },
  { key: 'stSfx', type: 'toggle', label: 'Sound effects on transitions, supers and the end card', default: true, advanced: true },
  { key: 'stBeats', type: 'toggle', label: 'Cut on the music’s beat', default: true, advanced: true },
  { key: 'stSeed', type: 'number', label: 'Variety seed', default: 1, min: 1, max: 9999, advanced: true, help: 'The same number gives the same choices of transitions and moves; change it for a different variation.' }
];
/** The style overrides from those fields (only what was changed). Pure. */
export function styleOverrides(c: Record<string, any>): Record<string, any> {
  const o: Record<string, any> = {};
  const fam: Record<string, string[]> = { cuts: [], dissolve: ['dissolve'], whip: ['whip', 'zoom'], slide: ['slide'], flash: ['flash'] };
  if (c.stTransitions && c.stTransitions !== 'style') o.transitions = { allowed: fam[c.stTransitions] || [], ...(c.stTransitions === 'cuts' ? { per30: 0 } : {}) };
  if (c.stPer30 !== '' && c.stPer30 !== undefined && Number.isFinite(Number(c.stPer30))) o.transitions = { ...(o.transitions || {}), per30: Number(c.stPer30) };
  if (c.stPunch === 'off') Object.assign(o, { punchIn: null, push: 0, kenBurns: 0 });
  if (c.stCaptions && c.stCaptions !== 'style') o.captions = { look: c.stCaptions };
  if (Number(c.stWords) > 0) o.captions = { ...(o.captions || {}), words: Number(c.stWords), maxWords: Number(c.stWords) };
  if (c.stFinish === 'off') Object.assign(o, { finish: {}, shake: null, leakEvery: 0 });
  if (c.stGrain !== '' && c.stGrain !== undefined && Number.isFinite(Number(c.stGrain))) o.finish = { ...(o.finish || {}), grain: Number(c.stGrain) };
  if (c.stLook !== '' && c.stLook !== undefined && Number.isFinite(Number(c.stLook))) o.look = { amount: Math.max(0, Math.min(1, Number(c.stLook) / 100)) };
  if (c.stSfx === false) o.sfx = null;
  return o;
}

