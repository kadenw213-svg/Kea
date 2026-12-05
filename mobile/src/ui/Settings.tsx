// Settings and the account, one screen (the avatar): the Kea account, the class site on this phone, notifications,
// the look and the backdrop, and syncing. Sensible defaults; everything else under Advanced.
import { useEffect, useState } from 'react';
import { Bell, ChevronRight, FolderOpen, Loader2, RefreshCw } from 'lucide-react';
import type { AccountStatus } from '../account';
import { Kea, getNotify, setNotifyPrefs, type NotifyPrefs } from '../kea';
import { ACCENT_LIST, THEME_LIST, setLook, useLook } from '../theme';
import { useUpdate, checkForUpdate, installUpdate } from '../update';
import { ago, type Model } from '../data/model';
import { setWithdrawn } from '../data/mine';
import { refreshNow, type SyncStatus } from '../sync/live';
import { signInClassSite, watchClasses } from '../classSite';
import { toast } from '../ui';
import { AccountPart } from './Account';
import { UpdateCard } from './UpdateCard';
import { getBackdrop, setBackdrop, useBackdropPrefs } from './Backdrop';
import { Screen, Switch } from './parts';

function Toggle({ label, sub, on, set }: { label: string; sub?: string; on: boolean; set(v: boolean): void }) {
  return (
    <button className="set-row" onClick={() => set(!on)} aria-pressed={on}>
      <span className="row-main">
        <b>{label}</b>
        {sub && <span>{sub}</span>}
      </span>
      <Switch on={on} />
    </button>
  );
}
function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="set-group">
      <h2>{title}</h2>
      <div className="card flush">{children}</div>
    </div>
  );
}

