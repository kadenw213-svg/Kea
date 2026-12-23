// The navigation rail (Kea 0.100, like Windows 11's NavigationView in Outlook, Teams and Photos), open files as tabs on
// top. Since Kea 0.192 (owner 2026-12-21) the rail lists workspaces: Everything (only what is in no workspace), the
// premade ones of the packs that are on (School, Work: simple, no pipelines or sessions), then the person's own
// (Kesowyn, Media…), and + to make one. Files, Pipelines and Sessions live inside a workspace (WorkspaceBar.tsx). Then
// the packs' own places (the Calendar; Alerts at the bottom), and Feedback, Settings and the account.
import { useEffect } from 'react';
import { Settings as SettingsIcon, MessageSquareWarning, Layers, Plus, Folder, Home as HomeIcon } from 'lucide-react';
import { openSessions } from './sessions/sessionsNav';
import { useWaitingCount } from './studio/WaitingList';
import { installHomeKeys, openFiles, showHome, useHomeView } from './home/homeNav';
import { noteAction, snapshotActivity } from '../lib/activity';
import { useTabs } from '../store';
import { useAreas, useSetupDone } from '../lib/areas';
import { packList, packScreenOn, usePacks, packPlaces, setPackOn, useLive, usePackPlace, usePackPlaces, usePackWorkspaces, whenPackOn, type PackPlace } from '../core/packs/registry';
import { packIcon } from '../core/packs/icons';
import { MenuButton } from './Popover';
import { openSettings } from '../core/settings';
import { AccountButton } from '../core/account/AccountButton';
import { createSpace, pickBuiltin, pickSpace, refreshSpaces, useSpaces, useWorkspace } from '../lib/spaces';
import { useKeaCloud } from '../core/account/keaCloud';
import { prompt, toast } from '../store';

/** The core's own places, or a pack's place by its id. ('studio' is Pipelines: a workspace's tab that the pack with that screen draws.) */
export type Place = 'home' | 'files' | 'studio' | 'sessions' | (string & {});

/** Which place is showing (null: a file). */
export function usePlace(): Place | null {
  const kind = useTabs((s) => s.tabs.find((t) => t.id === s.activeId)?.kind);
  // (A pack's screen says which of its places it is showing.)
  const packPlace = usePackPlace(kind);
  // (Files is shown in the Home tab: Kea 2026-12 redesign.)
  const files = useHomeView((s) => s.view === 'files');
  if (kind === 'home') return files ? 'files' : 'home';
  if (kind === 'studio') return 'studio';
  if (kind === 'sessions') return 'sessions';
  return packPlace;
}

/** Pipelines: one tab, opened or brought forward (drawn by the pack that has the `studio` screen). */
function openStudio() {
  const tabs = useTabs.getState();
  const existing = tabs.tabs.find((t) => t.kind === 'studio');
  if (existing) tabs.setActive(existing.id);
  else tabs.addTab({ kind: 'studio', name: 'Pipelines', path: null, data: null });
}

/**
 * Go to a place (also from the shortcuts and the command palette). False: no such place (its pack is off).
 * `args`: what to show there, for the pack's place to read (an approval to open in Work).
 */
export function goPlace(p: Place, args?: any): boolean {
  noteAction(`went to ${p}`);
  if (p === 'home') return showHome(), true;
  if (p === 'files') return openFiles(), true;
  if (p === 'studio') return packScreenOn('studio') ? (openStudio(), true) : false;
  if (p === 'sessions') return openSessions(), true;
  const place = packPlaces().find((x) => x.id === p);
  if (!place) return false;
  // (A place inside a pack's workspace: that workspace becomes the one showing.)
  if (place.in === 'workspace') void pickBuiltin(place.pack).then(() => place.open(args));
  else place.open(args);
  return true;
}
/**
 * Go to a place the person asked for by name ("Open School" in Connections): when it is a pack's and that pack is
 * off, the pack is turned on first.
 */
