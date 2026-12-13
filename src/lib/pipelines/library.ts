// Pipelines, "My pipelines" (Kea 0.143): the window's side of electron/pipelines/library.cjs. The pipelines folder
// (Kea cloud › Pipelines when Kea cloud is on, else Documents\Kea pipelines; Settings → Pipelines can choose another)
// with real folders inside it. Moving a pipeline keeps open tabs pointing at it.
import { create } from 'zustand';
import { useTabs } from '../../store';
import { biz } from './places';
import { serializeFlow } from './format';
import { api } from '../api';
import type { Flow } from './types';

export interface LibFolder {
  rel: string;
  name: string;
  parent: string;
}
export interface LibPipeline {
  path: string;
  rel: string;
  name: string;
  folder: string;
  mtime: number;
}
export interface LibTree {
  root: string;
  /** It's in Kea cloud (on every PC the person signs in on). */
  cloud?: boolean;
  folders: LibFolder[];
  pipelines: LibPipeline[];
}

export const useLibrary = create<{ tree: LibTree | null; error: string; loading: boolean }>(() => ({ tree: null, error: '', loading: false }));

/** Read the pipelines folder again (the Pipelines screen and the "Run a pipeline" picker show it). */
export async function refreshLibrary(): Promise<LibTree | null> {
  useLibrary.setState({ loading: true });
  try {
    const tree = await biz<LibTree>('library.tree');
    useLibrary.setState({ tree, error: '', loading: false });
    return tree;
  } catch (e: any) {
    useLibrary.setState({ error: String(e?.message || e).replace(/^Error: /, ''), loading: false });
    return null;
  }
}

export const libraryRoot = () => biz<string>('library.root');
export async function makeFolder(parent: string, name: string): Promise<string> {
  const rel = await biz<string>('library.mkdir', { parent, name });
  await refreshLibrary();
  return rel;
}
export async function renameFolder(rel: string, name: string): Promise<string> {
  const before = useLibrary.getState().tree;
  const to = await biz<string>('library.rename', { rel, name });
  // (Open pipelines inside it follow the folder.)
  if (before) {
    const sep = before.root.includes('\\') ? '\\' : '/';
    const fromDir = `${before.root}${sep}${rel.split('/').join(sep)}`;
    const toDir = `${before.root}${sep}${to.split('/').join(sep)}`;
    for (const p of before.pipelines.filter((x) => x.folder === rel || x.folder.startsWith(`${rel}/`))) retarget(p.path, toDir + p.path.slice(fromDir.length));
  }
  await refreshLibrary();
  return to;
}
export async function removeFolder(rel: string): Promise<number> {
  const before = useLibrary.getState().tree;
  const n = await biz<number>('library.remove', { rel });
  const after = await refreshLibrary();
  // (What moved up: open tabs follow it, by name.)
  if (before && after) for (const p of before.pipelines.filter((x) => x.folder === rel || x.folder.startsWith(`${rel}/`))) {
    const hit = after.pipelines.find((x) => !before.pipelines.some((b) => b.path === x.path) && x.name.startsWith(p.name));
    if (hit) retarget(p.path, hit.path);
  }
  return n;
}
/** Move a pipeline into a folder ('' is the pipelines folder itself); `name` renames it. Returns its new path. */
export async function movePipeline(path: string, to: string, name?: string): Promise<string> {
  const now = await biz<string>('library.move', { path, to, ...(name ? { name } : {}) });
  retarget(path, now);
  await refreshLibrary();
  return now;
}
/** A pipeline by file name in the pipelines folder, or '' (a "Run a pipeline" step whose pipeline was moved). */
export const findInLibrary = (name: string) => biz<string>('library.find', { name }).catch(() => '');

/** An open tab of a pipeline that moved points at its new place. */
function retarget(from: string, to: string) {
  if (!from || !to || from === to) return;
  const tabs = useTabs.getState();
  for (const t of tabs.tabs) if (t.path && t.path.toLowerCase() === from.toLowerCase()) tabs.updateTab(t.id, { path: to, name: to.split(/[\\/]/).pop() || t.name });
  api.removeRecent(from).catch(() => {});
}

/** Save a new pipeline straight into a folder of the pipelines folder (a free name: "Name", "Name (2)"…). Returns its path. */
export async function createInLibrary(folder: string, name: string, flow: Flow): Promise<string> {
  const tree = useLibrary.getState().tree || (await refreshLibrary());
  const root = tree?.root || (await libraryRoot());
  const sep = root.includes('\\') ? '\\' : '/';
  const dir = folder ? `${root}${sep}${folder.split('/').join(sep)}` : root;
  const base = name.replace(/[<>:"/\\|?*]/g, ' ').replace(/\s+/g, ' ').trim() || 'New pipeline';
  let file = `${dir}${sep}${base}.keaflow`;
  for (let i = 2; i < 200 && (await api.fileExists(file).catch(() => false)); i++) file = `${dir}${sep}${base} (${i}).keaflow`;
  await api.writeFile(file, new TextEncoder().encode(serializeFlow({ ...flow, name: file.split(/[\\/]/).pop()!.replace(/\.keaflow$/i, '') })));
  await refreshLibrary();
  return file;
}

/** Folders as a list for a picker, indented by depth: [{ rel, label, depth }] ('' first: the pipelines folder). */
export function folderChoices(tree: LibTree | null): { rel: string; label: string; depth: number }[] {
  const out = [{ rel: '', label: 'My pipelines', depth: 0 }];
  if (!tree) return out;
  const add = (parent: string, depth: number) => {
    for (const f of tree.folders.filter((x) => x.parent === parent)) {
      out.push({ rel: f.rel, label: f.name, depth });
      add(f.rel, depth + 1);
    }
  };
  add('', 1);
  return out;
}

// ---------- Pipeline files to hand on (Kea 0.167, exchange.ts) ----------
/** Export a pipeline as a .keapipeline file (asks where). Returns the file written, or '' when cancelled. */
export async function exportPipeline(flow: Flow, path: string | null): Promise<string> {
  const { packPipeline, PACKAGE_EXT } = await import('./exchange');
  const research = path ? await biz<{ slug: string; report: string; digest: string }[]>('library.research', { path }).catch(() => []) : [];
  const name = String(flow.name || (path || '').split(/[\\/]/).pop()?.replace(/\.keaflow$/i, '') || 'Pipeline');
  const to = await api.saveDialog({ title: 'Export pipeline', defaultPath: `${name.replace(/[<>:"/\\|?*]/g, ' ')}.${PACKAGE_EXT}`, filters: [{ name: 'Kea pipeline', extensions: [PACKAGE_EXT] }] });
  if (!to) return '';
  await api.writeFile(to, new TextEncoder().encode(packPipeline({ ...flow, name }, research)));
  return to;
}

/** Import a .keapipeline (or .keaflow) file into a folder of My pipelines. Returns { path, connect } or null when cancelled. */
export async function importPipeline(folder = ''): Promise<{ path: string; connect: string[] } | null> {
  const { unpackPipeline, PACKAGE_EXT } = await import('./exchange');
  const [file] = await api.openDialog({ title: 'Import pipeline', filters: [{ name: 'Kea pipeline', extensions: [PACKAGE_EXT, 'keaflow'] }] });
  if (!file) return null;
  const pkg = unpackPipeline(new TextDecoder().decode(file.data));
  const path = await biz<string>('library.import', { folder, name: pkg.name, flow: serializeFlow({ ...pkg.flow, name: pkg.name }), research: pkg.research });
  await refreshLibrary();
  return { path, connect: pkg.connect };
}
