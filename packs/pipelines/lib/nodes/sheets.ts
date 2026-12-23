// Pipelines, spreadsheet rows (Kea biz2): what "Add rows", "Read rows", "Find rows" and "Update a row" do on Kea's own
// spreadsheet files and on Google Sheets (declared in ../bizSpecs.ts; the row rules are in ../sheetRows.ts).
//
// Kea files, safely:
//   - A file open in a tab is read from its editor and changed through its editor (apply_edits, then the editor's own
//     save). If it has unsaved changes, or its editor is holding autosave (something it can't keep), the step stops
//     and says so, rather than saving the person's half-done edits or losing anything.
//   - A file that isn't open is read with the sheet editor's own reader and written back with its own writer (xlsx, or
//     csv/tsv keeping the file's separator, quoting and untouched cells exactly). An .xlsx with things Kea can't keep
//     (charts, pivot tables, macros…) is never written: the step says so.
// Google Sheets go through the main process (electron/core/tools/builtin/biz.cjs).
import { api } from '../../../../src/core/packs/api/api';
import { editorRegistry, useTabs } from '../../../../src/core/packs/api/store';
import { registerRun, fileName, joinPath, keepFile, type RunCtx } from '../runtime';
import { recordsOf, fillFor } from '../bizSpecs';
import { biz, resolveFolder, isPlace } from '../places';
import { allRows, applyToSheet, applyToTable, findRows, gridOfSheet, gridOfText, planAdd, planUpdate, rowItem, rowRuns, sheetIndexOf, tableOf, typedFor, READABLE, WRITABLE, type CellWrite, type MatchOp, type Table, type Value } from '../sheetRows';
import { newSheet, type Workbook } from '../../../../src/core/packs/api/sheetModel';
import type { Item } from '../types';

const extOf = (p: string) => (p.match(/\.([^.\\/]+)$/)?.[1] || '').toLowerCase();
const isAbsolute = (p: string) => /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith('\\\\') || p.startsWith('/');

/** The spreadsheet's full path: a named place, a full path, or a name in the pipeline's folder. */
async function sheetPath(ctx: RunCtx): Promise<{ path: string; shared: boolean }> {
  let raw = String(ctx.config.path || '').trim();
  if (!raw) throw new Error('Say which spreadsheet (a file name or a full path) in this step’s settings.');
  if (!/\.[a-z]{2,5}$/i.test(raw)) raw = `${raw}.xlsx`;
  if (isPlace(raw)) {
    const r = await resolveFolder(raw);
    return { path: r.path, shared: r.kind === 'shared' };
  }
  if (isAbsolute(raw)) return { path: raw, shared: false };
  if (!ctx.folder) throw new Error('Save the pipeline first (or give the spreadsheet’s full path), so Kea knows which folder it’s in.');
  return { path: joinPath(ctx.folder, raw), shared: false };
}

/** The open tab for a file, if any. */
const openTab = (p: string) => useTabs.getState().tabs.find((t) => !!t.path && t.path.toLowerCase() === p.toLowerCase());

/** What a sheet's table is, from an open tab's editor or from the file. */
interface Source {
  table: Table;
  /** Apply writes and save; returns nothing (throws in plain words). */
  write(writes: CellWrite[]): Promise<void>;
  sheetName: string;
}

