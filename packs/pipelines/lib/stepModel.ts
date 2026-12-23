// Which AI a step runs on, chosen on its own box (2026-12-11). Every step that calls an AI keeps its model in its own
// config, so two boxes of the same type can run on different models: one asks on a cheap model, a later box (added by
// the person, taking the first one's answer) checks it on a stronger model with its own instructions. The canvas shows
// the choice as a small chip on the box (packs/pipelines/ui/flow/ModelChip.tsx); clicking it opens the picker for that box only.
// What a box with "Default" runs on is unchanged: the pipeline's own choice for its kind of task, else Which AI does
// what (Settings → Pipelines), else Claude (brains.ts kindDefault). A step's own choice always wins over both.
// Pure: no store, no window (tested in packs/pipelines/test/stepModel.test.mjs).
import { fieldShown, specOf } from './specs';
import { localModel } from './localModels';
import type { FieldSpec, FlowNode } from './types';

/**
 * Where a step keeps its AI:
 *   - brain: a "Which AI" field (BrainPicker: Default, Kea's AI, your Claude plan or API key, your own connections' models,
 *     the models on this PC);
 *   - local: a model Kea downloads to this PC ("AI on this PC");
 *   - claude-code: Ask Claude Code's model (Claude Code's own names: sonnet, opus…; empty is Claude Code's default).
 */
export interface StepModelSlot {
  key: string;
  kind: 'brain' | 'local' | 'claude-code';
  field: FieldSpec;
  /** The kind of task for "Default" (Which AI does what), when the field says (Compare's judge: judging). */
  taskKind?: string;
}

/** The AI choice a step has, or null for a step that doesn't call an AI (or whose AI field is hidden right now). */
export function modelSlotOf(node: Pick<FlowNode, 'type' | 'config'>): StepModelSlot | null {
  const spec = specOf(node.type);
  if (!spec) return null;
  const cfg = node.config || {};
  const brain = spec.fields.find((f) => f.type === 'model' && fieldShown(f, cfg));
  if (brain) return { key: brain.key, kind: 'brain', field: brain, ...(brain.key === 'judgeModel' ? { taskKind: 'judging' } : {}) };
  // (Only the text model: speech-to-text and reading pictures aren't "an AI that answers".)
  const local = spec.fields.find((f) => f.type === 'localmodel' && f.task === 'text' && fieldShown(f, cfg));
  if (local) return { key: local.key, kind: 'local', field: local };
  if (node.type === 'claude-session') {
    const f = spec.fields.find((x) => x.key === 'model');
    if (f) return { key: 'model', kind: 'claude-code', field: f };
  }
  return null;
}

/** The step's own value for its AI ('default' when it has none: an old pipeline, or never chosen). */
export function stepModelValue(node: Pick<FlowNode, 'type' | 'config'>, slot = modelSlotOf(node)): string {
  if (!slot) return '';
  const v = String(node.config?.[slot.key] ?? '').trim();
  if (slot.kind === 'brain') return v || 'default';
  if (slot.kind === 'local') return v || String(slot.field.default || '');
  return v;
}

/** Claude Code's model names the chip offers (any other name typed in the step still works). */
export const CLAUDE_CODE_MODELS = [
  { value: '', label: 'Claude Code’s default' },
  { value: 'sonnet', label: 'Sonnet' },
  { value: 'opus', label: 'Opus' },
  { value: 'haiku', label: 'Haiku' }
];

/** The chip's words for a local or Claude Code choice (a brain's come from describeBrain, which knows what's connected). */
export function plainModelLabel(slot: StepModelSlot, value: string): string {
  if (slot.kind === 'local') return localModel(value)?.label || value || 'Model on this PC';
  if (slot.kind === 'claude-code') {
    const known = CLAUDE_CODE_MODELS.find((m) => m.value === value.toLowerCase());
    return `Claude Code · ${known ? (known.value ? known.label : 'default') : value}`;
  }
  return value;
}

/** A shorter chip label: "Default (Writing → Claude)" reads "Default: Claude". */
export const chipLabel = (label: string) => label.replace(/^Default \((?:[^→()]*→\s*)?(.*)\)$/, 'Default: $1');
