// Pipelines, school steps (Kea 0.143): what Kea Scholar already knows about the person's classes, for pipelines to
// use. Pure declarations (the tests load them); what they do is in nodes/school.ts.
// - "School: class work": a class's work for this week (or the next days, or a range): one item per assignment,
//   quiz, exam or reading, with its due time, points, whether it's checked off, its description and links.
// - "School: class messages": the class site's messages (its email) Kea has read: the newest, unread only, from one
//   class or sender, each with its whole text when Kea can read it.
import { registerSpec } from './specs';
import './bizSpecs';
import type { NodeSpec } from './types';

const IN = [{ id: 'in', label: 'In' }];
const OUT = [{ id: 'out', label: 'Out' }];
const clip = (s: any, n = 30) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

export const SCHOOL_RANGES = [
  { value: 'week', label: 'This week (Monday to Sunday)' },
  { value: 'next7', label: 'The next 7 days' },
  { value: 'next14', label: 'The next 14 days' },
  { value: 'nextweek', label: 'Next week' },
  { value: 'custom', label: 'Days I choose' }
];

/** The days a "School: class work" step reads: [from, to] as YYYY-MM-DD (this PC's time zone). Pure. */
export function schoolRange(c: Record<string, any>, now = new Date()): [string, string] {
  const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const day = (offset: number, base = now) => new Date(base.getFullYear(), base.getMonth(), base.getDate() + offset);
  const monday = day(-((now.getDay() + 6) % 7));
  const r = String(c.range || 'week');
  if (r === 'next7') return [ymd(now), ymd(day(6))];
  if (r === 'next14') return [ymd(now), ymd(day(13))];
  if (r === 'nextweek') return [ymd(day(7, monday)), ymd(day(13, monday))];
  if (r === 'custom') {
    const raw = String(c.from || 'today').trim().toLowerCase();
    let from = now;
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      const [y, m, d] = raw.split('-').map(Number);
      from = new Date(y, m - 1, d);
    } else if (raw === 'tomorrow') from = day(1);
    else if (/^[+-]\d+$/.test(raw)) from = day(Number(raw));
    const n = Math.max(1, Math.min(366, Math.round(Number(c.days) || 7)));
    return [ymd(from), ymd(day(n - 1, from))];
  }
  return [ymd(monday), ymd(day(6, monday))];
}

/** Kinds of class work that are "work with a due date" (not class meetings or readings). */
export const GRADED_TYPES = new Set(['assignment', 'quiz', 'exam', 'test', 'discussion', 'lab', 'project', 'paper', 'homework', 'presentation', 'midterm', 'final']);

/** Kinds that are never "work with a due date" (class meetings and readings), even with points on them. */
const NOT_WORK = new Set(['lecture', 'class', 'meeting', 'session', 'reading', 'office_hours', 'office hours', 'event', 'holiday', 'break']);

/** One calendar item from Scholar as a pipeline item's values. Pure. */
export function schoolWorkItem(it: Record<string, any>): Record<string, any> {
  const links = (Array.isArray(it.links) ? it.links : []).filter((l: any) => l && /^https:/i.test(String(l.url || ''))).slice(0, 12);
  return {
    class: String(it.courseCode || ''),
    title: String(it.title || ''),
    type: String(it.type || ''),
    date: it.date || null,
    due: it.due || null,
    points: it.points ?? null,
    done: !!it.done,
    handedIn: it.handIn === 'graded' || it.handIn === 'submitted',
    score: it.handScore || null,
    module: it.module || '',
    description: String(it.description || '').slice(0, 4000),
    url: links[0]?.url || '',
    links: links.map((l: any) => ({ label: String(l.label || ''), url: String(l.url) })),
    id: String(it.id || '')
  };
}

