// The phone feed as the screens use it: the files kept from Kea cloud (sync/feedSync.ts) put together, this phone's own
// checkmarks and reads laid over them (data/mine.ts), and the views each screen needs (Today, the calendar, a class).
import type { ScholarCourse, ScholarCourseDetail, ScholarGrades, ScholarInboxItem, ScholarItem } from '../../../src/lib/api';
import { COUNTS_AS_DUE, IN_CLASS, TESTS, TODO, breakSpans, hasGrade, isBreak } from '../../../src/components/scholar/itemRules';
import { doneOf, inboxKey, mine, withdrawnNow, type DoneLog, type WithdrawnLog } from './mine';
import { parseApprovals, type ApprovalFeed } from './approvals';

export interface PhoneMail {
  id: string;
  course: string;
  subject: string;
  from: string;
  date: string;
  first: string;
  read: boolean;
  url: string;
  text: string;
}
export interface FeedMeta {
  schema: number;
  keaVersion: string;
  synced: string;
  device: string;
}
export interface Feed {
  meta: FeedMeta | null;
  profile: string;
  home: string;
  platform: 'd2l' | 'canvas' | '';
  look: { theme?: string; at?: string; classColors?: Record<string, string> } | null;
  courses: ScholarCourse[];
  details: ScholarCourseDetail[];
  withdrawn: WithdrawnLog;
  items: ScholarItem[];
  grades: Record<string, ScholarGrades>;
  inbox: ScholarInboxItem[];
  inboxDeleted: string[];
  mail: PhoneMail[];
  doneLog: DoneLog;
  notebooks: { name: string; modified: string; text: string }[];
  /** Study files by their path in the study folder ("index.json", "sets/<id>.json", progress files). */
  study: Record<string, any>;
  /** What the computer asks the person to approve (2026-12-11, data/approvals.ts). */
  approvals: ApprovalFeed | null;
}

const parse = (t: string | undefined) => {
  if (!t) return null;
  try {
    return JSON.parse(t);
  } catch {
    return null;
  }
};
/** The kept files (name → text) as one Feed. */
export function feedOf(files: Record<string, string>): Feed {
  const c = parse(files['courses.json']) || {};
  const items: ScholarItem[] = [];
  for (const name of Object.keys(files).sort()) if (/^items-[\w-]+\.json$/.test(name)) items.push(...((parse(files[name])?.items as ScholarItem[]) || []));
  items.sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.due || a.start || '').localeCompare(String(b.due || b.start || '')));
  const inbox = parse(files['inbox.json']) || {};
  const study: Record<string, any> = {};
  for (const [name, text] of Object.entries(files)) if (name.startsWith('study/')) study[name.slice(6)] = parse(text);
  const platform = c.platform === 'canvas' || /instructure|canvas/i.test(c.home || '') ? 'canvas' : c.home ? 'd2l' : '';
  return {
    meta: parse(files['meta.json']),
    profile: c.profile || '',
    home: c.home || '',
    platform,
    look: c.look || null,
    courses: c.courses || [],
    details: c.details || [],
    withdrawn: c.withdrawn || {},
    items,
    grades: parse(files['grades.json'])?.grades || {},
    inbox: inbox.inbox || [],
    inboxDeleted: inbox.inboxDeleted || [],
    mail: parse(files['mail.json'])?.mail || [],
    doneLog: parse(files['done.json'])?.doneLog || {},
    notebooks: parse(files['notebooks.json'])?.notebooks || [],
    study,
    approvals: parseApprovals(files['approvals.json'])
  };
}

// ---------- Dates ----------
const pad = (n: number) => String(n).padStart(2, '0');
export const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
export const dayOf = (s: string) => new Date(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)));
/** When it's due or happens, as a time on its day: "23:59" for work with no time. */
export const timeOf = (it: ScholarItem) => it.due || it.start || (TODO.has(it.type) && !IN_CLASS.has(it.type) ? '23:59' : '');
export const isClassMeeting = (it: ScholarItem) => ['lecture', 'lab', 'recitation', 'seminar', 'class_session', 'office_hours'].includes(it.type);

