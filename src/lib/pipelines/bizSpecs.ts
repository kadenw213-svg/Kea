// Pipelines, Kea's own apps as steps (Kea biz2), no AI: spreadsheet rows (Kea's .xlsx and .csv files, and Google
// Sheets), the Kea calendar, finding people, and thin named steps over existing tools (read a PDF's text, export a
// document as PDF, save to Google Drive, transcribe a recording). Declared here (pure: tests load it); what each does is
// in nodes/sheets.ts, nodes/calendar.ts and nodes/files.ts. Every step has sensible defaults; the rest is under
// Advanced.
import { registerSpec, CATEGORIES } from './specs';
import type { ColumnSpec, FieldSpec, NodeSpec } from './types';
import type { Item } from './types';
import { resolveText, type ExprContext } from './expr';

if (!CATEGORIES.some((c) => c.id === 'apps')) CATEGORIES.splice(Math.max(0, CATEGORIES.findIndex((c) => c.id === 'module') + 1), 0, { id: 'apps', label: 'Kea apps', color: '#7fd8be' });

const IN = [{ id: 'in', label: 'In' }];
const OUT = [{ id: 'out', label: 'Out' }];
const clip = (s: any, n = 36) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};
const baseName = (p: string) => String(p || '').split(/[\\/]/).filter(Boolean).pop() || String(p || '');

// ---------- Shared fields ----------
export const MAP_COLUMNS: ColumnSpec[] = [
  { key: 'column', label: 'Column', type: 'text', default: '', placeholder: 'e.g. Email' },
  { key: 'value', label: 'Value', type: 'text', default: '', expressions: true, placeholder: 'e.g. {{ $json.Email }}' }
];
const MATCH_OPS = [
  { value: 'equals', label: 'is' },
  { value: 'contains', label: 'contains' },
  { value: 'startsWith', label: 'starts with' },
  { value: 'notEmpty', label: 'is not empty' },
  { value: 'empty', label: 'is empty' }
];
const pathField: FieldSpec = { key: 'path', type: 'text', label: 'Spreadsheet', default: 'Pipeline log.xlsx', required: true, expressions: true, placeholder: 'Log.xlsx, or a full path', help: 'A file name (in the pipeline’s folder) or a full path to an .xlsx or .csv file. Kea cloud and shared folders work too.' };
const tabField: FieldSpec = { key: 'tab', type: 'text', label: 'Sheet (tab) name', default: '', advanced: true, placeholder: 'The first sheet' };
const interpretField: FieldSpec = { key: 'interpret', type: 'toggle', label: 'Read values like typing them', default: false, advanced: true, help: 'On: “12.50”, “45%” or “2026-12-05” become numbers and dates. Off: text stays exactly as it came. Text is never run as a formula either way.' };
const addColumnsField: FieldSpec = { key: 'addColumns', type: 'toggle', label: 'Add columns the sheet doesn’t have yet', default: true, advanced: true, help: 'Off: values for columns that aren’t there are skipped (and listed).' };
const columnsField = (label = 'Columns', help = 'Empty: every value of each item goes under the column with the same name (new columns are added at the right).'): FieldSpec => ({ key: 'columns', type: 'rows', label, default: [], columns: MAP_COLUMNS, help });
const gsheetField: FieldSpec = { key: 'sheetId', type: 'picker', picker: 'gsheet', label: 'Google Sheet', default: '', required: true, help: 'Choose it in Google’s picker. Kea can only use sheets you choose (or made with Kea).' };
const gsheetName: FieldSpec = { key: 'sheetName', type: 'text', label: 'Sheet name (shown on the step)', default: '', advanced: true };

/**
 * One record per item from the mapping rows ({ column, value } with {{ }} filled in for that item), or, with no rows,
 * every value of the item (its text too, as "text", when it has no values).
 */
