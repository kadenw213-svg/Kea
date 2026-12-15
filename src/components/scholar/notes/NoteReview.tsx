// "Review your notes" (Kea 0.175): cover and recall, with no AI. For each idea that has a note: its name shows, the
// student recalls it (typing is optional and never saved), "Show my note" uncovers the note, then "Got it" or "Not
// quite", which counts on the idea's place on the bar (electron/scholar/conceptStates.cjs). Offered on a test's card
// and its chapters when the test is at most 14 days away, and any time from the notebook.
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Eye, NotebookPen, RotateCcw, X } from 'lucide-react';
import { api } from '../../../lib/api';
import { rate, reviewTally, showNote, startReview, type NoteListItem, type ReviewState, type StudyNote } from '../../../lib/studyNotes';
import { NoteCheckLists, NoteView } from './NoteStep';
import '../../../styles/study-notes.css';

export function NoteReview({ items, onClose }: { items: NoteListItem[]; onClose(): void }) {
  const [state, setState] = useState<ReviewState>(() => startReview(items.length));
  const [recall, setRecall] = useState('');
  const [note, setNote] = useState<StudyNote | null | undefined>(undefined);
  const item = items[state.at];
  const show = () => {
    setState(showNote(state));
    setNote(undefined);
    api.scholar.noteGet!({ code: item.code, chapter: item.chapter, conceptId: item.conceptId }).then((r) => setNote(r?.note || null), () => setNote(null));
  };
  const answer = (got: boolean) => {
    void api.scholar.noteReview!({ code: item.code, chapter: item.chapter, conceptId: item.conceptId }, { got }).catch(() => {});
    setState(rate(state, got));
    setRecall('');
    setNote(undefined);
  };
  const tally = reviewTally(state);
  return createPortal(
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog note-review" role="dialog" aria-label="Review your notes" data-review={state.phase}>
        <div className="note-review-head">
          <b>Review your notes</b>
          {state.phase !== 'done' && (
            <span className="muted small">
              {state.at + 1} of {items.length}
            </span>
          )}
          <span className="grow" />
          <button className="icon-btn sm" title="Close" onClick={onClose}>
            <X size={15} />
          </button>
        </div>
        {state.phase === 'done' ? (
          <div className="note-review-body">
            <h3>{items.length ? 'That’s every note' : 'No notes yet'}</h3>
            {items.length ? (
              <p className="muted">
                {tally.got} got{tally.notQuite ? `, ${tally.notQuite} not quite. The ones that were not quite stay in Learning and come back in practice.` : '.'}
              </p>
            ) : (
              <p className="muted">Write a note at the end of a lesson (Teach me this), and it shows here to review.</p>
            )}
            <div className="dialog-actions">
              {items.length > 0 && (
                <button className="btn" onClick={() => setState(startReview(items.length))}>
                  <RotateCcw size={13} /> Go through them again
                </button>
              )}
              <button className="btn primary" onClick={onClose}>
                Done
              </button>
            </div>
          </div>
        ) : (
          <div className="note-review-body">
            <div className="tut-kicker muted small">{item.label}</div>
            <h3>{item.name}</h3>
            {state.phase === 'covered' ? (
              <>
                <p className="muted">What do you remember about this idea? Say it to yourself, or type it. Then look at your note.</p>
                <textarea className="input note-text" rows={4} value={recall} placeholder="Type it here if that helps. This isn’t saved." aria-label="What you remember" onChange={(e) => setRecall(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
                <div className="dialog-actions">
                  <button className="btn primary" onClick={show}>
                    <Eye size={14} /> Show my note
                  </button>
                </div>
              </>
            ) : (
              <>
                {recall.trim() && (
                  <div className="note-recalled">
                    <div className="tut-kicker muted small">What you remembered</div>
                    <div className="note-view-text">{recall}</div>
                  </div>
                )}
                <div className="tut-kicker muted small">
                  <NotebookPen size={11} /> Your note{item.day ? ` · ${item.day}` : ''}
                </div>
                {note === undefined ? <p className="muted small">Opening your note…</p> : note ? <NoteView note={note} /> : <p className="muted small">Kea couldn’t find this note in your notebook any more.</p>}
                {note?.check && <NoteCheckLists check={note.check} />}
                <div className="dialog-actions note-review-rate">
                  <span className="muted small grow">Did you remember what your note says?</span>
                  <button className="btn" onClick={() => answer(false)}>
                    Not quite
                  </button>
                  <button className="btn primary" onClick={() => answer(true)}>
                    <Check size={14} /> Got it
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

/**
 * The "Review your notes" button: shows only when the class has notes (in `chapters`, when given). `always`: it shows
 * with no notes too (the notebook), and the review then says how to write one.
 */
export function ReviewNotesButton({ code, chapters, always, className = 'btn sm' }: { code: string; chapters?: string[]; always?: boolean; className?: string }) {
  const [items, setItems] = useState<NoteListItem[] | null>(null);
  const [open, setOpen] = useState(false);
  const key = `${code}|${(chapters || []).join('|')}`;
  const load = () => (api.scholar.noteReviewList && code ? api.scholar.noteReviewList(code, chapters || null).then((l) => (setItems(l || []), l || []), () => (setItems([]), [] as NoteListItem[])) : Promise.resolve([] as NoteListItem[]));
  useEffect(() => {
    setItems(null);
    void load();
  }, [key]);
  if (!api.scholar.noteReviewList || !code || (!always && !items?.length)) return null;
  return (
    <>
      <button className={`${className} note-review-btn`} onClick={() => void load().then(() => setOpen(true))} title="Cover and recall: try to remember each idea, then look at your own note">
        <NotebookPen size={13} /> Review your notes{items?.length ? ` (${items.length})` : ''}
      </button>
      {open && items && <NoteReview items={items} onClose={() => setOpen(false)} />}
    </>
  );
}
