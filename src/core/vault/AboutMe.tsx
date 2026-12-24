// What Kea knows about you (docs/contracts/stage6.md): one page, in plain words, the same in every project. Each
// line can be changed or deleted, and Kea forgets it. New lines go in by subject. It is a plain file (_me/about-me.md).
import { useEffect, useState } from 'react';
import { ArrowLeft, Check, Pencil, Trash2 } from 'lucide-react';
import { toast } from '../../store';
import { vault, type AboutMe as Me } from '../../lib/api/vault';
import { showHome } from '../shell/nav';
import './vault.css';

const said = (e: any) => toast(String(e?.message || e).replace(/^Error: /, ''), 'error');

export function AboutMe() {
  const [me, setMe] = useState<Me | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [subject, setSubject] = useState('');
  const [text, setText] = useState('');
  useEffect(() => {
    const read = () => vault.me().then(setMe).catch(() => setMe(null));
    void read();
    return vault.on((ev) => ev.type === 'changed' && ev.what === 'me' && void read());
  }, []);
  const set = async (a: { id?: string; subject?: string; text: string }) => {
    try {
      setMe(await vault.setMe(a));
    } catch (e) {
      said(e);
    }
  };
  const subjects: string[] = [];
  for (const l of me?.lines || []) if (!subjects.includes(l.subject)) subjects.push(l.subject);
  const tell = async () => {
    if (!text.trim()) return;
    await set({ subject: subject.trim() || 'You', text: text.trim() });
    setText('');
  };
  return (
    <div className="about-me" data-testid="about-me">
      <div className="about-in">
        <button className="back-btn" onClick={showHome}>
          <ArrowLeft size={15} /> Back to chat
        </button>
        <h1>What Kea knows about you</h1>
        <p className="muted">One page, in plain words. Edit or delete any line and Kea forgets it.</p>
        {subjects.map((s) => (
          <section key={s} className="about-card">
            <h3>{s}</h3>
            {me!.lines
              .filter((l) => l.subject === s)
              .map((l) =>
                editing === l.id ? (
                  <div key={l.id} className="about-line editing">
                    <input autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => (e.key === 'Enter' ? (setEditing(null), void set({ id: l.id, text: draft })) : e.key === 'Escape' && setEditing(null))} aria-label="This line" />
                    <button className="head-btn" title="Save" aria-label="Save" onClick={() => (setEditing(null), void set({ id: l.id, text: draft }))}>
                      <Check size={15} />
                    </button>
                  </div>
                ) : (
                  <div key={l.id} className="about-line" data-testid="about-line">
                    <span>{l.text}</span>
                    <button className="head-btn" title="Change this" aria-label="Change this line" onClick={() => (setEditing(l.id), setDraft(l.text))}>
                      <Pencil size={14} />
                    </button>
                    <button className="head-btn" title="Delete: Kea forgets it" aria-label="Delete this line" onClick={() => void set({ id: l.id, text: '' })} data-testid="about-delete">
                      <Trash2 size={14} />
                    </button>
                  </div>
                )
              )}
          </section>
        ))}
        {me && !me.lines.length && <p className="ctx-none">Nothing yet. Kea notes what you tell it about yourself that holds everywhere: how you like answers, your week, what it must always ask about first.</p>}
        <section className="about-card about-tell">
          <h3>Tell Kea something</h3>
          <div className="about-tell-row">
            <input className="about-subject" list="about-subjects" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="About (You, School, Your week…)" aria-label="What it is about" />
            <datalist id="about-subjects">
              {subjects.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
            <input className="about-text" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void tell()} placeholder="Correct something, or tell Kea more about you" aria-label="What Kea should know" data-testid="about-tell" />
            <button className="btn primary sm" disabled={!text.trim()} onClick={() => void tell()}>
              Add
            </button>
          </div>
        </section>
        {me && <p className="note-file">Stored as a plain file: {me.path}</p>}
      </div>
    </div>
  );
}
