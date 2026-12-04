// The pipeline canvas: rounded node cards with their category colour and icon, input and output dots, curved links,
// a + on each output to add the next step, pan (drag the background, or the wheel), zoom (Ctrl+wheel, or the buttons)
// and a minimap. Links are made by dragging from an output dot to another step; dropping on empty canvas opens the node
// picker there and links the new step.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, CircleAlert, Hand, Loader2, Maximize, Minus, Plus, SkipForward, X } from 'lucide-react';
import { specOf } from '../../lib/pipelines/specs';
import type { Execution, Flow, FlowEdge, FlowNode, NodeStatus } from '../../lib/pipelines/types';
import type { Problem } from '../../lib/pipelines/graph';
import { NodeIcon, colorOf } from './icons';

export const CARD_W = 224;
export const CARD_H = 84;
const PORT_Y = 42;

export interface View {
  x: number;
  y: number;
  z: number;
}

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
  const dx = Math.max(50, Math.abs(bx - ax) / 2);
  return `M ${ax} ${ay} C ${ax + dx} ${ay}, ${bx - dx} ${by}, ${bx} ${by}`;
};
const edgeKey = (e: FlowEdge) => `${e.from}>${e.to}`;

export function Canvas({
  flow,
  run,
  problems,
  selected,
  onSelect,
  view,
  setView,
  onMove,
  onConnect,
  onRemoveEdge,
  onAddAt,
  empty,
  fitRef,
  cardExtra
}: {
  flow: Flow;
  run: Execution | null;
  problems: Problem[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  view: View;
  setView: (v: View | ((v: View) => View)) => void;
  /** Positions while dragging (live) and when let go (`done`: one undo step). */
  onMove: (pos: Record<string, { x: number; y: number }>, done: boolean) => void;
  onConnect: (from: string, to: string) => void;
  onRemoveEdge: (e: FlowEdge) => void;
  /** Drawn under a step's card (a trigger's status: TriggerBar.tsx). */
  cardExtra?: (n: FlowNode) => React.ReactNode;
  /** Open the node picker at a screen point, for a new step at a canvas point (linked after `from`). */
  onAddAt: (screen: { x: number; y: number }, at: { x: number; y: number }, from?: string) => void;
  empty?: React.ReactNode;
  /** Set to the canvas's "fit everything in view". */
  fitRef?: React.MutableRefObject<(() => void) | null>;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ from: string; x: number; y: number } | null>(null);
  const [hoverEdge, setHoverEdge] = useState<string | null>(null);
  const toWorld = (cx: number, cy: number) => {
    const r = host.current!.getBoundingClientRect();
    return { x: (cx - r.left - view.x) / view.z, y: (cy - r.top - view.y) / view.z };
  };
  const byId = useMemo(() => new Map(flow.nodes.map((n) => [n.id, n])), [flow.nodes]);
  const outgoing = useMemo(() => new Set(flow.edges.map((e) => e.from)), [flow.edges]);
  const badNodes = useMemo(() => new Set(problems.filter((p) => p.level === 'error' && p.node).map((p) => p.node!)), [problems]);

  // Wheel: pan; Ctrl+wheel: zoom around the pointer.
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const r = el.getBoundingClientRect();
        const px = e.clientX - r.left;
        const py = e.clientY - r.top;
        setView((v) => {
          const z = Math.min(2, Math.max(0.3, v.z * Math.exp(-e.deltaY * 0.0015)));
          return { z, x: px - ((px - v.x) / v.z) * z, y: py - ((py - v.y) / v.z) * z };
        });
      } else setView((v) => ({ ...v, x: v.x - (e.shiftKey ? e.deltaY : e.deltaX), y: v.y - (e.shiftKey ? 0 : e.deltaY) }));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [setView]);

  const startPan = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.button !== 1) return;
    onSelect(null);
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

  const startNode = (e: React.PointerEvent, n: FlowNode) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    onSelect(n.id);
    const sx = e.clientX;
    const sy = e.clientY;
    let moved = false;
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - sx) / view.z;
      const dy = (ev.clientY - sy) / view.z;
      if (!moved && Math.abs(dx) + Math.abs(dy) < 3) return;
      moved = true;
      onMove({ [n.id]: { x: Math.round(n.x + dx), y: Math.round(n.y + dy) } }, false);
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (moved) onMove({ [n.id]: { x: Math.round(n.x + (ev.clientX - sx) / view.z), y: Math.round(n.y + (ev.clientY - sy) / view.z) } }, true);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const startLink = (e: React.PointerEvent, n: FlowNode) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const p = toWorld(e.clientX, e.clientY);
    setDrag({ from: n.id, ...p });
    const move = (ev: PointerEvent) => setDrag({ from: n.id, ...toWorld(ev.clientX, ev.clientY) });
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setDrag(null);
      const el = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
      const target = el?.closest('[data-node]')?.getAttribute('data-node');
      if (target && target !== n.id) onConnect(n.id, target);
      else if (!target && host.current?.contains(el)) {
        const w = toWorld(ev.clientX, ev.clientY);
        onAddAt({ x: ev.clientX, y: ev.clientY }, { x: w.x, y: w.y - PORT_Y }, n.id);
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const fit = () => {
    const el = host.current;
    if (!el || !flow.nodes.length) return setView({ x: 40, y: 20, z: 1 });
    const r = el.getBoundingClientRect();
    const minX = Math.min(...flow.nodes.map((n) => n.x)) - 40;
    const minY = Math.min(...flow.nodes.map((n) => n.y)) - 40;
    const maxX = Math.max(...flow.nodes.map((n) => n.x + CARD_W)) + 60;
    const maxY = Math.max(...flow.nodes.map((n) => n.y + CARD_H)) + 40;
    const z = Math.min(1.2, Math.max(0.3, Math.min(r.width / (maxX - minX), r.height / (maxY - minY))));
    setView({ z, x: (r.width - (maxX - minX) * z) / 2 - minX * z, y: (r.height - (maxY - minY) * z) / 2 - minY * z });
  };
  if (fitRef) fitRef.current = fit;

  // The minimap: every step as a block, and the part on screen.
  const mini = useMemo(() => {
    if (!flow.nodes.length || !host.current) return null;
    const r = host.current.getBoundingClientRect();
    const minX = Math.min(...flow.nodes.map((n) => n.x), -view.x / view.z);
    const minY = Math.min(...flow.nodes.map((n) => n.y), -view.y / view.z);
    const maxX = Math.max(...flow.nodes.map((n) => n.x + CARD_W), (r.width - view.x) / view.z);
    const maxY = Math.max(...flow.nodes.map((n) => n.y + CARD_H), (r.height - view.y) / view.z);
    return { minX, minY, w: maxX - minX, h: maxY - minY, vw: r.width / view.z, vh: r.height / view.z, vx: -view.x / view.z, vy: -view.y / view.z, rw: r.width, rh: r.height };
  }, [flow.nodes, view]);

  return (
    <div className="fl-canvas" ref={host} onPointerDown={startPan} style={{ backgroundPosition: `${view.x}px ${view.y}px`, backgroundSize: `${22 * view.z}px ${22 * view.z}px` }} data-testid="flow-canvas">
      <div className="fl-world" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})` }}>
        <svg className="fl-edges" width="1" height="1">
          {flow.edges.map((e) => {
            const a = byId.get(e.from);
            const b = byId.get(e.to);
            if (!a || !b) return null;
            const k = edgeKey(e);
            const d = curve(a.x + CARD_W, a.y + PORT_Y, b.x, b.y + PORT_Y);
            const st = run?.nodes[e.from]?.status;
            const on = selected === `edge:${k}`;
            return (
              <g key={k} className={`fl-edge ${on ? 'on' : ''} ${st === 'done' ? 'done' : ''} ${run?.nodes[e.to]?.status === 'running' ? 'flowing' : ''}`}>
                <path d={d} className="fl-edge-hit" onPointerDown={(ev) => (ev.stopPropagation(), onSelect(`edge:${k}`))} onPointerEnter={() => setHoverEdge(k)} onPointerLeave={() => setHoverEdge((h) => (h === k ? null : h))} />
                <path d={d} className="fl-edge-line" />
              </g>
            );
          })}
          {drag &&
            (() => {
              const a = byId.get(drag.from)!;
              return <path className="fl-edge-line drafting" d={curve(a.x + CARD_W, a.y + PORT_Y, drag.x, drag.y)} />;
            })()}
        </svg>
        {flow.edges.map((e) => {
          const k = edgeKey(e);
          if (selected !== `edge:${k}` && hoverEdge !== k) return null;
          const a = byId.get(e.from);
          const b = byId.get(e.to);
          if (!a || !b) return null;
          return (
            <button key={k} className="fl-edge-x" style={{ left: (a.x + CARD_W + b.x) / 2 - 11, top: (a.y + b.y) / 2 + PORT_Y - 11 }} title="Remove this link" onPointerDown={(ev) => ev.stopPropagation()} onPointerEnter={() => setHoverEdge(k)} onClick={() => onRemoveEdge(e)}>
              <X size={12} />
            </button>
          );
        })}
        {flow.nodes.map((n) => {
          const spec = specOf(n.type);
          const st = run?.nodes[n.id];
          const color = colorOf(n.type);
          return (
            <div
              key={n.id}
              data-node={n.id}
              className={`fl-node ${selected === n.id ? 'on' : ''} ${st ? `st-${st.status}` : ''} ${badNodes.has(n.id) && !st ? 'bad' : ''} ${spec?.category === 'trigger' ? 'trigger' : ''}`}
              style={{ left: n.x, top: n.y, width: CARD_W, height: CARD_H, ['--cat' as any]: color }}
              onPointerDown={(e) => startNode(e, n)}
              onDoubleClick={(e) => e.stopPropagation()}
            >
              {spec?.inputs.length !== 0 && <span className="fl-port in" title="In" />}
              <div className="fl-node-head">
                <span className="fl-badge" style={{ background: color }}>
                  <NodeIcon type={n.type} size={15} />
                </span>
                <span className="fl-node-title" title={n.title}>
                  {n.title}
                </span>
              </div>
              <div className="fl-node-sum" title={spec?.summary?.(n.config) || ''}>
                {spec ? spec.summary?.(n.config) || spec.title : `Unknown step: ${n.type}`}
              </div>
              {spec?.category === 'trigger' && cardExtra?.(n)}
              {st && st.status !== 'waiting' && (
                <span className={`fl-node-st st-${st.status}`}>
                  <StatusIcon s={st.status} /> {STATUS_LABEL[st.status]}
                </span>
              )}
              {(spec?.outputs.length ?? 1) > 0 && (
                <>
                  <span className="fl-port out" title="Drag to another step to link them" onPointerDown={(e) => startLink(e, n)} />
                  <button
                    className={`fl-plus ${outgoing.has(n.id) ? 'quiet' : ''}`}
                    title="Add the next step"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                      onAddAt({ x: r.right + 8, y: r.top }, { x: n.x + CARD_W + 70, y: n.y }, n.id);
                    }}
                  >
                    <Plus size={13} />
                  </button>
                </>
              )}
            </div>
          );
        })}
      </div>
      {empty}
      <div className="fl-zoom" onPointerDown={(e) => e.stopPropagation()}>
        <button className="icon-btn sm" title="Zoom out" onClick={() => setView((v) => ({ ...v, z: Math.max(0.3, v.z / 1.2) }))}>
          <Minus size={15} />
        </button>
        <span className="fl-zoom-n">{Math.round(view.z * 100)}%</span>
        <button className="icon-btn sm" title="Zoom in" onClick={() => setView((v) => ({ ...v, z: Math.min(2, v.z * 1.2) }))}>
          <Plus size={15} />
        </button>
        <button className="icon-btn sm" title="Fit the whole pipeline" onClick={fit}>
          <Maximize size={14} />
        </button>
      </div>
      {mini && flow.nodes.length > 1 && (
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
            <rect key={n.id} x={n.x} y={n.y} width={CARD_W} height={CARD_H} rx={14} fill={colorOf(n.type)} opacity={0.75} />
          ))}
          <rect className="fl-mini-view" x={mini.vx} y={mini.vy} width={mini.vw} height={mini.vh} />
        </svg>
      )}
    </div>
  );
}
