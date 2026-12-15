// "Your note" (Kea 0.175): the optional last step of a lesson (Tutor.tsx). The student writes what they remember,
// typed or drawn, without the lesson in front of them; "Peek" shows the lesson and the note is saved "with a peek".
// It is saved in the class notebook under the idea's chapter and name (electron/scholar/notes.cjs). Nothing marks it.
// "Check my note" runs only when pressed: Kea says what's right, what's missing and what to fix, and never rewrites
// the note. Skipping is the lesson's own button; "Don't offer this again" turns the step off (Settings → Study).
import { useRef, useState } from 'react';
import { Check, Eye, EyeOff, Keyboard, Loader2, NotebookPen, PenLine, SearchCheck } from 'lucide-react';
import { api } from '../../../lib/api';
import { useSetting, useSettings } from '../../../lib/settings';
import { toast } from '../../../store';
import { canSave, newDraft, peek, type NoteCheck, type NoteInfo, type NoteTarget, type StudyNote } from '../../../lib/studyNotes';
import { LessonText } from '../lesson/LessonText';
import { INK_SIZE, InkPad, type InkPadHandle } from './InkPad';
import '../../../styles/study-notes.css';

const errText = (e: any) => String(e?.message || e || 'It didn’t work.').replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

/** What Kea's check said, in three short lists. */
export function NoteCheckLists({ check }: { check: NoteCheck }) {
  const lists: [string, string[]][] = [
    ['What’s right', check.right],
    ['What’s missing', check.missing],
    ['What to fix', check.wrong],
  ];
  const any = lists.some(([, l]) => l.length);
  return (
    <div className="note-check" role="status" aria-label="Kea’s check of your note">
      <div className="tut-kicker muted small">Kea’s check{check.day ? ` · ${check.day}` : ''}</div>
      {!any && <p className="muted small">Nothing to add.</p>}
      {lists.map(
        ([title, list]) =>
          list.length > 0 && (
            <div key={title} className="note-check-list">
              <b>{title}</b>
              <ul>
                {list.map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            </div>
          )
      )}
    </div>
  );
}

/** A saved note as it is shown back: its words, then its drawing. */
export function NoteView({ note }: { note: StudyNote }) {
  return (
    <div className="note-view">
      {note.text && <div className="note-view-text">{note.text}</div>}
      {note.drawing?.src ? <img className="note-view-drawing" src={note.drawing.src} alt="Your drawing" /> : note.drawing ? <p className="muted small">This note’s drawing isn’t on this computer yet. It arrives with the next sync.</p> : null}
    </div>
  );
}

export function NoteStep({ target, info, peekText, onSaved }: { target: NoteTarget; info: NoteInfo; /** The lesson's ideas, for Peek. */ peekText: { heading: string; text: string }[]; onSaved(note: StudyNote): void }) {
  const [note, setNote] = useState<StudyNote | null>(info.note || null);
  const [draft, setDraft] = useState(() => newDraft(info.note));
  const [strokes, setStrokes] = useState(info.note?.drawing?.strokes.length || 0);
  const [inkDirty, setInkDirty] = useState(false);
  const [dirty, setDirty] = useState(!info.note);
  const [busy, setBusy] = useState<'' | 'save' | 'check'>('');
  const [error, setError] = useState('');
  const pad = useRef<InkPadHandle>(null);
  const offering = useSetting<boolean>('study.notes.offer') !== false;
  const kept = !!note?.drawing && !inkDirty;
  const save = async () => {
    setBusy('save');
    setError('');
    try {
      const png = inkDirty ? pad.current?.png() || null : null;
      const r = await api.scholar.noteSave!(target, { text: draft.text, peek: draft.peeked || (!!note?.peek && !dirty), ...(png ? { drawing: { png, strokes: pad.current!.strokes(), size: INK_SIZE } } : kept ? { keepDrawing: note!.drawing!.file } : {}) });
      if (!r.ok || !r.note) return setError(r.error || 'Kea couldn’t save this note.');
      setNote(r.note);
      setDirty(false);
      setInkDirty(false);
      onSaved(r.note);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy('');
    }
  };
  const check = async () => {
    setBusy('check');
    setError('');
    try {
      const r = await api.scholar.noteCheck!(target);
      if (!r.ok || !r.check) return setError(r.error || 'Kea couldn’t check this note just now. Try again in a moment.');
      setNote((n) => (n ? { ...n, check: r.check! } : n));
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy('');
    }
  };
  const stop = () => {
    useSettings.getState().set({ 'study.notes.offer': false });
    toast('Kea won’t offer a note after lessons. Turn it back on in Settings → Study (Advanced).');
  };
  return (
    <section className="tut-card note-step" data-note-mode={draft.mode} data-note-saved={note && !dirty ? '1' : ''}>
      <div className="tut-kicker muted small">Optional</div>
      <h3>Your note</h3>
      <p className="muted small">
        Write what you remember, without looking back. It’s saved in your “{info.notebook}” notebook under {info.heading}, and nothing marks it.
      </p>
      {info.canSave === false && <p className="muted small">Kea has no notebook folder to save this in. Choose one in Settings → Study.</p>}
      <div className="note-modes" role="tablist" aria-label="How to write the note">
        <button type="button" role="tab" aria-selected={draft.mode === 'type'} className={`tut-chip ${draft.mode === 'type' ? 'on' : ''}`} onClick={() => setDraft({ ...draft, mode: 'type' })}>
          <Keyboard size={12} /> Type
        </button>
        <button type="button" role="tab" aria-selected={draft.mode === 'draw'} className={`tut-chip ${draft.mode === 'draw' ? 'on' : ''}`} onClick={() => setDraft({ ...draft, mode: 'draw' })}>
          <PenLine size={12} /> Draw{strokes > 0 && draft.mode !== 'draw' ? ' ·' : ''}
        </button>
      </div>
      {draft.mode === 'type' && (
        <textarea
          className="input note-text"
          value={draft.text}
          rows={6}
          maxLength={8000}
          placeholder="In your own words: what is this idea, and how would you use it?"
          aria-label="Your note"
          onChange={(e) => (setDraft({ ...draft, text: e.target.value }), setDirty(true))}
          onKeyDown={(e) => e.stopPropagation()}
        />
      )}
      {/* (Kept mounted, so a drawing isn't lost by looking at the typed part.) */}
      <div hidden={draft.mode !== 'draw'}>
        <InkPad ref={pad} initial={info.note?.drawing?.strokes} onChange={(n) => (setStrokes(n), setInkDirty(true), setDirty(true))} />
      </div>
      <div className="note-acts">
        <button className="btn sm primary" disabled={!!busy || !dirty || info.canSave === false || !canSave(draft, strokes, kept)} onClick={save}>
          {busy === 'save' ? <Loader2 size={13} className="spin" /> : <NotebookPen size={13} />} {note && !dirty ? 'Saved' : 'Save to my notebook'}
        </button>
        <button className="btn sm ghost" aria-pressed={draft.peeking} onClick={() => setDraft(peek(draft))} title="Show the lesson under your note. The note is then saved as written “with a peek”.">
          {draft.peeking ? <EyeOff size={13} /> : <Eye size={13} />} {draft.peeking ? 'Hide the lesson' : 'Peek at the lesson'}
        </button>
      </div>
      {draft.peeked && <p className="muted small note-peeked">You peeked, so this note is saved as “with a peek”.</p>}
      {error && (
        <p className="note-error" role="alert">
          {error}
        </p>
      )}
      {note && !dirty && (
        <p className="note-saved" role="status">
          <Check size={13} /> Saved in your “{info.notebook}” notebook, under {info.heading}
          {note.peek ? ' (with a peek)' : ''}.
        </p>
      )}
      {note && (
        <div className="note-acts">
          <button className="btn sm" disabled={!!busy || dirty} onClick={check} title={dirty ? 'Save your note first' : 'Kea reads your note against what you must know for this idea (needs internet)'}>
            {busy === 'check' ? <Loader2 size={13} className="spin" /> : <SearchCheck size={13} />} {busy === 'check' ? 'Checking…' : note.check ? 'Check my note again' : 'Check my note'}
          </button>
          <span className="muted small note-check-why">Kea says what’s right, what’s missing and what to fix. It never rewrites your note.</span>
        </div>
      )}
      {note?.check && !dirty && <NoteCheckLists check={note.check} />}
      {draft.peeking && (
        <div className="note-peek">
          <div className="tut-kicker muted small">The lesson</div>
          {peekText.map((p, i) => (
            <div key={i} className="note-peek-part">
              <b>{p.heading}</b>
              <LessonText className="tc-text" text={p.text} />
            </div>
          ))}
        </div>
      )}
      {offering && (
        <button className="link-btn note-stop" onClick={stop}>
          Don’t offer this again
        </button>
      )}
    </section>
  );
}
