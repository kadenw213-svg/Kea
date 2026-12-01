// The phone's own files (scans and files chosen in Kea) and handing them in: scanning, adding pages to a scan, and
// opening an assignment's hand-in page on the class site with the file attached (KeaPlugin.handIn; the student checks
// it there and presses Submit).
import { Capacitor } from '@capacitor/core';
import type { ScholarItem } from '../../src/lib/api';
import { quickLink } from '../../src/components/scholar/itemRules';
import { Kea } from './kea';

const PAGES = 'kea.pages';
export const pagesOf = (path: string): number | null => {
  try {
    return JSON.parse(localStorage.getItem(PAGES) || '{}')[path] ?? null;
  } catch {
    return null;
  }
};
export const setPages = (path: string, n: number) => {
  try {
    const all = JSON.parse(localStorage.getItem(PAGES) || '{}');
    all[path] = n;
    localStorage.setItem(PAGES, JSON.stringify(all));
  } catch {}
};
/** "Lab 9 Report" from "Lab 9 Report.pdf". */
export const bare = (name: string) => name.replace(/\.[a-z0-9]{1,5}$/i, '');
/** A safe file name from an assignment's title. */
export const nameFor = (title: string) => title.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Scan';
/** The person closed the scanner or the picker: not an error to show. */
export const cancelled = (e: any) => /No scan|No file|cancel/i.test(String(e?.message || e));

/** Where this work is handed in as a file (its own assignment folder on the class site), or null. */
export const handInFolder = (it: ScholarItem) => {
  const q = quickLink(it);
  return q?.kind === 'folder' ? q.url : null;
};

/** Scan paper to a PDF named for the work, then open its hand-in page with the scan attached. */
export async function scanAndHandIn(it: ScholarItem): Promise<'done' | 'cancelled'> {
  const url = handInFolder(it);
  if (!url) throw new Error('This work has no hand-in folder on your class site.');
  try {
    const s = await Kea.scan({ name: nameFor(it.title) });
    setPages(s.path, s.pages);
    await Kea.handIn({ url, file: s.path });
    return 'done';
  } catch (e) {
    if (cancelled(e)) return 'cancelled';
    throw e;
  }
}
/** Choose a file on the phone, then open the hand-in page with it attached. */
export async function pickAndHandIn(it: ScholarItem): Promise<'done' | 'cancelled'> {
  const url = handInFolder(it);
  if (!url) throw new Error('This work has no hand-in folder on your class site.');
  try {
    const f = await Kea.pickFile();
    await Kea.handIn({ url, file: f.path });
    return 'done';
  } catch (e) {
    if (cancelled(e)) return 'cancelled';
    throw e;
  }
}

/** Add the pages of a fresh scan to the end of a scan or PDF, saved in place. Returns the new page count. */
export async function appendScan(path: string, extra: string): Promise<number> {
  const { PDFDocument } = await import('pdf-lib');
  const bytes = async (p: string) => {
    const r = await fetch(Capacitor.convertFileSrc(p));
    if (!r.ok) throw new Error('Kea couldn’t read the scan.');
    return new Uint8Array(await r.arrayBuffer());
  };
  const [a, b] = await Promise.all([bytes(path), bytes(extra)]);
  const doc = await PDFDocument.load(a, { ignoreEncryption: true });
  const more = await PDFDocument.load(b);
  for (const p of await doc.copyPages(more, more.getPageIndices())) doc.addPage(p);
  const out = await doc.save();
  let bin = '';
  for (let i = 0; i < out.length; i += 0x8000) bin += String.fromCharCode(...out.subarray(i, i + 0x8000));
  await Kea.replaceFile({ path, data: btoa(bin) });
  return doc.getPageCount();
}
