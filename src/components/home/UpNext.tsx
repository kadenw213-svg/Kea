// Home's left column (2026-12-03 redesign). For a student, "Up next": ONE big action (study for the nearest quiz or
// test, else finish what's due soonest, else review missing work), then Due (work to hand in only), one Next class
// line, and the missing count, the same as the calendar's. For someone at work: the next shift and the to-do box when
// signed in, and their AI folders. The rules are in upNextRules.ts.
// Every row is a real button named by what it opens. Rows of a list share one Tab stop (↑↓ move between them).
import { useMemo } from 'react';
import { AlertTriangle, ArrowRight, BookOpenCheck, Briefcase, CalendarCheck, ChevronRight, Clock, Folder, FolderPlus, GraduationCap, LogIn, Plus, Users } from 'lucide-react';
import type { ScholarCourse, ScholarItem, WorkEvent } from '../../lib/api';
import { openScholar } from '../../../packs/school/ui/scholarStore';
import { useColors } from '../../../packs/school/ui/kinds';
import { openWork } from '../../lib/modes';
import { useSettings } from '../../core/settings';
import type { KnownProject } from '../../lib/projects';
import { signInWithGoogle, useHubStatus } from '../../core/account/hubStore';
import { HomeClock } from '../../../packs/work/ui/TimeClock';
import { dayLabel, planUpNext } from './upNextRules';
import { isDone, isMissing, openItem, studyFor, useSchoolHome, useWorkHome } from './homeData';
import { makeContextFolder } from './NewProject';
import { openFiles } from './homeNav';
// (Pipelines waiting for the person: a row each, only while something waits. Kea P9.)
import { WaitingList } from '../studio/WaitingList';

function clock(hhmm: string | null) {
  if (!hhmm) return '';
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(2000, 0, 1, h, m).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}
const dueText = (it: ScholarItem) => `${dayLabel(it.date)}${it.due ? ` · ${clock(it.due)}` : ''}`;

/** ↑↓ between Home's rows (the rows carry data-nav). */
export function navKeys(e: React.KeyboardEvent) {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const all = [...document.querySelectorAll<HTMLElement>('.kh [data-nav]')].filter((el) => el.getClientRects().length);
  const i = all.indexOf(document.activeElement as HTMLElement);
  if (i < 0) return;
  e.preventDefault();
  if (e.key === 'ArrowUp' && i === 0) return (document.querySelector('.kh .hb-input') as HTMLElement | null)?.focus();
  all[Math.max(0, Math.min(all.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
}

/** Fixed-height placeholders while the data loads: nothing moves when it arrives, and never "Nothing due" too early. */
export function Skeleton({ rows, tall = false }: { rows: number; tall?: boolean }) {
  return (
    <div className="kh-skel" aria-hidden>
      {tall && <div className="kh-skel-big" />}
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="kh-skel-row" />
      ))}
    </div>
  );
}

function Head({ title, link, onLink }: { title: string; link?: string; onLink?: () => void }) {
  return (
    <div className="kh-head">
      <h2>{title}</h2>
      {link && (
        <button className="kh-link" data-nav onClick={onLink}>
          {link} <ChevronRight size={14} />
        </button>
      )}
    </div>
  );
}

