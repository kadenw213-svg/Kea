// Today: what needs doing now, first thing when the app opens. Missing work, what's due today, today's classes, what's
// due tomorrow, tests in the next week and the rest of the week; a break shows instead of classes. Each row checks off
// with one tap and opens its sheet.
import { useMemo } from 'react';
import { CalendarOff, ImageUp, RefreshCw, ScanLine } from 'lucide-react';
import type { ScholarItem } from '../../../src/lib/api';
import { ago, shortDate, todayView, type Model } from '../data/model';
import { refreshNow, type SyncStatus } from '../sync/live';
import { Empty, ItemRow, Section } from './parts';
import { usePhotoSend } from '../photoSend';

const STALE_MS = 2 * 864e5;
const LONG = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' });

export function Today({ m, status, onItem, onClass, onScan, onPhotos }: { m: Model; status: SyncStatus; onItem(it: ScholarItem): void; onClass(code: string): void; onScan(): void; onPhotos(): void }) {
  const photos = usePhotoSend();
  const now = new Date();
  const v = useMemo(() => todayView(m.items, now), [m.items, now.toDateString()]);
  const meta = m.feed.meta;
  const hasData = !!meta || m.courses.length > 0;
  const stale = meta?.synced && Date.now() - Date.parse(meta.synced) > STALE_MS;
  const row = (it: ScholarItem, day = false) => <ItemRow key={it.id} it={it} day={day} color={m.colors[it.courseCode]} onOpen={onItem} now={now} />;
  const summary = [
    v.missing.length ? `${v.missing.length} missing` : '',
    v.dueToday.filter((i) => !i.done).length ? `${v.dueToday.filter((i) => !i.done).length} due today` : '',
    v.tests.length ? `${v.tests.length} test${v.tests.length > 1 ? 's' : ''} this week` : ''
  ]
    .filter(Boolean)
    .join(' · ');

  if (!hasData)
    return (
      <>
        <div className="hero">
          <h1>{LONG.format(now)}</h1>
        </div>
        <Empty title={status.busy ? 'Looking for your classes…' : 'No classes yet'}>
          {!status.busy && (
            <>
              <p className="small" style={{ marginBottom: 12 }}>
                Your classes come from Kea on a computer: it reads your class site and keeps a copy in your Kea account. Open Kea on your computer, sign in with this same account, and your classes appear here by themselves.
              </p>
              <button className="btn" onClick={() => refreshNow()}>
                <RefreshCw size={16} /> Check again
              </button>
            </>
          )}
        </Empty>
      </>
    );

  return (
    <>
      <div className="hero">
        <h1>{LONG.format(now)}</h1>
        <p>{summary || 'Nothing due today.'}</p>
      </div>
      {m.courses.length > 0 && (
        <div className="scroll-x">
          <button className="chip" onClick={onScan}>
            <ScanLine size={14} style={{ verticalAlign: -2, marginRight: 4 }} />
            Scan
          </button>
          {/* (Send photos to my PC: opens Files and the photo picker; while a batch goes up, its progress.) */}
          <button className="chip" onClick={onPhotos}>
            <ImageUp size={14} style={{ verticalAlign: -2, marginRight: 4 }} />
            {photos.phase === 'sending' ? `Sending ${Math.min(photos.done + 1, photos.total)}/${photos.total}` : 'Photos to PC'}
          </button>
          {m.courses.map((c) => (
            <button key={c.id} className="chip class-chip" style={{ ['--c' as any]: m.colors[c.code] }} onClick={() => onClass(c.code)}>
              {c.code}
            </button>
          ))}
        </div>
      )}
      {stale && (
        <div className="note warn">
          Your classes were last updated {ago(meta!.synced)}
          {meta!.device ? ` by ${meta!.device}` : ''}. Open Kea on that computer to bring in what's new on your class site. Announcements and grades still come straight to this phone.
        </div>
      )}
      {v.breakNow && (
        <div className="card break-banner">
          <CalendarOff size={20} className="warn" />
          <div>
            <b>{v.breakNow.name}</b>
            <div className="small muted">
              {shortDate(v.breakNow.from)} – {shortDate(v.breakNow.to)}
            </div>
          </div>
        </div>
      )}
      {v.missing.length > 0 && (
        <>
          <Section title="Missing" count={v.missing.length} />
          <div className="card list">{v.missing.map((it) => row(it, true))}</div>
        </>
      )}
      <Section title="Due today" count={v.dueToday.length} />
      {v.dueToday.length ? <div className="card list">{v.dueToday.map((it) => row(it))}</div> : <p className="muted small" style={{ margin: '0 4px' }}>Nothing due today.</p>}
      {v.classes.length > 0 && (
        <>
          <Section title="Classes today" count={v.classes.length} />
          <div className="card list">{v.classes.map((it) => row(it))}</div>
        </>
      )}
      {v.dueTomorrow.length > 0 && (
        <>
          <Section title="Due tomorrow" count={v.dueTomorrow.length} />
          <div className="card list">{v.dueTomorrow.map((it) => row(it))}</div>
        </>
      )}
      {v.tests.length > 0 && (
        <>
          <Section title="Tests this week" count={v.tests.length} />
          <div className="card list">{v.tests.map((it) => row(it, true))}</div>
        </>
      )}
      {v.week.length > 0 && (
        <>
          <Section title="Later this week" count={v.week.filter((i) => !i.done).length} />
          <div className="card list">{v.week.map((it) => row(it, true))}</div>
        </>
      )}
    </>
  );
}
