// The person's Google account as tools: find and read Drive files, read and change rows of a Google Sheet, look people
// up in Google Contacts. Each is offered only while that part of Google is connected (Settings → Google account), runs
// through the sign-in Kea already holds (the AI never sees a token), and what a file says comes back as outside data.
// The work itself is core/connect/google.cjs, contacts.cjs and builtin/biz.cjs (the same code the pipeline steps use).
'use strict';
const { pageContent } = require('./outside.cjs');

const google = () => require('../../connect/google.cjs');
const biz = () => require('./biz.cjs');
const contacts = () => require('../../connect/contacts.cjs');
const cut = (s, n) => (s.length > n ? `${s.slice(0, n)}\n[cut off: ${s.length - n} more characters]` : s);
/** A sheet's id from an id or a docs.google.com link. */
const sheetIdOf = (v) => (/\/spreadsheets\/d\/([\w-]{10,200})/.exec(String(v || '')) || [])[1] || String(v || '').trim();
const fileIdOf = (v) => (/\/d\/([\w-]{10,200})/.exec(String(v || '')) || /[?&]id=([\w-]{10,200})/.exec(String(v || '')) || [])[1] || String(v || '').trim().replace(/[^\w-]/g, '');

const drive = [
  {
    id: 'drive_search',
    title: 'Search Google Drive',
    effect: 'read',
    description: 'Find files in the person’s Google Drive: by words in the name or text (`query`), or list My Drive, what’s shared with them, or recent files (`view`). Returns names, kinds and ids; read one with drive_read.',
    input_schema: { type: 'object', properties: { query: { type: 'string' }, view: { type: 'string', enum: ['my', 'shared', 'recent'] }, folder: { type: 'string', description: 'A folder’s id, to list what is in it' } } },
    async run({ query, view, folder }) {
      const r = await google().list({ query: String(query || ''), view: ['shared', 'recent'].includes(view) ? view : 'my', folderId: String(folder || '') });
      if (!r.files.length) return 'Nothing in Google Drive matches.';
      return r.files.slice(0, 50).map((f) => `- ${f.name} (${f.kind}${f.modifiedTime ? `, changed ${String(f.modifiedTime).slice(0, 10)}` : ''}) id ${f.id}`).join('\n');
    }
  },
  {
    id: 'drive_read',
    title: 'Read a Google file',
    effect: 'read',
    description: 'Read a Google Doc, Sheet or Slides file as it is right now: a Doc or Slides as text, a Sheet as CSV (its first tab; google_sheet_read reads another tab as rows). Give its id (from drive_search) or its link.',
    input_schema: { type: 'object', properties: { file: { type: 'string', description: 'The file’s id or its docs.google.com link' } }, required: ['file'] },
    async run({ file }) {
      const id = fileIdOf(file);
      if (!id) throw new Error('Give the file’s id or link.');
      const r = await google().exportText(id);
      return pageContent(`Google Drive: ${r.name}`, cut(String(r.text || ''), 200000));
    }
  }
];

