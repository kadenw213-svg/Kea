// The School pack's window entry (docs/contracts/stage4.md, section 4): what School adds to Kea's window while the
// pack is on. Its screen and every heavy part load only when opened.
import { lazy } from 'react';
import { create } from 'zustand';
import { definePack, fromStore } from '../../../src/core/packs/api/pack';
import { api } from '../../../src/core/packs/api/app';
import { openScholar, useScholar } from './scholarStore';
import { startOpenLinks } from './openLink';
import { scholar as settingsSection } from './settings';
import academic from '../prompts/academic.md?raw';
import classes from '../prompts/classes.md?raw';

// Unread alerts, kept current for the bell's count.
const useUnread = create<{ n: number }>(() => ({ n: 0 }));
function watchUnread(): () => void {
  let live = true;
  const read = () =>
    api.scholar
      .inbox()
      .then((list) => live && useUnread.setState({ n: list.filter((x) => !x.read).length }))
      .catch(() => {});
  read();
  const offNews = api.scholar.onNews(read);
  // (Read or deleted here, or the classes changed: count again.)
  let seen = '';
  const offStore = useScholar.subscribe((s) => {
    const now = `${s.inboxTick}:${s.version}`;
    if (now !== seen) (seen = now), read();
  });
  return () => {
    live = false;
    offNews();
    offStore();
  };
}

// Whether the person has classes (decides the class tools and School's prompts): looked up at most every 3 minutes,
// and not again once they do.
let hasClasses = false;
let checkedAt = 0;
async function checkClasses(): Promise<boolean> {
  if (hasClasses || Date.now() - checkedAt < 3 * 60_000) return hasClasses;
  checkedAt = Date.now();
  try {
    hasClasses = !!(await api.scholar.status())?.hasData;
  } catch {}
  return hasClasses;
}

export default definePack({
  id: 'school',
  screens: { scholar: lazy(() => import('./ScholarScreen').then((m) => ({ default: m.ScholarScreen }))) },
  places: {
    school: { open: () => openScholar({ name: 'school' }) }
  },
  // (Unread class news counts on the core's Alerts.)
  badges: { alerts: fromStore(useUnread, (s) => s.n) },
  place: fromStore(useScholar, () => 'school'),
  // (The workspace bar shows over School's own pages, not while studying.)
  framed: fromStore(useScholar, (s) => !s.study),
  homeCards: { 'continue-study': lazy(() => import('./home/ContinueStudy').then((m) => ({ default: m.ContinueStudy }))) },
  parts: {
    // The core's Calendar and Alerts: School's week and month views, and its inbox, drawn in those places. They are
    // the core's tabs, so a test open in School stays in School.
    'calendar.view': lazy(() => import('./ScholarScreen').then((m) => ({ default: m.SchoolCalendar }))),
    'alerts.view': lazy(() => import('./ScholarScreen').then((m) => ({ default: m.SchoolAlerts }))),
    // Hand in, beside a document's or a PDF's toolbar.
    'editor.handIn': lazy(() => import('./HandIn').then((m) => ({ default: m.HandInButton }))),
    // Connections → Google Calendar: the calendar's copy there.
    'connections.gcal': lazy(() => import('./ShareCalendar').then((m) => ({ default: m.GoogleSync }))),
    // Settings → Kea account: the name on class leaderboards.
    'account.settings': lazy(() => import('./BoardName').then((m) => ({ default: m.BoardNameSection }))),
    // Above a file's chat: the assignment the file is for.
    'chat.strip': lazy(() => import('./AssignmentStrip').then((m) => ({ default: m.AssignmentStrip })))
  },
  settings: [{ ...settingsSection, after: 'google' }],
  prompts: { academic, classes },
  facts: async () => ({ classes: await checkClasses() }),
  start() {
    const offUnread = watchUnread();
    const offLinks = startOpenLinks();
    // A class session's reminder clicked: that Kea class, in School.
    const offOpen = api.hubClasses.onOpen((classId) => openScholar({ name: 'hub', classId }));
    return () => {
      offUnread();
      offLinks();
      offOpen();
    };
  }
});
