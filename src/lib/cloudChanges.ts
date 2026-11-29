// Files another device changed, open here (Kea 0.116). When Kea cloud sync brings down a newer copy of a file that's
// open in a tab:
// - a tab with no unsaved changes reloads it, so it shows the other device's edits;
// - a tab with unsaved changes is marked (`diskChanged`): its next save keeps the other device's version beside it,
//   "<name> (from another device)", before writing, so nobody's edits are lost (save.ts).
import { api } from './api';
import { useTabs, toast } from '../store';
import { loadProject, syncCloudProjects, useProjects } from './projects';

const key = (p: string) => p.replace(/\//g, '\\').toLowerCase();

/** What to do with one open tab when its file changed on disk (pure; tested). */
export function onDiskChange(tab: { path: string | null; dirty: boolean; remote?: unknown }, changed: Set<string>): 'reload' | 'mark' | null {
  if (!tab.path || tab.remote || !changed.has(key(tab.path))) return null;
  return tab.dirty ? 'mark' : 'reload';
}

export function watchCloudChanges(): () => void {
  const sub = api.keaCloud?.onChanged;
  if (!sub) return () => {};
  // (Context folders made on other devices: listed on Home now, and again when sync brings one down.)
  syncCloudProjects().catch(() => {});
  return sub(async ({ files }) => {
    const changed = new Set((files || []).map(key));
    // A context folder's settings changed on another device (its Google links, files left out, name): read again.
    const projectFiles = (files || []).filter((f) => /[\\/]\.kea-project\.json$/i.test(f));
    if (projectFiles.length) {
      syncCloudProjects().catch(() => {});
      const by = useProjects.getState().byDir;
      for (const f of projectFiles) {
        const dir = f.replace(/[\\/][^\\/]*$/, '');
        for (const d of Object.keys(by)) if (d.toLowerCase() === dir.toLowerCase()) loadProject(d).catch(() => {});
      }
    }
    for (const tab of useTabs.getState().tabs) {
      const what = onDiskChange(tab, changed);
      if (!what) continue;
      const name = tab.name;
      if (what === 'mark') {
        useTabs.getState().updateTab(tab.id, { diskChanged: true });
        toast(`${name} was changed on another device. You have unsaved changes here, so when you save, the other device’s version is kept beside it.`);
        continue;
      }
      try {
        const f = await api.readFile(tab.path!);
        const now = useTabs.getState().tabs.find((t) => t.id === tab.id);
        // (Edited in the moment it took to read: keep both on save instead.)
        if (!now || now.dirty) {
          if (now) useTabs.getState().updateTab(tab.id, { diskChanged: true });
          continue;
        }
        useTabs.getState().updateTab(tab.id, { data: f.data, dirty: false, diskChanged: false, version: now.version + 1 });
        toast(`${name} was updated from another device.`);
      } catch {}
    }
  });
}