const sheets = [
  {
    id: 'google_sheet_read',
    title: 'Read rows of a Google Sheet',
    effect: 'read',
    description: 'Read a Google Sheet’s rows as records (one per row, by column heading), all of them or only those where one column matches. Give the sheet’s id or link, and the tab’s name when it isn’t the first.',
    input_schema: {
      type: 'object',
      properties: {
        sheet: { type: 'string', description: 'The sheet’s id or link' },
        tab: { type: 'string' },
        match: { type: 'object', properties: { column: { type: 'string' }, value: {} }, description: 'Only rows where this column equals this value' },
        limit: { type: 'number' }
      },
      required: ['sheet']
    },
    async run({ sheet, tab, match, limit }) {
      const r = await biz().handle('gsheet.read', { sheetId: sheetIdOf(sheet), tab, ...(match?.column ? { match: { column: String(match.column), op: 'equals', value: match.value } } : {}), limit: Math.min(2000, Number(limit) || 500) });
      return pageContent(`Google Sheet: ${r.title} / ${r.tab}`, cut(`Columns: ${r.header.join(', ')}\n${r.rows.length} row${r.rows.length === 1 ? '' : 's'}:\n${r.rows.map((x) => JSON.stringify(x)).join('\n')}`, 200000));
    }
  },
  {
    id: 'google_sheet_append',
    title: 'Add rows to a Google Sheet',
    effect: 'write-external',
    description: 'Add rows at the bottom of a Google Sheet’s table, in one call: each record is one row, its keys the column headings (a heading the sheet doesn’t have yet becomes a new column). Text stays text; set `interpret` for numbers, dates and formulas to be read as typed.',
    input_schema: { type: 'object', properties: { sheet: { type: 'string', description: 'The sheet’s id or link' }, tab: { type: 'string' }, records: { type: 'array', items: { type: 'object' } }, interpret: { type: 'boolean' } }, required: ['sheet', 'records'] },
    async run({ sheet, tab, records, interpret }) {
      const r = await biz().handle('gsheet.append', { sheetId: sheetIdOf(sheet), tab, records, interpret: !!interpret });
      return `Added ${r.rows.length} row${r.rows.length === 1 ? '' : 's'} to “${r.title}” (${r.tab}), rows ${r.rows[0]?.row}–${r.rows[r.rows.length - 1]?.row}.${r.added.length ? ` New columns: ${r.added.join(', ')}.` : ''}`;
    }
  },
  {
    id: 'google_sheet_update',
    title: 'Change rows of a Google Sheet',
    effect: 'write-external',
    description: 'Change rows of a Google Sheet in one call: each update finds the row whose `column` equals `match` and sets the given columns there. `addMissing` adds a row when none matches.',
    input_schema: {
      type: 'object',
      properties: {
        sheet: { type: 'string', description: 'The sheet’s id or link' },
        tab: { type: 'string' },
        column: { type: 'string', description: 'The column that finds the row, e.g. "Email"' },
        updates: { type: 'array', items: { type: 'object', properties: { match: {}, set: { type: 'object' } }, required: ['match', 'set'] } },
        addMissing: { type: 'boolean' },
        interpret: { type: 'boolean' }
      },
      required: ['sheet', 'column', 'updates']
    },
    async run({ sheet, tab, column, updates, addMissing, interpret }) {
      const r = await biz().handle('gsheet.update', { sheetId: sheetIdOf(sheet), tab, column, updates, addMissing: !!addMissing, interpret: !!interpret });
      const hit = r.results.filter((x) => x.matched).length;
      const missed = r.results.filter((x) => !x.matched);
      return `Changed ${hit} row${hit === 1 ? '' : 's'} in “${r.title}” (${r.tab}).${missed.length ? ` No row for: ${missed.slice(0, 20).map((x) => String(x.match)).join(', ')}${addMissing ? ' (added)' : ''}.` : ''}`;
    }
  }
];

const people = [
  {
    id: 'search_contacts',
    title: 'Search Google Contacts',
    effect: 'read',
    description: 'Look people up in the person’s Google Contacts (name, emails, phones, organization): e.g. to find how to reach the people on a sheet. Every word of `query` must match; leave it empty to list everyone (up to 50).',
    input_schema: { type: 'object', properties: { query: { type: 'string' } } },
    async run({ query }) {
      const list = await contacts().find(String(query || ''));
      if (!list.length) return 'No one in Google Contacts matches that.';
      return list.map((c) => `- ${c.name || '(no name)'}${c.org ? ` · ${c.org}` : ''}${c.emails.length ? ` · ${c.emails.join(', ')}` : ''}${c.phones.length ? ` · ${c.phones.join(', ')}` : ''}`).join('\n');
    }
  }
];

module.exports = {
  owner: 'google',
  defaults: { tags: ['google'], source: 'connector:google' },
  /** Only what is connected is offered. */
  records() {
    let driveOn = false;
    let contactsOn = false;
    try {
      driveOn = !!google().status().signedIn;
    } catch {}
    try {
      contactsOn = contacts().connected();
    } catch {}
    return [...(driveOn ? [...drive, ...sheets] : []), ...(contactsOn ? people : [])];
  },
  _test: { sheetIdOf, fileIdOf }
};