export async function goPlaceOn(p: Place, args?: any): Promise<void> {
  if (goPlace(p, args)) return;
  const owner = packList().find((x) => x.canRun && !x.loaded && x.manifest?.places.some((pl) => pl.id === p));
  if (!owner) return;
  await setPackOn(owner.id, true).catch(() => {});
  if (await whenPackOn(owner.id)) goPlace(p, args);
}
/** The place a shortcut key (Ctrl+2…) goes to, when a loaded pack has one for it. */
export const placeForKey = (key: string): Place | null => packPlaces().find((x) => x.key === key)?.id || null;

/** A pack's place in the rail (the Calendar, Alerts), with its count when it has one. */
function RailPlace({ p, on }: { p: PackPlace; on: boolean }) {
  const n = useLive(p.badge, 0);
  const Icon = packIcon(p.icon);
  return (
    <button className={`rail-item ${on ? 'on' : ''}`} title={`${p.title || p.label}${p.key ? ` (Ctrl+${p.key})` : ''}`} aria-label={n > 0 ? `${p.label}, ${n} unread` : p.label} aria-current={on ? 'page' : undefined} onClick={() => goPlace(p.id)}>
      <Icon size={20} strokeWidth={on ? 2.1 : 1.7} />
      {n > 0 && <span className="rail-badge">{n > 99 ? '99+' : n}</span>}
      <span className="rail-label">{p.label}</span>
    </button>
  );
}

const NEW_TITLE = 'New workspace: a place of its own for a project or an area (its files, pipelines and sessions)';