/** Past due, not checked off and not graded (the desktop's rule, kinds.tsx isMissing). */
export function isMissing(it: ScholarItem, now = new Date()) {
  if (it.done || hasGrade(it) || !TODO.has(it.type) || IN_CLASS.has(it.type) || it.optional) return false;
  const today = ymd(now);
  const day = it.dateEnd && it.type === 'reading' ? it.dateEnd : it.date;
  if (day < today) return true;
  if (day > today) return false;
  const due = it.due || (it.type === 'reading' ? null : '23:59');
  return !!due && `${pad(now.getHours())}:${pad(now.getMinutes())}` > due;
}

// ---------- The model ----------
export interface Model {
  feed: Feed;
  /** Items with this phone's checkmarks applied, withdrawn classes left out. */
  items: ScholarItem[];
  courses: ScholarCourse[];
  details: ScholarCourseDetail[];
  /** Announcements, grades and notices (not messages from people), newest first, deleted ones gone. */
  alerts: ScholarInboxItem[];
  /** Messages from people (the class site's mailbox and its messages), newest first. */
  messages: (PhoneMail & { unread: boolean; conv?: string })[];
  unreadAlerts: number;
  colors: Record<string, string>;
}
export const CLASS_COLORS = ['#8ab4f8', '#81c995', '#fcad70', '#c58af9', '#f28b82', '#78d9ec', '#fdd663', '#ff8bcb'];
// (People: a message, or anything with a reply thread or a sender, like the phone's own Canvas checks find.)
const isPerson = (i: ScholarInboxItem) => i.kind === 'message' || !!(i as any).conv || !!(i as any).from;