export function Settings({ m, status, account, onAccount, onClose, onFiles }: { m: Model; status: SyncStatus; account: AccountStatus; onAccount(s: AccountStatus): void; onClose(): void; onFiles(): void }) {
  const look = useLook();
  const bd = useBackdropPrefs();
  const up = useUpdate();
  const [n, setN] = useState<NotifyPrefs>(getNotify);
  const [site, setSite] = useState<{ home: string; signedIn: boolean; notifications: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const notify = (p: Partial<NotifyPrefs>) => setN(setNotifyPrefs(p));
  const readSite = () => Kea.state().then(setSite, () => {});
  useEffect(() => {
    readSite();
  }, []);
  const meta = m.feed.meta;

  return (
    <Screen title="Settings" onClose={onClose}>
      <UpdateCard onlyAvailable />
      <div className="set-group">
        <h2>Kea account</h2>
        <div className="card">
          <AccountPart s={account} onChange={onAccount} />
        </div>
      </div>

      <Group title="Your classes">
        <div className="set-row">
          <span className="row-main">
            <b>{meta ? `Updated ${ago(meta.synced)}${meta.device ? ` by ${meta.device}` : ''}` : 'Not synced yet'}</b>
            <span>{status.offline ? 'Offline: showing the copy on this phone.' : status.checkedAt ? `Checked with your Kea account ${ago(status.checkedAt)}.` : 'Your classes come from Kea on a computer, through your Kea account.'}</span>
          </span>
          <button className="icon-btn" aria-label="Check now" onClick={() => refreshNow()}>
            <RefreshCw size={18} className={status.busy ? 'spin' : ''} />
          </button>
        </div>
        {m.feed.home && (
          <div className="set-row">
            <span className="row-main">
              <b>Class site on this phone</b>
              <span>{site?.signedIn ? 'Signed in: announcements, grades and messages come straight here.' : 'Sign in so announcements and grades come straight to this phone, even with your computer off.'}</span>
            </span>
            <button
              className="small-btn"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await signInClassSite(m.feed);
                } catch (e) {
                  toast(e);
                }
                await readSite();
                setBusy(false);
              }}
            >
              {busy ? <Loader2 size={14} className="spin" /> : site?.signedIn ? 'Sign in again' : 'Sign in'}
            </button>
          </div>
        )}
      </Group>

      <Group title="On this phone">
        <button className="set-row" onClick={onFiles}>
          <FolderOpen size={18} className="muted" />
          <span className="row-main">
            <b>Files</b>
            <span>Scans and files to read, share or hand in</span>
          </span>
          <ChevronRight size={16} className="muted" />
        </button>
      </Group>

      <Group title="Notifications">
        {site && !site.notifications && (
          <button className="set-row" onClick={() => Kea.allowNotifications().then(readSite)}>
            <Bell size={18} className="warn" />
            <span className="row-main">
              <b>Allow notifications</b>
              <span>Android has them turned off for Kea.</span>
            </span>
          </button>
        )}
        <Toggle label="Messages" sub="When someone writes to you: right away" on={n.messages} set={(v) => notify({ messages: v })} />
        <Toggle label="Announcements" sub="Class changes right away; the rest gathered into one" on={n.announcements} set={(v) => notify({ announcements: v })} />
        <Toggle label="Grades" sub={`Gathered, silently, at most once every ${n.gradeGap || 3} hours`} on={n.grades} set={(v) => notify({ grades: v })} />
        <Toggle label="Due soon" sub={n.dueEvening ? `The evening before (${n.dueEvening}) and ${n.dueHours} h before` : 'Off'} on={!!n.dueEvening || n.dueHours > 0} set={(v) => notify(v ? { dueEvening: '19:00', dueHours: 2 } : { dueEvening: '', dueHours: 0 })} />
        <div className="set-row">
          <span className="row-main">
            <b>Quiet hours</b>
            <span>Nothing buzzes; it waits until they end.</span>
          </span>
          <input className="input" type="time" style={{ width: 96, minHeight: 34 }} value={n.quietFrom} onChange={(e) => notify({ quietFrom: e.target.value })} />
          <input className="input" type="time" style={{ width: 96, minHeight: 34 }} value={n.quietTo} onChange={(e) => notify({ quietTo: e.target.value })} />
        </div>
      </Group>

      <Group title="Look">
        <div className="set-row" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
          <b>Theme</b>
          <div className="chips" style={{ marginTop: 8 }}>
            {THEME_LIST.map((t) => (
              <button key={t.id} className={look.theme === t.id ? 'on' : ''} onClick={() => setLook({ theme: t.id, themeAt: new Date().toISOString() })}>
                {t.label}
              </button>
            ))}
          </div>
        </div>
        <Toggle label="Backdrop" sub="Kea's photos behind everything, as on your computer" on={bd.kind === 'photos'} set={(v) => setBackdrop({ kind: v ? 'photos' : 'none' })} />
        {bd.kind === 'photos' && (
          <div className="set-row" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
            <b>How much the photo shows</b>
            <input type="range" min={0.1} max={0.8} step={0.02} value={bd.show} onChange={(e) => setBackdrop({ show: Number(e.target.value) })} style={{ marginTop: 8 }} />
          </div>
        )}
      </Group>

      <details className="advanced">
        <summary>Advanced</summary>
        <Group title="Notifications">
          <div className="set-row">
            <span className="row-main">
              <b>Check every</b>
              <span>How often the phone checks your class site and Kea account (Android allows 15 minutes at the least).</span>
            </span>
            <select className="input" style={{ width: 110 }} value={n.every} onChange={(e) => notify({ every: Number(e.target.value) })}>
              {[15, 30, 60, 120, 0].map((v) => (
                <option key={v} value={v}>
                  {v ? `${v} min` : 'Only when open'}
                </option>
              ))}
            </select>
          </div>
          <div className="set-row">
            <span className="row-main">
              <b>Grades at most every</b>
            </span>
            <select className="input" style={{ width: 110 }} value={n.gradeGap} onChange={(e) => notify({ gradeGap: Number(e.target.value) })}>
              {[0, 1, 3, 6, 12, 24].map((v) => (
                <option key={v} value={v}>
                  {v ? `${v} h` : 'Each one'}
                </option>
              ))}
            </select>
          </div>
          <Toggle label="Scores on the lock screen" sub="Off: the notification says a grade came in, not what it was." on={n.scoresOnLock} set={(v) => notify({ scoresOnLock: v })} />
          <div className="set-row">
            <span className="row-main">
              <b>Reminder the evening before</b>
            </span>
            <input className="input" type="time" style={{ width: 110, minHeight: 34 }} value={n.dueEvening} onChange={(e) => notify({ dueEvening: e.target.value })} />
          </div>
          <div className="set-row">
            <span className="row-main">
              <b>Reminder before the due time</b>
            </span>
            <select className="input" style={{ width: 110 }} value={n.dueHours} onChange={(e) => notify({ dueHours: Number(e.target.value) })}>
              {[0, 1, 2, 3, 6].map((v) => (
                <option key={v} value={v}>
                  {v ? `${v} h before` : 'None'}
                </option>
              ))}
            </select>
          </div>
          {m.courses.map((c) => (
            <Toggle key={c.id} label={`${c.code} notifications`} on={!n.classesOff[c.code]} set={(v) => notify({ classesOff: { ...n.classesOff, [c.code]: !v } })} />
          ))}
        </Group>
        <Group title="Look">
          <div className="set-row" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
            <b>Accent colour</b>
            <div className="chips" style={{ marginTop: 8 }}>
              {ACCENT_LIST.map((a) => (
                <button key={a.id} className={look.accent === a.id ? 'on' : ''} onClick={() => setLook({ accent: a.id })}>
                  {a.label}
                </button>
              ))}
            </div>
          </div>
          <div className="set-row" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
            <b>Text size</b>
            <div className="chips" style={{ marginTop: 8 }}>
              {[0.9, 1, 1.1, 1.2].map((s) => (
                <button key={s} className={look.scale === s ? 'on' : ''} onClick={() => setLook({ scale: s })}>
                  {Math.round(s * 100)}%
                </button>
              ))}
            </div>
          </div>
          {bd.kind === 'photos' && (
            <>
              <div className="set-row" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                <b>Photo</b>
                <div className="chips" style={{ marginTop: 8 }}>
                  {[0, 1, 2, 3, 4, 5].map((p) => (
                    <button key={p} className={bd.photo === p ? 'on' : ''} onClick={() => setBackdrop({ photo: p })}>
                      {p ? `Photo ${p}` : 'All, in turn'}
                    </button>
                  ))}
                </div>
              </div>
              <div className="set-row">
                <span className="row-main">
                  <b>Change photo every</b>
                </span>
                <select className="input" style={{ width: 110 }} value={getBackdrop().every} onChange={(e) => setBackdrop({ every: Number(e.target.value) })}>
                  {[5, 10, 30, 60].map((v) => (
                    <option key={v} value={v}>
                      {v} min
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}
          <Toggle label="Class sites in Kea's colours" sub="Class sites and publisher pages opened from Kea" on={look.siteColors} set={(v) => setLook({ siteColors: v })} />
        </Group>
        <Group title="Classes">
          {m.feed.courses.map((c) => {
            const out = !m.courses.some((x) => x.id === c.id);
            return <Toggle key={c.id} label={`${c.code} · ${c.name}`} sub={out ? 'Withdrawn: hidden everywhere' : undefined} on={!out} set={(v) => setWithdrawn(c.id, !v, c.code)} />;
          })}
          {m.feed.home && (
            <button className="set-row" onClick={() => watchClasses(m.feed).then(() => toast('The phone watches these classes now.'), toast)}>
              <span className="row-main">
                <b>Watch these classes again</b>
                <span>If announcements stopped coming to this phone.</span>
              </span>
            </button>
          )}
        </Group>
        <Group title="About">
          <div className="set-row">
            <span className="row-main">
              <b>Kea {up.version}</b>
              <span>{up.status === 'downloading' ? `Downloading ${up.next}… ${up.percent}%` : up.status === 'ready' ? `Kea ${up.next} is ready.` : up.status === 'current' ? 'Up to date.' : up.status === 'checking' ? 'Checking…' : ''}</span>
            </span>
            {up.status === 'ready' ? (
              <button className="small-btn" onClick={() => installUpdate()}>
                Install
              </button>
            ) : (
              <button className="small-btn" onClick={() => checkForUpdate(true)}>
                Check
              </button>
            )}
          </div>
        </Group>
      </details>
    </Screen>
  );
}
