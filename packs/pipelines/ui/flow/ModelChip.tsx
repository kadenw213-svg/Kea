// The model chip on a step's box (2026-12-11): which AI this one box runs on, and one click to change it for this box
// only (packs/pipelines/lib/stepModel.ts). Other boxes of the same type keep their own choice; "Default" follows the
// pipeline's Which AI does what, then Settings. An AI the box names that isn't connected on this PC shows "not connected
// here" on the chip, and the picker has the same Connect button as the step's settings.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Cpu, Sparkles, TerminalSquare, Check, CircleAlert } from 'lucide-react';
import { BrainPicker, useBrainEnv } from '../../../../src/core/packs/api/BrainPicker';
import { describeBrain, kindOf } from '../../../../src/core/packs/api/brains';
import { CLAUDE_CODE_MODELS, chipLabel, modelSlotOf, plainModelLabel, stepModelValue, type StepModelSlot } from '../../lib/stepModel';
import { specOf } from '../../lib/specs';
import type { Flow, FlowNode } from '../../lib/types';

/** The chip itself (no stores: rendered in tests). */
export function ModelChipView({ label, title, kind, missing, open, onOpen }: { label: string; title: string; kind: StepModelSlot['kind'] | 'own'; missing?: boolean; open?: boolean; onOpen?: (el: HTMLElement) => void }) {
  // (Not connected here: a warning mark in place of the icon, so the model's name keeps the room; the words are in the
  // tooltip and for screen readers, and the picker shows Connect.)
  const Icon = missing ? CircleAlert : kind === 'local' ? Cpu : kind === 'claude-code' ? TerminalSquare : Sparkles;
  return (
    <button
      type="button"
      className={`fl-model-chip ${missing ? 'missing' : ''} ${open ? 'open' : ''}`}
      title={title}
      aria-label={`Which AI for this box: ${label}${missing ? ', not connected here' : ''}`}
      aria-haspopup="dialog"
      aria-expanded={!!open}
      data-testid="flow-model-chip"
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onClick={(e) => (e.stopPropagation(), onOpen?.(e.currentTarget))}
    >
      <Icon size={11} />
      <span className="fl-model-chip-name">{label}</span>
    </button>
  );
}

function BrainChip({ node, flow, slot, onOpen, open }: { node: FlowNode; flow: Flow; slot: StepModelSlot; onOpen: (el: HTMLElement) => void; open: boolean }) {
  const env = useBrainEnv();
  const v = stepModelValue(node, slot);
  const st = describeBrain(v, { ...env, flowKinds: (flow.settings as any)?.ai }, slot.taskKind || kindOf(node.type)?.id);
  const label = chipLabel(st.label);
  const title = `${st.label}${st.sub ? ` · ${st.sub}` : ''}${st.connected ? '' : `. ${st.why}`}\nClick to pick the AI for this box only.`;
  return <ModelChipView label={label} title={title} kind="brain" missing={!st.connected} open={open} onOpen={onOpen} />;
}

/** The chip on a box, with its picker; nothing for a step that doesn't call an AI. */
export function ModelChip({ node, flow, onSet }: { node: FlowNode; flow: Flow; onSet: (key: string, value: string) => void }) {
  const slot = modelSlotOf(node);
  const [at, setAt] = useState<DOMRect | null>(null);
  if (!slot) return null;
  const open = (el: HTMLElement) => setAt((a) => (a ? null : el.getBoundingClientRect()));
  const value = stepModelValue(node, slot);
  return (
    <>
      {slot.kind === 'brain' ? (
        <BrainChip node={node} flow={flow} slot={slot} onOpen={open} open={!!at} />
      ) : (
        <ModelChipView label={plainModelLabel(slot, value)} title={`${plainModelLabel(slot, value)}\nClick to pick the model for this box only.`} kind={slot.kind} open={!!at} onOpen={open} />
      )}
      {at && createPortal(<ChipPopover node={node} flow={flow} slot={slot} value={value} at={at} onSet={(v) => onSet(slot.key, v)} onClose={() => setAt(null)} />, document.body)}
    </>
  );
}

function ChipPopover({ node, flow, slot, value, at, onSet, onClose }: { node: FlowNode; flow: Flow; slot: StepModelSlot; value: string; at: DOMRect; onSet: (v: string) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  // (Below the chip when there's more room there, else above it, anchored by its bottom edge so a list that grows as
  // models load never covers the chip; as tall as that side allows, scrolling inside. Never off the right edge.)
  const below = window.innerHeight - at.bottom - 14;
  const above = at.top - 14;
  const down = below >= Math.min(420, above);
  const [left, setLeft] = useState(at.left);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setLeft(Math.max(8, Math.min(at.left, window.innerWidth - el.offsetWidth - 8)));
    if (body.current) body.current.scrollTop = 0;
  }, [at]);
  const place = down ? { left, top: at.bottom + 6, maxHeight: Math.max(160, below) } : { left, bottom: window.innerHeight - at.top + 6, maxHeight: Math.max(160, above) };
  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (ref.current && !ref.current.contains(t) && !(t as HTMLElement).closest?.('.fl-model-chip')) onClose();
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('keydown', key);
    };
  }, [onClose]);
  const typeTitle = specOf(node.type)?.title || 'step';
  const list = (opts: { value: string; label: string }[]) => (
    <div className="fl-model-pop-list" role="listbox">
      {opts.map((o) => (
        <button key={o.value} type="button" role="option" aria-selected={o.value === value} className={`bp-opt ${o.value === value ? 'on' : ''}`} onClick={() => (onSet(o.value), onClose())}>
          <span className="bp-opt-main">
            <span className="bp-opt-name">
              {o.value === value && <Check size={13} className="bp-check" />}
              {o.label}
            </span>
          </span>
        </button>
      ))}
    </div>
  );
  return (
    <div ref={ref} className="fl-model-pop" role="dialog" aria-label={`Which AI for ${node.title}`} style={place} data-testid="flow-model-pop" onPointerDown={(e) => e.stopPropagation()}>
      <div className="fl-model-pop-head" title={node.title}>
        Which AI for “{node.title}”
      </div>
      <div className="fl-model-pop-help">Only this box. Other “{typeTitle}” boxes keep their own.</div>
      <div className="fl-model-pop-body" ref={body}>
      {slot.kind === 'brain' && <BrainPicker value={value} onChange={(v) => (onSet(v), onClose())} stepType={node.type} config={node.config} kind={slot.taskKind} flowKinds={(flow.settings as any)?.ai} startOpen />}
      {slot.kind === 'local' && list((slot.field.options || []).map((o) => ({ value: String(o.value), label: o.label })))}
      {slot.kind === 'claude-code' && (
        <>
          {list([...CLAUDE_CODE_MODELS, ...(value && !CLAUDE_CODE_MODELS.some((m) => m.value === value.toLowerCase()) ? [{ value, label: value }] : [])])}
          <div className="fl-model-pop-help">Runs as your own Claude Code. Any other model name can be typed in the step’s settings.</div>
        </>
      )}
      </div>
    </div>
  );
}
