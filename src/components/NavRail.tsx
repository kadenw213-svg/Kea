// The navigation rail (Kea 0.100, like Windows 11's NavigationView in Outlook, Teams and Photos), open files as tabs on
// top. Since Kea 0.192 (owner 2026-12-21) the rail lists workspaces: Everything (only what is in no workspace), School
// and Work (built in, simple: no pipelines or sessions), then the person's own (Kesowyn, Media…), and + to make one.
// Files, Pipelines and Sessions live inside a workspace (WorkspaceBar.tsx). Then the one Calendar, and Alerts,
// Feedback, Settings and the account at the bottom.
import { useEffect, useState } from 'react';
import { CalendarDays, GraduationCap, Briefcase, Radar, Bell, Settings as SettingsIcon, MessageSquareWarning, Layers, Plus, Folder, Home as HomeIcon } from 'lucide-react';
import { openStudio } from './studio/studioNav';
import { openSessions } from './sessions/sessionsNav';
import { useWaitingCount } from './studio/useWaitingCount';
import { installHomeKeys, openFiles, showHome, useHomeView } from './home/homeNav';
import { noteAction, snapshotActivity } from '../lib/activity';
import { useTabs } from '../store';
import { useAreas, useSetupDone } from '../lib/areas';
import { openAudit, openWork, useAuditOn, useKeaModes, workAvailable } from '../lib/modes';
import { openScholar, useScholar } from './scholar/scholarStore';
import { openSettings } from '../lib/settings';
import { api } from '../lib/api';
import { AccountButton } from './account/AccountButton';
import { createSpace, pickBuiltin, pickSpace, refreshSpaces, useSpaces, useWorkspace } from '../lib/spaces';
import { useKeaCloud } from '../lib/keaCloud';
import { prompt, toast } from '../store';

export type Place = 'home' | 'files' | 'calendar' | 'school' | 'work' | 'studio' | 'sessions' | 'audit' | 'notifications';

/** Which place is showing (null: a file). */
export function usePlace(): Place | null {
  const kind = useTabs((s) => s.tabs.find((t) => t.id === s.activeId)?.kind);
  const view = useScholar((s) => s.view.name);
  // (Studying is School, whichever view it was opened from.)
  const studying = useScholar((s) => !!s.study);
  // (Files is shown in the Home tab: Kea 2026-12 redesign.)
  const files = useHomeView((s) => s.view === 'files');
  if (kind === 'home') return files ? 'files' : 'home';
  if (kind === 'work') return 'work';
  if (kind === 'audit') return 'audit';
  if (kind === 'studio') return 'studio';
  if (kind === 'sessions') return 'sessions';
  if (kind === 'scholar') return studying ? 'school' : view === 'calendar' ? 'calendar' : view === 'inbox' ? 'notifications' : 'school';
  return null;
}

/** Go to a place (also from the shortcuts and the command palette). */
export function goPlace(p: Place) {
  noteAction(`went to ${p}`);
  if (p === 'home') return showHome();
  if (p === 'files') return openFiles();
  if (p === 'calendar') return openScholar({ name: 'calendar' });
  if (p === 'notifications') return openScholar({ name: 'inbox' });
  if (p === 'school') return void pickBuiltin('school').then(() => openScholar({ name: 'school' }));
  if (p === 'work') return void pickBuiltin('work').then(() => openWork());
  if (p === 'audit') return openAudit();
  if (p === 'studio') return openStudio();
  if (p === 'sessions') return openSessions();
}

/** Unread notifications, kept current (for the bell's badge). */
function useUnread() {
  const tick = useScholar((s) => s.inboxTick + s.version * 1000);
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    const read = () =>
      api.scholar
        .inbox()
        .then((list) => live && setN(list.filter((x) => !x.read).length))
        .catch(() => {});
    read();
    const off = api.scholar.onNews(read);
    return () => {
      live = false;
      off();
    };
  }, [tick]);
  return n;
}

export function NavRail() {
  const setupDone = useSetupDone();
  const areas = useAreas();
  const modes = useKeaModes();
  const auditOn = useAuditOn();
  const place = usePlace();
  const unread = useUnread();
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
  const school = areas.includes('school');
  const work = modes.work && workAvailable;
  const custom = spaces.filter((s) => !s.builtin);
  // (Someone who only does school sees School and Calendar: Everything shows once there are files or workspaces.)
  const everything = areas.includes('documents') || custom.length > 0 || !school;
  // (The workspace is lit while one of its pages, or a file, is showing; not on the Calendar or Alerts.)
  const inWs = place !== 'calendar' && place !== 'notifications' && place !== 'audit';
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
  const wsItems: { key: string; label: string; Icon: typeof Layers; title: string; on: boolean; go: () => void; badge?: number }[] = [
    ...(everything ? [{ key: 'everything', label: 'Home', Icon: HomeIcon, title: 'Home: files and pipelines that aren’t in a workspace (Ctrl+1)', on: lit('everything'), go: () => void pickSpace('').then(showHome), badge: waiting }] : []),
    ...(school ? [{ key: 'school', label: 'School', Icon: GraduationCap, title: 'School: your classes, study and school files (Ctrl+3)', on: lit('school'), go: () => void pickBuiltin('school').then(showHome) }] : []),
    ...(work ? [{ key: 'work', label: 'Work', Icon: Briefcase, title: 'Work: your schedule, availability and work files (Ctrl+4)', on: lit('work'), go: () => void pickBuiltin('work').then(showHome) }] : []),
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
      <button className="rail-item rail-new" title="New workspace: a place of its own for a project or an area (its files, pipelines and sessions)" aria-label="New workspace" onClick={make} data-testid="ws-new">
        <Plus size={16} strokeWidth={1.7} />
      </button>
      <span className="rail-sep" />
      <button className={`rail-item ${place === 'calendar' ? 'on' : ''}`} title={`Calendar: ${[school && 'classes', work && 'shifts', 'your own events'].filter(Boolean).join(', ').replace(/, ([^,]*)$/, ' and $1')} (Ctrl+2)`} aria-label="Calendar" aria-current={place === 'calendar' ? 'page' : undefined} onClick={() => goPlace('calendar')}>
        <CalendarDays size={20} strokeWidth={place === 'calendar' ? 2.1 : 1.7} />
        <span className="rail-label">Calendar</span>
      </button>
      <span className="rail-fill" />
      {auditOn && (
        <button className={`rail-item ${place === 'audit' ? 'on' : ''}`} title="Product audit (owner tool)" aria-label="Audit" onClick={() => goPlace('audit')}>
          <Radar size={20} strokeWidth={1.7} />
          <span className="rail-label">Audit</span>
        </button>
      )}
      <button className={`rail-item ${place === 'notifications' ? 'on' : ''}`} aria-label={unread > 0 ? `Alerts, ${unread} unread` : 'Alerts'} title={school ? 'Alerts: news from your classes, Kea and your account' : 'Alerts: news from Kea and your account'} aria-current={place === 'notifications' ? 'page' : undefined} onClick={() => goPlace('notifications')}>
        <Bell size={20} strokeWidth={place === 'notifications' ? 2.1 : 1.7} />
        {unread > 0 && <span className="rail-badge">{unread > 99 ? '99+' : unread}</span>}
        <span className="rail-label">Alerts</span>
      </button>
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
