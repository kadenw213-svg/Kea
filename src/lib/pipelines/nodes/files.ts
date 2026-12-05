// Pipelines (Kea biz2): thin named steps over tools Kea already has (declared in ../bizSpecs.ts):
//   - Read PDF text: pdf.js, as Kea's own PDF reader and project search read PDFs;
//   - Export as PDF: a document's own PDF export (its editor, without the save dialog);
//   - Save to Google Drive: an upload into a folder Kea made (electron/pipelines/biz.cjs, drive.file);
//   - Transcribe: the video editor's index_media (Kea's speech model on this PC), then its transcript.
import { api } from '../../api';
import { editorRegistry } from '../../../store';
import { runToolHeadless } from '../../editorTools';
import { jobStatus, type JobView } from '../../jobs';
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
    if (!pdfs.length) throw new Error(`No PDF came in${filesIn(ctx.items).length ? ` (what came in: ${filesIn(ctx.items).map(fileName).join(', ')})` : ''}.`);
    const { loadPdf } = await import('../../../editors/pdf/pdfjs');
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
      out.push({ json: { name: fileName(p), path: p, pages: doc.numPages, empty: !text }, files: [p], text });
    }
    return out;
  },
  { dry: 'self' }
);

registerRun('export-pdf', async (ctx) => {
  const docs = filesIn(ctx.items).filter((p) => kindOfPath(p) === 'doc');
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

registerRun('transcribe', async (ctx) => {
  const media = filesIn(ctx.items).filter((p) => ['video', 'audio'].includes(kindOfPath(p)) || /^(mp4|mov|mkv|webm|avi|m4v|mp3|wav|m4a|aac|flac|ogg|opus)$/.test(extOf(p)));
  if (!media.length) throw new Error(`No recording came in${filesIn(ctx.items).length ? ` (what came in: ${filesIn(ctx.items).map(fileName).join(', ')})` : ''}.`);
  const out: Item[] = [];
  for (const p of media) {
    if (ctx.stopped()) throw new Error('Stopped.');
    ctx.note(`Opening ${fileName(p)}…`);
    const o = await openQuietly(p);
    if (o.opened) ctx.opened(o.tabId);
    const hooks = await hooksOf(o.tabId);
    const tools = moduleTools(hooks, o.tabId);
    if (!tools.some((t) => t.name === 'index_media')) throw new Error(`Kea can’t transcribe ${fileName(p)} (it didn’t open in the video editor).`);
    ctx.note(`Listening to ${fileName(p)}…`);
    const r = await runToolHeadless(o.tabId, tools, { name: 'index_media', input: {} }, ctx.stopped);
    if (!r.ok) throw new Error(`${fileName(p)}: ${r.text}`);
    const job = /\bjob ([\w-]{6,})/i.exec(r.text)?.[1];
    if (job) {
      let v: JobView | null = null;
      for (;;) {
        v = jobStatus(job) as JobView | null;
        if (!v || v.status !== 'running') break;
        if (ctx.stopped()) throw new Error('Stopped.');
        ctx.note(`Listening to ${fileName(p)}: ${Math.round(v.progress * 100)}%`);
        await new Promise((res) => setTimeout(res, 500));
      }
      if (v?.status === 'error') throw new Error(`${fileName(p)}: ${v.error || 'transcribing failed'}`);
    }
    const s = await runToolHeadless(o.tabId, tools, { name: 'export_captions', input: { format: 'srt' } }, ctx.stopped);
    if (!s.ok) throw new Error(/speech model|Voice typing/i.test(s.text) ? 'Transcribing needs a speech model on this PC. Install one in Settings → Voice typing, then run this again.' : `${fileName(p)}: ${s.text}`);
    const text = ctx.config.format === 'srt' ? s.text : srtToText(s.text);
    out.push({ json: { name: fileName(p), path: p, words: text.split(/\s+/).filter(Boolean).length }, files: [p], text });
  }
  return out;
}, { dry: 'self' });
