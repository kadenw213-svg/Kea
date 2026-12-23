// A workspace page's frame (Kea 0.192): the workspace bar on top of Home, Files, Pipelines, Sessions, Work and a pack's
// workspace pages (the pack's screen says when: for School not the Calendar or Alerts and not while studying; never on a
// file's tab).
import type { ReactNode } from 'react';
import { WorkspaceBar } from './WorkspaceBar';
import { usePackFramed } from '../core/packs/registry';

export function WsFrame({ kind, setupDone, children }: { kind: string; setupDone: boolean; children: ReactNode }) {
  const packPage = usePackFramed(kind);
  const show = setupDone && (kind === 'home' || kind === 'studio' || kind === 'sessions' || kind === 'work' || packPage);
  if (!show) return <>{children}</>;
  return (
    <div className="ws-frame">
      <WorkspaceBar />
      <div className="ws-body">{children}</div>
    </div>
  );
}
