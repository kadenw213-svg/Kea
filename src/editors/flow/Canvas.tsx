// The pipeline canvas (Kea 0.133): n8n-style rounded step cards with a category-coloured icon badge, a one-line summary
// and the step's "for each item / once with all" choice; an input dot per input and an output dot per output (If's
// Yes/No, Route by's rules), each output with a + to add the next step; clean curved links that show how many items
// went down them after a run; sticky notes; multi-select (Shift/Ctrl+click, Shift+drag a box); pan (drag the
// background, or the wheel), zoom (Ctrl+wheel, or the buttons) and a minimap. Links are made by dragging from an output
// dot to another step (or one of its inputs); dropping on empty canvas opens the node picker there and links the new
// step.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, CircleAlert, Hand, Loader2, Maximize, Minus, Pin, Plus, Repeat, SkipForward, X, Layers } from 'lucide-react';
import { portsOf, runsEach, specOf } from '../../lib/pipelines/specs';
import { variantsOf } from '../../lib/pipelines/variants';
import type { Execution, Flow, FlowEdge, FlowNode, NodeStatus, StickyNote } from '../../lib/pipelines/types';
import type { Problem } from '../../lib/pipelines/graph';
import { NodeIcon, colorOf } from './icons';

export const CARD_W = 248;
const PORT_GAP = 30;
/** A step card's height: room for its summary and badges, and for every port. */
export const cardH = (n: FlowNode) => {
  const p = portsOf(n.type, n.config);
  return Math.max(100, 34 + Math.max(p.inputs.length, p.outputs.length) * PORT_GAP);
};
/** Where a port sits on a card (relative to the card's top). */
export function portY(n: FlowNode, side: 'in' | 'out', port: string) {
  const p = portsOf(n.type, n.config);
  const list = side === 'in' ? p.inputs : p.outputs;
  const i = Math.max(0, list.findIndex((x) => x.id === port));
  const h = cardH(n);
  return list.length <= 1 ? h / 2 : h / 2 + (i - (list.length - 1) / 2) * PORT_GAP;
}

export interface View {
  x: number;
  y: number;
  z: number;
}
export interface Selection {
  nodes: Set<string>;
  notes: Set<string>;
  edge: string | null;
}
export const emptySel = (): Selection => ({ nodes: new Set(), notes: new Set(), edge: null });

const STATUS_LABEL: Record<NodeStatus, string> = { waiting: 'Waiting', running: 'Running', done: 'Done', needs: 'Needs you', failed: 'Failed', skipped: 'Skipped' };
function StatusIcon({ s }: { s: NodeStatus }) {
  if (s === 'running') return <Loader2 size={13} className="spin-slow" />;
  if (s === 'done') return <Check size={13} />;
  if (s === 'needs') return <Hand size={13} />;
  if (s === 'failed') return <CircleAlert size={13} />;
  if (s === 'skipped') return <SkipForward size={13} />;
  return <span className="fl-dot-wait" />;
}
export { STATUS_LABEL, StatusIcon };

const curve = (ax: number, ay: number, bx: number, by: number) => {
  const dx = Math.max(60, Math.abs(bx - ax) / 2);
  return `M ${ax} ${ay} C ${ax + dx} ${ay}, ${bx - dx} ${by}, ${bx} ${by}`;
};
/** A point on a link's curve (t from 0 at its start to 1 at its end). */
export const pointOn = (ax: number, ay: number, bx: number, by: number, t: number) => {
  const dx = Math.max(60, Math.abs(bx - ax) / 2);
  const u = 1 - t;
  const x = u * u * u * ax + 3 * u * u * t * (ax + dx) + 3 * u * t * t * (bx - dx) + t * t * t * bx;
  const y = u * u * u * ay + 3 * u * u * t * ay + 3 * u * t * t * by + t * t * t * by;
  return { x, y };
};
/** A link's key (selection, hover): from.port>to.port. */
export const edgeKey = (e: FlowEdge) => `${e.from}.${e.fromPort || 'out'}>${e.to}.${e.toPort || 'in'}`;

