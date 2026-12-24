// Rename a file from anywhere (Kea 0.195, owner 2026-12-22: "its annoying to not be able to rename anything"): a tab's
// right-click menu, Kea's ⋯ menu for the file showing, and a file's menu in Files. The extension stays unless the new
// name types it out; a pipeline is renamed as a whole (its folder, by the Pipelines pack); open tabs follow.
import { api } from './api';
import { prompt, toast, useTabs } from '../store';

const BAD = /[<>:"/\\|?*\x00-\x1f]/;
const PIPELINE = /[\\/]pipeline\.keapipe$/i;
const extOf = (name: string) => /\.keamemory\.md$/i.test(name) ? '' : (/(\.[^.\\/]+)$/.exec(name)?.[1] || '');

/** The new file name for what was typed, keeping the old extension. Throws a plain message. */
export function newFileName(old: string, typed: string): string {
  const t = typed.trim().replace(/[. ]+$/, '');
  if (!t) throw new Error('Type a name.');
  if (BAD.test(t)) throw new Error('A name can’t have any of these: < > : " / \\ | ? *');
  const ext = extOf(old);
  // ("Essay v1.2" keeps .docx: only the same extension typed out is taken as one.)
  return ext && !t.toLowerCase().endsWith(ext.toLowerCase()) ? `${t}${ext}` : t;
}

/** Point open tabs at a file's new place (and its name). */
function retarget(from: string, to: string) {
  const tabs = useTabs.getState();
  for (const t of tabs.tabs) if (t.path && t.path.toLowerCase() === from.toLowerCase()) tabs.updateTab(t.id, { path: to, name: to.split(/[\\/]/).pop() || t.name });
  api.removeRecent(from).catch(() => {});
}

/** Ask for a new name and rename the file on disk. Returns the new path, or null (cancelled or failed, with a toast). */
export async function renamePath(path: string): Promise<string | null> {
  if (PIPELINE.test(path)) return renamePipeline(path);
  const old = path.split(/[\\/]/).pop() || '';
  const ext = extOf(old);
  const typed = await prompt('Rename', 'New name', ext ? old.slice(0, -ext.length) : old);
  if (typed === null) return null;
  try {
    const name = newFileName(old, typed);
    if (name === old) return null;
    const to = path.slice(0, path.length - old.length) + name;
    await api.renameFile(path, to);
    retarget(path, to);
    toast(`Renamed to ${name}.`, 'success');
    return to;
  } catch (e: any) {
    toast(String(e?.message || e).replace(/^Error: (Error invoking remote method '[^']+': )?(Error: )?/, ''), 'error');
    return null;
  }
}

/** A pipeline: its folder is renamed (with its name, triggers and runs), by the Pipelines pack. */
async function renamePipeline(path: string): Promise<string | null> {
  const dir = path.replace(PIPELINE, '');
  const old = dir.split(/[\\/]/).pop() || '';
  const typed = await prompt('Rename', 'New name', old);
  if (typed === null || !typed.trim() || typed.trim() === old) return null;
  const r = await api.pipelinesPack?.op('rename', { dir, name: typed.trim() });
  if (!r || !r.ok) {
    toast(r ? r.error : 'Pipelines is switched off (Settings → Packs).', 'error');
    return null;
  }
  const tabs = useTabs.getState();
  for (const t of tabs.tabs) if (t.path && t.path.toLowerCase() === path.toLowerCase()) tabs.updateTab(t.id, { path: r.value.file, name: r.value.name });
  api.removeRecent(path).catch(() => {});
  toast(`Renamed to ${r.value.name}.`, 'success');
  return r.value.file;
}

/** Rename what a tab shows: its file, or (not saved yet) the name it will be saved under. */
export async function renameTab(tabId: string) {
  const t = useTabs.getState().tabs.find((x) => x.id === tabId);
  if (!t) return;
  if (t.remote) return toast('This file is kept online: rename it in Files.', 'info');
  if (!t.path) {
    const typed = await prompt('Rename', 'New name', t.name.replace(/\.[^.]+$/, ''));
    if (typed === null) return;
    try {
      useTabs.getState().updateTab(t.id, { name: newFileName(t.name, typed) });
    } catch (e: any) {
      toast(String(e?.message || e), 'error');
    }
    return;
  }
  await renamePath(t.path);
}
