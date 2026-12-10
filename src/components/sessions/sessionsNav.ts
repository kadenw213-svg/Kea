// Claude Code and Codex sessions: the Sessions place on the rail (only while the feature is on). One tab, like Pipelines.
import { useTabs } from '../../store';
import { useSessions } from '../../lib/sessions';

export function openSessions(select?: { key?: string; run?: string }) {
  const tabs = useTabs.getState();
  const existing = tabs.tabs.find((t) => t.kind === 'sessions');
  if (existing) tabs.setActive(existing.id);
  else tabs.addTab({ kind: 'sessions', name: 'Sessions', path: null, data: null });
  if (select) useSessions.setState({ selected: select, view: select.run && useSessions.getState().runs[select.run]?.kind !== 'chat' ? 'background' : 'sessions' });
}

/** Close the Sessions tab (the feature was turned off: nothing of it shows). */
export function closeSessions() {
  const tabs = useTabs.getState();
  for (const t of tabs.tabs.filter((x) => x.kind === 'sessions')) tabs.closeTab(t.id);
}
