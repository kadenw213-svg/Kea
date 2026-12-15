// A small drawing pad for "Your note" (Kea 0.175): a pen, an eraser, undo and clear, with a pen, a finger or the mouse.
// The drawing is kept as strokes on an 800 × 500 page (so it can be drawn again at any size, and edited later) and
// saved as a PNG on white paper, which reads the same in the light and the dark theme.
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Eraser, Pen, Trash2, Undo2 } from 'lucide-react';
import type { InkStroke } from '../../../lib/studyNotes';

export const INK_SIZE: [number, number] = [800, 500];
const PAPER = '#ffffff';
const INK = '#1b1f24';
const WIDTH = { pen: 3, eraser: 26 };

/** Draw the strokes on a canvas context of the page's size. */
export function paint(ctx: CanvasRenderingContext2D, strokes: InkStroke[]) {
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, INK_SIZE[0], INK_SIZE[1]);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const s of strokes) {
    ctx.strokeStyle = s.tool === 'eraser' ? PAPER : INK;
    ctx.fillStyle = ctx.strokeStyle;
    ctx.lineWidth = s.width;
    const [first, ...rest] = s.points;
    if (!first) continue;
    if (!rest.length) {
      // (A tap: a dot.)
      ctx.beginPath();
      ctx.arc(first[0], first[1], s.width / 2, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    ctx.beginPath();
    ctx.moveTo(first[0], first[1]);
    for (const p of rest) ctx.lineTo(p[0], p[1]);
    ctx.stroke();
  }
}

export interface InkPadHandle {
  /** The drawing as a PNG data URL (null when nothing is drawn). */
  png(): string | null;
  strokes(): InkStroke[];
}

export const InkPad = forwardRef<InkPadHandle, { initial?: InkStroke[]; onChange?(strokes: number): void }>(function InkPad({ initial, onChange }, ref) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const strokes = useRef<InkStroke[]>(initial ? initial.map((s) => ({ ...s, points: [...s.points] })) : []);
  const drawing = useRef<InkStroke | null>(null);
  const [tool, setTool] = useState<'pen' | 'eraser'>('pen');
  const [count, setCount] = useState(strokes.current.length);
  const redraw = () => {
    const ctx = canvas.current?.getContext('2d');
    if (ctx) paint(ctx, drawing.current ? [...strokes.current, drawing.current] : strokes.current);
  };
  useEffect(redraw, []);
  const changed = () => {
    setCount(strokes.current.length);
    onChange?.(strokes.current.length);
    redraw();
  };
  useImperativeHandle(ref, () => ({
    png: () => (strokes.current.some((s) => s.tool === 'pen') && canvas.current ? canvas.current.toDataURL('image/png') : null),
    strokes: () => strokes.current,
  }));
  const at = (e: React.PointerEvent): [number, number] => {
    const r = canvas.current!.getBoundingClientRect();
    const x = ((e.clientX - r.left) / (r.width || 1)) * INK_SIZE[0];
    const y = ((e.clientY - r.top) / (r.height || 1)) * INK_SIZE[1];
    return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
  };
  const down = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    try {
      canvas.current?.setPointerCapture(e.pointerId);
    } catch {}
    // (The eraser end of a pen erases.)
    const t = e.pointerType === 'pen' && e.buttons === 32 ? 'eraser' : tool;
    drawing.current = { tool: t, width: WIDTH[t], points: [at(e)] };
    redraw();
  };
  const move = (e: React.PointerEvent) => {
    if (!drawing.current) return;
    const p = at(e);
    const last = drawing.current.points[drawing.current.points.length - 1];
    if (Math.abs(p[0] - last[0]) + Math.abs(p[1] - last[1]) < 1.5) return;
    drawing.current.points.push(p);
    redraw();
  };
  const up = () => {
    if (!drawing.current) return;
    strokes.current.push(drawing.current);
    drawing.current = null;
    changed();
  };
  const undo = () => {
    strokes.current.pop();
    changed();
  };
  const clear = () => {
    strokes.current = [];
    changed();
  };
  return (
    <div className="ink">
      <div className="ink-tools" role="toolbar" aria-label="Drawing tools">
        <button type="button" className={`btn sm ${tool === 'pen' ? 'tonal' : 'ghost'}`} aria-pressed={tool === 'pen'} onClick={() => setTool('pen')} title="Pen">
          <Pen size={13} /> Pen
        </button>
        <button type="button" className={`btn sm ${tool === 'eraser' ? 'tonal' : 'ghost'}`} aria-pressed={tool === 'eraser'} onClick={() => setTool('eraser')} title="Eraser">
          <Eraser size={13} /> Eraser
        </button>
        <span className="grow" />
        <button type="button" className="btn sm ghost" disabled={!count} onClick={undo} title="Undo the last stroke">
          <Undo2 size={13} /> Undo
        </button>
        <button type="button" className="icon-btn sm" disabled={!count} onClick={clear} title="Clear the drawing">
          <Trash2 size={13} />
        </button>
      </div>
      <canvas ref={canvas} className={`ink-page ${tool}`} width={INK_SIZE[0]} height={INK_SIZE[1]} aria-label="Your drawing" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
    </div>
  );
});
