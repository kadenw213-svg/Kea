// Notes that fill in by themselves (Kea 0.161), what the person sees:
//   - NotesList: a store's notes by category, each with edit, pin, move and delete (the folder's window, the sidebar's
//     Notes), past ones dimmed, replaced ones folded away under "Earlier versions";
//   - NotesLine: the quiet line under an answer: "Noted: …" with Undo and Edit, and "Used 3 notes", which opens to list
//     them. No popups (ask-in-sidebar-low-friction).
import { useState } from 'react';
import { BookmarkCheck, ChevronRight, MoreHorizontal, Pencil, Pin, PinOff, Trash2, Undo2, ArrowRightLeft, Check, X } from 'lucide-react';
import { MenuButton } from '../Popover';
import { toast } from '../../store';
import { CATS, isPast, today, type Fact } from '../../lib/notesCore';
import { deleteNote, moveNote, undoNote, updateNote, type NoteRef, type StoreRef } from '../../lib/contextNotes';
import { patchChat, type ChatItem } from './assistantStore';
import '../../styles/notes.css';

const fail = (err: any) => toast(String(err?.message || err), 'error');
const shortDate = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(d.slice(0, 4) !== today().slice(0, 4) ? { year: 'numeric' } : {}) });

export interface MoveTarget {
  label: string;
  store: StoreRef;
}

/** One store's notes (or a folder's, with each file's notes labelled). `storeFor` says which store a note is in. */
export function NotesList({ facts, storeFor, targets, readOnly, onChanged, fileLabel, empty }: { facts: Fact[]; storeFor: (f: Fact) => StoreRef; targets: (f: Fact) => MoveTarget[]; readOnly?: boolean; onChanged(): void; fileLabel?: (f: Fact) => string; empty?: string }) {
  const [showOld, setShowOld] = useState(false);
  const day = today();
  const live = facts.filter((f) => !f.old);
  const old = facts.filter((f) => f.old);
  if (!live.length && !old.length) return empty ? <div className="muted nl-empty">{empty}</div> : null;
  const run = (p: Promise<unknown>) => p.then(onChanged, fail);
  return (
    <div className="nl">
      {CATS.map((c) => {
        const list = live.filter((f) => f.cat === c).sort((a, b) => Number(isPast(a, day)) - Number(isPast(b, day)) || Number(!!b.pin) - Number(!!a.pin));
        if (!list.length) return null;
        return (
          <div key={c} className="nl-group">
            <div className="nl-cat">{c}</div>
            {list.map((f) => (
              <NoteRow key={f.id} f={f} day={day} store={storeFor(f)} targets={targets(f)} readOnly={readOnly} run={run} file={fileLabel?.(f)} />
            ))}
          </div>
        );
      })}
      {old.length > 0 && (
        <div className="nl-group">
          <button className="nl-old-head" onClick={() => setShowOld(!showOld)} aria-expanded={showOld}>
            <ChevronRight size={12} className={showOld ? 'open' : ''} /> Earlier versions ({old.length})
          </button>
          {showOld &&
            old.map((f) => (
              <div key={f.id} className="nl-row old" title="Replaced by a newer note: kept for the record, never given to the AI">
                <span className="nl-text">{f.text}</span>
                {f.at && <span className="nl-meta">{shortDate(f.at)}</span>}
                {!readOnly && (
                  <button className="icon-btn sm nl-act" title="Delete" onClick={() => run(deleteNote(storeFor(f), f.id))}>
                    <X size={12} />
                  </button>
                )}
              </div>
            ))}
        </div>
      )}
    </div>
  );
}

