// The workspace bar (Kea 0.192, owner 2026-12-21): the top line of a workspace's pages, with its name and its parts as
// quiet tabs. School and Work stay simple (no pipelines or sessions there); Everything and the person's own workspaces
// have Home, Files, Pipelines (and Sessions while that's turned on). A workspace of the person's own is renamed or
// deleted from its ⋯ here. The rail picks the workspace (NavRail.tsx).
import { MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import { MenuButton } from './Popover';
import { usePlace, goPlace, type Place } from './NavRail';
import { deleteSpace, renameSpace, useWorkspace } from '../lib/spaces';
import { useSessionsOn } from '../lib/sessions';
import { ask, prompt, toast } from '../store';
import { showHome } from './home/homeNav';

const errText = (e: any) => String(e?.message || e).replace(/^Error: /, '');

/** The tabs a workspace has. */
export function workspaceTabs(kind: string, sessions: boolean): { p: Place; label: string }[] {
  if (kind === 'school') return [{ p: 'home', label: 'Home' }, { p: 'school', label: 'Classes' }, { p: 'files', label: 'Files' }];
  if (kind === 'work') return [{ p: 'home', label: 'Home' }, { p: 'work', label: 'Schedule' }, { p: 'files', label: 'Files' }];
  return [{ p: 'home', label: 'Home' }, { p: 'files', label: 'Files' }, { p: 'studio', label: 'Pipelines' }, ...(sessions ? [{ p: 'sessions' as Place, label: 'Sessions' }] : [])];
}

export function WorkspaceBar() {
  const ws = useWorkspace();
  const place = usePlace();
  const sessions = useSessionsOn();
  const tabs = workspaceTabs(ws.kind, sessions);
  const name = ws.space ? ws.space.name : 'Everything';
  const own = ws.kind === 'custom' ? ws.space : null;
  const rename = async () => {
    if (!own) return;
    const to = await prompt('Rename workspace', 'New name', own.name);
    if (!to?.trim() || to.trim() === own.name) return;
    try {
      await renameSpace(own.name, to.trim());
    } catch (e) {
      toast(errText(e), 'error');
    }
  };
  const remove = async () => {
    if (!own) return;
    const ok = await ask(`Delete the workspace “${own.name}”?`, 'Only an empty workspace can be deleted, so nothing in it is lost.', [
      { id: 'cancel', label: 'Cancel' },
      { id: 'del', label: 'Delete', danger: true, primary: true }
    ]);
    if (ok !== 'del') return;
    try {
      await deleteSpace(own.name);
      showHome();
    } catch (e) {
      toast(errText(e), 'error');
    }
  };
  return (
    <div className="ws-bar" data-testid="ws-bar">
      <span className="ws-name">{name}</span>
      <div className="ws-tabs" role="tablist" aria-label={`${name} pages`}>
        {tabs.map((t) => (
          <button key={t.p} role="tab" aria-selected={place === t.p} className={`ws-tab ${place === t.p ? 'on' : ''}`} onClick={() => goPlace(t.p)}>
            {t.label}
          </button>
        ))}
      </div>
      <span className="ws-fill" />
      {own && (
        <MenuButton
          align="right"
          title={`${own.name} options`}
          button={() => (
            <button className="icon-btn sm" aria-label={`${own.name} options`} title="Rename or delete this workspace">
              <MoreHorizontal size={15} />
            </button>
          )}
        >
          {(close) => (
            <div role="menu">
              <button className="menu-item" onClick={() => (close(), rename())}>
                <Pencil size={16} /> Rename {own.name}…
              </button>
              <button className="menu-item danger" onClick={() => (close(), remove())}>
                <Trash2 size={16} /> Delete {own.name}…
              </button>
            </div>
          )}
        </MenuButton>
      )}
    </div>
  );
}