export function recordsOf(items: Item[], columns: any, expr: ExprContext | undefined, problems: string[] = []): Record<string, any>[] {
  const rows = (Array.isArray(columns) ? columns : []).filter((r: any) => String(r?.column ?? '').trim());
  return items.map((it, i) => {
    if (!rows.length) {
      const j = { ...(it.json || {}) };
      if (!Object.keys(j).length && (it.text || '').trim()) j.text = it.text;
      if (it.files?.length && !('file' in j)) j.file = it.files.map(baseName).join(', ');
      return j;
    }
    const rec: Record<string, any> = {};
    for (const r of rows) {
      const raw = r.value;
      if (typeof raw === 'string' && raw.includes('{{') && expr) {
        // A value that is exactly one reference keeps its type (a number stays a number).
        const one = /^\s*\{\{\s*\$json\.([\w$-]+(?:\.[\w$-]+)*)\s*\}\}\s*$/.exec(raw);
        if (one) {
          const v = one[1].split('.').reduce((o: any, k) => (o == null ? undefined : o[k]), it.json);
          rec[String(r.column).trim()] = v === undefined ? '' : v;
          continue;
        }
        const res = resolveText(raw, { ...expr, items: [it], index: i });
        problems.push(...res.problems);
        rec[String(r.column).trim()] = res.text;
      } else rec[String(r.column).trim()] = raw ?? '';
    }
    return rec;
  });
}
/** Fill {{ }} in one setting for one item. */
export function fillFor(v: any, item: Item, index: number, expr: ExprContext | undefined, problems: string[] = []): string {
  if (typeof v !== 'string' || !v.includes('{{') || !expr) return String(v ?? '');
  const one = /^\s*\{\{\s*\$json\.([\w$-]+(?:\.[\w$-]+)*)\s*\}\}\s*$/.exec(v);
  if (one) {
    const x = one[1].split('.').reduce((o: any, k) => (o == null ? undefined : o[k]), item.json);
    return x == null ? '' : typeof x === 'object' ? JSON.stringify(x) : String(x);
  }
  const r = resolveText(v, { ...expr, items: [item], index });
  problems.push(...r.problems);
  return r.text;
}