function NoteRow({ f, day, store, targets, readOnly, run, file }: { f: Fact; day: string; store: StoreRef; targets: MoveTarget[]; readOnly?: boolean; run(p: Promise<unknown>): void; file?: string }) {
  const [edit, setEdit] = useState<string | null>(null);
  const past = isPast(f, day);
  const save = () => {
    const t = (edit || '').trim();
    setEdit(null);
    if (t && t !== f.text) run(updateNote(store, f.id, { text: t }));
  };
  const meta = [file, f.until ? (past ? `ended ${shortDate(f.until)}` : `until ${shortDate(f.until)}`) : '', f.by === 'you' ? 'added by you' : ''].filter(Boolean).join(' · ');
  return (
    <div className={`nl-row ${past ? 'past' : ''} ${f.pin ? 'pinned' : ''}`} title={`${f.at ? `Noted ${shortDate(f.at)}` : ''}${f.src ? ` from a ${f.src}` : ''}${past ? '. Past: no longer given to the AI' : ''}`}>
      {edit !== null ? (
        <input className="input sm nl-edit" autoFocus value={edit} onChange={(e) => setEdit(e.target.value)} onKeyDown={(e) => (e.key === 'Enter' ? save() : e.key === 'Escape' && setEdit(null))} onBlur={save} />
      ) : (
        <span className="nl-text">
          {f.pin && <Pin size={11} className="nl-pin" aria-label="Pinned" />}
          {f.text}
          {meta && <span className="nl-meta"> {meta}</span>}
        </span>
      )}
      {!readOnly && edit === null && (
        <span className="nl-acts">
          <button className="icon-btn sm nl-act" title="Edit" onClick={() => setEdit(f.text)}>
            <Pencil size={12} />
          </button>
          <button className={`icon-btn sm nl-act ${f.pin ? 'on' : ''}`} title={f.pin ? 'Unpin' : 'Pin: always give this to the AI'} onClick={() => run(updateNote(store, f.id, { pin: !f.pin }))}>
            {f.pin ? <PinOff size={12} /> : <Pin size={12} />}
          </button>
          <MenuButton
            title="More"
            align="right"
            button={() => (
              <button className="icon-btn sm nl-act">
                <MoreHorizontal size={13} />
              </button>
            )}
          >
            {(close) => (
              <>
                {targets.map((t) => (
                  <button key={t.label} className="menu-item" onClick={() => (close(), run(moveNote(store, f.id, t.store)))}>
                    <ArrowRightLeft size={15} /> Move to {t.label}
                  </button>
                ))}
                {targets.length > 0 && <div className="menu-sep" />}
                <button className="menu-item" onClick={() => (close(), run(deleteNote(store, f.id)))}>
                  <Trash2 size={15} /> Delete
                </button>
              </>
            )}
          </MenuButton>
        </span>
      )}
    </div>
  );
}

/** Under an answer: what it noted (Undo, Edit) and which notes it used. */
export function NotesLine({ it, tabId }: { it: ChatItem; tabId: string }) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const n = it.notes || {};
  const saved = n.saved || [];
  const used = n.used || [];
  const patchRef = (id: string, p: Partial<NoteRef>) => patchChat(tabId, (c) => ({ items: c.items.map((x) => (x.id === it.id ? { ...x, notes: { ...x.notes, saved: (x.notes?.saved || []).map((r) => (r.id === id ? { ...r, ...p } : r)) } } : x)) }));
  const undo = (r: NoteRef) => undoNote(r.store, r.id).then(() => patchRef(r.id, { undone: true }), fail);
  const commit = (r: NoteRef) => {
    const t = draft.trim();
    setEditing(null);
    if (t && t !== r.text) updateNote(r.store, r.id, { text: t }).then(() => patchRef(r.id, { text: t }), fail);
  };
  return (
    <div className="nt-line">
      {saved.map((r) =>
        r.undone ? (
          <div key={r.id} className="nt-noted undone">
            <Undo2 size={12} /> <span>Not kept</span>
          </div>
        ) : editing === r.id ? (
          <div key={r.id} className="nt-noted">
            <BookmarkCheck size={13} />
            <input className="input sm nt-edit" autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => (e.key === 'Enter' ? commit(r) : e.key === 'Escape' && setEditing(null))} />
            <button className="icon-btn sm" title="Save" onClick={() => commit(r)}>
              <Check size={13} />
            </button>
          </div>
        ) : (
          <div key={r.id} className="nt-noted" title={`${r.cat} · ${r.where}${r.replaced ? `. Replaces: “${r.replaced}”` : ''}`}>
            <BookmarkCheck size={13} />
            <span className="nt-text">
              <b>{r.store.scope === 'me' ? 'Noted about you' : r.store.scope === 'project' ? 'Noted for the folder' : 'Noted for this file'}:</b> {r.text}
            </span>
            <button className="nt-btn" onClick={() => undo(r)}>
              Undo
            </button>
            <button className="nt-btn" onClick={() => (setDraft(r.text), setEditing(r.id))}>
              Edit
            </button>
          </div>
        )
      )}
      {!!n.skipped && <div className="nt-skip muted">Left out {n.skipped === 1 ? 'one private detail' : `${n.skipped} private details`} (not kept in notes)</div>}
      {used.length > 0 && (
        <>
          <button className="nt-used" onClick={() => setOpen(!open)} aria-expanded={open}>
            <ChevronRight size={12} className={open ? 'open' : ''} /> Used {used.length} note{used.length === 1 ? '' : 's'}
          </button>
          {open && (
            <ul className="nt-used-list">
              {used.map((r) => (
                <li key={`${r.where}-${r.id}`}>
                  <span className="nt-where">{r.where}</span> {r.text}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