/** Very small Markdown for notes: # headings, **bold**, *italic*, - lists. */
function NoteText({ text }: { text: string }) {
  const inline = (s: string, k: number) =>
    s.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g).map((p, i) => (p.startsWith('**') && p.endsWith('**') && p.length > 4 ? <b key={`${k}-${i}`}>{p.slice(2, -2)}</b> : p.startsWith('*') && p.endsWith('*') && p.length > 2 ? <i key={`${k}-${i}`}>{p.slice(1, -1)}</i> : p));
  return (
    <>
      {text.split('\n').map((l, i) => {
        const h = /^(#{1,3})\s+(.*)$/.exec(l);
        if (h) return <div key={i} className={`fl-note-h h${h[1].length}`}>{inline(h[2], i)}</div>;
        if (/^\s*[-*]\s+/.test(l)) return <div key={i} className="fl-note-li">• {inline(l.replace(/^\s*[-*]\s+/, ''), i)}</div>;
        return <div key={i}>{l ? inline(l, i) : ' '}</div>;
      })}
    </>
  );
}

/** A card's summary in plain words: {{ $json.fromName }} reads as ‹fromName›, {{ $text }} as ‹the text›. */
export function readable(text: string): string {
  return String(text || '').replace(/\{\{\s*([^}]*?)\s*\}\}/g, (_m, e: string) => {
    const last = e.match(/\.([A-Za-z_][\w]*)\s*$/) || e.match(/\[["']([^"']+)["']\]\s*$/);
    return `‹${e.trim() === '$text' ? 'the text' : last ? last[1] : e.replace(/^\$/, '').trim() || '…'}›`;
  }).replace(/\{\{[^}]*$/, '…');
}

