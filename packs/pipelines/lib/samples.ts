// Pipelines: sample items for test runs (audit 2026-12-09). A test run sends nothing and reads nothing outside Kea, so a
// trigger or a step that would read Work, School or a mailbox gives one of these instead: realistic values under the
// same names a real item has, so every step and branch after it gets something to work on. Each is marked
// `testRun: true`. Pure, so the tests use it directly.
import { parseFormFields, type FormField } from './triggerSpecs';
import type { Item } from './types';

const day = (offset: number, from = new Date()) => {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const mark = (json: Record<string, any>, extra: Partial<Item> = {}): Item => ({ json: { ...json, testRun: true }, ...extra });

/** A believable answer for one form field, from its label and kind. */
export function sampleAnswer(f: Pick<FormField, 'label' | 'kind' | 'options'>, now = new Date()): any {
  const l = f.label.toLowerCase();
  if (f.kind === 'number') return /age/.test(l) ? 34 : /price|amount|budget|cost|total/.test(l) ? 120 : 3;
  if (f.kind === 'date') return day(3, now);
  if (f.kind === 'yesno') return true;
  if (f.kind === 'choice') return f.options?.[0] ?? '';
  if (f.kind === 'file') return '';
  if (/e-?mail/.test(l)) return 'ava.brooks@example.com';
  if (/phone|mobile|cell/.test(l)) return '555-0142';
  if (/first name/.test(l)) return 'Ava';
  if (/last name|surname/.test(l)) return 'Brooks';
  if (/name/.test(l)) return 'Ava Brooks';
  if (/company|business|organi[sz]ation|school/.test(l)) return 'Brooks Bakery';
  if (/topic|subject|title/.test(l)) return 'Birthday party booking';
  if (/address|street/.test(l)) return '12 Main Street';
  if (/city|town/.test(l)) return 'Denver';
  if (/web|site|url|link/.test(l)) return 'https://example.com';
  if (f.kind === 'longtext' || /message|need|notes?|question|details|comment|request|describe|about/.test(l)) return 'Hi! Do you do birthday parties for about 20 kids on a Saturday afternoon? What would it cost? Thanks, Ava';
  return `Sample ${f.label}`;
}
/** A form's answers as a test run's sample (Form and Kea form triggers). */
export function formSample(fieldsText: string, now = new Date()): Record<string, any> {
  const out: Record<string, any> = {};
  for (const f of parseFormFields(fieldsText)) out[f.label] = sampleAnswer(f, now);
  return out;
}

/** "Read from Work" in a test run: two people or entries of the kind asked for. */
export function workSample(what: string, kind = 'all', now = new Date()): Item[] {
  const base = { org: 'Example organization', orgId: 'example' };
  const people = [
    { id: 'p1', name: 'Ava Brooks', email: 'ava.brooks@example.com' },
    { id: 'p2', name: 'Sam Rivera', email: 'sam.rivera@example.com' }
  ];
  switch (what) {
    case 'missing':
      return people.map((p) => mark({ ...base, ...p, form: 'Availability for next month', formId: 'f1', deadline: `${day(2, now)}T23:59:00.000Z`, nudgedAt: null }));
    case 'shifts':
      return people.map((p, i) => mark({ ...base, id: `s${i + 1}`, name: p.name, accountId: p.id, position: i ? 'Front desk' : 'Lifeguard', date: day(1, now), start: i ? '13:00' : '06:00', end: i ? '18:00' : '12:00', status: 'scheduled', note: '' }));
    case 'clockedin':
      return people.map((p, i) => mark({ ...base, name: p.name, accountId: p.id, position: i ? 'Front desk' : 'Lifeguard', state: i ? 'late' : 'in', minutesLate: i ? 12 : 0, clockedInAt: `${day(0, now)}T${i ? '13:12' : '05:58'}:00.000Z`, clockedOutAt: null, shiftStart: i ? '13:00' : '06:00', shiftEnd: i ? '18:00' : '12:00' }));
    case 'timecards':
      return people.map((p, i) => mark({ ...base, name: p.name, accountId: p.id, periodStart: day(-13, now), periodEnd: day(0, now), hours: i ? 31.5 : 40.25, overtimeHours: i ? 0 : 0.25, approved: false, flags: i, pendingRequests: 0 }));
    case 'certs':
      return people.map((p, i) => mark({ ...base, id: `c${i + 1}`, name: p.name, accountId: p.id, certification: i ? 'CPR / AED' : 'Lifeguard', expiresOn: day(i ? 12 : 28, now), daysLeft: i ? 12 : 28, expired: false }));
    case 'members':
      return people.map((p, i) => mark({ ...base, ...p, role: i ? 'member' : 'manager', title: i ? 'Front desk' : 'Head lifeguard', phone: '555-0142' }));
    case 'requests':
    default:
      return requestSamples(kind, now).map((j) => mark({ ...base, ...j }));
  }
}
function requestSamples(kind: string, now: Date): Record<string, any>[] {
  const all: Record<string, any>[] = [
    { kind: 'swap', id: 'w1', name: 'Ava Brooks', takenBy: 'Sam Rivera', status: 'claimed', date: day(2, now), start: '06:00', end: '12:00', position: 'Lifeguard', note: 'Doctor’s appointment', createdAt: `${day(0, now)}T09:00:00.000Z` },
    { kind: 'timeoff', id: 't1', name: 'Sam Rivera', status: 'pending', timeOffKind: 'vacation', startDate: day(7, now), endDate: day(9, now), hours: 24, createdAt: `${day(0, now)}T09:30:00.000Z` },
    { kind: 'punch', id: 'q1', name: 'Ava Brooks', status: 'pending', punch: 'in', at: `${day(-1, now)}T06:02:00.000Z`, reason: 'forgot', note: 'Forgot to clock in', createdAt: `${day(0, now)}T08:00:00.000Z` }
  ];
  const k = kind === 'all' || !kind ? '' : kind;
  return k ? all.filter((r) => r.kind === k) : all;
}
/** A Work event trigger's test-run sample: one event of the kind it waits for. */
export function workEventSample(event: string, kind = 'all', now = new Date()): Item {
  if (event === 'missing') {
    const items = workSample('missing', kind, now);
    return mark({ org: 'Example organization', form: items[0].json.form, missing: items.length, people: items.map((i) => ({ id: i.json.id, name: i.json.name, email: i.json.email })), names: items.map((i) => i.json.name).join(', ') });
  }
  if (event === 'cert') return workSample('certs', kind, now)[1];
  const reqs = workSample('requests', kind, now);
  return { ...(reqs[0] || mark({ kind: 'timeoff', id: 't1', name: 'Sam Rivera', status: 'pending' })), json: { ...(reqs[0]?.json || {}), event: event || 'request' } };
}

/** Class work for a test run (School: class work), the shape Kea Scholar's calendar items have. */
export function schoolWorkSample(now = new Date()): any[] {
  return [
    { id: 'ex1', courseCode: 'BIO 101', type: 'assignment', title: 'Lab report 3', date: day(1, now), due: '23:59', points: 20, done: null, links: [] },
    { id: 'ex2', courseCode: 'MATH 120', type: 'quiz', title: 'Quiz 4 (chapters 6–7)', date: day(2, now), due: '10:00', points: 10, done: null, links: [] },
    { id: 'ex3', courseCode: 'HIST 200', type: 'reading', title: 'Read chapter 8', date: day(3, now), due: null, points: null, done: null, links: [] },
    { id: 'ex4', courseCode: 'ENG 110', type: 'assignment', title: 'Essay 2 draft', date: day(4, now), due: '23:59', points: 50, done: null, links: [] }
  ];
}
/** Class messages for a test run (School: class messages), as the step gives them. */
export function schoolMessagesSample(now = new Date()): Item[] {
  const body = 'Hi everyone,\n\nQuiz 4 is moved to Thursday because of the campus closure. It covers chapters 6 and 7. The practice set is under Week 8.\n\nProf. Example';
  return [
    mark({ class: 'MATH 120', subject: 'Quiz 4 moved to Thursday', title: 'Quiz 4 moved to Thursday', from: 'Prof. Example', date: `${day(0, now)}T10:00:00.000Z`, read: false, link: '', url: '', body, id: 'ex-m1' }, { text: body }),
    mark({ class: 'BIO 101', subject: 'Bring goggles to lab', title: 'Bring goggles to lab', from: 'Kristin Rowan', date: `${day(-1, now)}T15:00:00.000Z`, read: false, link: '', url: '', body: 'Reminder: goggles are required for Thursday’s lab.', id: 'ex-m2' }, { text: 'Reminder: goggles are required for Thursday’s lab.' })
  ];
}
/** People found, in a test run (Find a person): one sample person matching what was asked. */
export function personSample(query: string): Item {
  const q = String(query || '').trim();
  const name = q && !/@/.test(q) ? q.replace(/\b\w/g, (c) => c.toUpperCase()) : 'Ava Brooks';
  const email = /@/.test(q) ? q : `${name.toLowerCase().replace(/[^a-z]+/g, '.').replace(/^\.|\.$/g, '') || 'ava.brooks'}@example.com`;
  return mark({ name, email, emails: [email], phone: '555-0142', org: 'Example organization', title: '', source: 'Test run sample' });
}
