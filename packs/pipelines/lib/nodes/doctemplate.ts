// Pipelines: "Document from a template" at run time (Kea 0.137). Declared in ../sendSpecs.ts; the filling itself is
// ../docTemplate.ts. For each item: fill the template's {{field}} placeholders, save the document (named from a
// pattern) and, when asked, a PDF of it made by Kea's document editor. Says which placeholders it couldn't fill. No AI.
// Pure: reading and writing files and making the PDF are handed in (setDocFiles, nodes/bizApp.ts).
import { registerRun } from '../engine';
import { resolveDeep } from '../expr';
import { countWords } from '../approval';
import { fillTemplate, templateKind, type MissingMode } from '../docTemplate';
import type { Item } from '../types';

export interface DocFiles {
  read(path: string): Promise<Uint8Array>;
  exists(path: string): Promise<boolean>;
  write(path: string, bytes: Uint8Array): Promise<void>;
  /** A PDF of a saved document (Kea's document editor's own export). */
  pdf(path: string): Promise<Uint8Array>;
}
let files: DocFiles | null = null;
export function setDocFiles(f: DocFiles | null) {
  files = f;
}

const fileName = (p: string) => String(p).split(/[\\/]/).pop() || p;
const sep = (dir: string) => (dir.includes('\\') ? '\\' : '/');
const join = (dir: string, name: string) => `${dir.replace(/[\\/]+$/, '')}${sep(dir)}${name}`;
/** A name safe for a file: no \ / : * ? " < > |, no trailing dots or spaces, at most 120 characters. */
export const safeName = (s: string) =>
  String(s || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, 120);

registerRun(
  'doctemplate',
  async (ctx) => {
    if (!files) throw new Error('This copy of Kea can’t make documents from templates yet. Restart Kea to finish its update.');
    const c = ctx.config;
    const template = String(c.template || '').trim();
    if (!template) throw new Error('Choose a template file in this step’s settings.');
    const kind = templateKind(template);
    if (!kind) throw new Error('Templates can be Word documents (.docx), Markdown, HTML or text files.');
    if (!(await files.exists(template))) throw new Error(`Kea can’t find the template ${fileName(template)}. It may have been moved or renamed.`);
    const bytes = await files.read(template);
    // (A test run writes only into its scratch folder.)
    const folder = ctx.dry ? ctx.folder : String(c.folder || '').trim() || ctx.folder;
    if (!folder) throw new Error('There’s no folder to save into. Choose one in this step’s settings.');
    const items = ctx.items.length ? ctx.items : [{ json: {} }];
    const ext = template.split('.').pop()!.toLowerCase().replace('dotx', 'docx');
    const stem = fileName(template).replace(/\.[^.]+$/, '');
    const missing: MissingMode = c.missing === 'blank' || c.missing === 'fail' ? c.missing : 'keep';
    const out: Item[] = [];
    const taken = new Set<string>();
    const unfilledAll = new Set<string>();
    for (let i = 0; i < items.length; i++) {
      if (ctx.stopped()) throw new Error('Stopped.');
      if (items.length > 1) ctx.note(`Document ${i + 1} of ${items.length}…`);
      const it = items[i];
      const r = await fillTemplate(template, bytes, it, { missing });
      if (r.unfilled.length) {
        r.unfilled.forEach((u) => unfilledAll.add(u));
        if (missing === 'fail') throw new Error(`Item ${i + 1} has no value for ${r.unfilled.map((u) => `{{${u}}}`).join(', ')}, so no document was made. Give the items those values, or choose another option under Advanced.`);
      }
      // The name, from the pattern filled in for this item.
      const problems: string[] = [];
      const named = safeName(resolveDeep(String(ctx.node.config?.name ?? ''), { ...ctx.expr, items: [it], index: i }, problems));
      let base = named || `${stem} ${i + 1}`;
      let name = `${base}.${ext}`;
      for (let k = 2; taken.has(name.toLowerCase()) || (!c.replace && (await files.exists(join(folder, name)))); k++) name = `${base} (${k}).${ext}`;
      taken.add(name.toLowerCase());
      base = name.slice(0, -(ext.length + 1));
      const path = join(folder, name);
      await files.write(path, r.bytes);
      const made = [path];
      if (c.pdf) {
        try {
          const pdfPath = join(folder, `${base}.pdf`);
          await files.write(pdfPath, await files.pdf(path));
          made.push(pdfPath);
        } catch (e: any) {
          throw new Error(`${name} was saved, but Kea couldn’t make its PDF: ${String(e?.message || e)}`);
        }
      }
      ctx.step(`Made ${made.map(fileName).join(' and ')}${r.unfilled.length ? `; left unfilled: ${r.unfilled.map((u) => `{{${u}}}`).join(', ')}` : ''}`);
      out.push({ json: { ...it.json, name, path, template: fileName(template), filled: r.filled, unfilled: r.unfilled }, files: made });
    }
    if (unfilledAll.size) ctx.step(`Placeholders with no value in ${countWords(out.filter((o) => (o.json.unfilled as string[]).length).length, 'document')}: ${[...unfilledAll].map((u) => `{{${u}}}`).join(', ')}.`);
    return out;
  },
  { dry: 'self' }
);