export function modelOf(feed: Feed, phoneInbox: ScholarInboxItem[] = []): Model {
  const myDone = mine.done();
  const gone = withdrawnNow(feed.withdrawn, mine.withdrawn());
  const courses = feed.courses.filter((c) => !gone.has(c.id));
  const details = feed.details.filter((c) => !gone.has(c.id));
  const items = feed.items.filter((it) => !gone.has(it.courseId)).map((it) => {
    const done = doneOf(it, feed.doneLog, myDone);
    return done === it.done ? it : { ...it, done };
  });
  const read = new Set(mine.read());
  const deleted = new Set([...feed.inboxDeleted, ...mine.deleted()]);
  const seen = new Set<string>();
  const all = [...phoneInbox, ...feed.inbox]
    .filter((i) => {
      const k = inboxKey(i);
      if (deleted.has(k) || seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .map((i) => (read.has(i.id) && !i.read ? { ...i, read: true } : i))
    .sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const alerts = all.filter((i) => !isPerson(i));
  // (People: the class site's mailbox, plus messages the phone's own check found.)
  const inMail = new Set(feed.mail.map((m) => m.id));
  const messages = [
    ...feed.mail.map((m) => ({ ...m, unread: !m.read && !read.has(m.id) })),
    ...all
      .filter((i) => isPerson(i) && !inMail.has(i.id))
      .map((i) => ({ id: i.id, course: i.course, subject: i.title, from: String((i as any).from || ''), date: '', first: i.at, read: i.read, url: i.url, text: i.body, unread: !i.read, conv: (i as any).conv as string | undefined }))
  ].sort((a, b) => String(b.first).localeCompare(String(a.first)));
  const saved = feed.look?.classColors || {};
  const colors: Record<string, string> = {};
  feed.courses.forEach((c, i) => (colors[c.code] = saved[c.id] || saved[c.code] || CLASS_COLORS[i % CLASS_COLORS.length]));
  // (The person's own events, from the PC since 0.153: the desktop calendar's Personal colour.)
  if (!colors.Personal) colors.Personal = saved.personal || '#a8c7fa';
  return { feed, items, courses, details, alerts, messages, unreadAlerts: alerts.filter((a) => !a.read).length, colors };
}

// ---------- Views ----------
export interface TodayView {
  classes: ScholarItem[];
  dueToday: ScholarItem[];
  dueTomorrow: ScholarItem[];
  missing: ScholarItem[];
  tests: ScholarItem[];
  week: ScholarItem[];
  breakNow: { name: string; from: string; to: string } | null;
}
export function todayView(items: ScholarItem[], now = new Date()): TodayView {
  const today = ymd(now);
  const tomorrow = ymd(addDays(now, 1));
  const in7 = ymd(addDays(now, 7));
  const live = items.filter((it) => !isBreak(it));
  const due = (it: ScholarItem) => COUNTS_AS_DUE.has(it.type) && !it.done && !it.optional;
  const byTime = (a: ScholarItem, b: ScholarItem) => timeOf(a).localeCompare(timeOf(b));
  const spans = breakSpans(items);
  const br = spans.find((s) => s.from <= today && today <= s.to) || null;
  return {
    classes: br ? [] : live.filter((it) => it.date === today && isClassMeeting(it)).sort(byTime),
    dueToday: live.filter((it) => it.date === today && due(it)).sort(byTime),
    dueTomorrow: live.filter((it) => it.date === tomorrow && due(it)).sort(byTime),
    // (Two weeks back at most: older missing work is on the class page, not shouted about every morning.)
    // (Today's late work stays under Due today, marked Missing, rather than showing twice.)
    missing: live.filter((it) => it.date >= ymd(addDays(now, -14)) && it.date < today && isMissing(it, now)).sort((a, b) => b.date.localeCompare(a.date)),
    tests: live.filter((it) => TESTS.has(it.type) && !it.done && it.date > tomorrow && it.date <= in7),
    week: live.filter((it) => it.date > tomorrow && it.date <= in7 && due(it) && !TESTS.has(it.type)),
    breakNow: br ? { name: br.name, from: br.from, to: br.to } : null
  };
}

/** The days of a month's grid (weeks starting Sunday), each with its items; breaks as spans. */
export function monthView(items: ScholarItem[], year: number, month: number) {
  const first = new Date(year, month, 1);
  const start = addDays(first, -first.getDay());
  const days: { date: string; inMonth: boolean; items: ScholarItem[] }[] = [];
  const byDay = new Map<string, ScholarItem[]>();
  for (const it of items) if (!isBreak(it)) (byDay.get(it.date) || byDay.set(it.date, []).get(it.date)!).push(it);
  for (let i = 0; i < 42; i++) {
    const d = addDays(start, i);
    if (i >= 35 && d.getMonth() !== month) break;
    const key = ymd(d);
    days.push({ date: key, inMonth: d.getMonth() === month, items: byDay.get(key) || [] });
  }
  const from = days[0].date;
  const to = days[days.length - 1].date;
  const breaks = breakSpans(items).filter((b) => b.to >= from && b.from <= to);
  return { days, breaks };
}

/** An item's due line: "Due today 11:59 PM", "Tue, Dec 2 · 10:00 AM". */
export function clock(t: string | null | undefined) {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  if (Number.isNaN(h)) return '';
  return `${((h + 11) % 12) + 1}:${pad(m || 0)} ${h < 12 ? 'AM' : 'PM'}`;
}
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export function dayName(date: string, now = new Date()) {
  if (date === ymd(now)) return 'Today';
  if (date === ymd(addDays(now, 1))) return 'Tomorrow';
  if (date === ymd(addDays(now, -1))) return 'Yesterday';
  const d = dayOf(date);
  return `${DAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}`;
}
export const shortDate = (date: string) => {
  const d = dayOf(date);
  return `${MONTHS[d.getMonth()]} ${d.getDate()}`;
};
/** "3 h ago", "just now", "2 days ago". */
export function ago(at: string | number | null | undefined, now = Date.now()) {
  const t = typeof at === 'number' ? at : at ? Date.parse(at) : NaN;
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, (now - t) / 1000);
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  const d = Math.round(s / 86400);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}
