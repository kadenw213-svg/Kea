// The week at a glance on the calendar (week and month views): the week's headline and a button per class saying what the
// week is about. A class's button opens what's in its week (readings with Study, due work with checkmarks) and what it
// builds toward (the next test and what it covers, the next paper or project); "Whole week" opens every class at once.
// The plan itself is worked out in weekPlan.ts from the class's own items.
import { useMemo, useState } from 'react';
import { BookOpen, CheckCircle2, ChevronDown, ChevronRight, Circle, ClipboardCheck, ExternalLink, Flag } from 'lucide-react';
import type { ScholarCourse, ScholarItem } from '../../../src/core/packs/api/app';
import type { ScholarView } from './scholarStore';
import { openStudyFor } from './openStudyFor';
import { ClassWeek, dateOf, dayOf, chapters, weekPlan, WeekPlan } from './weekPlan';

interface Ctx {
  colors: { course(id: string): string };
  open(it: ScholarItem): void;
  courses: ScholarCourse[];
  go(v: ScholarView): void;
}

/** The classes running in the week: not withdrawn, started, not ended. */
function running(courses: ScholarCourse[], from: string, to: string, courseId?: string) {
  return courses.filter((c) => (!courseId || c.id === courseId) && !c.withdrawn && (!c.start || c.start <= to) && (!c.end || c.end >= from));
}

export function useWeekPlan(ctx: Ctx, items: ScholarItem[], from: string, to: string, courseId?: string): WeekPlan {
  return useMemo(() => weekPlan(items, running(ctx.courses, from, to, courseId), from, to), [items, ctx.courses, from, to, courseId]);
}

/**
 * The bar above a week. `items` covers the week and the five weeks after it. `compact` for a month row (the headline
 * moves into the opened part). `single` when the calendar is one class's own (its line is shown open).
 */
