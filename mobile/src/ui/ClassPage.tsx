// One class: its picture or colour, teacher and term, the grade the class site shows, what's coming up, what's
// missing, and what's past; its class-site links at the bottom.
import { useMemo, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import type { ScholarItem } from '../../../src/lib/api';
import { gradeColor } from '../../../src/lib/themes';
import { Kea } from '../kea';
import { addDays, ago, isMissing, ymd, type Model } from '../data/model';
import { useLook } from '../theme';
import { THEMES } from '../../../src/lib/themes';
import { ItemRow, Screen, Section } from './parts';

export function ClassPage({ m, code, onItem, onClose }: { m: Model; code: string; onItem(it: ScholarItem): void; onClose(): void }) {
  const course = m.courses.find((c) => c.code === code);
  const detail = m.details.find((d) => d.code === code);
  const grades = m.feed.grades[code];
  const dark = (THEMES[useLook().theme] || THEMES.dark).dark;
  const [tab, setTab] = useState<'coming' | 'grades' | 'past'>('coming');
  const now = new Date();
  const today = ymd(now);
  const mine = useMemo(() => m.items.filter((it) => it.courseCode === code), [m.items, code]);
  const coming = mine.filter((it) => it.date >= today && it.date <= ymd(addDays(now, 45)));
  const missing = mine.filter((it) => isMissing(it, now));
  const past = mine.filter((it) => it.date < today && !missing.includes(it)).reverse();
  const row = (it: ScholarItem) => <ItemRow key={it.id} it={it} day color={m.colors[code]} onOpen={onItem} now={now} />;
  const pct = grades?.final?.percent ?? null;
  return (
    <Screen title={code} sub={course?.name} onClose={onClose}>
      <div className="card class-head" style={{ ['--c' as any]: m.colors[code] }}>
        {course?.image ? <img src={course.image} alt="" /> : <span className="swatch" />}
        <div style={{ flex: 1, minWidth: 0 }}>
          <b style={{ display: 'block' }}>{course?.name || code}</b>
          <span className="small muted">{[course?.instructor || detail?.instructor, course?.term].filter(Boolean).join(' · ')}</span>
        </div>
        {grades?.final && (
          <div style={{ textAlign: 'right' }}>
            <div className="grade-big" style={{ color: gradeColor(pct, dark) }}>
              {pct != null ? `${Math.round(pct)}%` : grades.final.shown}
            </div>
            <span className="small muted">grade</span>
          </div>
        )}
      </div>
      <div className="scroll-x">
        {(
          [
            ['coming', `Coming up${coming.length ? ` · ${coming.filter((i) => !i.done).length}` : ''}`],
            ['grades', 'Grades'],
            ['past', 'Past']
          ] as const
        ).map(([k, label]) => (
          <button key={k} className={`chip ${tab === k ? 'on' : ''}`} onClick={() => setTab(k)}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'coming' && (
        <>
          {missing.length > 0 && (
            <>
              <Section title="Missing" count={missing.length} />
              <div className="card list">{missing.map(row)}</div>
            </>
          )}
          <Section title="Next 6 weeks" />
          {coming.length ? <div className="card list">{coming.map(row)}</div> : <p className="muted small">Nothing coming up.</p>}
        </>
      )}
      {tab === 'grades' &&
        (grades?.items?.length ? (
          <>
            {grades.checked && <p className="muted small" style={{ margin: '0 4px 8px' }}>From your class site, {ago(grades.checked)}.</p>}
            <div className="card list">
              {grades.items.map((g) => (
                <div key={g.id} className="row" style={{ paddingLeft: 12 }}>
                  <div className="row-main">
                    <b>{g.title}</b>
                    {g.comment && <span className="sub">{g.comment}</span>}
                  </div>
                  <span className="tag" style={{ color: gradeColor(g.percent, dark) }}>
                    {g.shown || g.score}
                  </span>
                </div>
              ))}
            </div>
            {grades.url && (
              <button className="btn ghost" style={{ marginTop: 8 }} onClick={() => Kea.open({ url: grades.url })}>
                <ExternalLink size={16} /> Grades on the class site
              </button>
            )}
          </>
        ) : (
          <p className="muted small">No grades yet.</p>
        ))}
      {tab === 'past' && (past.length ? <div className="card list">{past.slice(0, 80).map(row)}</div> : <p className="muted small">Nothing yet.</p>)}
      {!!detail?.portal?.length && (
        <>
          <Section title="On the class site" />
          <div className="card links" style={{ padding: '0 12px' }}>
            {detail.portal.map((p) => (
              <button key={p.url} onClick={() => Kea.open({ url: p.url })}>
                <span>{p.label}</span>
                <ExternalLink size={14} className="muted" />
              </button>
            ))}
          </div>
        </>
      )}
    </Screen>
  );
}
