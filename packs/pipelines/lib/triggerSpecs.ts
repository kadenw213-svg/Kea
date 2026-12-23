// Pipelines, triggers on this PC (Kea 0.133): the trigger node types, declared once here (pure: no app imports, so the
// tests load it). What each does when Run is pressed is in nodes/triggers.ts; what makes it fire by itself is the
// trigger service in the main process (electron/core/jobs/pipelineTriggers.cjs), which reads these same settings from the saved
// file. Every type has sensible defaults; the rest (missed runs, timings, filters) is under Advanced.
import { registerSpec } from './specs';
import type { FieldSpec, NodeSpec } from './types';

const OUT = [{ id: 'out', label: 'Out' }];
const clip = (s: any, n = 40) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};
const baseName = (p: string) => String(p || '').split(/[\\/]/).filter(Boolean).pop() || p;

/** The missed-run policy (research §4.4), under Advanced, with the type's own default. */
const missed = (def: 'each' | 'once' | 'skip', help: string): FieldSpec => ({
  key: 'missed',
  type: 'select',
  label: 'Runs missed while the PC was off or asleep',
  default: def,
  advanced: true,
  options: [
    { value: 'each', label: 'Run each one' },
    { value: 'once', label: 'Run once for all of them' },
    { value: 'skip', label: 'Skip them' }
  ],
  help
});

// ---------- The form a Manual start asks for ----------
export type FormFieldKind = 'text' | 'longtext' | 'number' | 'date' | 'choice' | 'yesno' | 'file';
export interface FormField {
  label: string;
  kind: FormFieldKind;
  required: boolean;
  options?: string[];
}
/**
 * The form's fields, one per line: "Name", "Age: number", "Due: date", "Size: choice S / M / L", "Notes: long text",
 * "Photo: file", "Urgent: yes/no"; a * after the name makes it required ("Email*").
 */
export function parseFormFields(text: string): FormField[] {
  const out: FormField[] = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const i = line.indexOf(':');
    let label = (i >= 0 ? line.slice(0, i) : line).trim();
    const kindText = (i >= 0 ? line.slice(i + 1) : '').trim();
    const required = /\*$/.test(label);
    label = label.replace(/\*+$/, '').trim();
    if (!label || out.some((f) => f.label === label)) continue;
    const k = kindText.toLowerCase();
    let kind: FormFieldKind = 'text';
    let options: string[] | undefined;
    if (/^(long ?text|paragraph|notes?)$/.test(k)) kind = 'longtext';
    else if (/^(number|amount|count)$/.test(k)) kind = 'number';
    else if (/^date$/.test(k)) kind = 'date';
    else if (/^(yes ?\/ ?no|yes or no|checkbox|tick)$/.test(k)) kind = 'yesno';
    else if (/^(file|files|document|attachment)s?$/.test(k)) kind = 'file';
    else if (/^(choice|choose|one of)\b/.test(k)) {
      kind = 'choice';
      options = kindText
        .replace(/^(choice|choose|one of)\s*/i, '')
        .split(/\s*[/,|]\s*/)
        .map((o) => o.trim())
        .filter(Boolean)
        .slice(0, 30);
      if (!options.length) kind = 'text';
    }
    out.push({ label: label.slice(0, 80), kind, required, ...(options ? { options } : {}) });
    if (out.length >= 30) break;
  }
  return out;
}
/** Check filled-in values against the fields: the problems in plain words ([] when it's fine). */
export function formProblems(fields: FormField[], values: Record<string, any>): string[] {
  const out: string[] = [];
  for (const f of fields) {
    const v = values[f.label];
    const empty = v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
    if (empty) {
      if (f.required) out.push(`Fill in “${f.label}”.`);
      continue;
    }
    if (f.kind === 'number' && !Number.isFinite(Number(v))) out.push(`“${f.label}” should be a number.`);
    if (f.kind === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(String(v))) out.push(`“${f.label}” should be a date.`);
    if (f.kind === 'choice' && f.options && !f.options.includes(String(v))) out.push(`“${f.label}” should be one of: ${f.options.join(', ')}.`);
  }
  return out;
}

