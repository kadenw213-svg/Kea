// Work's place: one tab, opened or brought forward.
import { useTabs } from '../../../src/core/packs/api/store';

export function openWork() {
  const tabs = useTabs.getState();
  const existing = tabs.tabs.find((t) => t.kind === 'work');
  if (existing) tabs.setActive(existing.id);
  else tabs.addTab({ kind: 'work', name: 'Work', path: null, data: null });
}
