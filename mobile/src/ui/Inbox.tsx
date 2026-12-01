// Alerts (the bell) and Messages (a tab), kept apart as the owner decided on 2026-11-28: Alerts are announcements,
// grades, study notices and Kea account notices; Messages are people writing to you. Opening one marks it read (here and,
// through phone.json, on the computer).
import { useEffect, useState } from 'react';
import { CheckCheck, ExternalLink, Loader2, Send, Trash2 } from 'lucide-react';
import type { ScholarInboxItem } from '../../../src/lib/api';
import { inboxParts, kindOf } from '../../../src/components/scholar/inboxFormat';
import { Kea } from '../kea';
import { hubNotes, hubNotesRead, type HubNote } from '../hub';
import { ago, type Model } from '../data/model';
import { inboxKey, setDeleted, setRead } from '../data/mine';
import { toast } from '../ui';
import { Empty, Screen, Section, Sheet } from './parts';

const isToday = (at: string) => new Date(at).toDateString() === new Date().toDateString();

function AlertSheet({ a, onClose }: { a: ScholarInboxItem; onClose(): void }) {
  const { text, links } = inboxParts(a);
  const k = kindOf(a);
  return (
    <Sheet onClose={onClose} label={a.title}>
      <div className="kicker">{[a.course, k.label, ago(a.at)].filter(Boolean).join(' · ')}</div>
      <div className="sheet-head">
        <h2>{a.title}</h2>
      </div>
      {a.score && <p style={{ marginBottom: 8 }}><b>{a.score}</b></p>}
      {text && <p className="text-block">{text}</p>}
      <div className="links">
        {[...links, ...(a.url && !links.some((l) => l.url === a.url) ? [{ label: 'Open on the class site', url: a.url }] : [])].map((l) => (
          <button key={l.url} onClick={() => Kea.open({ url: l.url })}>
            <span>{l.label}</span>
            <ExternalLink size={14} className="muted" />
          </button>
        ))}
      </div>
      <button
        className="btn ghost danger"
        onClick={() => {
          setDeleted([inboxKey(a)]);
          onClose();
        }}
      >
        <Trash2 size={16} /> Delete
      </button>
    </Sheet>
  );
}

export function Alerts({ m, onClose }: { m: Model; onClose(): void }) {
  const [open, setOpen] = useState<ScholarInboxItem | null>(null);
  const [notes, setNotes] = useState<HubNote[]>([]);
  useEffect(() => {
    hubNotes()
      .then((r) => setNotes(r.notifications || []))
      .catch(() => {});
  }, []);
  const show = (a: ScholarInboxItem) => {
    setOpen(a);
    if (!a.read) setRead([a.id]);
  };
  const today = m.alerts.filter((a) => isToday(a.at));
  const earlier = m.alerts.filter((a) => !isToday(a.at)).slice(0, 150);
  const unreadNotes = notes.filter((n) => !n.readAt);
  const row = (a: ScholarInboxItem) => {
    const k = kindOf(a);
    return (
      <button key={a.id} className="row" style={{ ['--c' as any]: k.color }} onClick={() => show(a)}>
        <span className="bar" />
        <span className="row-main">
          <b style={{ fontWeight: a.read ? 400 : 600 }}>{a.title}</b>
          <span className="sub">{[a.course, k.label, ago(a.at)].filter(Boolean).join(' · ')}</span>
        </span>
        {!a.read && <span className="unread-dot" />}
        <span style={{ width: 8 }} />
      </button>
    );
  };
  return (
    <Screen
      title="Alerts"
      sub={m.unreadAlerts ? `${m.unreadAlerts} unread` : 'All read'}
      onClose={onClose}
      actions={
        m.unreadAlerts > 0 && (
          <button className="icon-btn" aria-label="Mark all read" onClick={() => setRead(m.alerts.filter((a) => !a.read).map((a) => a.id))}>
            <CheckCheck size={20} />
          </button>
        )
      }
    >
      {notes.length > 0 && (
        <>
          <Section title="Kea account" count={unreadNotes.length || undefined} />
          <div className="card list">
            {notes.slice(0, 10).map((n) => (
              <button
                key={n.id}
                className="row"
                style={{ paddingLeft: 12 }}
                onClick={() => {
                  if (!n.readAt) hubNotesRead({ ids: [n.id] }).then(() => setNotes((l) => l.map((x) => (x.id === n.id ? { ...x, readAt: Date.now() } : x)))).catch(() => {});
                  toast(n.body || n.title);
                }}
              >
                <span className="row-main">
                  <b style={{ fontWeight: n.readAt ? 400 : 600 }}>{n.title}</b>
                  <span className="sub">{[n.body, ago(n.createdAt)].filter(Boolean).join(' · ')}</span>
                </span>
                {!n.readAt && <span className="unread-dot" />}
                <span style={{ width: 8 }} />
              </button>
            ))}
          </div>
        </>
      )}
      {!m.alerts.length && !notes.length && <Empty title="No alerts">Announcements, new grades and study notices show here.</Empty>}
      {today.length > 0 && (
        <>
          <Section title="Today" />
          <div className="card list">{today.map(row)}</div>
        </>
      )}
      {earlier.length > 0 && (
        <>
          <Section title="Earlier" />
          <div className="card list">{earlier.map(row)}</div>
        </>
      )}
      {open && <AlertSheet a={open} onClose={() => setOpen(null)} />}
    </Screen>
  );
}