const TRIGGERS: NodeSpec[] = [
  {
    type: 'form',
    title: 'Manual start with a form',
    what: 'Starts the pipeline when you press Run, after you fill in a short form (its fields are the item’s values, for example {{ $json.Name }}). File fields also pass the files on.',
    icon: 'ClipboardList',
    category: 'trigger',
    inputs: [],
    outputs: OUT,
    fields: [
      { key: 'fields', type: 'longtext', label: 'Form fields, one per line', default: 'Topic*\nNotes: long text', placeholder: 'Name*\nDue: date\nSize: choice S / M / L\nPhoto: file', help: 'Kinds: text (the default), long text, number, date, yes/no, file, or choice A / B / C. A * after the name makes it required.', required: true },
      { key: 'message', type: 'text', label: 'What the form says at the top', default: '', advanced: true, placeholder: 'Default: Fill in the form to start.' }
    ],
    check: (c) => (parseFormFields(c.fields).length ? [] : [{ level: 'error', text: 'has no form fields. Add one per line.' }]),
    summary: (c) => {
      const f = parseFormFields(c.fields);
      return f.length ? `Asks for ${f.map((x) => x.label).slice(0, 3).join(', ')}${f.length > 3 ? '…' : ''}` : 'No fields yet';
    }
  },
  {
    type: 'schedule',
    title: 'Schedule',
    what: 'Starts the pipeline on a schedule while Kea is running on this PC: every N minutes or hours, every day or on chosen weekdays at a time, or a cron line (Advanced). The item has scheduledFor, firedAt and missed (runs missed while the PC was off).',
    icon: 'Clock',
    category: 'trigger',
    inputs: [],
    outputs: OUT,
    fields: [
      {
        key: 'every',
        type: 'select',
        label: 'Run',
        default: 'day',
        options: [
          { value: 'minutes', label: 'Every few minutes' },
          { value: 'hours', label: 'Every few hours' },
          { value: 'day', label: 'Every day' },
          { value: 'week', label: 'On chosen weekdays' },
          { value: 'cron', label: 'Cron line (advanced)' }
        ]
      },
      { key: 'n', type: 'number', label: 'Every', default: 15, min: 1, max: 1440, showIf: { key: 'every', equals: 'minutes' }, help: 'Minutes between runs.' },
      { key: 'hours', type: 'number', label: 'Every', default: 1, min: 1, max: 168, showIf: { key: 'every', equals: 'hours' }, help: 'Hours between runs.' },
      { key: 'at', type: 'text', label: 'At', default: '09:00', placeholder: '09:00', showIf: { key: 'every', equals: 'day' }, help: 'A time like 9:00 or 17:30 (this PC’s time zone).' },
      { key: 'atWeek', type: 'text', label: 'At', default: '09:00', placeholder: '09:00', showIf: { key: 'every', equals: 'week' } },
      { key: 'days', type: 'text', label: 'On', default: 'Mon, Tue, Wed, Thu, Fri', placeholder: 'Mon, Wed, Fri', showIf: { key: 'every', equals: 'week' }, help: 'Day names, or a range like Mon-Fri.' },
      { key: 'cron', type: 'text', label: 'Cron line', default: '0 9 * * 1-5', showIf: { key: 'every', equals: 'cron' }, help: 'minute hour day-of-month month day-of-week, for example “*/30 8-17 * * 1-5”.' },
      missed('once', 'Default: run once, saying how many were missed. Runs missed more than the hours below ago never run.'),
      { key: 'catchUpHours', type: 'number', label: 'Catch up on runs missed in the last (hours)', default: 24, min: 1, max: 720, advanced: true }
    ],
    summary: (c) => scheduleWords(c)
  },
  {
    type: 'folder',
    title: 'File in folder',
    what: 'Starts the pipeline when a file is added to a folder on this PC (or changed, under Advanced), including a Kea cloud folder. Each file is one item with name, path, kind, change and size, and carries the file. Temporary and half-downloaded files are ignored, and so are files this pipeline’s own runs write.',
    icon: 'FolderInput',
    category: 'trigger',
    inputs: [],
    outputs: OUT,
    fields: [
      { key: 'folder', type: 'folder', label: 'Folder to watch', default: '', required: true },
      { key: 'kinds', type: 'text', label: 'Only these kinds of file', default: '', placeholder: 'Any kind (or e.g. pdf, docx, mp4)' },
      {
        key: 'change',
        type: 'select',
        label: 'Start when a file is',
        default: 'added',
        advanced: true,
        options: [
          { value: 'added', label: 'Added' },
          { value: 'changed', label: 'Changed' },
          { value: 'both', label: 'Added or changed' }
        ]
      },
      { key: 'sub', type: 'toggle', label: 'Include folders inside it', default: false, advanced: true },
      { key: 'settle', type: 'number', label: 'Wait until the file stops changing for (seconds)', default: 2, min: 0, max: 600, advanced: true, help: 'So a file that’s still being copied or downloaded isn’t picked up half-written.' },
      missed('each', 'Files added while Kea was closed are found when it starts. Default: run for each one.')
    ],
    summary: (c) => (c.folder ? `New ${c.kinds ? String(c.kinds).replace(/\s+/g, ' ') : 'files'} in ${baseName(c.folder)}` : 'No folder chosen yet')
  },
  {
    type: 'gform',
    title: 'Google Form submitted',
    what: 'Starts the pipeline for each new response to a Google Form you choose (you must be one of its editors). The item’s values are the answers under their question titles, plus responseId, submittedAt and email (when the form collects it). Checked every 2 minutes while Kea runs; responses that come in while the PC is off run when it’s back.',
    icon: 'ClipboardList',
    category: 'trigger',
    inputs: [],
    outputs: OUT,
    fields: [
      { key: 'formId', type: 'picker', picker: 'gform', label: 'Form', default: '', required: true, help: 'Google only shares responses with a form’s editors.' },
      { key: 'formName', type: 'text', label: 'Form name (shown on the step)', default: '', advanced: true },
      {
        key: 'start',
        type: 'select',
        label: 'Start with',
        default: 'now',
        options: [
          { value: 'now', label: 'New responses from now on' },
          { value: 'all', label: 'Also the responses already there' }
        ]
      },
      { key: 'interval', type: 'number', label: 'Check every (minutes)', default: 2, min: 1, max: 60, advanced: true },
      {
        key: 'edited',
        type: 'select',
        label: 'Edited responses',
        default: 'new',
        advanced: true,
        options: [
          { value: 'new', label: 'New responses only' },
          { value: 'edited', label: 'Run again when a response is edited' }
        ]
      },
      missed('each', 'Default: each response runs once, oldest first. “Once for all” runs one time with every new response as an item.')
    ],
    summary: (c) => (c.formId ? `New responses to ${clip(c.formName || 'the form')}` : 'No form chosen yet')
  },
  {
    type: 'gsheet',
    title: 'Google Sheet new row',
    what: 'Starts the pipeline for each new row in a Google Sheet you choose. The item’s values are the row under its column headings (first row), plus row. Checked every 2 minutes while Kea runs.',
    icon: 'Sheet',
    category: 'trigger',
    inputs: [],
    outputs: OUT,
    fields: [
      { key: 'sheetId', type: 'picker', picker: 'gsheet', label: 'Sheet', default: '', required: true },
      { key: 'sheetName', type: 'text', label: 'Sheet name (shown on the step)', default: '', advanced: true },
      { key: 'tab', type: 'text', label: 'Tab', default: '', advanced: true, placeholder: 'The first tab' },
      { key: 'header', type: 'toggle', label: 'The first row has the column names', default: true, advanced: true },
      {
        key: 'start',
        type: 'select',
        label: 'Start with',
        default: 'now',
        advanced: true,
        options: [
          { value: 'now', label: 'Rows added from now on' },
          { value: 'all', label: 'Also the rows already there' }
        ]
      },
      { key: 'interval', type: 'number', label: 'Check every (minutes)', default: 2, min: 1, max: 60, advanced: true },
      missed('each', 'Default: each new row runs once.')
    ],
    summary: (c) => (c.sheetId ? `New rows in ${clip(c.sheetName || 'the sheet')}` : 'No sheet chosen yet')
  },
  {
    type: 'school',
    title: 'School event',
    what: 'Starts the pipeline when Kea Scholar finds something in your classes: a new message (your class site’s email), an announcement, a new assignment, a grade, feedback, missing work, work due soon, or an update such as a moved due date. The item has class, title (or subject), from, body (the whole message, also its text), link, date, due, score and percent.',
    icon: 'GraduationCap',
    category: 'trigger',
    inputs: [],
    outputs: OUT,
    fields: [
      {
        key: 'event',
        type: 'select',
        label: 'When',
        default: 'assignment',
        options: [
          { value: 'message', label: 'A new message comes in (class site email)' },
          { value: 'announcement', label: 'An instructor posts an announcement' },
          { value: 'assignment', label: 'A new assignment is added' },
          { value: 'grade', label: 'A grade is posted' },
          { value: 'feedback', label: 'An instructor leaves feedback' },
          { value: 'missing', label: 'Work is missing or late' },
          { value: 'due', label: 'Work is due soon' },
          { value: 'update', label: 'Something changes (a due date, points, work added)' },
          { value: 'needs', label: 'Kea finds something that needs you' },
          { value: 'any', label: 'Anything new from my classes' }
        ]
      },
      { key: 'hours', type: 'number', label: 'Due within (hours)', default: 24, min: 1, max: 336, showIf: { key: 'event', equals: 'due' } },
      { key: 'below', type: 'number', label: 'Only grades under (%)', default: 0, min: 0, max: 100, advanced: true, showIf: { key: 'event', equals: 'grade' }, help: '0: every grade.' },
      { key: 'classes', type: 'text', label: 'Only these classes', default: '', advanced: true, placeholder: 'All classes (or e.g. BIO 101, MATH 120)' },
      { key: 'from', type: 'text', label: 'Only from', default: '', advanced: true, placeholder: 'Anyone (or e.g. Rowan, ta@school.edu)', help: 'Part of the sender’s name or address; several separated by commas. Messages only (announcements and the rest have no sender).' },
      { key: 'contains', type: 'text', label: 'Only when the subject or text has', default: '', advanced: true, placeholder: 'Anything (or e.g. quiz, exam, rescheduled)', help: 'Any of these words, separated by commas.' },
      missed('each', 'Events found while the PC was off run when Kea’s next class check finds them.')
    ],
    summary: (c) => {
      const base = ({ assignment: 'New assignment', grade: Number(c.below) > 0 ? `Grade under ${c.below}%` : 'New grade', feedback: 'New feedback', missing: 'Missing or late work', due: `Due within ${c.hours ?? 24} h`, message: 'New class message', announcement: 'New announcement', update: 'Class update', needs: 'Something needs you', any: 'Anything new from class' } as Record<string, string>)[c.event] || 'School event';
      const from = String(c.from || '').trim();
      const cls = String(c.classes || '').trim();
      return `${base}${cls ? ` in ${clip(cls, 24)}` : ''}${from ? ` from ${clip(from, 24)}` : ''}`;
    }
  },
  {
    type: 'calendar',
    title: 'Calendar event',
    what: 'Starts the pipeline a set time before an event on Kea’s calendar starts (a class, a work shift, your own events). The item has title, class, date, start and location.',
    icon: 'CalendarClock',
    category: 'trigger',
    inputs: [],
    outputs: OUT,
    fields: [
      { key: 'minutes', type: 'number', label: 'Minutes before it starts', default: 15, min: 0, max: 1440 },
      {
        key: 'which',
        type: 'select',
        label: 'Events',
        default: 'any',
        options: [
          { value: 'any', label: 'Any event' },
          { value: 'class', label: 'Classes' },
          { value: 'work', label: 'Work shifts' },
          { value: 'personal', label: 'My own events' }
        ]
      },
      missed('skip', 'Events that started while the PC was off are skipped (a reminder is no use afterwards).')
    ],
    summary: (c) => `${c.minutes ?? 15} min before ${({ any: 'each event', class: 'each class', work: 'each shift', personal: 'my events' } as Record<string, string>)[c.which] || 'each event'}`
  }
];

/** A schedule in words for the step's card (the main process uses the same rules). */
export function scheduleWords(c: Record<string, any>): string {
  const every = c.every || 'day';
  if (every === 'minutes') return Number(c.n) === 1 ? 'Every minute' : `Every ${c.n || 15} minutes`;
  if (every === 'hours') return Number(c.hours) === 1 ? 'Every hour' : `Every ${c.hours || 1} hours`;
  if (every === 'cron') return `Cron: ${c.cron || ''}`;
  if (every === 'week') return `${c.days || 'Weekdays'} at ${c.atWeek || '09:00'}`;
  return `Every day at ${c.at || '09:00'}`;
}

/** Trigger types that run by themselves once the pipeline is switched on (the "Active" switch). */
export const AUTO_TRIGGERS = new Set(['schedule', 'folder', 'gform', 'gsheet', 'school', 'calendar']);

for (const s of TRIGGERS) registerSpec(s);
