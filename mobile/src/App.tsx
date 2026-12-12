// Kea for Android since the rebuild (0.122; plans/kea/phone-rebuild.md). Five fixed tabs (Today, Calendar, Study,
// Messages, and Work for KeaS members), a top bar with the class data's status, the bell for Alerts and the avatar for
// Settings. Anything opened over the tabs (a class, an item, Alerts, Settings) closes with Back, newest first, and then
// Back leaves the app (back.ts).
import { useEffect, useMemo, useState } from 'react';
import { Bell, Briefcase, ListChecks, CalendarDays, GraduationCap, Loader2, MessageSquare, Sun } from 'lucide-react';
import type { ScholarItem } from '../../src/lib/api';
import { resumeOauth, type AccountStatus } from './account';
import { useAccount } from './NeedsOnline';
import { onAccountChange } from './hub';
import { Kea, setNotifyPrefs } from './kea';
import { hookJoinLinks, workReady } from './orgs';
import { getLook, onThemeChange, setLook } from './theme';
import { checkForUpdate, noteAdvertised } from './update';
import { sendSoon, setLookSource } from './data/mine';
import { addDays, ago, clock, ymd } from './data/model';
import { COUNTS_AS_DUE } from '../../src/components/scholar/itemRules';
import { startSync, useModel } from './sync/live';
import { watchClasses } from './classSite';
import { toast } from './ui';
import { useBack } from './back';
import { Welcome, welcomeSkipped } from './ui/Welcome';
import { hookPairLinks, usePairLink } from './ui/Pair';
import { Backdrop } from './ui/Backdrop';
import { Calendar } from './ui/Calendar';
import { ClassPage } from './ui/ClassPage';
import { Alerts, Messages } from './ui/Inbox';
import { ItemSheet } from './ui/ItemSheet';
import { Settings } from './ui/Settings';
import { Files } from './ui/Files';
import { Study } from './ui/Study';
import { Today } from './ui/Today';
import { initials } from './ui/parts';
import { WorkTab } from './Work';
import { Approvals } from './ui/Approvals';
import { keptAnswers, stateOf } from './data/approvals';

type Tab = 'today' | 'calendar' | 'study' | 'messages' | 'work';
const TAB = 'kea.tab';

setLookSource(() => {
  const l = getLook();
  return { theme: l.theme, at: l.themeAt || '' };
});
// (A theme picked here goes to the computer, which takes the newer choice.)
onThemeChange((l) => l.themeAt && l.themeAt > new Date(Date.now() - 60000).toISOString() && sendSoon());

export function App() {
  const [account, setAccount] = useAccount();
  // (Kea 0.136: "Not now" on the sign-in screen opens Kea without an account; signing in is in Settings.)
  const [skipped, setSkipped] = useState(welcomeSkipped);
  // (Kea 0.138: the computer's sign-in QR scanned with the camera app opens the sign-in screen with it, when signed out.)
  const [pairLink] = usePairLink();
  useEffect(() => {
    hookPairLinks();
    // (A Google or Microsoft sign-in that came back after Android closed Kea: finished now.)
    resumeOauth()
      .then((r) => r && setAccount(r))
      .catch((e) => toast(e));
    checkForUpdate().catch(() => {});
  }, []);
  return (
    <>
      <Backdrop />
      {!account ? (
        <div className="empty" style={{ paddingTop: '40vh' }}>
          <Loader2 size={22} className="spin" />
        </div>
      ) : (account.state === 'none' && !skipped) || (pairLink && account.state !== 'online') ? (
        <Welcome s={account} onDone={setAccount} onSkip={() => setSkipped(true)} />
      ) : (
        <Shell account={account} setAccount={setAccount} />
      )}
    </>
  );
}

type Over = { kind: 'class'; code: string } | { kind: 'alerts' } | { kind: 'approvals' } | { kind: 'settings' } | { kind: 'files'; scan?: boolean; photos?: boolean };

