// Pipelines (Kea biz2): thin named steps over tools Kea already has (declared in ../bizSpecs.ts):
//   - Read PDF text: pdf.js, as Kea's own PDF reader and project search read PDFs;
//   - Export as PDF: a document's own PDF export (its editor, without the save dialog);
//   - Save to Google Drive: an upload into a folder Kea made (electron/core/tools/builtin/biz.cjs, drive.file);
//   - Transcribe: the video editor's index_media (Kea's speech model on this PC), then its transcript.
import { api } from '../../../../src/core/packs/api/api';
import { editorRegistry } from '../../../../src/core/packs/api/store';
import { runToolHeadless } from '../../../../src/core/packs/api/editorTools';
import { jobStatus, type JobView } from '../../../../src/core/packs/api/jobs';
import { registerRun, fileName, filesIn, hooksOf, joinPath, openQuietly, kindOfPath } from '../runtime';
import { moduleTools } from '../moduleTools';
import { biz, resolveFolder } from '../places';
import { srtToText } from '../bizSpecs';
import type { Item } from '../types';

const extOf = (p: string) => (p.match(/\.([^.\\/]+)$/)?.[1] || '').toLowerCase();
const dirOf = (p: string) => p.replace(/[\\/][^\\/]+$/, '');

registerRun(
  'pdf-text',
  async (ctx) => {
    const pdfs = filesIn(ctx.items).filter((p) => extOf(p) === 'pdf');
    // (Audit 2026-12-09: a test run of "Invoice PDFs → spreadsheet" failed here: a test run starts with a sample item
    // and no file. It goes on with a placeholder text now.)
    if (!pdfs.length && ctx.dry) return (ctx.items.length ? ctx.items : [{ json: {} }]).map((it) => ({ ...it, json: { ...it.json, testRun: true }, text: '(Test run: the text read from each PDF goes here. Pin a sample with a real PDF to test with one.)' }));
    if (!pdfs.length) throw new Error(`No PDF came in${filesIn(ctx.items).length ? ` (what came in: ${filesIn(ctx.items).map(fileName).join(', ')})` : ''}.`);
    const { loadPdf } = await import('../../../../src/core/packs/api/pdfPdfjs');
    const max = Math.max(1, Number(ctx.config.maxPages) || 200);
    const out: Item[] = [];
    for (const p of pdfs) {
      if (ctx.stopped()) throw new Error('Stopped.');
      ctx.note(`Reading ${fileName(p)}…`);
      const f = await api.readFile(p);
      let doc: any;
      try {
        doc = await loadPdf(f.data);
      } catch (e: any) {
        throw new Error(/password/i.test(String(e?.message)) ? `${fileName(p)} is locked with a password, so Kea can’t read its text.` : `Kea couldn’t read ${fileName(p)} as a PDF.`);
      }
      const parts: string[] = [];
      for (let i = 1; i <= Math.min(doc.numPages, max); i++) {
        const tc = await (await doc.getPage(i)).getTextContent();
        const text = tc.items.map((x: any) => `${x.str}${x.hasEOL ? '\n' : ''}`).join(' ').replace(/[ \t]+\n/g, '\n').replace(/ {2,}/g, ' ').trim();
        parts.push(ctx.config.pageBreaks ? `## Page ${i}\n${text}` : text);
      }
      const text = parts.join('\n\n').trim();
      // (Office stress test 2026-12-09: an email's attached invoice lost the email here: the sheet row after it had no
      // From or Subject. The item the PDF came with keeps its values; the PDF's own come on top.)
      const from = ctx.items.find((it) => (it.files || []).includes(p));
      out.push({ json: { ...(from?.json || {}), name: fileName(p), path: p, pages: doc.numPages, empty: !text }, files: [p], text });
    }
    return out;
  },
  { dry: 'self' }
);

registerRun('export-pdf', async (ctx) => {
  const docs = filesIn(ctx.items).filter((p) => kindOfPath(p) === 'doc');
  if (!docs.length && ctx.dry) {
    ctx.step('Test run: no document came in (the steps before it make none in a test run), so nothing was exported.');
    return ctx.items;
  }
  if (!docs.length) throw new Error(`Export as PDF works on documents (Kea documents and .docx)${filesIn(ctx.items).length ? `; what came in: ${filesIn(ctx.items).map(fileName).join(', ')}` : ''}.`);
  const out: Item[] = [];
  for (const p of docs) {
    if (ctx.stopped()) throw new Error('Stopped.');
    ctx.note(`Exporting ${fileName(p)}…`);
    const o = await openQuietly(p);
    if (o.opened) ctx.opened(o.tabId);
    await hooksOf(o.tabId);
    const h = editorRegistry.get(o.tabId);
    if (!h?.debugPdf) throw new Error(`Kea can’t export ${fileName(p)} as a PDF.`);
    const bytes = await h.debugPdf();
    const folder = String(ctx.config.folder || '').trim() ? (await resolveFolder(ctx.config.folder)).path : ctx.dry ? ctx.folder : dirOf(p);
    await api.context.copyIn(folder, []).catch(() => null);
    const base = fileName(p).replace(/\.[^.]+$/, '');
    let name = `${base}.pdf`;
    for (let i = 2; ctx.config.replace === false && (await api.fileExists(joinPath(folder, name)).catch(() => false)); i++) name = `${base} (${i}).pdf`;
    const target = joinPath(folder, name);
    await api.writeFile(target, bytes);
    out.push({ json: { name, path: target, from: p }, files: [target] });
  }
  return out;
}, { dry: 'self' });

registerRun('drive-upload', async (ctx) => {
  const files = filesIn(ctx.items);
  if (!files.length) throw new Error('No files came in to upload.');
  const out: Item[] = [];
  for (const p of files) {
    if (ctx.stopped()) throw new Error('Stopped.');
    ctx.note(`Uploading ${fileName(p)}…`);
    const r = await biz<{ id: string; name: string; link: string }>('drive.upload', { path: p, folder: String(ctx.config.driveFolder || 'Kea'), convert: !!ctx.config.convert });
    out.push({ json: { name: r.name, driveId: r.id, link: r.link, from: p }, files: [p] });
  }
  return out;
});

// (Transcribe is the local-model step in local.ts: one step, its model chosen and downloaded there.)