export function NavRail() {
  const setupDone = useSetupDone();
  const areas = useAreas();
  const place = usePlace();
  const packWs = usePackWorkspaces();
  const packs = usePacks();
  const railPlaces = usePackPlaces('rail');
  const endPlaces = usePackPlaces('rail-end');
  // (Pipelines waiting for the person: a checkpoint, a pick, a recording. Kea P9.)
  const waiting = useWaitingCount();
  const spaces = useSpaces((s) => s.spaces);
  const ws = useWorkspace();
  // (Workspaces live in Kea cloud: read them again when a sync brings changes from another PC.)
  const tick = useKeaCloud((s) => `${s.status?.root}:${s.status?.last}`);
  useEffect(() => {
    void refreshSpaces();
  }, [tick]);
  useEffect(() => installHomeKeys(), []);
  if (!setupDone) return null;
  const custom = spaces.filter((s) => !s.builtin);
  // (Someone who only does school sees School and Calendar: Everything shows once there are files or workspaces.)
  const everything = areas.includes('documents') || custom.length > 0 || !packWs.length;
  // (The workspace is lit while one of its pages, or a file, is showing; not on the Calendar or Alerts.)
  const inWs = ![...railPlaces, ...endPlaces].some((p) => p.id === place);
  // (A premade workspace shows the name the person gave it.)
  const nameOf = (pack: string, first: string) => spaces.find((s) => s.builtin === pack)?.name || first;
  const lit = (kind: string, name?: string) => inWs && ws.kind === kind && (!name || ws.space?.name === name);
  const make = async () => {
    const name = await prompt('New workspace', 'Name (for example Kesowyn, Media or YMCA)', '');
    if (!name?.trim()) return;
    try {
      const s = await createSpace(name.trim());
      await pickSpace(s.name);
      showHome();
    } catch (e: any) {
      toast(String(e?.message || e).replace(/^Error: /, ''), 'error');
    }
  };
  // (The premade workspaces of packs that are off: choosing one turns its pack on and opens it.)
  const templates = packs.filter((p) => p.canRun && !p.on && p.manifest?.workspace);
  const addPremade = async (id: string) => {
    try {
      await setPackOn(id, true);
      if (!(await whenPackOn(id))) return;
      await pickBuiltin(id);
      showHome();
    } catch (e: any) {
      toast(String(e?.message || e).replace(/^Error: /, ''), 'error');
    }
  };
  const wsItems: { key: string; label: string; Icon: typeof Layers; title: string; on: boolean; go: () => void; badge?: number }[] = [
    ...(everything ? [{ key: 'everything', label: 'Home', Icon: HomeIcon, title: 'Home: files and pipelines that aren’t in a workspace (Ctrl+1)', on: lit('everything'), go: () => void pickSpace('').then(showHome), badge: waiting }] : []),
    ...packWs.map((w) => {
      const key = packPlaces().find((p) => p.pack === w.pack && p.in === 'workspace')?.key;
      const label = nameOf(w.pack, w.name);
      return { key: w.pack, label, Icon: packIcon(w.icon), title: `${w.title && label === w.name ? w.title : label}${key ? ` (Ctrl+${key})` : ''}`, on: lit(w.pack), go: () => void pickBuiltin(w.pack).then(showHome) };
    }),
    ...custom.map((s) => ({ key: `ws:${s.name}`, label: s.name, Icon: Folder, title: `${s.name}: its files, pipelines and sessions`, on: lit('custom', s.name), go: () => void pickSpace(s.name).then(showHome) }))
  ];
  return (
    <nav className="rail" aria-label="Kea">
      {wsItems.map(({ key, label, Icon, title, on, go, badge }) => (
        // (aria-label: the workspace's name, also when a narrow window hides the words and shows only the icon.)
        <button key={key} className={`rail-item rail-ws ${on ? 'on' : ''}`} title={title} aria-label={label} aria-current={on ? 'page' : undefined} onClick={go} data-testid={`ws-${key}`}>
          <Icon size={20} strokeWidth={on ? 2.1 : 1.7} />
          {!!badge && badge > 0 && (
            <span className="rail-badge" title={`${badge} pipeline${badge === 1 ? '' : 's'} waiting for you`}>
              {badge}
            </span>
          )}
          <span className="rail-label rail-ws-name">{label}</span>
        </button>
      ))}
      {templates.length ? (
        // (A premade workspace that is off is offered beside an empty one: Work, with schedules, the time clock and pay.)
        <MenuButton
          title="New workspace"
          button={() => (
            <button className="rail-item rail-new" title={NEW_TITLE} aria-label="New workspace" data-testid="ws-new">
              <Plus size={16} strokeWidth={1.7} />
            </button>
          )}
        >
          {(close) => (
            <div role="menu">
              <button className="menu-item" onClick={() => (close(), void make())} data-testid="ws-new-empty">
                <Folder size={16} /> Empty workspace…
              </button>
              {templates.map((t) => {
                const Icon = packIcon(t.manifest!.workspace!.icon);
                return (
                  <button key={t.id} className="menu-item" title={t.about} onClick={() => (close(), void addPremade(t.id))} data-testid={`ws-new-${t.id}`}>
                    <Icon size={16} /> {t.manifest!.workspace!.title || t.name}
                  </button>
                );
              })}
            </div>
          )}
        </MenuButton>
      ) : (
        <button className="rail-item rail-new" title={NEW_TITLE} aria-label="New workspace" onClick={make} data-testid="ws-new">
          <Plus size={16} strokeWidth={1.7} />
        </button>
      )}
      <span className="rail-sep" />
      {railPlaces.map((p) => (
        <RailPlace key={p.id} p={p} on={place === p.id} />
      ))}
      <span className="rail-fill" />
      {endPlaces.map((p) => (
        <RailPlace key={p.id} p={p} on={place === p.id} />
      ))}
      <button
        className="rail-item rail-feedback"
        aria-label="Feedback"
        title="Report a bug or suggest something: it goes straight to Kea’s developer"
        onClick={() => {
          snapshotActivity();
          openSettings('feedback');
        }}
      >
        <MessageSquareWarning size={20} strokeWidth={1.7} />
        <span className="rail-label">Feedback</span>
      </button>
      <button className="rail-item" aria-label="Settings" title="Settings (Ctrl+,)" onClick={() => openSettings()}>
        <SettingsIcon size={20} strokeWidth={1.7} />
        <span className="rail-label">Settings</span>
      </button>
      <AccountButton rail />
    </nav>
  );
}