const SPECS: NodeSpec[] = [
  // ---------- Kea spreadsheets ----------
  {
    type: 'sheet-add',
    title: 'Add rows to a spreadsheet',
    what: 'One new row per item in a Kea .xlsx or .csv, no AI. Values go under the columns with the same names (or the columns you map); missing columns are added, and the spreadsheet and its header row are made if they aren’t there. A file open in a tab is changed through its editor. Gives back each item with the row it went to.',
    icon: 'TableProperties',
    category: 'apps',
    inputs: IN,
    outputs: OUT,
    fields: [pathField, columnsField(), tabField, addColumnsField, { key: 'create', type: 'toggle', label: 'Make the spreadsheet if it isn’t there', default: true, advanced: true }, interpretField],
    timeout: 300,
    check: (c, ctx) => (ctx.inputs ? [] : [{ level: 'error', text: 'has nothing coming in. Link the step whose items should become rows.' }]),
    summary: (c) => `Add rows to ${clip(baseName(c.path)) || 'a spreadsheet'}`
  },
  {
    type: 'sheet-read',
    title: 'Read rows from a spreadsheet',
    what: 'One item per row of a Kea spreadsheet, no AI. Each item has the values under the column names of the first row, plus row (its row number).',
    icon: 'Table',
    category: 'apps',
    inputs: IN,
    outputs: OUT,
    fields: [pathField, tabField, { key: 'header', type: 'toggle', label: 'The first row has the column names', default: true, advanced: true }, { key: 'limit', type: 'number', label: 'At most this many rows', default: 1000, min: 1, max: 100000, advanced: true }],
    timeout: 300,
    summary: (c) => `Rows of ${clip(baseName(c.path)) || 'a spreadsheet'}`
  },
  {
    type: 'sheet-find',
    title: 'Find rows in a spreadsheet',
    what: 'The rows of a Kea spreadsheet whose column matches, no AI. For example Email is {{ $json.Email }}. Each matching row is one item (its values, plus row). With “once for each item”, it looks up each item that comes in.',
    icon: 'TableCellsMerge',
    category: 'apps',
    inputs: IN,
    outputs: OUT,
    fields: [
      pathField,
      { key: 'column', type: 'text', label: 'Column', default: '', required: true, placeholder: 'e.g. Email' },
      { key: 'op', type: 'select', label: 'Check', default: 'equals', options: MATCH_OPS },
      { key: 'value', type: 'text', label: 'Value', default: '', expressions: true, placeholder: 'e.g. {{ $json.Email }}', showIf: { key: 'op', equals: ['equals', 'contains', 'startsWith'] } },
      { key: 'each', type: 'toggle', label: 'Look up once for each item that comes in', default: true },
      { key: 'keep', type: 'toggle', label: 'Also keep the item’s own values', default: false, advanced: true },
      { key: 'none', type: 'select', label: 'When nothing matches', default: 'nothing', advanced: true, options: [{ value: 'nothing', label: 'Give nothing for that item' }, { value: 'pass', label: 'Pass the item on, marked found: false' }, { value: 'error', label: 'Stop with an error' }] },
      tabField
    ],
    each: { key: 'each', iterate: true },
    timeout: 300,
    summary: (c) => `${c.column || 'A column'} ${MATCH_OPS.find((o) => o.value === c.op)?.label || 'is'} ${clip(c.value, 24)} in ${clip(baseName(c.path), 24)}`
  },
  {
    type: 'sheet-update',
    title: 'Update a row in a spreadsheet',
    what: 'Changes the row of a Kea spreadsheet that matches each item, no AI. It finds the row whose column matches (for example Email is {{ $json.Email }}) and changes the columns you set. A row that isn’t there can be added instead (Advanced). Gives back each item with the row changed.',
    icon: 'TableCellsSplit',
    category: 'apps',
    inputs: IN,
    outputs: OUT,
    fields: [
      pathField,
      { key: 'column', type: 'text', label: 'Find the row where column', default: '', required: true, placeholder: 'e.g. Email' },
      { key: 'value', type: 'text', label: 'Is', default: '', placeholder: 'e.g. {{ $json.Email }}', help: '{{ }} is filled in for each item.' },
      columnsField('Change these columns', 'Empty: every value of the item (except the one that finds the row).'),
      { key: 'addMissing', type: 'toggle', label: 'Add a row when none matches', default: false, advanced: true },
      { key: 'allMatches', type: 'toggle', label: 'Change every matching row (not just the first)', default: false, advanced: true },
      tabField,
      addColumnsField,
      interpretField
    ],
    timeout: 300,
    check: (c, ctx) => [...(ctx.inputs ? [] : [{ level: 'error' as const, text: 'has nothing coming in. Link the step whose items say which rows to change.' }]), ...(String(c.value || '').trim() ? [] : [{ level: 'error' as const, text: 'doesn’t say which row to change (the “Is” value).' }])],
    summary: (c) => `Update ${clip(baseName(c.path), 24) || 'a spreadsheet'} where ${c.column || '…'} matches`
  },
  // ---------- Google Sheets ----------
  {
    type: 'gsheet-add',
    title: 'Add rows to a Google Sheet',
    what: 'One new row per item in a Google Sheet, no AI. Values go under the columns with the same names (or the columns you map); missing columns are added at the right. Text is sent as text, never as a formula.',
    icon: 'Sheet',
    category: 'apps',
    inputs: IN,
    outputs: OUT,
    fields: [gsheetField, columnsField(), { key: 'tab', type: 'text', label: 'Tab', default: '', advanced: true, placeholder: 'The first tab' }, addColumnsField, interpretField, gsheetName],
    cost: 'outside',
    timeout: 120,
    check: (c, ctx) => (ctx.inputs ? [] : [{ level: 'error', text: 'has nothing coming in. Link the step whose items should become rows.' }]),
    summary: (c) => (c.sheetId ? `Add rows to ${clip(c.sheetName || 'the sheet')}` : 'No sheet chosen yet')
  },
  {
    type: 'gsheet-read',
    title: 'Read rows from a Google Sheet',
    what: 'One item per row of a Google Sheet, no AI. Each item has the values under the column names of the first row, plus row. Can keep only rows whose column matches (Advanced).',
    icon: 'Sheet',
    category: 'apps',
    inputs: IN,
    outputs: OUT,
    fields: [
      gsheetField,
      { key: 'tab', type: 'text', label: 'Tab', default: '', advanced: true, placeholder: 'The first tab' },
      { key: 'column', type: 'text', label: 'Only rows where column', default: '', advanced: true, placeholder: 'Every row' },
      { key: 'op', type: 'select', label: 'Check', default: 'equals', options: MATCH_OPS, advanced: true },
      { key: 'value', type: 'text', label: 'Value', default: '', expressions: true, advanced: true },
      { key: 'limit', type: 'number', label: 'At most this many rows', default: 1000, min: 1, max: 10000, advanced: true },
      gsheetName
    ],
    cost: 'outside',
    timeout: 120,
    summary: (c) => (c.sheetId ? `Rows of ${clip(c.sheetName || 'the sheet')}` : 'No sheet chosen yet')
  },
  {
    type: 'gsheet-update',
    title: 'Update a row in a Google Sheet',
    what: 'Changes the row of a Google Sheet that matches each item, no AI. It finds the row whose column matches (for example Email is {{ $json.Email }}) and changes the columns you set. A row that isn’t there can be added instead (Advanced).',
    icon: 'Sheet',
    category: 'apps',
    inputs: IN,
    outputs: OUT,
    fields: [
      gsheetField,
      { key: 'column', type: 'text', label: 'Find the row where column', default: '', required: true, placeholder: 'e.g. Email' },
      { key: 'value', type: 'text', label: 'Is', default: '', placeholder: 'e.g. {{ $json.Email }}', help: '{{ }} is filled in for each item.' },
      columnsField('Change these columns', 'Empty: every value of the item (except the one that finds the row).'),
      { key: 'addMissing', type: 'toggle', label: 'Add a row when none matches', default: false, advanced: true },
      { key: 'tab', type: 'text', label: 'Tab', default: '', advanced: true, placeholder: 'The first tab' },
      addColumnsField,
      interpretField,
      gsheetName
    ],
    cost: 'outside',
    timeout: 120,
    check: (c) => (String(c.value || '').trim() ? [] : [{ level: 'error', text: 'doesn’t say which row to change (the “Is” value).' }]),
    summary: (c) => (c.sheetId ? `Update ${clip(c.sheetName || 'the sheet')} where ${c.column || '…'} matches` : 'No sheet chosen yet')
  },
  // ---------- The Kea calendar ----------
  {
    type: 'cal-add',
    title: 'Add to calendar',
    what: 'An event on Kea’s calendar for each item. It shows beside classes and work, and reaches Google Calendar through Kea’s calendar sync when that’s on. Running again with the same name, date and time changes that event instead of adding it twice.',
    icon: 'CalendarPlus',
    category: 'apps',
    inputs: IN,
    outputs: OUT,
    fields: [
      { key: 'title', type: 'text', label: 'Event name', default: '', required: true, expressions: true, placeholder: 'e.g. Call {{ $json.name }}' },
      { key: 'date', type: 'text', label: 'Date', default: 'tomorrow', expressions: true, placeholder: '2026-12-05, today, tomorrow or +3' },
      { key: 'allDay', type: 'toggle', label: 'All day', default: false },
      { key: 'start', type: 'text', label: 'Starts', default: '09:00', expressions: true, showIf: { key: 'allDay', equals: false } },
      { key: 'end', type: 'text', label: 'Ends', default: '10:00', expressions: true, showIf: { key: 'allDay', equals: false } },
      { key: 'remind', type: 'number', label: 'Remind me (minutes before)', default: 15, min: 0, max: 10080, advanced: true, help: '0: no reminder.' },
      {
        key: 'repeat',
        type: 'select',
        label: 'Repeat',
        default: 'none',
        advanced: true,
        options: [
          { value: 'none', label: 'Doesn’t repeat' },
          { value: 'weekly', label: 'Every week' },
          { value: 'monthly', label: 'Every month' },
          { value: 'yearly', label: 'Every year' }
        ]
      },
      { key: 'location', type: 'text', label: 'Where', default: '', expressions: true, advanced: true },
      { key: 'notes', type: 'longtext', label: 'Notes', default: '', expressions: true, advanced: true },
      { key: 'dedupe', type: 'toggle', label: 'Change the same event instead of adding it twice', default: true, advanced: true },
      { key: 'each', type: 'toggle', label: 'One event for each item that comes in', default: true, advanced: true, help: 'Off: one event, filled in from the first item.' }
    ],
    each: { key: 'each', iterate: true },
    cost: 'outside',
    timeout: 60,
    summary: (c) => `${clip(c.title, 28) || 'An event'} · ${c.date || 'tomorrow'}${c.allDay ? '' : ` ${c.start || ''}`}`
  },
  {
    type: 'cal-read',
    title: 'Read calendar',
    what: 'Events on Kea’s calendar in a date range, no AI. Classes, work shifts, your own events and deadlines: one item per event with title, date, start, end, location and kind.',
    icon: 'CalendarDays',
    category: 'apps',
    inputs: IN,
    outputs: OUT,
    fields: [
      { key: 'from', type: 'text', label: 'From', default: 'today', expressions: true, placeholder: 'today, tomorrow, 2026-12-05 or +3' },
      { key: 'days', type: 'number', label: 'For how many days', default: 7, min: 1, max: 366 },
      {
        key: 'which',
        type: 'select',
        label: 'Events',
        default: 'any',
        options: [
          { value: 'any', label: 'Everything' },
          { value: 'class', label: 'Classes and school work' },
          { value: 'work', label: 'Work shifts' },
          { value: 'personal', label: 'My own events' }
        ]
      }
    ],
    timeout: 60,
    summary: (c) => `${c.which && c.which !== 'any' ? `${c.which} events` : 'Events'} from ${c.from || 'today'}, ${c.days ?? 7} days`
  },
  // ---------- People ----------
  {
    type: 'people',
    title: 'Find people',
    what: 'Looks people up, read only. In your Google Contacts and among the people in your Work organizations. Each person is one item with name, email, phone, organization and where they were found.',
    icon: 'Contact',
    category: 'apps',
    inputs: IN,
    outputs: OUT,
    fields: [
      { key: 'query', type: 'text', label: 'Search for', default: '', expressions: true, placeholder: 'A name, email or organization (empty: everyone)' },
      {
        key: 'source',
        type: 'select',
        label: 'Look in',
        default: 'both',
        options: [
          { value: 'both', label: 'Google Contacts and Work' },
          { value: 'google', label: 'Google Contacts' },
          { value: 'work', label: 'People in my Work organizations' }
        ]
      },
      { key: 'limit', type: 'number', label: 'At most this many people', default: 50, min: 1, max: 500, advanced: true },
      { key: 'emailOnly', type: 'toggle', label: 'Only people with an email address', default: false, advanced: true }
    ],
    timeout: 60,
    summary: (c) => `${c.query ? `“${clip(c.query, 24)}”` : 'Everyone'} in ${c.source === 'google' ? 'Google Contacts' : c.source === 'work' ? 'Work' : 'Contacts and Work'}`
  },
  // ---------- Thin named steps over existing tools ----------
  {
    type: 'pdf-text',
    title: 'Read PDF text',
    what: 'The text of each PDF that comes in, no AI. One item per PDF with its text, pages and name (scanned pages without text come out empty).',
    icon: 'FileText',
    category: 'apps',
    inputs: IN,
    outputs: OUT,
    fields: [{ key: 'maxPages', type: 'number', label: 'At most this many pages', default: 200, min: 1, max: 2000, advanced: true }, { key: 'pageBreaks', type: 'toggle', label: 'Mark each page (## Page 3)', default: false, advanced: true }],
    timeout: 300,
    check: (_c, ctx) => (ctx.inputs ? [] : [{ level: 'error', text: 'has nothing coming in. Link the step whose PDFs it should read.' }]),
    summary: () => 'Text of each PDF'
  },
  {
    type: 'export-pdf',
    title: 'Export as PDF',
    what: 'Saves each document as a PDF, no AI. Kea documents and .docx, next to the document or into a folder you choose. Gives back the PDFs.',
    icon: 'FileDown',
    category: 'apps',
    inputs: IN,
    outputs: OUT,
    fields: [{ key: 'folder', type: 'folder', label: 'Folder', default: '', advanced: true, help: 'Empty: next to each document.' }, { key: 'replace', type: 'toggle', label: 'Replace a PDF with the same name', default: true, advanced: true }],
    timeout: 600,
    check: (_c, ctx) => (ctx.inputs ? [] : [{ level: 'error', text: 'has nothing coming in. Link the step whose documents it should export.' }]),
    summary: (c) => (c.folder ? `PDF into ${baseName(c.folder)}` : 'PDF next to each document')
  },
  {
    type: 'drive-upload',
    title: 'Save to Google Drive',
    what: 'Uploads each file to your Google Drive. It goes into a folder Kea makes (“Kea” by default), optionally as a Google Doc, Sheet or Slides. Gives back each file with its Drive link.',
    icon: 'CloudUpload',
    category: 'apps',
    inputs: IN,
    outputs: OUT,
    fields: [
      { key: 'driveFolder', type: 'text', label: 'Drive folder', default: 'Kea', help: 'Kea makes it the first time. (Kea can only reach folders and files it made or you chose.)' },
      { key: 'convert', type: 'toggle', label: 'Turn Office files into Google Docs, Sheets and Slides', default: false, advanced: true }
    ],
    cost: 'outside',
    timeout: 900,
    check: (_c, ctx) => (ctx.inputs ? [] : [{ level: 'error', text: 'has nothing coming in. Link the step whose files it should upload.' }]),
    summary: (c) => `Into Drive › ${clip(c.driveFolder || 'Kea', 24)}`
  },
  {
    type: 'transcribe',
    title: 'Transcribe',
    what: 'What is said in each recording, as text. Video or audio, on this PC with Kea’s speech model (Settings → Voice typing): one item per recording with its text. No AI credits are used.',
    icon: 'AudioLines',
    category: 'apps',
    inputs: IN,
    outputs: OUT,
    fields: [
      {
        key: 'format',
        type: 'select',
        label: 'Give back',
        default: 'text',
        options: [
          { value: 'text', label: 'Plain text' },
          { value: 'srt', label: 'Subtitles with times (SRT)' }
        ]
      }
    ],
    timeout: 3600,
    check: (_c, ctx) => (ctx.inputs ? [] : [{ level: 'error', text: 'has nothing coming in. Link the step whose recordings it should transcribe.' }]),
    summary: (c) => (c.format === 'srt' ? 'Subtitles of each recording' : 'Text of each recording')
  }
];
for (const s of SPECS) registerSpec(s);

// ---------- Pure helpers the run functions use (tested directly) ----------
/** SRT subtitle text as plain text (one line per caption, times and numbers dropped). */
export function srtToText(srt: string): string {
  return String(srt || '')
    .split(/\r?\n\r?\n/)
    .map((block) => block.split(/\r?\n/).filter((l) => l.trim() && !/^\d+$/.test(l.trim()) && !/-->/.test(l)).join(' '))
    .filter(Boolean)
    .join('\n');
}
/** A stable id for a calendar event made by a pipeline (same name, date and time: the same event). */
export function eventId(title: string, date: string, start: string) {
  let h = 2166136261;
  for (const ch of `${title}|${date}|${start}`.toLowerCase()) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return `pl${(h >>> 0).toString(36)}`;
}
/** Which group a Kea calendar item is in (class, work, personal), as the Calendar trigger counts them. */
export const calendarGroup = (it: any) => (it?.type === 'personal' || it?.courseId === 'personal' ? 'personal' : /^work:/.test(String(it?.courseId || '')) || it?.type === 'work_shift' ? 'work' : 'class');