export function WeekOverview({ ctx, items, from, to, compact, courseId }: { ctx: Ctx; items: ScholarItem[]; from: string; to: string; compact?: boolean; courseId?: string }) {
  const plan = useWeekPlan(ctx, items, from, to, courseId);
  const [open, setOpen] = useState<string | null>(null);
  if (!plan.classes.length) return null;
  const shown = open === 'all' ? plan.classes : plan.classes.filter((c) => c.courseId === open);
  const weekLink = (c: ClassWeek) => items.find((i) => i.type === 'weekly_reading' && i.courseId === c.courseId && i.date <= to && (i.dateEnd || i.date) >= from);
  return (
    <div className={`wov ${compact ? 'compact' : ''} lv-${plan.level}`}>
      <div className="wov-bar">
        {!compact && (
          <button className={`wov-head ${open === 'all' ? 'on' : ''}`} onClick={() => setOpen(open === 'all' ? null : 'all')} title="Every class's week in one place">
            {open === 'all' ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            <b>{plan.headline}</b>
          </button>
        )}
        <div className="wov-chips">
          {plan.classes.map((c) => (
            <button
              key={c.courseId}
              className={`wov-chip k-${c.kind} ${open === c.courseId || open === 'all' ? 'on' : ''}`}
              style={{ ['--kc' as any]: ctx.colors.course(c.courseId) }}
              onClick={() => setOpen(open === c.courseId ? null : c.courseId)}
              title={`${c.code}: ${c.goal}${c.due.length ? ` · ${c.done} of ${c.due.length} done` : ''}`}
            >
              <span className="wov-dot" />
              {!courseId && <b>{c.code}</b>}
              <span className="wov-goal">{c.goal}</span>
              {c.due.length > 0 && c.done === c.due.length && <CheckCircle2 size={12} className="wov-alldone" />}
            </button>
          ))}
          {compact && plan.classes.length > 1 && (
            <button className={`wov-chip wov-all ${open === 'all' ? 'on' : ''}`} onClick={() => setOpen(open === 'all' ? null : 'all')}>
              Whole week
            </button>
          )}
        </div>
      </div>
      {shown.length > 0 && (
        <div className="wov-open">
          {compact && open === 'all' && <div className="wov-headline">{plan.headline}</div>}
          {shown.map((c) => (
            <ClassWeekCard key={c.courseId} ctx={ctx} c={c} week={weekLink(c)} />
          ))}
        </div>
      )}
    </div>
  );
}

function ClassWeekCard({ ctx, c, week }: { ctx: Ctx; c: ClassWeek; week?: ScholarItem }) {
  const studyAll = () => void openStudyFor({ courseId: c.courseId, code: c.code, title: `${c.code}: ${chapters(c.readings.map((r) => r.chapter))}`, chapters: c.readings.map((r) => r.chapter) });
  return (
    <section className="wov-card" style={{ ['--kc' as any]: ctx.colors.course(c.courseId) }}>
      <div className="wov-card-head">
        <span className="wov-dot" />
        <b>{c.code}</b>
        <span className="wov-card-goal">{c.goal}</span>
        {c.due.length > 0 && (
          <span className="muted">
            {c.done} of {c.due.length} done
          </span>
        )}
        <button className="btn sm ghost" onClick={() => ctx.go({ name: 'class', courseId: c.courseId, tab: 'weeks' })} title="This class's weeks, one after another">
          <ExternalLink size={13} /> Class weeks
        </button>
      </div>
      {c.readings.length > 0 && (
        <div className="wov-row">
          <span className="wov-label">Reading</span>
          <span className="wov-readings">
            {c.readings.map((r) => (
              <span key={r.chapter}>
                {r.chapter.replace(/^Chapter /, 'Ch ')}
                {r.title ? `: ${r.title}` : ''}
              </span>
            ))}
          </span>
          <span className="wov-btns">
            {week && (
              <button className="btn sm ghost" onClick={() => ctx.open(week)}>
                <BookOpen size={13} /> Readings
              </button>
            )}
            <button className="btn sm ghost" onClick={studyAll}>
              <ClipboardCheck size={13} /> Study
            </button>
          </span>
        </div>
      )}
      {c.due.length > 0 && (
        <div className="wov-row">
          <span className="wov-label">Due</span>
          <span className="wov-due">
            {c.due.map((i) => (
              <button key={i.id} className={`wov-item ${i.done ? 'done' : ''} ${c.tests.includes(i) ? 'test' : ''}`} onClick={() => ctx.open(i as ScholarItem)} title={i.title}>
                {i.done ? <CheckCircle2 size={13} /> : <Circle size={13} />}
                <span className="wov-item-title">{i.title}</span>
                <span className="muted">{dayOf(i.date)}</span>
              </button>
            ))}
          </span>
        </div>
      )}
      {(c.next || c.nextBig) && (
        <div className="wov-row">
          <span className="wov-label">Leads to</span>
          <span className="wov-due">
            {c.next && (
              <button className="wov-item test lead" onClick={() => ctx.open(c.next!.item as ScholarItem)} title={c.next.item.title}>
                <Flag size={13} />
                <span className="wov-item-title">
                  {c.next.item.title}
                  {(c.next.covers || (c.next.onIt && c.readings.length > 0)) && (
                    <small>
                      {c.next.covers ? `Covers ${c.next.covers}` : ''}
                      {c.next.covers && c.next.onIt && c.readings.length ? ' · ' : ''}
                      {c.next.onIt && c.readings.length ? `this week's reading is on it` : ''}
                    </small>
                  )}
                </span>
                <span className="muted">
                  {dayOf(c.next.item.date)}, {dateOf(c.next.item.date)} · in {c.next.inDays} day{c.next.inDays === 1 ? '' : 's'}
                </span>
              </button>
            )}
            {c.nextBig && (
              <button className="wov-item" onClick={() => ctx.open(c.nextBig as ScholarItem)} title={c.nextBig.title}>
                <Flag size={13} />
                <span className="wov-item-title">{c.nextBig.title}</span>
                <span className="muted">
                  {dayOf(c.nextBig.date)}, {dateOf(c.nextBig.date)}
                </span>
              </button>
            )}
          </span>
        </div>
      )}
      {!c.readings.length && !c.due.length && !c.next && !c.nextBig && <div className="wov-row muted">{c.kind === 'break' ? 'No class this week.' : 'Nothing due or coming up in the next five weeks.'}</div>}
    </section>
  );
}