/** Which of Scholar's items a "School: class work" step keeps (its class, kinds, checked off and "only" settings). Pure. */
export function pickSchoolWork(items: Record<string, any>[], c: Record<string, any>): Record<string, any>[] {
  const classes = String(c.classes || '')
    .toUpperCase()
    .split(/[,;]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  const only = String(c.only || '').trim().toLowerCase();
  return items
    .filter((it) => !it.withdrawn)
    .filter((it) => !classes.length || classes.includes(String(it.courseCode || '').toUpperCase()))
    .filter((it) => {
      if (c.include === 'all') return true;
      const t = String(it.type || '').toLowerCase();
      return GRADED_TYPES.has(t) || (!NOT_WORK.has(t) && (!!it.due || it.points != null));
    })
    .filter((it) => c.done === true || !it.done)
    .filter((it) => !only || String(it.id || '').toLowerCase() === only || String(it.title || '').toLowerCase().includes(only))
    .sort((a, b) => `${a.date} ${a.due || a.start || '99'}`.localeCompare(`${b.date} ${b.due || b.start || '99'}`));
}

const SCHOOL_STEPS: NodeSpec[] = [
  {
    type: 'school-work',
    title: 'School: class work',
    what: 'Your classes’ work from Kea Scholar, no AI: this week, the next days or days you choose. One item per assignment, quiz or exam (or everything, readings and class meetings too) with class, title, type, date, due, points, done, description and links.',
    icon: 'GraduationCap',
    category: 'apps',
    inputs: IN,
    outputs: OUT,
    fields: [
      { key: 'classes', type: 'text', label: 'Classes', default: '', expressions: true, placeholder: 'All classes (or e.g. BIO 101, or {{ $json.class }})' },
      { key: 'range', type: 'select', label: 'When', default: 'week', options: SCHOOL_RANGES },
      { key: 'from', type: 'text', label: 'From', default: 'today', expressions: true, showIf: { key: 'range', equals: 'custom' }, placeholder: 'today, tomorrow, 2026-12-14 or +3' },
      { key: 'days', type: 'number', label: 'For how many days', default: 7, min: 1, max: 366, showIf: { key: 'range', equals: 'custom' } },
      {
        key: 'include',
        type: 'select',
        label: 'What',
        default: 'due',
        options: [
          { value: 'due', label: 'Work with a due date (assignments, quizzes, exams)' },
          { value: 'all', label: 'Everything (readings and class meetings too)' }
        ]
      },
      { key: 'done', type: 'toggle', label: 'Include work already checked off', default: false, advanced: true },
      { key: 'only', type: 'text', label: 'Only this item', default: '', expressions: true, advanced: true, placeholder: 'e.g. {{ $json.title }}', help: 'Part of its title (or its id): for the details of the one item a School event started with.' },
      { key: 'one', type: 'toggle', label: 'One item with the whole list', default: false, advanced: true, help: 'Off: one item for each piece of work. On: one item with them all as a list, and a plain-text summary as its text (handy for an AI step or an email).' }
    ],
    timeout: 60,
    summary: (c) => `${c.include === 'all' ? 'Everything' : 'Work due'} ${(SCHOOL_RANGES.find((r) => r.value === c.range)?.label || 'this week').replace(/ \(.*\)$/, '').toLowerCase()}${String(c.classes || '').trim() ? ` in ${clip(c.classes, 20)}` : ''}`
  },
  {
    type: 'school-messages',
    title: 'School: class messages',
    what: 'Messages from your class site’s mailbox that Kea has read, no AI: the newest first, unread only or all, from one class or sender. Each is one item with class, subject, from, date, read, link and body (its whole text, when Kea can read it).',
    icon: 'Mail',
    category: 'apps',
    inputs: IN,
    outputs: OUT,
    fields: [
      { key: 'unread', type: 'toggle', label: 'Unread only', default: true },
      { key: 'count', type: 'number', label: 'At most', default: 10, min: 1, max: 100 },
      { key: 'classes', type: 'text', label: 'Only these classes', default: '', expressions: true, advanced: true, placeholder: 'All classes (or e.g. BIO 101)' },
      { key: 'from', type: 'text', label: 'Only from', default: '', expressions: true, advanced: true, placeholder: 'Anyone (or part of a name or address)' },
      { key: 'days', type: 'number', label: 'From the last (days)', default: 14, min: 1, max: 365, advanced: true },
      { key: 'full', type: 'toggle', label: 'Read each message in full', default: true, advanced: true, help: 'Off: just the preview the mailbox shows (faster: Kea doesn’t open each message on the class site).' }
    ],
    timeout: 300,
    summary: (c) => `${c.unread === false ? 'Newest' : 'Unread'} class messages${String(c.classes || '').trim() ? ` in ${clip(c.classes, 20)}` : ''}${String(c.from || '').trim() ? ` from ${clip(c.from, 20)}` : ''}`
  }
];
for (const s of SCHOOL_STEPS) registerSpec(s);

/** Which class-site messages a "School: class messages" step keeps. Pure. */
export function pickMessages<T extends { course?: string; from?: string; at?: string; read?: boolean }>(list: T[], c: Record<string, any>, now = Date.now()): T[] {
  const classes = String(c.classes || '')
    .toUpperCase()
    .split(/[,;]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  const from = String(c.from || '')
    .toLowerCase()
    .split(/[,;]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  const since = now - Math.max(1, Number(c.days) || 14) * 864e5;
  return list
    .filter((m) => c.unread === false || !m.read)
    .filter((m) => !classes.length || classes.includes(String(m.course || '').toUpperCase()))
    .filter((m) => !from.length || from.some((w) => String(m.from || '').toLowerCase().includes(w)))
    .filter((m) => !m.at || !Number.isFinite(Date.parse(m.at)) || Date.parse(m.at) >= since)
    .sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')))
    .slice(0, Math.max(1, Math.min(100, Number(c.count) || 10)));
}
