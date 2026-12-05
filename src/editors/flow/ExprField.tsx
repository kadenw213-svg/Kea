// Expressions without code (Kea 0.133): a text box where {{ }} references show as named chips ("Write scripts › text")
// instead of code, an "Insert a value" picker listing what earlier steps gave (their fields, with sample values from
// the last run), and a live preview of the filled-in text under it. The raw {{ }} text stays available (Advanced:
// "Show references as raw text"), and that's what's stored either way.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Braces, X } from 'lucide-react';
import { fieldsOfItems, refFor, resolveText, type ExprContext } from '../../lib/pipelines/expr';
import { upstreamOf, inputsOf, topoOrder } from '../../lib/pipelines/graph';
import { inputItems } from '../../lib/pipelines/engine';
import type { Execution, Flow, FlowNode, Item } from '../../lib/pipelines/types';

/** What a reference is called on its chip. */
export function chipLabel(ref: string, flow: Flow): string {
  const e = ref.replace(/^\{\{\s*|\s*\}\}$/g, '').trim();
  const node = /^\$node\[\s*(["'])(.*?)\1\s*\]\.?(.*)$/.exec(e);
  const field = (rest: string) => (rest === 'text' || rest === '$text' ? 'text' : rest === 'files' ? 'files' : rest === 'count' ? 'how many' : rest.replace(/^json\./, '').replace(/^\$json\./, ''));
  if (node) {
    const n = flow.nodes.find((x) => x.id === node[2]) || flow.nodes.find((x) => x.title.toLowerCase() === node[2].toLowerCase());
    return `${n?.title || node[2]} › ${field(node[3] || 'text')}`;
  }
  if (e === '$now') return 'Now';
  if (e === '$today') return 'Today';
  if (e === '$index') return 'Item number';
  if (e === '$text') return 'Text coming in';
  if (e === '$files') return 'Files coming in';
  if (e === '$count') return 'How many items';
  if (e.startsWith('$json')) return `This item › ${e.slice(6) || 'all'}`;
  return e;
}

const REF = /\{\{[\s\S]*?\}\}/g;

/** The context references are filled in from, for a step, from a run shown (or nothing yet). */
export function exprContextFor(flow: Flow, run: Execution | null, nodeId: string): ExprContext | null {
  if (!run) return null;
  const outputs = Object.fromEntries(Object.entries(run.nodes).filter(([, r]) => r.status === 'done').map(([k, r]) => [k, r.items]));
  for (const [k, p] of Object.entries(flow.pins || {})) if (!outputs[k]) outputs[k] = p.items;
  return { items: inputItems(flow, run, nodeId), outputs, titles: Object.fromEntries(flow.nodes.map((n) => [n.title, n.id])) };
}

/** The values earlier steps offer, grouped: the item coming in, then each earlier step. */
export function offeredValues(flow: Flow, run: Execution | null, node: FlowNode) {
  const groups: { title: string; hint?: string; values: { ref: string; label: string; sample?: string }[] }[] = [];
  const direct = inputsOf(flow, node.id);
  const ins = run ? inputItems(flow, run, node.id) : [];
  const fromItems = (items: Item[], id?: string) => fieldsOfItems(items).map((f) => ({ ref: refFor(f.path, id), label: f.path.replace(/^json\./, ''), sample: f.sample }));
  if (direct.length) groups.push({ title: 'The item coming in', hint: 'Filled in for each item', values: ins.length ? fromItems(ins) : [{ ref: '{{ $text }}', label: 'text' }, { ref: '{{ $files }}', label: 'files' }] });
  let order: string[];
  try {
    order = topoOrder(flow);
  } catch {
    order = flow.nodes.map((n) => n.id);
  }
  const before = upstreamOf(flow, node.id);
  for (const id of order) {
    if (!before.has(id)) continue;
    const n = flow.nodes.find((x) => x.id === id)!;
    const items = run?.nodes[id]?.status === 'done' ? run.nodes[id].items : flow.pins?.[id]?.items || [];
    groups.push({ title: n.title, values: items.length ? fromItems(items, id) : [{ ref: refFor('text', id), label: 'text' }, { ref: refFor('files', id), label: 'files' }] });
  }
  groups.push({ title: 'Date and place', values: [{ ref: '{{ $now }}', label: 'now (date and time)' }, { ref: '{{ $today }}', label: 'today' }, { ref: '{{ $index }}', label: 'item number (from 0)' }] });
  return groups;
}

function ValuePicker({ flow, run, node, at, onPick, onClose }: { flow: Flow; run: Execution | null; node: FlowNode; at: { x: number; y: number }; onPick: (ref: string) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState('');
  const [pos, setPos] = useState({ left: at.x, top: at.y });
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (r) setPos({ left: Math.max(8, Math.min(at.x, window.innerWidth - r.width - 8)), top: Math.max(8, Math.min(at.y, window.innerHeight - r.height - 8)) });
  }, [at.x, at.y]);
  useEffect(() => {
    const down = (e: PointerEvent) => !(e.target instanceof Node && ref.current?.contains(e.target)) && onClose();
    window.addEventListener('pointerdown', down, true);
    return () => window.removeEventListener('pointerdown', down, true);
  }, [onClose]);
  const groups = offeredValues(flow, run, node)
    .map((g) => ({ ...g, values: g.values.filter((v) => !q || `${g.title} ${v.label} ${v.sample || ''}`.toLowerCase().includes(q.toLowerCase())) }))
    .filter((g) => g.values.length);
  return (
    <div className="fl-vpick" ref={ref} style={pos} onKeyDown={(e) => e.key === 'Escape' && onClose()} data-testid="flow-value-picker">
      <div className="fl-picker-search">
        <Braces size={14} />
        <input autoFocus placeholder="Insert a value from an earlier step" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="fl-vpick-list">
        {groups.map((g) => (
          <div key={g.title} className="fl-vpick-group">
            <div className="fl-picker-cat">
              {g.title}
              {g.hint && <span className="fl-help"> · {g.hint}</span>}
            </div>
            {g.values.map((v) => (
              <button key={v.ref} className="fl-vpick-item" onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(v.ref)} title={v.ref}>
                <span className="fl-ref-chip">{v.label}</span>
                {v.sample !== undefined && <span className="fl-vpick-sample">{v.sample || '(empty)'}</span>}
              </button>
            ))}
          </div>
        ))}
        {!run && <div className="fl-help fl-vpick-note">Run the pipeline (or a test run) to see each step’s own fields here.</div>}
      </div>
    </div>
  );
}

/** A chip editor's node as stored text: a chip is its whole reference, a line break 
. */
const walkNode = (n: Node): string => {
  if (n.nodeType === Node.TEXT_NODE) return (n.textContent || '').replace(/ /g, ' ');
  const el = n as HTMLElement;
  if (el.dataset?.ref) return el.dataset.ref;
  if (el.tagName === 'BR') return '\n';
  const inner = [...el.childNodes].map(walkNode).join('');
  return el.tagName === 'DIV' || el.tagName === 'P' ? `\n${inner}` : inner;
};

/** Where each setting's caret was last (by step and setting), so an inserted value goes there. */
const carets = new Map<string, { start: number; end: number }>();

/** Text with {{ }} references drawn as chips. Edits keep the stored text exact. */
function ChipEditor({ value, onChange, flow, multiline, placeholder, insertRef, caretKey }: { value: string; onChange: (v: string) => void; flow: Flow; multiline?: boolean; placeholder?: string; insertRef: React.MutableRefObject<((ref: string) => void) | null>; caretKey?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const last = useRef<string | null>(null);
  const caret = useRef<{ start: number; end: number } | null>(null);
  const render = (text: string) => {
    const el = box.current;
    if (!el) return;
    el.textContent = '';
    let i = 0;
    for (const m of text.matchAll(REF)) {
      if (m.index! > i) el.appendChild(document.createTextNode(text.slice(i, m.index)));
      el.appendChild(chip(m[0]));
      i = m.index! + m[0].length;
    }
    if (i < text.length) el.appendChild(document.createTextNode(text.slice(i)));
  };
  const chip = (ref: string) => {
    const s = document.createElement('span');
    s.className = 'fl-ref-chip';
    s.contentEditable = 'false';
    s.dataset.ref = ref;
    s.textContent = chipLabel(ref, flow);
    s.title = ref;
    return s;
  };
  const read = (): string => [...(box.current?.childNodes || [])].map(walkNode).join('');
  useEffect(() => {
    if (value !== last.current) {
      render(value);
      last.current = value;
    }
  });
  const emit = () => {
    const v = read();
    last.current = v;
    onChange(v);
  };
  // Where the caret was last, as an offset in the stored text (a chip counts as its whole reference). Kept as a number,
  // not a DOM range, so it survives the box being redrawn (an undo, the value changing, the panel re-opening this
  // step); kept per setting when the field has a key. (Kea P9: before, a value went in at the end unless the box had
  // just been clicked.)
  const offsetAt = (node: Node, off: number): number => {
    const el = box.current!;
    const r = document.createRange();
    r.setStart(el, 0);
    r.setEnd(node, off);
    return [...r.cloneContents().childNodes].map(walkNode).join('').length;
  };
  const keep = () => {
    const s = window.getSelection();
    if (s && s.rangeCount && box.current?.contains(s.getRangeAt(0).startContainer)) {
      const a = s.getRangeAt(0);
      caret.current = { start: offsetAt(a.startContainer, a.startOffset), end: offsetAt(a.endContainer, a.endOffset) };
      if (caretKey) carets.set(caretKey, caret.current);
    }
  };
  useEffect(() => {
    const on = () => keep();
    document.addEventListener('selectionchange', on);
    return () => document.removeEventListener('selectionchange', on);
  });
  /** Put the caret at an offset in the stored text. */
  const place = (offset: number) => {
    const el = box.current;
    if (!el) return;
    let left = offset;
    const r = document.createRange();
    let done = false;
    for (const n of [...el.childNodes]) {
      const len = walkNode(n).length;
      if (n.nodeType === Node.TEXT_NODE && left <= len) {
        r.setStart(n, left);
        done = true;
        break;
      }
      if (left < len) {
        r.setStartBefore(n);
        done = true;
        break;
      }
      left -= len;
      if (left === 0) {
        r.setStartAfter(n);
        done = true;
        break;
      }
    }
    if (!done) {
      r.selectNodeContents(el);
      r.collapse(false);
    }
    r.collapse(true);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(r);
  };
  insertRef.current = (ref: string) => {
    const el = box.current;
    if (!el) return;
    const v = read();
    const at = caret.current || (caretKey ? carets.get(caretKey) : undefined);
    const start = Math.max(0, Math.min(v.length, at?.start ?? v.length));
    const end = Math.max(start, Math.min(v.length, at?.end ?? start));
    const next = `${v.slice(0, start)}${ref} ${v.slice(end)}`;
    render(next);
    last.current = next;
    onChange(next);
    el.focus();
    const after = start + ref.length + 1;
    place(after);
    caret.current = { start: after, end: after };
    if (caretKey) carets.set(caretKey, caret.current);
  };
  return (
    <div
      ref={box}
      className={`input fl-chips ${multiline ? 'multi' : ''}`}
      contentEditable
      suppressContentEditableWarning
      data-placeholder={placeholder || ''}
      onInput={emit}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !multiline) e.preventDefault();
        else if (e.key === 'Enter') {
          e.preventDefault();
          document.execCommand('insertText', false, '\n');
        }
      }}
      onPaste={(e) => {
        e.preventDefault();
        document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
      }}
    />
  );
}

