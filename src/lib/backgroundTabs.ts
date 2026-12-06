// Files the AI or a pipeline works on without showing them (Kea 0.137, store.ts Tab.background). Reading, referencing
// or writing a file never opens a tab the person sees: the file loads in the background (its editor's tools work),
// and when the chat's request or the run is done it's closed again, or shown if it still has unsaved changes so
// nothing is lost. A file the person asked to see is shown at once (reveal) and left alone.
import { api } from './api';
import { useTabs } from '../store';

const owned = new Map<string, Map<string, boolean>>(); // owner → tab id → whether the owner made the file

/** Remember that `owner` (a chat's tab id, or "run:<id>") loaded this background tab. */
export function track(owner: string, tabId: string, made = false) {
  const s = owned.get(owner) || new Map<string, boolean>();
  s.set(tabId, made || !!s.get(tabId));
  owned.set(owner, s);
}

/**
 * The owner is done: each background tab it loaded closes when it's saved, or shows (without taking the screen) when
 * it has unsaved changes. A saved file it made goes into Recent, so Home's Continue finds it.
 */
export function settle(owner: string) {
  const ids = owned.get(owner);
  owned.delete(owner);
  if (!ids) return;
  const st = useTabs.getState();
  for (const [id, made] of ids) {
    const t = st.tabs.find((x) => x.id === id);
    if (!t || !t.background) continue; // (closed already, or the person opened it)
    if (t.dirty || !t.path) st.reveal(id, false);
    else {
      if (made) api.addRecent?.(t.path).catch(() => {});
      st.closeTab(id);
    }
  }
}

/** A background tab, shown: the person asked to see it. */
export function show(tabId: string) {
  useTabs.getState().reveal(tabId);
}
