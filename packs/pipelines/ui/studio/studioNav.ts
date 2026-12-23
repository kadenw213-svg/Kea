// Studio (Kea P9): the pipelines place on the rail. One tab, like Work: opened (or brought forward) here.
import { useTabs } from '../../../../src/core/packs/api/store';

export function openStudio() {
  const tabs = useTabs.getState();
  const existing = tabs.tabs.find((t) => t.kind === 'studio');
  if (existing) tabs.setActive(existing.id);
  else tabs.addTab({ kind: 'studio', name: 'Pipelines', path: null, data: null });
}
