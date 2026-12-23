// The key a tab's file is remembered by, wherever something is kept per file (its chat, its notes, what it is for):
// its path (or Drive id); an unsaved file only for as long as it's open. When a file's key changes (a new file saved
// for the first time, Save as), whoever keeps something for it is told, so it follows the file.
import { useTabs } from '../store';
import { remoteKey } from './cloudProviders';

const keyOfTab = (t: { id: string; path: string | null; remote?: { id: string; provider?: string } }) => t.path || (t.remote ? remoteKey(t.remote) : `tab:${t.id}`);

export const fileKey = (tabId: string) => {
  const t = useTabs.getState().tabs.find((x) => x.id === tabId);
  return t ? keyOfTab(t) : `tab:${tabId}`;
};

const followers: ((from: string, to: string) => void)[] = [];
/** Called when a file's key changes, so what's kept for it follows it. */
export const onFileKeyChange = (fn: (from: string, to: string) => void) => void followers.push(fn);

useTabs.subscribe((s, prev) => {
  if (s.tabs === prev.tabs) return;
  for (const t of s.tabs) {
    const before = prev.tabs.find((x) => x.id === t.id);
    if (!before) continue;
    const from = keyOfTab(before);
    const to = keyOfTab(t);
    if (from !== to) for (const f of followers) f(from, to);
  }
});