type Msg = Model['messages'][number];
function MessageSheet({ msg, onClose }: { msg: Msg; onClose(): void }) {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const send = async () => {
    setSending(true);
    try {
      await Kea.reply({ conv: msg.conv!, text: draft });
      toast('Reply sent.');
      onClose();
    } catch (e: any) {
      toast(e?.message || e);
    }
    setSending(false);
  };
  return (
    <Sheet onClose={onClose} label={msg.subject}>
      <div className="kicker">{[msg.from, msg.course, ago(msg.first)].filter(Boolean).join(' · ')}</div>
      <div className="sheet-head">
        <h2>{msg.subject || '(No subject)'}</h2>
      </div>
      {msg.text && <p className="text-block">{msg.text}</p>}
      {msg.conv && (
        <>
          <textarea className="input" rows={3} placeholder="Reply" value={draft} onChange={(e) => setDraft(e.target.value)} />
          <div className="actions">
            <button className="btn primary" disabled={sending || !draft.trim()} onClick={send}>
              {sending ? <Loader2 size={16} className="spin" /> : <Send size={16} />} Send
            </button>
          </div>
        </>
      )}
      {msg.url && (
        <div className="links" style={{ marginTop: 10 }}>
          <button onClick={() => Kea.open({ url: msg.url })}>
            <span>Open on the class site</span>
            <ExternalLink size={14} className="muted" />
          </button>
        </div>
      )}
    </Sheet>
  );
}

export function Messages({ m }: { m: Model }) {
  const [open, setOpen] = useState<Msg | null>(null);
  const show = (x: Msg) => {
    setOpen(x);
    if (x.unread) setRead([x.id]);
  };
  return (
    <>
      <div className="page-head">
        <h1>Messages</h1>
      </div>
      {!m.messages.length ? (
        <Empty title="No messages">Messages from your teachers and classmates on your class site show here.</Empty>
      ) : (
        <div className="card list">
          {m.messages.slice(0, 200).map((x) => (
            <button key={x.id} className="row" style={{ paddingLeft: 12 }} onClick={() => show(x)}>
              <span className="row-main">
                <b style={{ fontWeight: x.unread ? 600 : 400 }}>{x.subject || '(No subject)'}</b>
                <span className="sub">{[x.from, x.course, ago(x.first)].filter(Boolean).join(' · ')}</span>
              </span>
              {x.unread && <span className="unread-dot" />}
              <span style={{ width: 8 }} />
            </button>
          ))}
        </div>
      )}
      {open && <MessageSheet msg={open} onClose={() => setOpen(null)} />}
    </>
  );
}
