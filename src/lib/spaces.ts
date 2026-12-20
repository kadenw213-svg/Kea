// Spaces (Kea 0.184): the window's side of electron/spaces.cjs. A space (Media, YMCA…) is one folder holding that
// area's documents, pipelines and AI memory. The picked one (setting `spaces.active`, '' = Everything) narrows Files,
// Pipelines and Sessions to it, and new files are saved into it.
import { create } from 'zustand';
import { api } from './api';
import { useSettings } from './settings';
import { useTabs } from '../store';
import { setSpaceDirNow } from './spaceNow';

export interface Space {
  name: string;
  dir: string;
  pipelines: string;
}

export const useSpaces = create<{ home: string; spaces: Space[]; loaded: boolean }>(() => ({ home: '', spaces: [], loaded: false }));
// (open.ts reads the picked space's folder without loading this module: kept current here.)
const syncNow = () => setSpaceDirNow(activeSpace()?.dir || '');
useSpaces.subscribe(syncNow);
useSettings.subscribe(syncNow);

async function op<T>(name: string, args?: Record<string, any>): Promise<T> {
  if (!api.spaces) throw new Error('Spaces need a newer Kea.');
  const r = await api.spaces(name, args);
  if (!r.ok) throw new Error(r.error);
  return r.value as T;
}

/** Read the spaces again (the rail's picker, Files, Pipelines). */
export async function refreshSpaces(): Promise<Space[]> {
  try {
    const r = await op<{ home: string; spaces: Space[]; active: string }>('list');
    useSpaces.setState({ home: r.home, spaces: r.spaces, loaded: true });
    // (A picked space that's gone, deleted or renamed on another PC: back to Everything.)
    const want = activeSpaceName();
    if (want && !r.spaces.some((s) => s.name.toLowerCase() === want.toLowerCase())) useSettings.getState().set({ 'spaces.active': '' });
    return r.spaces;
  } catch {
    useSpaces.setState({ loaded: true });
    return [];
  }
}

export const activeSpaceName = () => String(useSettings.getState().values['spaces.active'] || '');
/** The picked space, or null (Everything). */
export function activeSpace(): Space | null {
  const n = activeSpaceName().toLowerCase();
  return n ? useSpaces.getState().spaces.find((s) => s.name.toLowerCase() === n) || null : null;
}
/** The picked space, kept current in a component. */
export function useActiveSpace(): Space | null {
  const name = useSettings((s) => String(s.values['spaces.active'] || '')).toLowerCase();
  const spaces = useSpaces((s) => s.spaces);
  return name ? spaces.find((s) => s.name.toLowerCase() === name) || null : null;
}

const lc = (p: string) => p.replace(/[\\/]+$/, '').toLowerCase();
/** Is `p` in the folder `dir` (or the folder itself)? */
export function under(p: string | null | undefined, dir: string | null | undefined): boolean {
  if (!p || !dir) return false;
  const a = lc(p);
  const b = lc(dir);
  return a === b || a.startsWith(`${b}\\`) || a.startsWith(`${b}/`);
}
/** The space a path is in, or null. */
export const spaceOfPath = (p: string | null | undefined) => (p ? useSpaces.getState().spaces.find((s) => under(p, s.dir)) || null : null);

export async function pickSpace(name: string) {
  useSettings.getState().set({ 'spaces.active': name });
}
export async function createSpace(name: string): Promise<Space> {
  const s = await op<Space>('create', { name });
  await refreshSpaces();
  return s;
}
export async function renameSpace(name: string, to: string): Promise<Space> {
  const before = useSpaces.getState().spaces.find((s) => s.name === name);
  const s = await op<Space>('rename', { name, to });
  if (before) followMove(before.dir, s.dir);
  if (activeSpaceName().toLowerCase() === name.toLowerCase()) useSettings.getState().set({ 'spaces.active': s.name });
  await refreshSpaces();
  return s;
}
export async function deleteSpace(name: string): Promise<void> {
  await op<boolean>('remove', { name });
  if (activeSpaceName().toLowerCase() === name.toLowerCase()) useSettings.getState().set({ 'spaces.active': '' });
  await refreshSpaces();
}

/** Move a file, folder or pipeline into a space ('' takes it out of every space). Returns its new path. */
export async function moveToSpace(path: string, name: string): Promise<string> {
  const to = await op<string>('move', { path, name });
  if (to && to !== path) followMove(path, to);
  return to;
}

/** Open tabs and the AI folders Kea knows follow a file or folder that moved. */
function followMove(from: string, to: string) {
  const tabs = useTabs.getState();
  for (const t of tabs.tabs) {
    if (t.path && under(t.path, from)) {
      const np = to + t.path.slice(from.replace(/[\\/]+$/, '').length);
      tabs.updateTab(t.id, { path: np, name: np.split(/[\\/]/).pop() || t.name });
    }
    if (t.folder && under(t.folder, from)) tabs.updateTab(t.id, { folder: to + t.folder.slice(from.replace(/[\\/]+$/, '').length) });
  }
  const known: { dir: string }[] = Array.isArray(useSettings.getState().values['projects.known']) ? useSettings.getState().values['projects.known'] : [];
  if (known.some((k) => under(k.dir, from))) useSettings.getState().set({ 'projects.known': known.map((k) => (under(k.dir, from) ? { ...k, dir: to + k.dir.slice(from.replace(/[\\/]+$/, '').length) } : k)) });
}
