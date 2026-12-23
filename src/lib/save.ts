import { api } from './api';
import { extOf, baseName } from './fileTypes';
import { useTabs, toast, editSeq, ask } from '../store';
import { setting } from '../core/settings';
import { saveToCloud } from './cloudFiles';
import { providerInfo } from './cloudProviders';
import { chooseSaveTarget, inKeaCloud } from '../core/account/keaCloud';

import { safeFileName } from './fileNames';
export { safeFileName };

let silentDepth = 0;
/** True while an autosave is running: saves must not show dialogs or toasts. */
export const isSilentSave = () => silentDepth > 0;
/** Run a save without any dialogs or toasts (returns false if it would have needed one). */
export async function silently<T>(fn: () => Promise<T>): Promise<T> {
  silentDepth++;
  try {
    return await fn();
  } finally {
    silentDepth--;
  }
}

export interface SaveFormat {
  name: string;
  ext: string;
  build(): Promise<Uint8Array>;
}

/**
 * Shared save flow for every editor. Saves in place when the current file's
 * extension is one of `formats`, otherwise asks for a location.
 */
export async function saveTabFile(tabId: string, formats: SaveFormat[], saveAs: boolean, opts: { suggestedName?: string } = {}): Promise<boolean> {
  const seq = editSeq.get(tabId) || 0;
  const tab = useTabs.getState().tabs.find((t) => t.id === tabId);
  if (!tab) return false;

  // A cloud file: upload back where it lives. Google Docs/Sheets/Slides to Google Drive (it converts to its own
  // format); Kea 0.160: Word, Excel and PowerPoint files to OneDrive or Dropbox (lib/cloudFiles.ts).
  if (tab.remote && tab.remote.canEdit && !saveAs) {
    const google = !tab.remote.provider || tab.remote.provider === 'google';
    // (Saving to Google by itself has its own setting; the others follow autosave like any file.)
    if (isSilentSave() && google && !setting('google.autosave')) return false;
    const where = providerInfo(tab.remote.provider);
    const fmt = formats.find((f) => f.ext === tab.remote!.ext) || formats[0];
    try {
      const bytes = await fmt.build();
      try {
        await saveToCloud(tabId, bytes);
      } catch (err: any) {
        // Changed there since Kea opened it (Kea 0.116): never replaced quietly.
        if (err?.code !== 'CHANGED' || isSilentSave()) throw err;
        const choice = await ask(`${baseName(tab.name)} changed in ${where.savesTo}`, `Someone (or you, somewhere else) changed this file in ${where.savesTo} after Kea opened it. Saving now replaces those changes with yours. ${where.history}`, [
          { id: 'cancel', label: 'Don’t save' },
          { id: 'replace', label: 'Replace with mine', primary: true }
        ]);
        if (choice !== 'replace') return false;
        await saveToCloud(tabId, bytes, { replace: true });
      }
      useTabs.getState().updateTab(tabId, { dirty: (editSeq.get(tabId) || 0) !== seq });
      if (!isSilentSave()) toast(`Saved to ${where.savesTo}`, 'success');
      return true;
    } catch (err: any) {
      if (!isSilentSave()) toast(`Couldn't save to ${where.savesTo}: ${err?.message || err}`, 'error');
      return false;
    }
  }
  let target = tab.path;
  let format = target ? formats.find((f) => f.ext === extOf(target!)) : undefined;
  if (!target) {
    // New files: offer the format chosen in Settings first.
    const pref = setting<string>(`files.format.${tab.kind}`);
    const i = formats.findIndex((f) => f.ext === pref);
    if (i > 0) formats = [formats[i], ...formats.filter((_, j) => j !== i)];
  }

  // A new file made in a project goes straight into the project's folder, named after the tab (never over a file).
  if (!target && !saveAs && tab.folder) {
    format = formats[0];
    const sep = tab.folder.includes('\\') ? '\\' : '/';
    const base = safeFileName(opts.suggestedName || '') || baseName(tab.name);
    let name = base;
    for (let i = 2; i < 100 && (await api.fileExists(`${tab.folder}${sep}${name}.${format.ext}`).catch(() => false)); i++) name = `${base} (${i})`;
    target = `${tab.folder}${sep}${name}.${format.ext}`;
  }

  if (saveAs || !target || !format) {
    if (isSilentSave()) return false;
    const suggested = `${safeFileName(opts.suggestedName || '') || baseName(tab.name)}.${(format || formats[0]).ext}`;
    // Kea cloud's folder is hidden inside Kea's profile: Save as from there starts in the usual save folder instead.
    const dir = tab.path && !inKeaCloud(tab.path) ? tab.path.replace(/[\\/][^\\/]*$/, '') : '';
    // A file with no place yet: Kea cloud or this PC (asked only when signed in to a Kea account).
    const where = !tab.path ? await chooseSaveTarget(suggested) : 'pc';
    if (where === null) return false;
    const chosen = where !== 'pc' ? where : await api.saveDialog({
      title: 'Save as',
      defaultPath: dir ? `${dir}${tab.path!.includes('\\') ? '\\' : '/'}${suggested}` : suggested,
      filters: formats.map((f) => ({ name: f.name, extensions: [f.ext] }))
    });
    if (!chosen) return false;
    target = chosen;
    format = formats.find((f) => f.ext === extOf(chosen)) || formats[0];
    if (!extOf(chosen)) target = `${chosen}.${format.ext}`;
  }

  // A shared work folder (Kea 0.99): view only means a copy elsewhere; otherwise the saved file goes up to the
  // organization after it's written here (teamFolders.uploadOnSave).
  const shared = await api.teamFolders?.whereIs(target!).catch(() => null);
  if (shared && shared.access === 'view' && !shared.gone) {
    if (isSilentSave()) return false;
    toast(`You can only view ${shared.name} from ${shared.orgName}. Save a copy somewhere of your own to keep your changes.`);
    return saveAs ? false : saveTabFile(tabId, formats, true, opts);
  }
  try {
    const bytes = await format!.build();
    // Another device changed this file while it was being edited here (Kea 0.116, cloudChanges.ts): its version is
    // kept beside this one first, so both are kept.
    let kept: string | null = null;
    if (tab.diskChanged && target === tab.path && api.keaCloud?.keepCopy) {
      const r = await api.keaCloud.keepCopy(target!);
      if (!r.ok) throw new Error(r.error);
      kept = r.value;
    }
    await api.writeFile(target!, bytes);
    if (kept) toast(`The other device’s version is kept as ${kept.split(/[\\/]/).pop()}.`);
    const name = target!.split(/[\\/]/).pop()!;
    if (shared && !shared.gone && setting('teamFolders.uploadOnSave') !== false) {
      api.teamFolders
        .upload(target!)
        .then((r) => r.conflict && toast(`Someone else changed ${name} in ${shared.name} first. Theirs is the file now; yours is kept beside it as ${r.keptAs}.`, 'error'))
        .catch((e) => toast(`Saved here, but couldn’t send ${name} to ${shared.orgName}: ${String(e?.message || e).replace(/^Error: /, '')}`, 'error'));
    }
    // Edits made while the file was being written keep the tab marked unsaved.
    useTabs.getState().updateTab(tabId, { path: target!, name, remote: undefined, dirty: (editSeq.get(tabId) || 0) !== seq, diskChanged: false });
    if (!isSilentSave()) {
      api.addRecent(target!);
      toast(`Saved ${name}`, 'success');
    }
    return true;
  } catch (err: any) {
    console.error(err);
    if (!isSilentSave()) toast(`Could not save: ${err?.message || err}`, 'error');
    else console.warn('autosave failed', err);
    return false;
  }
}

/** Export to a separate file without changing what the tab points at. */
export async function exportFile(defaultName: string, format: SaveFormat): Promise<boolean> {
  const chosen = await api.saveDialog({
    title: `Export ${format.name}`,
    defaultPath: defaultName,
    filters: [{ name: format.name, extensions: [format.ext] }]
  });
  if (!chosen) return false;
  try {
    await api.writeFile(chosen, await format.build());
    toast(`Exported ${chosen.split(/[\\/]/).pop()}`, 'success');
    return true;
  } catch (err: any) {
    toast(`Export failed: ${err?.message || err}`, 'error');
    return false;
  }
}
