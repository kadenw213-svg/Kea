import { api, FileEntry } from './api';
import { spaceDirNow } from './spaceNow';
import { kindFor, extOf, UNSUPPORTED_HINT, OPEN_FILTERS, STREAMED_EXTS } from './fileTypes';
import { useTabs, toast, ask } from '../store';
import type { EditorKind } from './fileTypes';
import { isGoogleShortcut, openGoogleShortcut } from './google';
import { untitledName } from './fileNames';
export { untitledName };

/** `background`: load it for the AI or a pipeline without showing it (store.ts Tab.background). */
export async function openEntry(entry: FileEntry, opts: { background?: boolean } = {}) {
  const { tabs, setActive, addTab } = useTabs.getState();
  const existing = tabs.find((t) => t.path && t.path.toLowerCase() === entry.path.toLowerCase());
  if (existing) {
    if (!opts.background) setActive(existing.id);
    return;
  }
  const kind = kindFor(entry.name, entry.data);
  // (A pipeline is its folder: the tab is named after it, not after the description file inside.)
  if (kind === 'flow' && entry.path && /[\\/]pipeline\.keapipe$/i.test(entry.path)) entry = { ...entry, name: entry.path.split(/[\\/]/).slice(-2)[0] || entry.name };
  if (kind === 'unsupported' && opts.background) throw new Error(`.${extOf(entry.name) || 'unknown'} files can’t be opened in Kea.`);
  if (opts.background) {
    addTab({ kind: kind as EditorKind, name: entry.name, path: entry.path, data: entry.data, background: true });
    return;
  }
  if (kind === 'unsupported') {
    const ext = extOf(entry.name);
    const hint = UNSUPPORTED_HINT[ext];
    const choice = await ask(
      `Can't open ${entry.name}`,
      hint || `.${ext || 'unknown'} files aren't supported. You can still try opening it as plain text.`,
      hint
        ? [{ id: 'ok', label: 'OK', primary: true }]
        : [
            { id: 'cancel', label: 'Cancel' },
            { id: 'text', label: 'Open as text', primary: true }
          ]
    );
    if (choice !== 'text') return;
    addTab({ kind: 'code', name: entry.name, path: entry.path, data: entry.data });
  } else {
    addTab({ kind, name: entry.name, path: entry.path, data: entry.data });
  }
  if (entry.path) api.addRecent(entry.path);
}

export async function openPaths(paths: string[], opts: { background?: boolean } = {}) {
  for (const p of paths) {
    if (isGoogleShortcut(p)) {
      await openGoogleShortcut(p);
      continue;
    }
    try {
      const name = p.split(/[\\/]/).pop() || p;
      // Video and audio are streamed by the video editor from where they are, so only the path is needed.
      if (STREAMED_EXTS.includes(extOf(name))) await openEntry({ path: p, name, data: new Uint8Array() } as FileEntry, opts);
      else await openEntry(await api.readFile(p), opts);
    } catch (err: any) {
      if (opts.background) throw err;
      toast(`Couldn't open ${p.split(/[\\/]/).pop()}: ${err?.message || 'file not found'}`, 'error');
      api.removeRecent(p);
    }
  }
}

export async function openWithDialog() {
  const files = await api.openDialog({ title: 'Open file', multi: true, filters: OPEN_FILTERS });
  for (const f of files) await openEntry(f);
}

/** A new, untitled file. `folder`: made in a project, so it's saved there (and Claude has the project's files). */
export function newFile(kind: EditorKind, folder?: string) {
  // (With a space picked, a new file is saved into it, so it's in the space and the AI has the space's files: Kea 0.184.)
  if (!folder) folder = spaceDirNow() || undefined;
  const name = untitledName(kind, useTabs.getState().tabs.filter((t) => !t.path).map((t) => t.name));
  useTabs.getState().addTab({ kind, name, path: null, data: null, ...(folder ? { folder } : {}) });
}