async function fromTab(ctx: RunCtx, path: string, tabName: string, header: boolean): Promise<Source> {
  const t = openTab(path)!;
  const h = editorRegistry.get(t.id);
  if (!h?.ai) throw new Error(`${fileName(path)} is open but hasn’t finished loading. Try again in a moment.`);
  if (t.kind !== 'sheet') throw new Error(`${fileName(path)} is open in a tab that isn’t a spreadsheet.`);
  const doc = await h.ai.getDocument();
  const sections = doc.sections || [];
  const sec = tabName ? sections.find((s) => s.label.toLowerCase() === `sheet ${tabName}`.toLowerCase()) : sections[0];
  if (!sec) throw new Error(`${fileName(path)} has no sheet called “${tabName}”. Its sheets: ${sections.map((s) => s.label.replace(/^Sheet /, '')).join(', ')}.`);
  const name = sec.label.replace(/^Sheet /, '');
  return {
    table: tableOf(gridOfText(sec.text), header),
    sheetName: name,
    async write(writes) {
      const cur = useTabs.getState().tabs.find((x) => x.id === t.id);
      if (cur?.dirty) throw new Error(`${fileName(path)} is open with changes that aren’t saved. Save or close it, then run the pipeline again (Kea won’t save your unfinished edits for you).`);
      const hold = h.holdAutosave?.();
      if (hold) throw new Error(`${fileName(path)} is open and Kea can’t save it safely right now (${hold.replace(/^Autosave paused: /, '').replace(/\.$/, '')}). Close it, or use another spreadsheet.`);
      const tool = h.ai!.tools?.find((x) => x.name === 'apply_edits');
      if (!tool) throw new Error(`Kea can’t change ${fileName(path)} through its editor.`);
      const interpret = !!ctx.config.interpret;
      // (Every write of the step as one change, and one undo step, in the open sheet.)
      const edits = rowRuns(writes).map((run) => ({ op: 'set', range: `${colLetter(run.c)}${run.r + 1}`, values: [run.values.map((v) => typedFor(v, interpret))] }));
      if (edits.length) await tool.run({ edits, sheet: name });
      const saved = await keepFile(t.id, ctx.folder);
      if (!saved) throw new Error(`Kea changed ${fileName(path)} in its tab but couldn’t save it. Save it yourself.`);
    }
  };
}
const colLetter = (i: number) => {
  let s = '';
  for (i += 1; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
  return s;
};

async function fromFile(ctx: RunCtx, path: string, tabName: string, header: boolean, o: { write: boolean; create: boolean }): Promise<Source> {
  const ext = extOf(path);
  const kinds = o.write ? WRITABLE : READABLE;
  if (!kinds.includes(ext)) throw new Error(o.write ? `Kea can add and change rows in .xlsx and .csv files, not .${ext || '(no extension)'} files. Save it as .xlsx first, or use another file.` : `${fileName(path)} isn’t a spreadsheet Kea can read.`);
  const { readWorkbook, writeXlsx, writeCsv } = await import('../../../../src/core/packs/api/sheetIo');
  const exists = await api.fileExists(path).catch(() => false);
  let wb: Workbook;
  let si = 0;
  let fresh = false;
  if (exists) {
    const f = await api.readFile(path);
    if (o.write && ext === 'xlsx') {
      const { officeLosses, listWords } = await import('../../../../src/core/packs/api/officeLossScan');
      const lost = await officeLosses(path, f.data).catch(() => [] as string[]);
      if (lost.length) throw new Error(`Kea won’t change ${fileName(path)}: it has ${listWords(lost)}, which Kea can’t keep, and saving would drop them. Use a copy without them, or a .csv file.`);
    }
    wb = await readWorkbook(fileName(path), f.data);
    si = ext === 'csv' || ext === 'tsv' ? 0 : tabName && o.write && !wb.sheets.some((s) => s.name.toLowerCase() === tabName.toLowerCase()) ? wb.sheets.length : sheetIndexOf(wb, tabName);
  } else {
    if (!o.write) throw new Error(`Kea can’t find ${fileName(path)}${ctx.folder && path.startsWith(ctx.folder) ? ' in the pipeline’s folder' : ''}. Check the name, or give a full path.`);
    if (!o.create) throw new Error(`Kea can’t find ${fileName(path)}, and “Make the spreadsheet if it isn’t there” is off.`);
    wb = { sheets: [newSheet(ext === 'csv' || ext === 'tsv' ? fileName(path).replace(/\.[^.]+$/, '').slice(0, 31) : tabName || 'Sheet1')] };
    fresh = true;
  }
  const sheet = wb.sheets[si];
  return {
    table: sheet ? tableOf(gridOfSheet(wb, si), header) : { header: [], rows: [], headerRow: -1 },
    sheetName: sheet?.name || tabName,
    async write(writes) {
      const interpret = !!ctx.config.interpret;
      if (!wb.sheets[si]) wb.sheets.push(newSheet(tabName || `Sheet${wb.sheets.length + 1}`));
      applyToSheet(wb, si, writes, interpret);
      const bytes = ext === 'xlsx' ? await writeXlsx(wb) : writeCsv(wb, si, ext === 'tsv' ? '\t' : undefined);
      if (fresh) await api.context.copyIn(path.replace(/[\\/][^\\/]+$/, ''), []).catch(() => null); // (makes the folder)
      await api.writeFile(path, bytes);
    }
  };
}

async function sourceFor(ctx: RunCtx, o: { write: boolean; create?: boolean; header?: boolean }): Promise<Source & { path: string; shared: boolean }> {
  const { path, shared } = await sheetPath(ctx);
  const tab = String(ctx.config.tab || '').trim();
  const header = o.header !== false;
  const s = openTab(path) ? await fromTab(ctx, path, tab, header) : await fromFile(ctx, path, tab, header, { write: o.write, create: o.create !== false });
  return { ...s, path, shared };
}
/** After writing into a shared work folder, send the file up (a plain write doesn't). */
async function sendUp(path: string, shared: boolean) {
  if (!shared) return;
  await api.teamFolders.upload(path).catch(() => null);
}

/**
 * Changes to one spreadsheet go one after another (audit 2026-12-09: five runs adding rows to the same file at once each
 * read it, added their rows and wrote it back, so the file kept only the last run's rows: 5 of 25, every run "done").
 */
const fileQueues = new Map<string, Promise<unknown>>();
async function oneFileAtATime<T>(ctx: RunCtx, fn: () => Promise<T>): Promise<T> {
  const key = (await sheetPath(ctx)).path.toLowerCase();
  const before = fileQueues.get(key) || Promise.resolve();
  const mine = before.then(fn, fn);
  const settled = mine.catch(() => {});
  fileQueues.set(key, settled);
  settled.then(() => {
    if (fileQueues.get(key) === settled) fileQueues.delete(key);
  });
  return mine;
}

const asItem = (json: Record<string, any>, path: string): Item => ({ json: { ...json, spreadsheet: fileName(path) } });
const problemsThrow = (problems: string[]) => {
  if (problems.length) throw new Error(problems.join(' '));
};

registerRun('sheet-add', (ctx) => oneFileAtATime(ctx, async () => {
  const problems: string[] = [];
  const records = recordsOf(ctx.items, ctx.config.columns, ctx.expr, problems);
  problemsThrow(problems);
  if (!records.length) throw new Error('Nothing came in to add.');
  const src = await sourceFor(ctx, { write: true, create: ctx.config.create !== false });
  const plan = planAdd(src.table, records, { addColumns: ctx.config.addColumns !== false });
  ctx.note(`Adding ${records.length} row${records.length === 1 ? '' : 's'} to ${fileName(src.path)}…`);
  await src.write(plan.writes);
  await sendUp(src.path, src.shared);
  if (plan.added.length) ctx.step(`New columns: ${plan.added.join(', ')}`);
  if (plan.skipped.length) ctx.step(`Skipped (no such column): ${plan.skipped.join(', ')}`);
  return ctx.items.map((it, i) => ({ ...it, json: { ...(it.json || {}), row: plan.rows[i] + 1, spreadsheet: fileName(src.path) }, files: [...new Set([...(it.files || []), src.path])] }));
}));

registerRun('sheet-read', async (ctx) => {
  const src = await sourceFor(ctx, { write: false, header: ctx.config.header !== false });
  const rows = allRows(src.table).slice(0, Math.max(1, Number(ctx.config.limit) || 1000));
  ctx.note(`${rows.length} row${rows.length === 1 ? '' : 's'}`);
  return rows.map((r) => asItem(r, src.path));
});

registerRun('sheet-find', async (ctx) => {
  const column = String(ctx.config.column || '').trim();
  if (!column) throw new Error('Say which column to look in.');
  const src = await sourceFor(ctx, { write: false });
  const hits = findRows(src.table, column, (ctx.config.op || 'equals') as MatchOp, ctx.config.value);
  const item = ctx.items[0];
  if (!hits.length) {
    if (ctx.config.none === 'error') throw new Error(`No row of ${fileName(src.path)} has ${column} “${ctx.config.value}”.`);
    if (ctx.config.none === 'pass' && item) return [{ ...item, json: { ...(item.json || {}), found: false } }];
    return [];
  }
  return hits.map((i) => ({ json: { ...(ctx.config.keep && item ? item.json : {}), ...rowItem(src.table, i), found: true, spreadsheet: fileName(src.path) } }));
});

registerRun('sheet-update', (ctx) => oneFileAtATime(ctx, async () => {
  const column = String(ctx.config.column || '').trim();
  if (!column) throw new Error('Say which column finds the row.');
  const problems: string[] = [];
  const records = recordsOf(ctx.items, ctx.config.columns, ctx.expr, problems);
  const matches = ctx.items.map((it, i) => fillFor(ctx.config.value, it, i, ctx.expr, problems));
  problemsThrow(problems);
  const src = await sourceFor(ctx, { write: true, create: !!ctx.config.addMissing });
  let table = src.table;
  const writes: CellWrite[] = [];
  const out: Item[] = [];
  const toAdd: Record<string, any>[] = [];
  for (let k = 0; k < ctx.items.length; k++) {
    const set = { ...records[k] };
    if (!(Array.isArray(ctx.config.columns) && ctx.config.columns.some((r: any) => String(r?.column ?? '').trim()))) for (const key of Object.keys(set)) if (key.trim().toLowerCase() === column.toLowerCase()) delete set[key];
    let hits: number[] = [];
    try {
      hits = table.headerRow >= 0 ? findRows(table, column, 'equals', matches[k]) : [];
    } catch (e) {
      if (!ctx.config.addMissing) throw e;
    }
    if (!ctx.config.allMatches) hits = hits.slice(0, 1);
    if (!hits.length) {
      if (ctx.config.addMissing) toAdd.push({ [column]: matches[k], ...set });
      out.push({ ...ctx.items[k], json: { ...(ctx.items[k].json || {}), updated: false, added: !!ctx.config.addMissing, spreadsheet: fileName(src.path) } });
      continue;
    }
    for (const i of hits) {
      const p = planUpdate(table, i, set, { addColumns: ctx.config.addColumns !== false });
      writes.push(...p.writes);
      table = applyToTable(table, p.writes, p.header);
    }
    out.push({ ...ctx.items[k], json: { ...(ctx.items[k].json || {}), updated: true, row: table.headerRow + 2 + hits[0], spreadsheet: fileName(src.path) } });
  }
  if (toAdd.length) {
    const p = planAdd(table, toAdd, { addColumns: true });
    writes.push(...p.writes);
    let n = 0;
    for (const it of out) if (it.json.added) it.json.row = p.rows[n++] + 1;
  }
  if (writes.length) {
    ctx.note(`Changing ${fileName(src.path)}…`);
    await src.write(writes);
    await sendUp(src.path, src.shared);
  }
  return out;
}));

// ---------- Google Sheets ----------
const gsheetBase = (ctx: RunCtx) => {
  const id = String(ctx.config.sheetId || '').trim();
  if (!id) throw new Error('Choose the Google Sheet in this step’s settings.');
  return { sheetId: id, tab: String(ctx.config.tab || '').trim(), interpret: !!ctx.config.interpret, addColumns: ctx.config.addColumns !== false };
};

registerRun('gsheet-add', async (ctx) => {
  const problems: string[] = [];
  const records = recordsOf(ctx.items, ctx.config.columns, ctx.expr, problems);
  problemsThrow(problems);
  ctx.note(`Adding ${records.length} row${records.length === 1 ? '' : 's'} to the Google Sheet…`);
  const r = await biz<{ title: string; tab: string; rows: { row: number }[]; added: string[] }>('gsheet.append', { ...gsheetBase(ctx), records });
  if (r.added?.length) ctx.step(`New columns: ${r.added.join(', ')}`);
  return ctx.items.map((it, i) => ({ ...it, json: { ...(it.json || {}), row: r.rows[i]?.row ?? null, sheet: r.title, tab: r.tab } }));
});

registerRun('gsheet-read', async (ctx) => {
  const column = String(ctx.config.column || '').trim();
  const r = await biz<{ title: string; tab: string; rows: Record<string, any>[] }>('gsheet.read', { ...gsheetBase(ctx), limit: ctx.config.limit, ...(column ? { match: { column, op: ctx.config.op || 'equals', value: ctx.config.value } } : {}) });
  ctx.note(`${r.rows.length} row${r.rows.length === 1 ? '' : 's'}`);
  return r.rows.map((row) => ({ json: { ...row, sheet: r.title, tab: r.tab } }));
});

registerRun('gsheet-update', async (ctx) => {
  const column = String(ctx.config.column || '').trim();
  if (!column) throw new Error('Say which column finds the row.');
  const problems: string[] = [];
  const records = recordsOf(ctx.items, ctx.config.columns, ctx.expr, problems);
  const updates = ctx.items.map((it, i) => {
    const set = { ...records[i] };
    if (!(Array.isArray(ctx.config.columns) && ctx.config.columns.some((r: any) => String(r?.column ?? '').trim()))) for (const key of Object.keys(set)) if (key.trim().toLowerCase() === column.toLowerCase()) delete set[key];
    return { match: fillFor(ctx.config.value, it, i, ctx.expr, problems), set };
  });
  problemsThrow(problems);
  const r = await biz<{ title: string; results: { matched: boolean; row?: number; added?: boolean }[] }>('gsheet.update', { ...gsheetBase(ctx), column, updates, addMissing: !!ctx.config.addMissing });
  return ctx.items.map((it, i) => ({ ...it, json: { ...(it.json || {}), updated: !!r.results[i]?.matched, added: !!r.results[i]?.added, row: r.results[i]?.row ?? null, sheet: r.title } }));
});

export type { Value };
