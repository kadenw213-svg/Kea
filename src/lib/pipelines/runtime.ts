// Pipelines at run time (Kea 0.131): what a node's run(ctx) gets, the run-function registry, and the helpers nodes share
// (open a file quietly, wait for its editor, keep what it changed). The node types themselves are declared in specs.ts;
// their run functions live in nodes/*.ts and register here.
import { api } from '../api';
import { editorRegistry, useTabs, type AiHooks } from '../../store';
import { extOf, baseName, kindFor } from '../fileTypes';
import { silently } from '../save';
import type { ExprContext } from './expr';
import type { Flow, FlowNode, Item } from './types';
import { specOf } from './specs';
import type { NodeSpec } from './types';

/** What the pipeline asks the person for (a checkpoint, or an Input with nothing set). */
export interface AskRequest {
  message: string;
  /** Offer a file picker; `needFiles`: Done waits for at least one. */
  attach?: boolean;
  needFiles?: boolean;
  /** Files offered at first (an Input's own files). */
  files?: string[];
  /** Ask for typed text instead (an Input in text mode). */
  text?: { label: string; value?: string };
  /** Ask for a form's fields instead (Manual start with a form; triggerSpecs.ts parseFormFields). */
  form?: { label: string; kind: string; required: boolean; options?: string[] }[];
}
export interface AskAnswer {
  files: string[];
  text?: string;
  /** A form's values, by field label. */
  values?: Record<string, any>;
}

export interface RunCtx {
  flow: Flow;
  node: FlowNode;
  /** The node's settings with {{ }} references filled in. */
  config: Record<string, any>;
  /** Everything linked into this node, in link order. */
  items: Item[];
  execId: string;
  trigger: string;
  /** The pipeline's tab. */
  tabId: string;
  /** Where new files go (Pipeline settings, else the pipeline's folder, else Documents). */
  folder: string;
  expr: ExprContext;
  stopped(): boolean;
  /** Called when the run is stopped (stop the AI turn, cancel a job). */
  onStop(fn: () => void): void;
  /** What the node is doing now, for the run log. */
  note(text: string): void;
  /** One line of what it did (an AI tool call), for the run log. */
  step(text: string): void;
  /** Pause with "needs you" until the person answers. Rejects if the run is stopped. */
  ask(req: AskRequest): Promise<AskAnswer>;
  /** A tab the run opened (closed afterwards when Settings → Pipelines says so). */
  opened(tabId: string): void;
}
export type RunFn = (ctx: RunCtx) => Promise<Item[]>;

const runFns = new Map<string, RunFn>();
/** Give a node type its run function (nodes/*.ts). */
export function registerRun(type: string, fn: RunFn) {
  runFns.set(type, fn);
}
/** A node type with its run function: the declaration from specs.ts plus what it does. */
export interface NodeDef extends NodeSpec {
  run: RunFn;
}
export function nodeDef(type: string): NodeDef | null {
  const spec = specOf(type);
  const run = runFns.get(type);
  return spec && run ? { ...spec, run } : null;
}

// ---------- Helpers nodes share ----------
export const fileName = (p: string) => p.split(/[\\/]/).pop() || p;
export const sepOf = (dir: string) => (dir.includes('\\') ? '\\' : '/');
export const joinPath = (dir: string, name: string) => `${dir.replace(/[\\/]+$/, '')}${sepOf(dir)}${name}`;
export const filesIn = (items: Item[]) => [...new Set(items.flatMap((i) => i.files || []))];
export const textIn = (items: Item[]) => items.map((i) => i.text || '').filter((t) => t.trim()).join('\n\n');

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
    const { openPaths } = await import('../open');
    await openPaths([path]);
  });
  const t = same();
  if (!t) throw new Error(`Kea couldn’t open ${fileName(path)}.`);
  return { tabId: t.id, opened: true };
}

/** A new, empty file of a kind, in the background, saved into `folder` when it's saved. */
export async function newQuietly(kind: string, name: string, folder: string): Promise<string> {
  let id = '';
  await keepScreen(async () => {
    id = useTabs.getState().addTab({ kind: kind as any, name: kind === 'code' ? `${name}.txt` : kind === 'video' ? `${name}.keavideo` : name, path: null, data: null, ...(folder ? { folder } : {}) });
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
