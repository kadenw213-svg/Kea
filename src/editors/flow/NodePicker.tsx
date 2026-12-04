// The node picker: a searchable list of every node type, grouped by category (from the registry, specs.ts), opened by
// "Add step", a + on an output, a link dropped on empty canvas, or Tab. "My blocks" (Kea 0.133) lists the person's own
// custom blocks (blocks.ts).
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Search, Package } from 'lucide-react';
import { useBlocks, type BlockEntry } from '../../lib/pipelines/blocks';
import { allSpecs, CATEGORIES } from '../../lib/pipelines/specs';
import { NodeIcon } from './icons';

export function NodePicker({ at, onPick, onPickBlock, onClose, noTriggers }: { at: { x: number; y: number }; onPick: (type: string) => void; onPickBlock?: (b: BlockEntry) => void; onClose: () => void; noTriggers?: boolean }) {
  const blocks = useBlocks((s) => s.blocks);
  const [q, setQ] = useState('');
  const [i, setI] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: at.x, top: at.y });
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    setPos({ left: Math.max(8, Math.min(at.x, window.innerWidth - r.width - 8)), top: Math.max(8, Math.min(at.y, window.innerHeight - r.height - 8)) });
  }, [at.x, at.y]);
  useEffect(() => {
    const down = (e: PointerEvent) => !(e.target instanceof Node && ref.current?.contains(e.target)) && onClose();
    window.addEventListener('pointerdown', down, true);
    return () => window.removeEventListener('pointerdown', down, true);
  }, [onClose]);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const specs = allSpecs().filter((s) => !(noTriggers && s.category === 'trigger') && words.every((w) => `${s.title} ${s.what} ${s.type}`.toLowerCase().includes(w)));
  const groups = CATEGORIES.map((c) => ({ c, list: specs.filter((s) => s.category === c.id) })).filter((g) => g.list.length);
  const flat = groups.flatMap((g) => g.list);
  return (
    <div
      className="fl-picker"
      ref={ref}
      style={pos}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
        else if (e.key === 'ArrowDown') (e.preventDefault(), setI((x) => Math.min(flat.length - 1, x + 1)));
        else if (e.key === 'ArrowUp') (e.preventDefault(), setI((x) => Math.max(0, x - 1)));
        else if (e.key === 'Enter' && flat[i]) onPick(flat[i].type);
      }}
    >
      <div className="fl-picker-search">
        <Search size={15} />
        <input autoFocus placeholder="Search steps" value={q} onChange={(e) => (setQ(e.target.value), setI(0))} />
      </div>
      <div className="fl-picker-list">
        {onPickBlock && blocks.filter((b) => words.every((w) => `${b.title} ${b.what}`.toLowerCase().includes(w))).length > 0 && (
          <div>
            <div className="fl-picker-cat">
              <Package size={12} /> My blocks
            </div>
            {blocks
              .filter((b) => words.every((w) => `${b.title} ${b.what}`.toLowerCase().includes(w)))
              .map((b) => (
                <button key={b.path} className="fl-picker-item" onClick={() => onPickBlock(b)} title={b.path} data-block={b.title}>
                  <span className="fl-badge" style={{ background: '#b4c5ff' }}>
                    <Package size={14} />
                  </span>
                  <span className="fl-picker-text">
                    <b>{b.title}</b>
                    <span>{b.what || 'Your own block.'}</span>
                  </span>
                </button>
              ))}
          </div>
        )}
        {groups.map((g) => (
          <div key={g.c.id}>
            <div className="fl-picker-cat">
              <span className="fl-cat-dot" style={{ background: g.c.color }} /> {g.c.label}
            </div>
            {g.list.map((s) => (
              <button key={s.type} className={`fl-picker-item ${flat[i]?.type === s.type ? 'on' : ''}`} onClick={() => onPick(s.type)} onMouseEnter={() => setI(flat.indexOf(s))}>
                <span className="fl-badge" style={{ background: g.c.color }}>
                  <NodeIcon type={s.type} size={14} />
                </span>
                <span className="fl-picker-text">
                  <b>{s.title}</b>
                  <span>{s.what}</span>
                </span>
              </button>
            ))}
          </div>
        ))}
        {!flat.length && <div className="empty-note">No step matches “{q}”.</div>}
      </div>
    </div>
  );
}
