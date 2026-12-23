// The class map (Kea 0.164, owner 2026-12-12): before a made class is built, the person sees the whole proposed
// curriculum as a light mind map: the class title in the middle, its chapters branching off on both sides, and each
// chapter opening (click) to its subchapters and topics. From here they build it, or ask for changes in words and the
// AI draws the map again (ownClass.cjs approve / redo). Nothing is saved or spent on questions until they build it.
// Narrow windows get one column (the title on top, the chapters under it): never squashed.
import { useState } from 'react';
import { ChevronDown, Hammer, Loader2, RotateCcw } from 'lucide-react';
import { api, OwnClassBuild, OwnClassMap } from '../../../src/core/packs/api/app';
import { toast } from '../../../src/core/packs/api/store';

type Chapter = OwnClassMap['chapters'][number];
const hrs = (h: number | null) => (h ? `~${Math.round(h * 10) / 10} h` : '');

function ChapterNode({ c, n, open, toggle, side }: { c: Chapter; n: number; open: boolean; toggle(): void; side: 'l' | 'r' }) {
  const topics = c.parts.reduce((s, p) => s + p.topics.length, 0);
  return (
    <div className={`cmap-ch ${side} ${open ? 'open' : ''}`}>
      <button className="cmap-ch-head" aria-expanded={open} onClick={toggle} title={open ? 'Hide its topics' : 'Show its subchapters and topics'}>
        <span className="cmap-num">{n}</span>
        <span className="cmap-ch-title">{c.title}</span>
        <span className="cmap-ch-meta">
          {hrs(c.hours)}
          {!open && topics ? ` · ${topics} topics` : ''}
        </span>
        <ChevronDown size={14} className={`cmap-chev ${open ? 'flip' : ''}`} />
      </button>
      {open && (
        <div className="cmap-ch-body">
          {c.summary && <p className="cmap-sum">{c.summary}</p>}
          {c.parts.map((p, i) => (
            <div key={i} className="cmap-part">
              {p.title && <div className="cmap-part-title">{p.title}</div>}
              <div className="cmap-topics">
                {p.topics.map((t) => (
                  <span key={t} className="cmap-topic">
                    {t}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function ClassMap({ build, map, onDone }: { build: OwnClassBuild; map: OwnClassMap; onDone(): void }) {
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [changes, setChanges] = useState('');
  const [busy, setBusy] = useState<'' | 'build' | 'redo'>('');
  const all = open.size === map.chapters.length;
  const toggle = (i: number) => setOpen((s) => (s.has(i) ? new Set([...s].filter((x) => x !== i)) : new Set([...s, i])));
  // (Chapters 1..half down the left, the rest down the right: the numbers keep the learning order plain.)
  const half = Math.ceil(map.chapters.length / 2);
  const side = (from: number, to: number, s: 'l' | 'r') => (
    <div className={`cmap-side ${s}`}>
      {map.chapters.slice(from, to).map((c, k) => (
        <ChapterNode key={c.label} c={c} n={from + k + 1} side={s} open={open.has(from + k)} toggle={() => toggle(from + k)} />
      ))}
    </div>
  );
  const build_ = async () => {
    setBusy('build');
    try {
      if (!(await api.scholar.ownClass.approve(build.id))) throw new Error('This class map has changed. Look again.');
      toast(`Building ${map.title}. Chapter 1’s questions come first; its progress is in Scans.`, 'success');
      onDone();
    } catch (err: any) {
      toast(err?.message || 'Kea couldn’t start building the class.', 'error');
    } finally {
      setBusy('');
    }
  };
  const redo = async () => {
    if (!changes.trim()) return;
    setBusy('redo');
    try {
      if (!(await api.scholar.ownClass.redo(build.id, changes.trim()))) throw new Error('This class map has changed. Look again.');
      toast('Drawing the class map again with your changes.', 'success');
      setChanges('');
      onDone();
    } catch (err: any) {
      toast(err?.message || 'Kea couldn’t draw the map again.', 'error');
    } finally {
      setBusy('');
    }
  };
  return (
    <div className="cmap" data-testid="class-map">
      <div className="cmap-tools">
        <span className="muted">Click a chapter to see its topics.</span>
        <button className="btn link sm" onClick={() => setOpen(all ? new Set() : new Set(map.chapters.map((_, i) => i)))}>
          {all ? 'Collapse all' : 'Expand all'}
        </button>
      </div>
      <div className="cmap-tree">
        {side(0, half, 'l')}
        <div className="cmap-center">
          <div className="cmap-title">{map.title}</div>
          <div className="cmap-center-meta">
            {map.chapters.length} chapters · about {map.hours} hours{map.level ? ` · ${map.level}` : ''}
          </div>
          {map.description && <p className="cmap-desc">{map.description}</p>}
        </div>
        {side(half, map.chapters.length, 'r')}
      </div>
      {map.beyond && (
        <p className="cmap-beyond">
          <b>Not in this length:</b> {map.beyond}
        </p>
      )}
      <div className="cmap-actions">
        <button className="btn primary" disabled={!!busy} onClick={build_}>
          {busy === 'build' ? <Loader2 size={15} className="spin" /> : <Hammer size={15} />} Build this class
        </button>
        <div className="cmap-redo">
          <input className="input" value={changes} maxLength={4000} placeholder="Ask for changes: more on X, drop Y, split chapter 3…" onChange={(e) => setChanges(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void redo()} />
          <button className="btn sm" disabled={!!busy || !changes.trim()} onClick={redo}>
            {busy === 'redo' ? <Loader2 size={13} className="spin" /> : <RotateCcw size={13} />} Redraw the map
          </button>
        </div>
      </div>
    </div>
  );
}
