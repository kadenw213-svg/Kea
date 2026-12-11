// "Notes on this file": what Kea keeps for later conversations about this file. Since Kea 0.161 that's first the notes
// it took from chats (contextNotes.ts), in three places: this file's, its folder's and the person's own, each note with
// edit, pin, move and delete; then the working notes Claude keeps for the file (docNotes.ts), to read, change or clear.
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { NotebookPen, Plus, X } from 'lucide-react';
import { notesOf, setNotes, useDocNotes, NOTES_MAX } from '../../lib/docNotes';
import { fileKey } from '../../lib/assignmentContext';
import { CATS, type Cat, type Fact } from '../../lib/notesCore';
import { addNote, listStore, storesOf, useNotes, whereOf, type StoreRef } from '../../lib/contextNotes';
import { toast } from '../../store';
import { NotesList, type MoveTarget } from './NotesList';

export function DocNotesButton({ tabId }: { tabId: string }) {
  const [open, setOpen] = useState(false);
  const has = useDocNotes((s) => !!s.byFile[fileKey(tabId)]?.text);
  return (
    <>
      <button className={`icon-btn sm ${has ? 'on' : ''}`} title="Notes: what Kea keeps about this file, its folder and you for later conversations" onClick={() => setOpen(true)}>
        <NotebookPen size={15} />
      </button>
      {/* (On the page itself: the panel's glass would clip a dialog drawn inside it.) */}
      {open && createPortal(<DocNotesDialog tabId={tabId} onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}

type Section = { key: 'doc' | 'project' | 'me'; title: string; store: StoreRef; facts: Fact[] };

function DocNotesDialog({ tabId, onClose }: { tabId: string; onClose(): void }) {
  const [text, setText] = useState(() => notesOf(tabId));
  const saved = notesOf(tabId);
  const version = useNotes((s) => s.version);
  const [sections, setSections] = useState<Section[] | null>(null);
  const [adding, setAdding] = useState('');
  const [cat, setCat] = useState<Cat>('Facts');
  const st = storesOf(tabId);
  const places: { key: Section['key']; title: string; store: StoreRef }[] = [
    ...(st.doc ? [{ key: 'doc' as const, title: 'This file', store: st.doc }] : []),
    ...(st.project ? [{ key: 'project' as const, title: `Folder “${st.project.name}”`, store: st.project }] : []),
    { key: 'me', title: 'About you', store: st.me }
  ];
  const [where, setWhere] = useState<Section['key']>(places[0].key);
  const load = () =>
    Promise.all(places.map(async (p) => ({ ...p, facts: (await listStore(p.store).catch(() => [] as Fact[])).filter((f) => p.key !== 'project' || !f.doc) }))).then(setSections);
  useEffect(() => {
    load();
  }, [tabId, version]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  const targetsFor = (from: Section['key']): MoveTarget[] => places.filter((p) => p.key !== from).map((p) => ({ label: p.key === 'me' ? 'notes about you' : p.key === 'doc' ? 'this file' : whereOf(p.store), store: p.store }));
  const add = () => {
    const t = adding.trim();
    const place = places.find((p) => p.key === where);
    if (!t || !place) return;
    setAdding('');
    addNote(place.store, t, cat).then(load, (err) => toast(String(err?.message || err), 'error'));
  };
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog dn-dialog" role="dialog" aria-label="Notes on this file">
        <div className="dn-head">
          <b>Notes</b>
          <button className="icon-btn sm" title="Close" onClick={onClose}>
            <X size={15} />
          </button>
        </div>
        <div className="dn-scroll">
          <p className="muted small">What Kea noted from your chats. With each question its AI gets only the notes that matter to it (pinned ones always); a note with an end date stops counting after it.</p>
          {sections?.map((s) => (
            <div key={s.key} className="dn-section">
              <div className="dn-section-title">{s.title}</div>
              <NotesList facts={s.facts} storeFor={() => s.store} targets={() => targetsFor(s.key)} onChanged={load} empty={s.key === 'doc' ? 'Nothing noted about this file yet.' : s.key === 'me' ? 'Nothing about you yet. Things like how you sign messages go here, for every file.' : 'Nothing for the whole folder yet.'} />
            </div>
          ))}
          <div className="dn-add">
            <select className="select sm" value={where} onChange={(e) => setWhere(e.target.value as Section['key'])} aria-label="Where">
              {places.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.title}
                </option>
              ))}
            </select>
            <select className="select sm" value={cat} onChange={(e) => setCat(e.target.value as Cat)} aria-label="Category">
              {CATS.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            <input className="input sm" value={adding} placeholder="Add a note" onChange={(e) => setAdding(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
            <button className="btn sm" disabled={!adding.trim()} onClick={add}>
              <Plus size={13} /> Add
            </button>
          </div>
          <div className="dn-section">
            <div className="dn-section-title">Working notes</div>
            <p className="muted small">Kea keeps these so a new conversation about this file starts from what’s already settled: the assignment, the plan, what’s decided and what’s left. Change anything; Kea reads your version next time.</p>
            <textarea className="dn-text" value={text} maxLength={NOTES_MAX} onChange={(e) => setText(e.target.value)} placeholder="Nothing yet. Kea writes these once something about this work is settled, or write your own." rows={8} />
          </div>
        </div>
        <div className="dn-foot">
          <span className="muted small">
            {text.length.toLocaleString()} / {NOTES_MAX.toLocaleString()}
          </span>
          <span className="grow" />
          {saved && (
            <button className="btn ghost" onClick={() => (setNotes(tabId, ''), onClose())}>
              Clear working notes
            </button>
          )}
          <button className="btn primary" disabled={text.trim() === saved} onClick={() => (setNotes(tabId, text), onClose())}>
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
