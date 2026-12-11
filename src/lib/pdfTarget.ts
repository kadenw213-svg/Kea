import type { PDFDocumentProxy } from '../editors/pdf/pdfjs';

/** A heading in a PDF's outline (bookmarks): a textbook's chapters and sections. */
export interface OutlineEntry {
  title: string;
  /** 0-based page in the PDF, or -1 when the bookmark doesn't point at a page. */
  page: number;
  depth: number;
  /** Where on the page the heading is (PDF units up from the bottom), when the bookmark says. */
  y?: number;
}

/** The PDF's outline, flattened to three levels (chapter, section, subsection). */
export async function readOutline(pdf: PDFDocumentProxy): Promise<OutlineEntry[]> {
  const raw = await pdf.getOutline().catch(() => null);
  if (!raw?.length) return [];
  const out: OutlineEntry[] = [];
  const walk = async (items: any[], depth: number) => {
    for (const it of items) {
      let dest = it.dest;
      if (typeof dest === 'string') dest = await pdf.getDestination(dest).catch(() => null);
      let page = -1;
      if (Array.isArray(dest) && dest[0] != null) {
        try {
          page = typeof dest[0] === 'number' ? dest[0] : await pdf.getPageIndex(dest[0]);
        } catch {}
      }
      const y = Array.isArray(dest) && typeof dest[3] === 'number' ? dest[3] : undefined;
      out.push({ title: String(it.title || '').trim(), page, depth, ...(y != null ? { y } : {}) });
      if (it.items?.length && depth < 2) await walk(it.items, depth + 1);
    }
  };
  await walk(raw, 0);
  return out.filter((e) => e.title);
}