function Shell({ account, setAccount }: { account: AccountStatus; setAccount(s: AccountStatus): void }) {
  const [m, status] = useModel();
  const [tab, setTabState] = useState<Tab>(() => (localStorage.getItem(TAB) as Tab) || 'today');
  const [over, setOver] = useState<Over[]>([]);
  const [item, setItem] = useState<ScholarItem | null>(null);
  const [workOn, setWorkOn] = useState(false);
  const setTab = (t: Tab) => {
    setTabState(t);
    try {
      localStorage.setItem(TAB, t);
    } catch {}
    window.scrollTo(0, 0);
  };
  const push = (o: Over) => setOver((l) => [...l, o]);
  const pop = () => setOver((l) => l.slice(0, -1));
  // (Back on a tab other than Today goes to Today first, then leaves.)
  useBack(tab !== 'today' && !over.length && !item, () => setTab('today'));

  useEffect(() => {
    startSync();
    // (The notification choices, defaults included, to the background check.)
    setNotifyPrefs({});
    const check = () => void workReady().then((r) => setWorkOn(r.usable), () => {});
    check();
    hookJoinLinks(() => (setWorkOn(true), setTab('work'), setOver([])));
    // A tapped notification: its screen. A file shared to Kea from another app: Files, where it now is.
    const go = (where?: string) => {
      if (where === 'alerts') setOver([{ kind: 'alerts' }]);
      else if (where === 'approvals') setOver([{ kind: 'approvals' }]);
      else if (where === 'messages') (setOver([]), setTab('messages'));
      else if (where === 'today') (setOver([]), setTab('today'));
    };
    Kea.takeScreen?.().then((r) => go(r.screen)).catch(() => {});
    Kea.takeOpenedFile()
      .then((r) => r.file && setOver([{ kind: 'files' }]))
      .catch(() => {});
    const subs = [Kea.addListener('screen', (p) => go(p.screen)), Kea.addListener('opened', () => setOver([{ kind: 'files' }]))];
    const off = onAccountChange(check);
    return () => {
      off();
      subs.forEach((p) => p.then((x) => x.remove()).catch(() => {}));
    };
  }, []);
  // The theme picked on the computer, when it's newer than this phone's; the computer's version for the update check;
  // and the classes the phone's own check watches.
  const meta = m.feed.meta;
  useEffect(() => {
    const look = m.feed.look;
    if (look?.theme && look.at && look.at > (getLook().themeAt || '') && look.theme !== getLook().theme) setLook({ theme: look.theme as any, themeAt: look.at });
    if (meta?.keaVersion) noteAdvertised('pc', meta.keaVersion);
  }, [m.feed.look?.at, meta?.keaVersion]);
  // The due-soon reminders (CheckWorker): work in the next two days that isn't checked off.
  useEffect(() => {
    const from = ymd(new Date());
    // (A week ahead, so reminders keep coming when Kea isn't opened for a few days.)
    const to2 = ymd(addDays(new Date(), 7));
    const due = m.items
      .filter((it) => COUNTS_AS_DUE.has(it.type) && !it.done && !it.optional && it.date >= from && it.date <= to2)
      .map((it) => ({ id: it.id, title: it.title, course: it.courseCode, date: it.date, due: it.due || (it.type === 'exam' || it.type === 'lab_practical' || it.type === 'final_exam' ? it.start || '' : '23:59'), time: clock(it.due || it.start) }));
    Kea.setDue?.({ json: JSON.stringify(due) }).catch(() => {});
  }, [m.items]);
  const watchKey = m.feed.details.map((d) => d.code).join('|');
  useEffect(() => {
    if (!watchKey) return;
    Kea.state()
      .then((st) => (st.signedIn ? watchClasses(m.feed) : undefined))
      .catch(() => {});
  }, [watchKey]);

  const classOf = useMemo(() => new Map(m.courses.map((c) => [c.code, c.name])), [m.courses]);
  const line = status.problem
    ? status.problem
    : status.busy && !meta
      ? 'Syncing…'
      : status.offline
        ? `Offline${meta ? ` · classes from ${ago(meta.synced)}` : ''}`
        : meta
          ? `Classes updated ${ago(meta.synced)}${meta.device ? ` by ${meta.device}` : ''}`
          : account.state === 'none'
            ? 'Not signed in · sign in in Settings'
            : account.state !== 'online'
              ? 'Signed out online · sign in again in Settings'
            : 'No classes synced yet';
  const titles: Record<Tab, string> = { today: 'Today', calendar: 'Calendar', study: 'Study', messages: 'Messages', work: 'Work' };
  const unreadMsgs = m.messages.filter((x) => x.unread).length;
  const tabs: [Tab, string, typeof Sun, number][] = [
    ['today', 'Today', Sun, 0],
    ['calendar', 'Calendar', CalendarDays, 0],
    ['study', 'Study', GraduationCap, 0],
    ['messages', 'Messages', MessageSquare, unreadMsgs],
    ...(workOn ? ([['work', 'Work', Briefcase, 0]] as [Tab, string, typeof Sun, number][]) : [])
  ];
  const top = over[over.length - 1];
  // (Approvals, 2026-12-11: the computer's requests still waiting for an answer from here.)
  const kept = keptAnswers();
  const approvalsWaiting = (m.feed.approvals?.requests || []).filter((r) => stateOf(r, kept).kind === 'waiting').length;

  return (
    <div className="app">
      <div className="topbar" style={top ? { visibility: 'hidden' } : undefined}>
        <div className="title">
          <b>{titles[tab]}</b>
          <span className={status.problem || account.state !== 'online' ? 'problem' : ''} onClick={() => push({ kind: 'settings' })}>
            {status.busy && meta && <Loader2 size={11} className="spin" style={{ verticalAlign: -1, marginRight: 4 }} />}
            {line}
          </span>
        </div>
        {(approvalsWaiting > 0 || !!m.feed.approvals) && (
          <button className="icon-btn" aria-label="Approvals" onClick={() => push({ kind: 'approvals' })} data-testid="open-approvals">
            <ListChecks size={20} />
            {approvalsWaiting > 0 && <span className="badge">{approvalsWaiting > 99 ? '99+' : approvalsWaiting}</span>}
          </button>
        )}
        <button className="icon-btn" aria-label="Alerts" onClick={() => push({ kind: 'alerts' })}>
          <Bell size={20} />
          {m.unreadAlerts > 0 && <span className="badge">{m.unreadAlerts > 99 ? '99+' : m.unreadAlerts}</span>}
        </button>
        <button className="icon-btn" aria-label="Settings and account" onClick={() => push({ kind: 'settings' })}>
          <span className="avatar">{initials(account.account?.name || account.account?.email || '')}</span>
        </button>
      </div>

      {/* (Under a full screen, the tabs are hidden so only the backdrop shows through it.) */}
      <main className="page" style={top ? { visibility: 'hidden' } : undefined}>
        {tab === 'today' && <Today m={m} status={status} onItem={setItem} onClass={(code) => push({ kind: 'class', code })} onScan={() => push({ kind: 'files', scan: true })} onPhotos={() => push({ kind: 'files', photos: true })} />}
        {tab === 'calendar' && <Calendar m={m} onItem={setItem} />}
        {tab === 'study' && <Study m={m} />}
        {tab === 'messages' && <Messages m={m} />}
        {tab === 'work' && (
          <div className="work">
            <WorkTab onAccount={() => push({ kind: 'settings' })} />
          </div>
        )}
      </main>

      <nav className="tabbar" style={top ? { visibility: 'hidden' } : undefined}>
        {tabs.map(([id, label, I, badge]) => (
          <button key={id} className={tab === id ? 'on' : ''} onClick={() => (setTab(id), setOver([]))} aria-current={tab === id}>
            <I size={21} />
            {label}
            {badge > 0 && <span className="badge">{badge > 99 ? '99+' : badge}</span>}
          </button>
        ))}
      </nav>

      {top?.kind === 'class' && <ClassPage m={m} code={top.code} onItem={setItem} onClose={pop} />}
      {top?.kind === 'alerts' && <Alerts m={m} onClose={pop} />}
      {top?.kind === 'approvals' && <Approvals m={m} onClose={pop} />}
      {top?.kind === 'settings' && <Settings m={m} status={status} account={account} onAccount={setAccount} onClose={pop} onFiles={() => push({ kind: 'files' })} />}
      {top?.kind === 'files' && <Files m={m} scanFirst={!!top.scan} photosFirst={!!top.photos} onClose={pop} />}
      {item && <ItemSheet it={m.items.find((x) => x.id === item.id) || item} className={classOf.get(item.courseCode)} onClose={() => setItem(null)} />}
    </div>
  );
}
