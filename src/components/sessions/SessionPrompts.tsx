// Permission prompts from Claude Code sessions running in Kea, anywhere in Kea: a small stack of cards in the corner
// (Allow, Allow always, Deny, Open), so a background agent never waits unseen. Hidden while the session asking is the
// one on screen, and whenever the feature is off. Windows notifications come from the main process when Kea isn't in
// front (electron/sessions/index.cjs).
import { useEffect } from 'react';
import { useTabs } from '../../store';
import { useSessions, useSessionsOn, wireSessions, loadRuns, pendingPrompts } from '../../lib/sessions';
import { PromptCard } from './PromptCard';
import { openSessions } from './sessionsNav';
import './sessions.css';

export function SessionPrompts() {
  const on = useSessionsOn();
  const runs = useSessions((s) => s.runs);
  const selected = useSessions((s) => s.selected);
  const view = useSessions((s) => s.view);
  const onSessions = useTabs((s) => s.tabs.find((t) => t.id === s.activeId)?.kind === 'sessions');
  useEffect(() => {
    if (!on) return;
    wireSessions((runId) => openSessions({ run: runId }));
    loadRuns();
  }, [on]);
  if (!on) return null;
  const list = pendingPrompts(runs).filter(({ run }) => !(onSessions && (selected?.run === run.id || (view === 'background' && run.kind !== 'chat'))));
  if (!list.length) return null;
  return (
    <div className="ss-float" aria-live="polite" data-testid="session-prompts">
      {list.slice(0, 3).map(({ run, prompt }) => (
        <PromptCard key={`${run.id}:${prompt.requestId}`} run={run} prompt={prompt} compact onOpen={() => openSessions({ run: run.id })} />
      ))}
      {list.length > 3 && <div className="ss-float-more">{list.length - 3} more waiting in Sessions</div>}
    </div>
  );
}
