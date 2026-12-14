// The navigation rail (Kea 0.100, like Windows 11's NavigationView in Outlook, Teams and Photos): Kea's places down
// the left, open files as tabs on top. Home, Calendar (the one calendar: classes, shifts, personal events), School,
// Work and the owner's audit, then Notifications, Settings and the account at the bottom. Places are the Home,
// School (scholar) and Work tabs underneath; the tab strip no longer shows them.
import { useEffect, useState } from 'react';
import { Home, CalendarDays, GraduationCap, Briefcase, Radar, Bell, Folders, Settings as SettingsIcon, MessageSquareWarning, Workflow, TerminalSquare } from 'lucide-react';
import { openStudio } from './studio/studioNav';
import { openSessions } from './sessions/sessionsNav';
import { useWaitingCount } from './studio/useWaitingCount';
import { focusHomeBox, installHomeKeys, openFiles, showHome, useHomeView } from './home/homeNav';
import { noteAction, snapshotActivity } from '../lib/activity';
import { useTabs } from '../store';
import { useAreas, useSetupDone } from '../lib/areas';
import { openAudit, openWork, useAuditOn, useKeaModes, workAvailable } from '../lib/modes';
import { openScholar, useScholar } from './scholar/scholarStore';
import { openSettings, useSettings } from '../lib/settings';
import { api } from '../lib/api';
import { AccountButton } from './account/AccountButton';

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
  // Home puts the cursor in its search box (the keyboard's way in: type to find a file, a command, or ask).
  if (p === 'home') return showHome(), focusHomeBox();
  if (p === 'files') return openFiles();
  if (p === 'calendar') return openScholar({ name: 'calendar' });
  if (p === 'notifications') return openScholar({ name: 'inbox' });
  if (p === 'school') return openScholar({ name: 'school' });
  if (p === 'work') return openWork();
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
  // (Claude Code and Codex sessions: only while turned on in Settings → AI & tools → Advanced.)
  const sessionsOn = useSettings((s) => s.values['sessions.enabled'] === true);
  useEffect(() => installHomeKeys(), []);
  if (!setupDone) return null;
  const school = areas.includes('school');
  const work = modes.work && workAvailable;
  const items: { p: Place; label: string; Icon: typeof Home; title: string; show: boolean }[] = [
    { p: 'home', label: 'Home', Icon: Home, title: 'Home (Ctrl+1)', show: true },
    { p: 'calendar', label: 'Calendar', Icon: CalendarDays, title: `Calendar: ${[school && 'classes', work && 'shifts', 'your own events'].filter(Boolean).join(', ').replace(/, ([^,]*)$/, ' and $1')} (Ctrl+2)`, show: true },
    { p: 'school', label: 'School', Icon: GraduationCap, title: 'School: your classes, study and messages (Ctrl+3)', show: school },
    { p: 'work', label: 'Work', Icon: Briefcase, title: 'Work: your organizations, schedule and availability (Ctrl+4)', show: work },
    { p: 'studio', label: 'Pipelines', Icon: Workflow, title: 'Pipelines: automate anything (emails, reports, files, posts), see what’s running and what’s waiting for you (Ctrl+6)', show: true },
    { p: 'sessions', label: 'Sessions', Icon: TerminalSquare, title: 'Sessions: your Claude Code and Codex sessions, background agents and their permission requests', show: sessionsOn },
    { p: 'files', label: 'Files', Icon: Folders, title: 'Files: all your folders, drives and Kea cloud (Ctrl+5)', show: areas.includes('documents') },
    { p: 'audit', label: 'Audit', Icon: Radar, title: 'Product audit (owner tool)', show: auditOn }
  ];
  return (
    <nav className="rail" aria-label="Kea">
      {items
        .filter((i) => i.show)
        .map(({ p, label, Icon, title }) => (
          // (aria-label: the place's name, also when a narrow window hides the words and shows only the icon; the title
          // is the tooltip with more about it.)
          <button key={p} className={`rail-item ${place === p ? 'on' : ''}`} title={title} aria-label={label} aria-current={place === p ? 'page' : undefined} onClick={() => goPlace(p)}>
            <Icon size={20} strokeWidth={place === p ? 2.1 : 1.7} />
            {p === 'studio' && waiting > 0 && (
              <span className="rail-badge" title={`${waiting} pipeline${waiting === 1 ? '' : 's'} waiting for you`}>
                {waiting}
              </span>
            )}
            <span className="rail-label">{label}</span>
          </button>
        ))}
      <span className="rail-fill" />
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
