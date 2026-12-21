// A workspace page's frame (Kea 0.192): the workspace bar on top of Home, Files, Pipelines, Sessions, Work and School's
// own pages (not the Calendar or Alerts, not while studying, never on a file's tab).
import type { ReactNode } from 'react';
import { WorkspaceBar } from './WorkspaceBar';
import { useScholar } from './scholar/scholarStore';

export function WsFrame({ kind, setupDone, children }: { kind: string; setupDone: boolean; children: ReactNode }) {
  const schoolPage = useScholar((s) => !s.study && !['calendar', 'inbox'].includes(s.view.name));
  const show = setupDone && (kind === 'home' || kind === 'studio' || kind === 'sessions' || kind === 'work' || (kind === 'scholar' && schoolPage));
  if (!show) return <>{children}</>;
  return (
    <div className="ws-frame">
      <WorkspaceBar />
      <div className="ws-body">{children}</div>
    </div>
  );
}