// ---------- School ----------
function SchoolUpNext({ courses, items }: { courses: ScholarCourse[]; items: ScholarItem[] }) {
  const s = useSettings((st) => st.values);
  const days = Number(s['home.todayDays']) || 7;
  const max = Number(s['home.todayMax']) || 5;
  const plan = useMemo(() => planUpNext(items, { days, max, studyDays: Number(s['home.studyDays']) || 7, examDays: Number(s['home.examDays']) || 21, study: s['home.suggestStudy'] !== false, isMissing: (i) => isMissing(i), isDone }), [items, days, max, s['home.studyDays'], s['home.examDays'], s['home.suggestStudy']]);
  const colors = useColors(courses.map((c) => c.id));
  const showNextClass = s['home.showNextClass'] !== false;
  const a = plan.action;
  const it = a?.item;
  const calendar = () => openScholar({ name: 'calendar' });
  let primary: JSX.Element;
  if (a?.kind === 'study' && it)
    primary = (
      <button className="kh-action" data-nav onClick={() => studyFor(it)} style={{ ['--kc' as any]: colors.item(it) }}>
        <span className="kh-action-ic">
          <BookOpenCheck size={20} />
        </span>
        <span className="kh-main">
          <span className="kh-title" title={`Study for ${it.title}`}>
            Study for {it.title}
          </span>
          <span className="kh-sub">
            {it.courseCode} · {dueText(it)}
          </span>
        </span>
        <span className="kh-cta">
          Start studying <ArrowRight size={15} />
        </span>
      </button>
    );
  else if (a?.kind === 'finish' && it)
    primary = (
      <button className="kh-action" data-nav onClick={() => openItem(it)} style={{ ['--kc' as any]: colors.item(it) }}>
        <span className="kh-action-ic">
          <CalendarCheck size={20} />
        </span>
        <span className="kh-main">
          <span className="kh-title" title={`Finish ${it.title}`}>
            Finish {it.title}
          </span>
          <span className="kh-sub">
            {it.courseCode} · due {dueText(it)}
          </span>
        </span>
        <span className="kh-cta">
          Open <ArrowRight size={15} />
        </span>
      </button>
    );
  else if (a?.kind === 'missing')
    primary = (
      <button className="kh-action warn" data-nav onClick={calendar}>
        <span className="kh-action-ic">
          <AlertTriangle size={20} />
        </span>
        <span className="kh-main">
          <span className="kh-title">
            {plan.missing} missing assignment{plan.missing === 1 ? '' : 's'}
          </span>
          <span className="kh-sub">Hand them in if you still can, or check off the ones you already did.</span>
        </span>
        <span className="kh-cta">
          Review them <ArrowRight size={15} />
        </span>
      </button>
    );
  else
    primary = (
      <div className="kh-action calm">
        <span className="kh-action-ic">
          <CalendarCheck size={20} />
        </span>
        <span className="kh-main">
          <span className="kh-title">Nothing due this week</span>
          <span className="kh-sub">You’re all caught up.</span>
        </span>
      </div>
    );

  let lastDay = '';
  return (
    <>
      {primary}
      {plan.due.length > 0 && (
        <ul className="kh-list" aria-label="Due">
          {plan.due.map((d, i) => {
            const day = dayLabel(d.date);
            const show = day !== lastDay;
            lastDay = day;
            return (
              <li key={d.id}>
                <button className="kh-row due" data-nav tabIndex={i === 0 ? 0 : -1} onClick={() => openItem(d)} aria-label={`${d.title}, ${d.courseCode}, due ${dueText(d)}`}>
                  <span className={`kh-day ${day === 'Today' ? 'today' : ''}`}>{show ? day : ''}</span>
                  <span className="kh-dot" style={{ background: colors.item(d) }} />
                  <span className="kh-name" title={d.title}>
                    {d.title}
                  </span>
                  <span className="kh-meta">{[d.title.includes(d.courseCode) ? '' : d.courseCode, d.due ? clock(d.due) : ''].filter(Boolean).join(' · ')}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="kh-lines">
        {/* The next exam or midterm, from further ahead than the week (2026-12-13 review: Up next only ever offered quizzes). */}
        {plan.exam && (
          <button className="kh-line" data-nav onClick={() => studyFor(plan.exam!)} title={`Study for ${plan.exam.title} (${plan.exam.courseCode}, ${dueText(plan.exam)})`}>
            <BookOpenCheck size={14} />
            <span className="kh-ell" style={{ whiteSpace: 'normal' }}>
              {/* (Named with its class: "Midterm 2" alone didn't say which class, round 2.) */}
              <u>Study for {plan.exam.title.includes(plan.exam.courseCode) ? plan.exam.title : `${plan.exam.courseCode} ${plan.exam.title}`}</u> · {plan.examIn === 0 ? 'today' : plan.examIn === 1 ? 'tomorrow' : `in ${plan.examIn} days`}
            </span>
          </button>
        )}
        {plan.missing > 0 && a?.kind !== 'missing' && (
          <button className="kh-line warn" data-nav onClick={calendar}>
            <AlertTriangle size={14} /> {plan.missing} missing · <u>Review them</u>
          </button>
        )}
        {showNextClass && plan.nextClass && (
          <button className="kh-line" data-nav onClick={() => openScholar({ name: 'class', courseId: plan.nextClass!.courseId })}>
            <GraduationCap size={14} />
            <span className="kh-ell">
              Next class: {plan.nextClass.courseCode} {plan.nextClass.title.replace(new RegExp(`^${plan.nextClass.courseCode}\\s*`), '')} · {dayLabel(plan.nextClass.date)}
              {plan.nextClass.start ? ` ${clock(plan.nextClass.start)}` : ''}
              {plan.nextClass.location ? ` · ${plan.nextClass.location.split(',').pop()!.trim()}` : ''}
            </span>
          </button>
        )}
      </div>
    </>
  );
}

function AddClasses() {
  return (
    <button className="kh-action" data-nav onClick={() => openScholar({ name: 'add' })}>
      <span className="kh-action-ic">
        <Plus size={20} />
      </span>
      <span className="kh-main">
        <span className="kh-title">Add your classes</span>
        {/* (Wraps: cut at "…and studyi…" on a 1600-wide window, round 2.) */}
        <span className="kh-sub" style={{ whiteSpace: 'normal' }}>
          What’s due, your readings, and studying, kept up to date for you.
        </span>
      </span>
      <span className="kh-cta">
        Add <ArrowRight size={15} />
      </span>
    </button>
  );
}

// ---------- Work ----------
function shiftWhen(e: WorkEvent) {
  const s = new Date(e.start);
  const end = new Date(e.end);
  const t = (d: Date) => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dayLabel(`${s.getFullYear()}-${pad(s.getMonth() + 1)}-${pad(s.getDate())}`)} · ${t(s)}–${t(end)}`;
}

/** The next shift and the to-do box (signed in), or one plain line saying how to see them. */
function WorkNext({ compact = false }: { compact?: boolean }) {
  const status = useHubStatus();
  const signedIn = !!status?.signedIn;
  const data = useWorkHome(signedIn);
  if (status && !signedIn)
    return (
      <button className="kh-line" data-nav onClick={() => signInWithGoogle()}>
        <LogIn size={14} /> Sign in to see your shifts and to-do
      </button>
    );
  if (!data) return compact ? null : <Skeleton rows={2} />;
  if (data.offline && !data.next && !data.todo.length) return <div className="kh-note">Can’t reach your organization right now. Your shifts show here when it’s back.</div>;
  return (
    <>
      {!compact && <HomeClock />}
      {data.next ? (
        <button className="kh-line" data-nav onClick={openWork}>
          <Clock size={14} />
          <span className="kh-ell">
            Next shift: {data.next.title} · {shiftWhen(data.next)}
            {data.next.location ? ` · ${data.next.location}` : ''}
          </span>
        </button>
      ) : (
        !compact && <div className="kh-note">No shifts in the next three weeks.</div>
      )}
      {!compact && data.todo.length > 0 && (
        <ul className="kh-list" aria-label="To do">
          {data.todo.slice(0, 4).map((t, i) => (
            <li key={t.key}>
              <button className="kh-row" data-nav tabIndex={i === 0 ? 0 : -1} onClick={openWork}>
                <span className={`kh-dot ${t.overdue ? 'bad' : ''}`} />
                <span className="kh-name">{t.title}</span>
                <span className="kh-meta">{t.orgName}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

// ---------- AI folders ----------
const NONE: KnownProject[] = [];
const KIND = { class: { I: GraduationCap, label: 'Class' }, work: { I: Briefcase, label: 'Work' }, personal: { I: Folder, label: 'Folder' } } as const;

/** The person's AI folders (classes, teams, projects): one click opens each in Files. */
export function YourFolders() {
  const known: KnownProject[] = useSettings((s) => (Array.isArray(s.values['projects.known']) ? s.values['projects.known'] : NONE));
  return (
    <>
      <Head title="Your folders" link={known.length ? 'All files' : undefined} onLink={() => openFiles()} />
      {known.length ? (
        <ul className="kh-list" aria-label="Your folders">
          {known.slice(0, 5).map((k, i) => {
            const { I, label } = KIND[k.kind] || KIND.personal;
            const shared = k.name.includes(' · ');
            return (
              <li key={k.dir}>
                <button className="kh-row" data-nav tabIndex={i === 0 ? 0 : -1} onClick={() => openFiles('ai:' + k.dir)}>
                  <span className="kh-ic">{shared ? <Users size={16} /> : <I size={16} />}</span>
                  <span className="kh-name">{k.name}</span>
                  <span className="kh-meta">{shared ? 'Shared' : label}</span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="kh-empty">
          <p>Keep related files together (a team’s sheets, a project’s notes), and Kea’s AI can use them when you ask.</p>
          <button className="btn sm" data-nav onClick={() => makeContextFolder(() => {})}>
            <FolderPlus size={14} /> New AI folder
          </button>
        </div>
      )}
    </>
  );
}

/** Home's left column. */
export function UpNext({ school, work }: { school: boolean; work: boolean }) {
  return (
    <>
      <WaitingList variant="rows" />
      <UpNextInner school={school} work={work} />
    </>
  );
}
function UpNextInner({ school, work }: { school: boolean; work: boolean }) {
  const days = Number(useSettings((s) => s.values['home.todayDays'])) || 7;
  const showDue = useSettings((s) => s.values['home.showToday']) !== false;
  const data = useSchoolHome(school && showDue, days);
  if (school && showDue)
    return (
      <>
        <Head title="Up next" link={data?.courses.length ? 'This week' : undefined} onLink={() => openScholar({ name: 'calendar' })} />
        {!data ? <Skeleton rows={(Number(useSettings.getState().values['home.todayMax']) || 5) + 1} tall /> : data.courses.length ? <SchoolUpNext courses={data.courses} items={data.items} /> : <AddClasses />}
        {work && <WorkNext compact />}
      </>
    );
  if (work)
    return (
      <>
        <Head title="Up next" link="Open Work" onLink={openWork} />
        <WorkNext />
        <div className="kh-gap" />
        <YourFolders />
      </>
    );
  return <YourFolders />;
}
