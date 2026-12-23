// The workspace bar (Kea 0.192, owner 2026-12-21): the top line of a workspace's pages, with its name and its parts as
// quiet tabs. A pack's premade workspace (School, Work) has the tabs its manifest lists and stays simple (no pipelines
// or sessions there); Everything and the person's own workspaces have Home, Files, Pipelines (and Sessions while that's
// turned on). From its ⋯ a workspace is renamed; the person's own can be deleted, a pack's is turned off instead. The
// rail picks the workspace (NavRail.tsx).
import { EyeOff, MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import { MenuButton } from './Popover';
import { usePlace, goPlace, type Place } from './NavRail';
import { deleteSpace, pickSpace, renameSpace, useWorkspace } from '../lib/spaces';
import { useSettings } from '../core/settings';
import { setPackOn, usePackPlaces, usePackWorkspaces, type PackPlace, type PackWorkspace } from '../core/packs/registry';
import { useSessionsOn } from '../lib/sessions';
import { ask, prompt, toast } from '../store';
import { showHome } from './home/homeNav';

const errText = (e: any) => String(e?.message || e).replace(/^Error: /, '');

const CORE_TABS: Record<string, string> = { home: 'Home', files: 'Files', studio: 'Pipelines', sessions: 'Sessions' };
/** The tabs a workspace has. `pack`: the pack whose premade workspace it is, with that pack's places. */
export function workspaceTabs(kind: string, sessions: boolean, pack?: PackWorkspace | null, places: PackPlace[] = []): { p: Place; label: string }[] {
  if (pack)
    return pack.tabs.flatMap((id) => {
      const label = CORE_TABS[id] || places.find((x) => x.pack === pack.pack && x.id === id)?.label;
      return label && (id !== 'sessions' || sessions) ? [{ p: id, label }] : [];
    });
  // (Work: until its pack, stage4-b.)
  if (kind === 'work') return [{ p: 'home', label: 'Home' }, { p: 'work', label: 'Schedule' }, { p: 'files', label: 'Files' }];
  return [{ p: 'home', label: 'Home' }, { p: 'files', label: 'Files' }, { p: 'studio', label: 'Pipelines' }, ...(sessions ? [{ p: 'sessions' as Place, label: 'Sessions' }] : [])];
}

export function WorkspaceBar() {
  const ws = useWorkspace();
  const place = usePlace();
  const sessions = useSessionsOn();
  const pack = usePackWorkspaces().find((w) => w.pack === ws.kind) || null;
  const places = usePackPlaces('workspace');
  const tabs = workspaceTabs(ws.kind, sessions, pack, places);
  const name = ws.space ? ws.space.name : 'Home';
  const own = ws.kind === 'custom' ? ws.space : null;
  // (A pack's workspace, and Work until its pack (stage4-b): ⋯ → Turn off hides it from the left; nothing is deleted.
  // Owner 2026-12-22.)
  const builtin = pack || ws.kind === 'work' ? ws.kind : null;
  const turnOff = async () => {
    if (!builtin) return;
    if (pack) await setPackOn(pack.pack, false).catch((e) => toast(errText(e), 'error'));
    else useSettings.getState().set({ 'modes.work': false });
    await pickSpace('').catch(() => {});
    showHome();
    toast(`${name} is off. Nothing in it was deleted: turn it back on in Settings → Home.`, 'info');
  };
  const rename = async () => {
    const space = own || (pack ? ws.space : null);
    if (!space) return;
    const to = await prompt('Rename workspace', 'New name', space.name);
    if (!to?.trim() || to.trim() === space.name) return;
    try {
      await renameSpace(space.name, to.trim());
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
      {builtin && (
        <MenuButton
          align="right"
          title={`${name} options`}
          button={() => (
            <button className="icon-btn sm" aria-label={`${name} options`} title={pack ? `Rename or turn off ${name}` : `Turn off ${name}`}>
              <MoreHorizontal size={15} />
            </button>
          )}
        >
          {(close) => (
            <div role="menu">
              {pack && (
                <button className="menu-item" onClick={() => (close(), rename())} data-testid="ws-rename">
                  <Pencil size={16} /> Rename {name}…
                </button>
              )}
              <button className="menu-item" onClick={() => (close(), void turnOff())} data-testid="ws-turn-off">
                <EyeOff size={16} /> Turn off {name}
              </button>
            </div>
          )}
        </MenuButton>
      )}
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
