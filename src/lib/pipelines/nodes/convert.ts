// Pipelines, the Convert step at run time (Kea 0.138). Declared in ../integSpecs.ts; the conversions are ../convert.ts.
// Reading and saving files is handed in (setConvertFiles, nodes/integApp.ts), so the tests use a folder on disk.
import { registerRun } from '../engine';
import { convertFile, itemsToFile, type ConvertTo } from '../convert';
import { goneText } from '../engine';
import type { Item } from '../types';

export interface ConvertFiles {
  read(path: string): Promise<Uint8Array>;
  exists(path: string): Promise<boolean>;
  write(path: string, bytes: Uint8Array): Promise<void>;
}
let files: ConvertFiles | null = null;
export function setConvertFiles(f: ConvertFiles | null) {
  files = f;
}
const nameOf = (p: string) => p.split(/[\\/]/).pop() || p;
const join = (dir: string, name: string) => `${dir.replace(/[\\/]+$/, '')}${dir.includes('\\') ? '\\' : '/'}${name}`;
const safe = (s: string) => s.replace(/[<>:"/\\|?*\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);

registerRun(
  'convert',
  async (ctx) => {
    const c = ctx.config;
    if (!files) throw new Error('This copy of Kea can’t convert files yet. Restart Kea to finish its update.');
    const io = files;
    const to = String(c.to || 'xlsx') as ConvertTo;
    const folder = ctx.dry ? ctx.folder : String(c.folder || '').trim() || ctx.folder;
    const inFiles = [...new Set(ctx.items.flatMap((i) => i.files || []))];
    const useItems = c.source === 'items' || !inFiles.length;
    const save = async (name: string, bytes: Uint8Array): Promise<Item> => {
      if (!folder) throw new Error('There’s no folder to save into. Choose one in this step’s settings.');
      const base = name.replace(/\.[^.]+$/, '');
      const ext = name.slice(base.length);
      let target = join(folder, name);
      for (let i = 2; c.replace !== true && (await io.exists(target)); i++) target = join(folder, `${base} (${i})${ext}`);
      await io.write(target, bytes);
      ctx.step(`Saved ${nameOf(target)}`);
      return { json: { name: nameOf(target), path: target, format: to }, files: [target] };
    };
    if (useItems) {
      if (to === 'items') throw new Error('Nothing to read: no spreadsheet file came in. Link a step that gives one, or choose another format.');
      if (!ctx.items.length) throw new Error('Nothing came in to convert.');
      const f = itemsToFile(ctx.items, to, safe(String(c.name || '')) || safe(ctx.node.title) || 'Converted');
      return [await save(f.name, f.bytes)];
    }
    const out: Item[] = [];
    // (Audit 2026-12-09: a file gone since an earlier step failed with "ENOENT: no such file or directory".)
    const gone: string[] = [];
    for (const p of inFiles) if (!(await io.exists(p).catch(() => true))) gone.push(p);
    if (gone.length) throw new Error(goneText(gone));
    for (let i = 0; i < inFiles.length; i++) {
      if (ctx.stopped()) throw new Error('Stopped.');
      const p = inFiles[i];
      if (inFiles.length > 1) ctx.note(`File ${i + 1} of ${inFiles.length}…`);
      const bytes = await io.read(p);
      const base = safe(String(c.name || '')) ? `${safe(String(c.name))}${inFiles.length > 1 ? ` ${i + 1}` : ''}` : undefined;
      const r = convertFile(nameOf(p), bytes, to, { base, sheet: String(c.sheet || '').trim(), header: c.header !== false });
      if ('items' in r) {
        ctx.step(`Read ${r.items.length} rows from ${nameOf(p)}`);
        out.push(...r.items.map((it) => ({ ...it, json: { ...it.json, _from: nameOf(p) } })));
      } else out.push(await save(r.name, r.bytes));
    }
    return out;
  },
  { dry: 'self' }
);