export function Canvas({
  flow,
  run,
  problems,
  sel,
  onSelect,
  view,
  setView,
  onMove,
  onConnect,
  onRemoveEdge,
  onAddAt,
  onNote,
  onOpen,
  empty,
  fitRef,
  toWorldRef,
  cardExtra,
  headExtra,
  nodeChip,
  coverRight = 0,
  readOnly = false
}: {
  flow: Flow;
  run: Execution | null;
  problems: Problem[];
  sel: Selection;
  onSelect: (s: Selection) => void;
  view: View;
  setView: (v: View | ((v: View) => View)) => void;
  /** Positions while dragging (live) and when let go (`done`: one undo step). */
  onMove: (nodes: Record<string, { x: number; y: number }>, notes: Record<string, { x: number; y: number }>, done: boolean) => void;
  onConnect: (e: FlowEdge) => void;
  onRemoveEdge: (e: FlowEdge) => void;
  /** Open the node picker at a screen point, for a new step at a canvas point (linked after `from`'s `port`). */
  onAddAt: (screen: { x: number; y: number }, at: { x: number; y: number }, from?: string, port?: string) => void;
  /** Change a note (text, size, colour); `done` false while resizing. */
  onNote: (id: string, patch: Partial<StickyNote>, done: boolean) => void;
  /** Double-click a step: show its data. */
  onOpen?: (id: string) => void;
  /** Drawn under a step's card (a trigger's status: TriggerBar.tsx). */
  cardExtra?: (n: FlowNode) => React.ReactNode;
  /** A small mark in any step's title row (a missing connection: NeedsHere.tsx ConnMark). */
  headExtra?: (n: FlowNode) => React.ReactNode;
  /** The box's model chip (which AI this one step runs on: ModelChip.tsx), or nothing for a step without an AI. */
  nodeChip?: (n: FlowNode) => React.ReactNode;
  empty?: React.ReactNode;
  /** Set to the canvas's "fit everything in view" (`readable`: never smaller than 80%, from the left). */
  fitRef?: React.MutableRefObject<((readable?: boolean) => void) | null>;
  /** Set to "screen point → canvas point". */
  toWorldRef?: React.MutableRefObject<((x: number, y: number) => { x: number; y: number }) | null>;
  /** How much of the canvas's right side a drawer covers (the side panel in a narrow editor): fitting leaves it out. */
  coverRight?: number;
  /** The map (Kea 0.193, the default view): no dragging, linking, adding or note editing; a click on a step is onOpen. */
  readOnly?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ from: string; port: string; x: number; y: number } | null>(null);
  const [band, setBand] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [hoverEdge, setHoverEdge] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  // The canvas's size, so the minimap hides when the run log or a narrow window makes it small (it was measured only
  // when the view moved, so it stayed over the steps after the run log opened. UI audit 2026-12-11).
  const [hostSize, setHostSize] = useState('');
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setHostSize(`${el.clientWidth}x${el.clientHeight}`));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const toWorld =(cx: number, cy: number) => {
    const r = host.current!.getBoundingClientRect();
    return { x: (cx - r.left - view.x) / view.z, y: (cy - r.top - view.y) / view.z };
  };
  if (toWorldRef) toWorldRef.current = toWorld;
  const byId = useMemo(() => new Map(flow.nodes.map((n) => [n.id, n])), [flow.nodes]);
  const linkedOut = useMemo(() => new Set(flow.edges.map((e) => `${e.from}.${e.fromPort || 'out'}`)), [flow.edges]);
  const badNodes = useMemo(() => new Set(problems.filter((p) => p.level === 'error' && p.node).map((p) => p.node!)), [problems]);

  // Wheel: pan; Ctrl+wheel: zoom around the pointer.
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement)?.closest?.('.fl-note textarea')) return;
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const r = el.getBoundingClientRect();
        const px = e.clientX - r.left;
        const py = e.clientY - r.top;
        setView((v) => {
          const z = Math.min(2, Math.max(0.25, v.z * Math.exp(-e.deltaY * 0.0015)));
          return { z, x: px - ((px - v.x) / v.z) * z, y: py - ((py - v.y) / v.z) * z };
        });
      } else setView((v) => ({ ...v, x: v.x - (e.shiftKey ? e.deltaY : e.deltaX), y: v.y - (e.shiftKey ? 0 : e.deltaY) }));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [setView]);

  // Background: drag to pan; Shift+drag to select with a box.
  const startBg = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.button !== 1) return;
    setEditing(null);
    if (e.shiftKey && e.button === 0) {
      const p = toWorld(e.clientX, e.clientY);
      setBand({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
      const move = (ev: PointerEvent) => {
        const q = toWorld(ev.clientX, ev.clientY);
        setBand({ x0: p.x, y0: p.y, x1: q.x, y1: q.y });
      };
      const up = (ev: PointerEvent) => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        const q = toWorld(ev.clientX, ev.clientY);
        const [x0, x1] = [Math.min(p.x, q.x), Math.max(p.x, q.x)];
        const [y0, y1] = [Math.min(p.y, q.y), Math.max(p.y, q.y)];
        const nodes = new Set(sel.nodes);
        for (const n of flow.nodes) if (n.x < x1 && n.x + CARD_W > x0 && n.y < y1 && n.y + cardH(n) > y0) nodes.add(n.id);
        const notes = new Set(sel.notes);
        for (const n of flow.notes || []) if (n.x < x1 && n.x + n.w > x0 && n.y < y1 && n.y + n.h > y0) notes.add(n.id);
        setBand(null);
        onSelect({ nodes, notes, edge: null });
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      return;
    }
    onSelect({ nodes: new Set(), notes: new Set(), edge: null });
    const sx = e.clientX;
    const sy = e.clientY;
    const v0 = view;
    const move = (ev: PointerEvent) => setView({ ...v0, x: v0.x + ev.clientX - sx, y: v0.y + ev.clientY - sy });
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  /** Press on a step or a note: select it (Shift/Ctrl adds), and drag everything selected. */
  const startItem = (e: React.PointerEvent, kind: 'node' | 'note', id: string) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const add = e.shiftKey || e.ctrlKey || e.metaKey;
    const has = kind === 'node' ? sel.nodes.has(id) : sel.notes.has(id);
    let next: Selection;
    if (add) {
      const s = { nodes: new Set(sel.nodes), notes: new Set(sel.notes), edge: null };
      if (has) (kind === 'node' ? s.nodes : s.notes).delete(id);
      else (kind === 'node' ? s.nodes : s.notes).add(id);
      next = s;
    } else next = has ? sel : { nodes: new Set(kind === 'node' ? [id] : []), notes: new Set(kind === 'note' ? [id] : []), edge: null };
    onSelect(next);
    if (readOnly) return;
    const sx = e.clientX;
    const sy = e.clientY;
    const nodes = flow.nodes.filter((n) => next.nodes.has(n.id));
    const notes = (flow.notes || []).filter((n) => next.notes.has(n.id));
    let moved = false;
    const at = (ev: PointerEvent) => {
      const dx = (ev.clientX - sx) / view.z;
      const dy = (ev.clientY - sy) / view.z;
      return [Object.fromEntries(nodes.map((n) => [n.id, { x: Math.round(n.x + dx), y: Math.round(n.y + dy) }])), Object.fromEntries(notes.map((n) => [n.id, { x: Math.round(n.x + dx), y: Math.round(n.y + dy) }]))] as const;
    };
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) < 4) return;
      moved = true;
      const [a, b] = at(ev);
      onMove(a, b, false);
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (moved) {
        const [a, b] = at(ev);
        onMove(a, b, true);
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const startLink = (e: React.PointerEvent, n: FlowNode, port: string) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const p = toWorld(e.clientX, e.clientY);
    setDrag({ from: n.id, port, ...p });
    const move = (ev: PointerEvent) => setDrag({ from: n.id, port, ...toWorld(ev.clientX, ev.clientY) });
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setDrag(null);
      const el = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
      const inPort = el?.closest('[data-in-port]')?.getAttribute('data-in-port');
      const target = el?.closest('[data-node]')?.getAttribute('data-node');
      if (target && target !== n.id) {
        const t = byId.get(target);
        const ins = t ? portsOf(t.type, t.config).inputs : [];
        // Dropped on a card: its first input that's still free (Merge's Input 2 after Input 1).
        const toPort = inPort || ins.find((p) => !flow.edges.some((x) => x.to === target && (x.toPort || 'in') === p.id))?.id || ins[0]?.id || 'in';
        onConnect({ from: n.id, to: target, ...(port !== 'out' ? { fromPort: port } : {}), ...(toPort !== 'in' ? { toPort } : {}) });
      } else if (!target && host.current?.contains(el)) {
        const w = toWorld(ev.clientX, ev.clientY);
        onAddAt({ x: ev.clientX, y: ev.clientY }, { x: w.x, y: w.y - 50 }, n.id, port);
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const startResize = (e: React.PointerEvent, n: StickyNote) => {
    e.stopPropagation();
    e.preventDefault();
    const sx = e.clientX;
    const sy = e.clientY;
    const size = (ev: PointerEvent) => ({ w: Math.max(140, Math.round(n.w + (ev.clientX - sx) / view.z)), h: Math.max(80, Math.round(n.h + (ev.clientY - sy) / view.z)) });
    const move = (ev: PointerEvent) => onNote(n.id, size(ev), false);
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      onNote(n.id, size(ev), true);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const bounds = () => {
    const xs = [...flow.nodes.map((n) => n.x), ...(flow.notes || []).map((n) => n.x)];
    const ys = [...flow.nodes.map((n) => n.y), ...(flow.notes || []).map((n) => n.y)];
    const xe = [...flow.nodes.map((n) => n.x + CARD_W), ...(flow.notes || []).map((n) => n.x + n.w)];
    const ye = [...flow.nodes.map((n) => n.y + cardH(n)), ...(flow.notes || []).map((n) => n.y + n.h)];
    return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xe), maxY: Math.max(...ye) };
  };
  /** Fit everything in view (never larger than 100%, so text stays the size it's meant to be). */
  const fit = (readable = false) => {
    const el = host.current;
    if (!el || (!flow.nodes.length && !flow.notes?.length)) return setView({ x: 40, y: 20, z: 1 });
    const box = el.getBoundingClientRect();
    const r = { width: Math.max(240, box.width - coverRight), height: box.height };
    const b = bounds();
    const w = b.maxX - b.minX + 120;
    const h = b.maxY - b.minY + 100;
    const z = Math.min(1, Math.max(0.25, Math.min(r.width / w, r.height / h)));
    // On opening: text stays readable; a big pipeline starts at its left end instead of shrinking to fit.
    if (readable && z < 0.8) return setView({ z: 0.85, x: 70 - b.minX * 0.85, y: Math.max(50, (r.height - (b.maxY - b.minY) * 0.85) / 2) - b.minY * 0.85 });
    setView({ z, x: (r.width - (b.maxX - b.minX) * z) / 2 - b.minX * z, y: (r.height - (b.maxY - b.minY) * z) / 2 - b.minY * z });
  };
  if (fitRef) fitRef.current = fit;

  // The minimap: every step as a block, and the part on screen.
  const mini = useMemo(() => {
    if (!flow.nodes.length || !host.current) return null;
    const r = host.current.getBoundingClientRect();
    const b = bounds();
    const minX = Math.min(b.minX, -view.x / view.z);
    const minY = Math.min(b.minY, -view.y / view.z);
    const maxX = Math.max(b.maxX, (r.width - view.x) / view.z);
    const maxY = Math.max(b.maxY, (r.height - view.y) / view.z);
    return { minX, minY, w: maxX - minX, h: maxY - minY, vw: r.width / view.z, vh: r.height / view.z, vx: -view.x / view.z, vy: -view.y / view.z, rw: r.width, rh: r.height };
  }, [flow.nodes, flow.notes, view, hostSize]);

  /** How many items went down a link in the run shown. */
  const countOn = (e: FlowEdge): number | null => {
    const st = run?.nodes[e.from];
    if (!st || st.status !== 'done') return null;
    const port = e.fromPort || 'out';
    return st.ports ? (st.ports[port] || []).length : port === 'out' ? st.items.length : 0;
  };

  return (
    <div className={`fl-canvas ${readOnly ? 'ro' : ''}`} ref={host} onPointerDown={startBg} style={{ backgroundPosition: `${view.x}px ${view.y}px`, backgroundSize: `${24 * view.z}px ${24 * view.z}px` }} data-testid="flow-canvas">
      <div className="fl-world" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})` }}>
        {(flow.notes || []).map((n) => (
          <div
            key={n.id}
            className={`fl-note c-${n.color || 'yellow'} ${sel.notes.has(n.id) ? 'on' : ''}`}
            style={{ left: n.x, top: n.y, width: n.w, height: n.h }}
            data-note={n.id}
            onPointerDown={(e) => editing !== n.id && startItem(e, 'note', n.id)}
            onDoubleClick={(e) => (e.stopPropagation(), !readOnly && setEditing(n.id))}
            title={editing === n.id || readOnly ? '' : 'Double-click to write'}
          >
            {editing === n.id ? (
              <textarea autoFocus className="fl-note-edit" defaultValue={n.text} onPointerDown={(e) => e.stopPropagation()} onBlur={(e) => (setEditing(null), e.target.value !== n.text && onNote(n.id, { text: e.target.value }, true))} onKeyDown={(e) => e.key === 'Escape' && (e.currentTarget as HTMLTextAreaElement).blur()} />
            ) : (
              <div className="fl-note-text">{n.text ? <NoteText text={n.text} /> : <span className="fl-note-empty">{readOnly ? '' : 'Double-click to write a note'}</span>}</div>
            )}
            {!readOnly && <span className="fl-note-size" onPointerDown={(e) => startResize(e, n)} title="Drag to resize" />}
          </div>
        ))}
        <svg className="fl-edges" width="1" height="1">
          {flow.edges.map((e) => {
            const a = byId.get(e.from);
            const b = byId.get(e.to);
            if (!a || !b) return null;
            const k = edgeKey(e);
            const d = curve(a.x + CARD_W, a.y + portY(a, 'out', e.fromPort || 'out'), b.x, b.y + portY(b, 'in', e.toPort || 'in'));
            const st = run?.nodes[e.from]?.status;
            const on = sel.edge === k;
            const n = countOn(e);
            return (
              <g key={k} className={`fl-edge ${on ? 'on' : ''} ${st === 'done' && n ? 'done' : ''} ${n === 0 ? 'none' : ''} ${run?.nodes[e.to]?.status === 'running' ? 'flowing' : ''}`}>
                <path d={d} className="fl-edge-hit" onPointerDown={(ev) => (ev.stopPropagation(), onSelect({ nodes: new Set(), notes: new Set(), edge: k }))} onPointerEnter={() => setHoverEdge(k)} onPointerLeave={() => setHoverEdge((h) => (h === k ? null : h))} />
                <path d={d} className="fl-edge-line" markerEnd="url(#fl-arrow)" />
              </g>
            );
          })}
          <defs>
            <marker id="fl-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M 0 1 L 9 5 L 0 9 z" className="fl-arrow" />
            </marker>
          </defs>
          {drag &&
            (() => {
              const a = byId.get(drag.from)!;
              return <path className="fl-edge-line drafting" d={curve(a.x + CARD_W, a.y + portY(a, 'out', drag.port), drag.x, drag.y)} />;
            })()}
        </svg>
        {flow.edges.map((e) => {
          const a = byId.get(e.from);
          const b = byId.get(e.to);
          if (!a || !b) return null;
          const k = edgeKey(e);
          const n = countOn(e);
          const mx = (a.x + CARD_W + b.x) / 2;
          const my = (a.y + portY(a, 'out', e.fromPort || 'out') + b.y + portY(b, 'in', e.toPort || 'in')) / 2;
          // (The count sits on the link two thirds of the way along, below it: at the middle, above the line, it covered
          // the output names of a step with several outputs (AI: Classify's classes). Pipelines audit 2026-12-09.)
          const at = pointOn(a.x + CARD_W, a.y + portY(a, 'out', e.fromPort || 'out'), b.x, b.y + portY(b, 'in', e.toPort || 'in'), 0.68);
          return (
            <span key={k}>
              {/* (Not on a short link between two cards side by side: it would sit under them. The run log has it.) */}
              {n !== null && b.x - (a.x + CARD_W) >= 100 && (
                <span className={`fl-count ${n ? '' : 'zero'}`} style={{ left: at.x, top: at.y + 5 }} title={`${n} item${n === 1 ? '' : 's'} went this way in the run shown`}>
                  {n} item{n === 1 ? '' : 's'}
                </span>
              )}
              {!readOnly && (sel.edge === k || hoverEdge === k) && (
                <button className="fl-edge-x" style={{ left: mx - 11, top: my - 11 + (n !== null ? 12 : 0) }} title="Remove this link" onPointerDown={(ev) => ev.stopPropagation()} onPointerEnter={() => setHoverEdge(k)} onClick={() => onRemoveEdge(e)}>
                  <X size={12} />
                </button>
              )}
            </span>
          );
        })}
        {flow.nodes.map((n) => {
          const spec = specOf(n.type);
          const st = run?.nodes[n.id];
          const color = colorOf(n.type);
          const ports = portsOf(n.type, n.config);
          const h = cardH(n);
          const each = spec?.each ? runsEach(n.type, n.config) : null;
          const times = st?.inCount;
          const chip = nodeChip?.(n);
          return (
            <div
              key={n.id}
              data-node={n.id}
              className={`fl-node ${sel.nodes.has(n.id) ? 'on' : ''} ${st ? `st-${st.status}` : ''} ${st?.empty ? 'empty' : ''} ${badNodes.has(n.id) && !st ? 'bad' : ''} ${spec?.category === 'trigger' ? 'trigger' : ''} ${spec?.category === 'human' ? 'human' : ''}`}
              style={{ left: n.x, top: n.y, width: CARD_W, height: h, ['--cat' as any]: color }}
              onPointerDown={(e) => startItem(e, 'node', n.id)}
              onDoubleClick={(e) => (e.stopPropagation(), onOpen?.(n.id))}
              onClick={readOnly ? (e) => (e.stopPropagation(), onOpen?.(n.id)) : undefined}
            >
              {!readOnly && ports.inputs.map((p) => (
                <span key={p.id} className="fl-port in" data-in-port={p.id} style={{ top: portY(n, 'in', p.id) }} title={p.label}>
                  {ports.inputs.length > 1 && <span className="fl-port-label in">{p.label}</span>}
                </span>
              ))}
              <div className="fl-node-head">
                <span className="fl-badge" style={{ background: color }}>
                  <NodeIcon type={n.type} size={17} />
                </span>
                <span className="fl-node-title" title={n.title}>
                  {n.title}
                </span>
                {(variantsOf(n.config)?.count || 0) > 1 && (
                  <span className="fl-vbadge" title={`Tries ${variantsOf(n.config)!.count} versions side by side. To change it, open this step: Try versions is on its Settings tab.`} data-testid="flow-variants-badge">
                    ×{variantsOf(n.config)!.count}
                  </span>
                )}
                {flow.pins?.[n.id] && (
                  <span className="fl-pin" title="Pinned sample output: runs use it instead of running this step">
                    <Pin size={13} />
                  </span>
                )}
                {headExtra?.(n)}
              </div>
              <div className="fl-node-sum" title={spec?.summary?.(n.config) || ''}>
                {spec ? readable(spec.summary?.(n.config) || spec.title) : `Unknown step: ${n.type}`}
              </div>
              {(each !== null || chip) && (
                <div className="fl-node-foot">
                  {each !== null && (
                    <span className={`fl-each ${each ? 'on' : ''}`} title={each ? 'Runs once for each item that comes in (Settings)' : 'Runs once, with every item together (Settings)'}>
                      {each ? <Repeat size={11} /> : <Layers size={11} />} {each ? 'For each item' : 'Once with all'}
                      {st && times !== undefined && each ? ` · ×${times}` : ''}
                    </span>
                  )}
                  {chip}
                </div>
              )}
              {spec?.category === 'trigger' && cardExtra?.(n)}
              {st && st.status !== 'waiting' && (
                <span className={`fl-node-st st-${st.status}`} title={st.error || st.note || ''}>
                  <StatusIcon s={st.status} /> {st.empty ? 'Not reached' : st.pinned ? 'Pinned' : STATUS_LABEL[st.status]}
                </span>
              )}
              {ports.outputs.map((p) => {
                const y = portY(n, 'out', p.id);
                const linked = linkedOut.has(`${n.id}.${p.id}`);
                return (
                  <span key={p.id}>
                    {!readOnly && <span className="fl-port out" style={{ top: y }} title="Drag to another step to link them" onPointerDown={(e) => startLink(e, n, p.id)} />}
                    {ports.outputs.length > 1 && (
                      <span className={`fl-port-label out p-${p.id}`} style={{ top: y }} title={p.label}>
                        {p.label}
                      </span>
                    )}
                    {!readOnly && <button
                      className={`fl-plus ${linked ? 'quiet' : ''} ${ports.outputs.length > 1 ? 'far' : ''}`}
                      style={{ top: y }}
                      title={`Add the next step${ports.outputs.length > 1 ? ` (${p.label})` : ''}`}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                        onAddAt({ x: r.right + 8, y: r.top }, { x: n.x + CARD_W + 90, y: n.y + (y - h / 2) * 4 }, n.id, p.id);
                      }}
                    >
                      <Plus size={14} />
                    </button>}
                  </span>
                );
              })}
            </div>
          );
        })}
        {band && <div className="fl-band" style={{ left: Math.min(band.x0, band.x1), top: Math.min(band.y0, band.y1), width: Math.abs(band.x1 - band.x0), height: Math.abs(band.y1 - band.y0) }} />}
      </div>
      {empty}
      <div className={`fl-zoom ${empty ? 'off' : ''}`} onPointerDown={(e) => e.stopPropagation()}>
        <button className="icon-btn sm" title="Zoom out" onClick={() => setView((v) => ({ ...v, z: Math.max(0.25, v.z / 1.2) }))}>
          <Minus size={15} />
        </button>
        <button className="fl-zoom-n" title="Back to 100%" onClick={() => setView((v) => ({ ...v, z: 1 }))}>
          {Math.round(view.z * 100)}%
        </button>
        <button className="icon-btn sm" title="Zoom in" onClick={() => setView((v) => ({ ...v, z: Math.min(2, v.z * 1.2) }))}>
          <Plus size={15} />
        </button>
        <button className="icon-btn sm" title="Fit the whole pipeline (F)" onClick={() => fit()}>
          <Maximize size={14} />
        </button>
      </div>
      {/* (Not on a small canvas, where it covered steps: pipelines audit 2026-12-09.) */}
      {mini && flow.nodes.length > 1 && mini.rw >= 900 && mini.rh >= 560 && (
        <svg
          className="fl-mini"
          viewBox={`${mini.minX - 20} ${mini.minY - 20} ${mini.w + 40} ${mini.h + 40}`}
          onPointerDown={(e) => {
            e.stopPropagation();
            const b = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
            const wx = mini.minX - 20 + ((e.clientX - b.left) / b.width) * (mini.w + 40);
            const wy = mini.minY - 20 + ((e.clientY - b.top) / b.height) * (mini.h + 40);
            setView((v) => ({ ...v, x: mini.rw / 2 - wx * v.z, y: mini.rh / 2 - wy * v.z }));
          }}
        >
          {flow.nodes.map((n) => (
            <rect key={n.id} x={n.x} y={n.y} width={CARD_W} height={cardH(n)} rx={14} fill={colorOf(n.type)} opacity={0.75} />
          ))}
          <rect className="fl-mini-view" x={mini.vx} y={mini.vy} width={mini.vw} height={mini.vh} />
        </svg>
      )}
    </div>
  );
}
