// Pipelines at run time (Kea 0.131): the helpers nodes share (open a file quietly, wait for its editor, keep what it
// changed). What a node's run(ctx) gets and the run-function registry are in engine.ts (pure) and re-exported here, so
// nodes/*.ts import them from one place. The node types themselves are declared in specs.ts.
import { api } from '../../../src/core/packs/api/api';
import { editorRegistry, useTabs, type AiHooks } from '../../../src/core/packs/api/store';
import { extOf, baseName, kindFor } from '../../../src/core/packs/api/fileTypes';
import { silently } from '../../../src/core/packs/api/save';
import type { Item } from './types';
export { registerRun, nodeDef, StopRunError, goneText } from './engine';
import { goneText } from './engine';
export type { AskRequest, AskAnswer, RunCtx, RunFn, RunResult, NodeDef } from './engine';

// ---------- Helpers nodes share ----------
export const fileName = (p: string) => p.split(/[\\/]/).pop() || p;
export const sepOf = (dir: string) => (dir.includes('\\') ? '\\' : '/');
export const joinPath = (dir: string, name: string) => `${dir.replace(/[\\/]+$/, '')}${sepOf(dir)}${name}`;
export const filesIn = (items: Item[]) => [...new Set(items.flatMap((i) => i.files || []))];
export const textIn = (items: Item[]) => items.map((i) => i.text || '').filter((t) => t.trim()).join('\n\n');

/**
 * Stop, in plain words, when files that came in are gone (audit 2026-12-09: Save, Convert and the AI step failed with
 * "ENOENT: no such file or directory, stat 'C:\…'").
 */
export async function checkFilesThere(paths: string[]): Promise<void> {
  const gone: string[] = [];
  for (const p of paths) if (!(await api.fileExists(p).catch(() => true))) gone.push(p);
  if (gone.length) throw new Error(goneText(gone));
}

/** The person's Documents folder (where files go when nothing else is set). */
export async function documentsFolder() {
  const known = await api.knownFolders().catch(() => []);
  return known.find((k) => k.id === 'documents')?.path || known[0]?.path || '';
}

/** Wait until a tab's editor has loaded and offers its tools. */
export async function hooksOf(tabId: string, ms = 30000): Promise<AiHooks> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const h = editorRegistry.get(tabId)?.ai;
    if (h) return h;
    if (!useTabs.getState().tabs.some((t) => t.id === tabId)) break;
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error('A file didn’t finish opening in time.');
}

/** Leave the person's screen as it was. */
function keepScreen<T>(fn: () => Promise<T>): Promise<T> {
  const was = useTabs.getState().activeId;
  const split = useTabs.getState().split;
  return fn().finally(() => {
    if (useTabs.getState().tabs.some((t) => t.id === was)) useTabs.setState({ activeId: was, split: split && useTabs.getState().tabs.some((t) => t.id === split.left) && useTabs.getState().tabs.some((t) => t.id === split.right) ? split : null });
  });
}

/** Open a file in the background (or find its open tab); returns the tab id and whether this opened it. */
export async function openQuietly(path: string): Promise<{ tabId: string; opened: boolean }> {
  const same = () => useTabs.getState().tabs.find((t) => !!t.path && t.path.toLowerCase() === path.toLowerCase());
  const have = same();
  if (have) return { tabId: have.id, opened: false };
  await keepScreen(async () => {
    const { openPaths } = await import('../../../src/core/packs/api/open');
    // (Kea 0.137: in the background, no tab shows; the step or run closes it again.)
    await openPaths([path], { background: true });
  });
  const t = same();
  if (!t) throw new Error(`Kea couldn’t open ${fileName(path)}.`);
  return { tabId: t.id, opened: true };
}

/** A new, empty file of a kind, in the background, saved into `folder` when it's saved. */
export async function newQuietly(kind: string, name: string, folder: string): Promise<string> {
  let id = '';
  await keepScreen(async () => {
    id = useTabs.getState().addTab({ kind: kind as any, name: kind === 'code' ? `${name}.txt` : kind === 'video' ? `${name}.keavideo` : name, path: null, data: null, ...(folder ? { folder } : {}), background: true });
  });
  return id;
}

/**
 * Keep what a tab holds as a file and return its path: a file with unsaved changes is saved (a new one into `folder`;
 * a video opened straight from a clip becomes a video project there). An untouched file is returned as it is.
 */
export async function keepFile(tabId: string, folder: string): Promise<string | null> {
  let t = useTabs.getState().tabs.find((x) => x.id === tabId);
  const h = editorRegistry.get(tabId);
  if (!t) return null;
  if (!h || (!t.dirty && t.path)) return t.path;
  // A clip opened as a video project saves as a project, not over the clip (and never through a dialog).
  if (t.kind === 'video' && t.path && extOf(t.path) !== 'keavideo') useTabs.getState().updateTab(tabId, { path: null, folder, name: `${baseName(t.name)}.keavideo` });
  else if (!t.path && !t.folder && folder) useTabs.getState().updateTab(tabId, { folder });
  const ok = await silently(() => h.save(false)).catch(() => false);
  t = useTabs.getState().tabs.find((x) => x.id === tabId);
  return ok && t?.path ? t.path : t?.path && !t.dirty ? t.path : null;
}

/** Full file paths mentioned in a tool's result ("Exported to C:\…\clip.mp4"). */
export function pathsIn(text: string): string[] {
  const out = new Set<string>();
  for (const m of String(text || '').matchAll(/([a-zA-Z]:[\\/][^\n"“”<>|?*]+?\.[A-Za-z0-9]{2,8})(?=$|[\s"”'.,;:)\]])/g)) out.add(m[1]);
  return [...out];
}

/** Which editor kind a file opens in. */
export const kindOfPath = (p: string) => kindFor(fileName(p));