/** A setting that may use {{ }} references: chips (or raw text), the value picker, and a live preview. */
export function ExprField({ value, onChange, flow, run, node, multiline, raw, placeholder, rows = 3, caretKey }: { value: string; onChange: (v: string, coalesce?: boolean) => void; flow: Flow; run: Execution | null; node: FlowNode; multiline?: boolean; raw?: boolean; placeholder?: string; rows?: number; caretKey?: string }) {
  const [pick, setPick] = useState<{ x: number; y: number } | null>(null);
  const insertRef = useRef<((ref: string) => void) | null>(null);
  const ta = useRef<HTMLTextAreaElement & HTMLInputElement>(null);
  const ctx = useMemo(() => exprContextFor(flow, run, node.id), [flow, run, node.id]);
  const preview = useMemo(() => (ctx && /\{\{/.test(value || '') ? resolveText(value, ctx) : null), [ctx, value]);
  const insert = (ref: string) => {
    if (!raw && insertRef.current) return insertRef.current(ref);
    const el = ta.current;
    const v = String(value || '');
    const at = el ? el.selectionStart ?? v.length : v.length;
    const end = el ? el.selectionEnd ?? at : at;
    onChange(`${v.slice(0, at)}${ref}${v.slice(end)}`);
    setTimeout(() => {
      el?.focus();
      el?.setSelectionRange(at + ref.length, at + ref.length);
    });
  };
  return (
    <div className="fl-expr">
      <div className="fl-expr-row">
        {raw ? (
          multiline ? (
            <textarea ref={ta} className="input fl-text" rows={rows} placeholder={placeholder} value={String(value ?? '')} onChange={(e) => onChange(e.target.value, true)} />
          ) : (
            <input ref={ta} className="input" placeholder={placeholder} value={String(value ?? '')} onChange={(e) => onChange(e.target.value, true)} />
          )
        ) : (
          <ChipEditor value={String(value ?? '')} onChange={(v) => onChange(v, true)} flow={flow} multiline={multiline} placeholder={placeholder} insertRef={insertRef} caretKey={caretKey} />
        )}
        <button
          className="icon-btn sm fl-insert"
          title="Insert a value from an earlier step"
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => {
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            setPick({ x: r.left - 260, y: r.bottom + 4 });
          }}
          data-testid="flow-insert-value"
        >
          <Braces size={14} />
        </button>
      </div>
      {preview && (
        <div className={`fl-preview ${preview.problems.length ? 'bad' : ''}`} title="Filled in from the run shown">
          <span className="fl-preview-k">Preview</span> {preview.problems.length ? preview.problems[0] : preview.text.slice(0, 300) || '(empty)'}
        </div>
      )}
      {pick && (
        <ValuePicker
          flow={flow}
          run={run}
          node={node}
          at={pick}
          onClose={() => setPick(null)}
          onPick={(r) => {
            insert(r);
            setPick(null);
          }}
        />
      )}
    </div>
  );
}

/** A small "x" to clear (used by rows). */
export const ClearBtn = ({ onClick, title }: { onClick: () => void; title: string }) => (
  <button className="icon-btn sm" title={title} onClick={onClick}>
    <X size={13} />
  </button>
);
