// The pieces every screen is made of: an item row with its checkbox, a section heading, a sheet that slides up, a full
// screen over the tabs (each closes with Back), a switch, an empty state.
import type { ReactNode } from 'react';
import { Check, ChevronLeft } from 'lucide-react';
import type { ScholarItem } from '../../../src/lib/api';
import { COUNTS_AS_DUE, TODO, hasGrade, typeLabel } from '../../../src/components/scholar/itemRules';
import { useBack } from '../back';
import { clock, dayName, isMissing } from '../data/model';
import { setDone } from '../data/mine';

export function Section({ title, count, children }: { title: string; count?: number | string; children?: ReactNode }) {
  return (
    <div className="section">
      <h2>{title}</h2>
      {count != null && count !== 0 && <span className="count">{count}</span>}
      {children}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty card">
      <b>{title}</b>
      {children}
    </div>
  );
}

export function Switch({ on }: { on: boolean }) {
  return <span className={`switch ${on ? 'on' : ''}`} aria-hidden />;
}

/** A sheet from the bottom; Back or a tap outside closes it. */
export function Sheet({ onClose, children, label }: { onClose(): void; children: ReactNode; label?: string }) {
  useBack(true, onClose);
  return (
    <>
      <div className="sheet-bg" onClick={onClose} />
      <div className="sheet" role="dialog" aria-label={label}>
        {children}
      </div>
    </>
  );
}

/** A full screen over the tabs, with its own top bar; Back closes it. */
export function Screen({ title, sub, onClose, actions, children }: { title: string; sub?: string; onClose(): void; actions?: ReactNode; children: ReactNode }) {
  useBack(true, onClose);
  return (
    <div className="screen">
      <div className="topbar">
        <button className="icon-btn" style={{ marginLeft: -12 }} onClick={onClose} aria-label="Back">
          <ChevronLeft size={22} />
        </button>
        <div className="title">
          <b>{title}</b>
          {sub && <span>{sub}</span>}
        </div>
        {actions}
      </div>
      <div className="page no-tabs">{children}</div>
    </div>
  );
}

/** What a row says under the title: the class, when, and points. */
export function itemSub(it: ScholarItem, opts: { day?: boolean } = {}) {
  const parts = [it.courseCode, typeLabel(it)];
  if (opts.day) parts.push(dayName(it.date));
  const t = it.due || it.start;
  if (t) parts.push(clock(t));
  if (it.points) parts.push(`${it.points} pts`);
  return parts.filter(Boolean).join(' · ');
}

export function ItemRow({ it, color, onOpen, day = false, now = new Date() }: { it: ScholarItem; color?: string; onOpen(it: ScholarItem): void; day?: boolean; now?: Date }) {
  const can = TODO.has(it.type);
  const missing = isMissing(it, now);
  const graded = hasGrade(it);
  return (
    <div className={`row ${it.done ? 'done' : ''}`} style={{ ['--c' as any]: color }}>
      <span className="bar" />
      <button className="row-main" style={{ border: 0, background: 'none', textAlign: 'left', padding: 0 }} onClick={() => onOpen(it)}>
        <b>{it.title}</b>
        <span className="sub">{itemSub(it, { day })}</span>
      </button>
      {graded ? <span className="tag graded">{it.handScore}</span> : missing ? <span className="tag missing">Missing</span> : null}
      {can && (
        <button className={`check ${it.done ? 'on' : ''}`} aria-label={it.done ? 'Not done' : 'Done'} aria-pressed={!!it.done} onClick={() => setDone(it.id, !it.done)}>
          <span className="box">{it.done && <Check size={15} strokeWidth={3} />}</span>
        </button>
      )}
      {!can && <span style={{ width: 8 }} />}
    </div>
  );
}

export const countsAsDue = (it: ScholarItem) => COUNTS_AS_DUE.has(it.type);
export const initials = (s: string) =>
  (s || '?')
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
