// The study player's side pane, opened once a question is answered: the Encyclopedia (Wikipedia and the dictionary) for
// any word or idea in it. (No textbook tab: Kea has no generated textbook, owner 2026-12-11.) In the Study stream it's a drawer
// over the right edge (L, or the Encyclopedia button) that never opens by itself. Highlight something after answering
// and "Teach" and "Look up" buttons appear over it. Before answering, all of it waits: a new question closes the pane.
//
// Teach isn't a tab here any more (the Study redesign, 2026-12-03): the lesson takes the stream's own column
// (Teach.tsx TeachStage). The stream registers itself with stage(), and teach() (a highlight's Teach button) goes there.
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { GraduationCap, Lightbulb, Search, Trash2, X, Globe } from 'lucide-react';
import { LookupBody } from '../lookup/LookupPanel';
import type { LookupCard } from '../lookup/lookupStore';
import type { TeachSubject } from './Teach';
import { Tutor, type TutorTarget } from './Tutor';
import { api as keaApi } from '../../lib/api';
import { useSetting, useSettings } from '../../lib/settings';
import { startTeachResize } from './TeachChat';

// Whether Teach can write lessons here (scholar.teachRoute): on Kea's own AI (the default) or the person's own key,
// always (a signed-out account gets a plain "sign in" when it asks); on their own Claude plan, when Claude Code is here
// or Kea's shared Claude can stand in. A Kea without teachRoute (older phone builds) checks for Claude Code itself.
const checkTeach = async () => {
  try {
    const r = await (keaApi as any).scholar?.teachRoute?.();
    if (r) return r.via !== 'none';
    const s = await (keaApi as any).assistant?.planStatus?.();
    return !!(s && s.installed && s.loggedIn);
  } catch {
    return false;
  }
};
export function useClaudeHere() {
  const [ok, setOk] = useState(false);
  const provider = useSetting<string>('assistant.provider');
  const ownOnly = useSetting<boolean>('claude.ownOnly');
  useEffect(() => {
    let live = true;
    checkTeach().then((v) => live && setOk(v));
    return () => {
      live = false;
    };
  }, [provider, ownOnly]);
  return ok;
}

/** Kea for Android (its build marks itself): the simpler phone versions of the shared screens. */
const onPhone = () => !!(window as any).keaPhone;

export type SideTab = 'look' | 'tutor';

/** What the questions can do with the pane. */
export interface StudySide {
  tab: SideTab | null;
  show(tab: SideTab | null): void;
  /** The question on screen isn't answered yet: the pane waits. */
  lock(): void;
  /** Answered: the pane works on this question (its words for the Encyclopedia, it for Teach). */
  answered(text: string, subject: TeachSubject | null): void;
  /** Look this up in the Encyclopedia now. */
  lookUp(text: string): void;
  /** A lesson now: on this highlighted text, or ('') on the whole question (on the stage registered with stage()). */
  teach(text: string): void;
  /** The Study stream's lesson stage: where teach() goes (null: none). */
  stage(go: ((text: string) => void) | null): void;
  /** Teach is offered (the question can be taught: it's one of the class's saved questions). */
  canTeach: boolean;
  /**
   * "Teach me this" (Kea 0.172): the tutor on a concept, in the pane (null closes it). `o.onFallback`: it isn't a
   * concept Kea can teach this way; `o.onClose`: the pane was closed.
   */
  tutor?(target: TutorTarget | null, o?: { onFallback?(): void; onClose?(): void; closeLabel?: string }): void;
  /** What the tutor is open on (null: closed). */
  tutoring?: TutorTarget | null;
  /** The class of the question in front of the student (the notebook beside it follows). */
  course?(id: string): void;
}
export const StudySideContext = createContext<StudySide | null>(null);
export const useStudySide = () => useContext(StudySideContext);

interface Look {
  cards: LookupCard[];
  ask: { text: string; at: number } | null;
  /** The answered question's words: the context that picks a term's meaning. */
  text: string;
}

/** The pane's state, kept by the player while it's open (so lookups stay from question to question). */
export function useStudySideState() {
  const [tab, setTab] = useState<SideTab | null>(null);
  const [locked, setLocked] = useState(false);
  const [look, setLook] = useState<Look>({ cards: [], ask: null, text: '' });
  const [subject, setSubject] = useState<TeachSubject | null>(null);
  const stageRef = useRef<((text: string) => void) | null>(null);
  const lookRoot = useRef<HTMLDivElement | null>(null);
  // The tutor ("Teach me this"): what it is on, and what to do when it closes or can't teach this.
  const [tutor, setTutor] = useState<{ target: TutorTarget; onFallback?(): void; onClose?(): void; closeLabel?: string } | null>(null);
  const closeTutor = () => {
    const t = tutor;
    setTutor(null);
    setTab((x) => (x === 'tutor' ? null : x));
    t?.onClose?.();
  };
  const teachable = useClaudeHere() && !!subject;
  // (The tutor stays through a locked question: on the chapter's page nothing is ever "answered".)
  const shown: SideTab | null = tab === 'tutor' ? (tutor ? 'tutor' : null) : locked ? null : tab;
  const api: StudySide = {
    tab: shown,
    show: setTab,
    // (A new question closes the pane, and it never opens again by itself: Kea 0.127 found the pane reopening on Teach
    // after a miss made every later right answer start a paid lesson. Lessons are on the stage now, never here.)
    lock: () => {
      setLocked(true);
      setTab(null);
      setTutor(null);
    },
    answered: (text, s) => {
      setLocked(false);
      setLook((l) => ({ ...l, text }));
      setSubject(s);
    },
    lookUp: (text) => {
      setTab('look');
      setLook((l) => ({ ...l, ask: { text, at: Date.now() } }));
    },
    teach: (text) => stageRef.current?.(text),
    stage: (go) => {
      stageRef.current = go;
    },
    canTeach: teachable,
    tutor: (target, o) => {
      if (!target) return closeTutor();
      setTutor({ target, ...o });
      setTab('tutor');
    },
    tutoring: tutor?.target || null
  };
  const pane = shown === 'tutor' && tutor ? (
    <aside className="st-reading st-side st-tutor teach-side">
      <Tutor
        target={tutor.target}
        onClose={closeTutor}
        closeLabel={tutor.closeLabel}
        onFallback={() => {
          const t = tutor;
          setTutor(null);
          setTab(null);
          t.onFallback?.();
        }}
      />
    </aside>
  ) : shown ? (
    // The Encyclopedia wears the lesson panel's frame (Kea 0.181, the owner: "make Wikipedia like the AI sidebar"): the
    // same width, the same drag on its left edge (study.teachWidth), and the question moves over for it, never covered.
    <aside className="st-reading st-side st-tutor teach-side look-side">
      <div className="teach-chat" ref={lookRoot}>
        <div className="ai-resize" title="Drag to resize" onPointerDown={(e) => startTeachResize(e, lookRoot.current)} onDoubleClick={() => useSettings.getState().set({ 'study.teachWidth': 0 })} />
        <div className="ai-head as-head">
          <b>
            <Globe size={14} /> Encyclopedia
          </b>
          <span className="look-side-tools">
            {shown === 'look' && look.cards.length > 0 && (
              <button className="icon-btn sm" title="Clear results" onClick={() => setLook((l) => ({ ...l, cards: [] }))}>
                <Trash2 size={15} />
              </button>
            )}
            <button className="icon-btn sm" title="Close (Esc)" onClick={() => setTab(null)}>
              <X size={15} />
            </button>
          </span>
        </div>
        <div className="st-look">
          <LookupBody cards={look.cards} setCards={(f) => setLook((l) => ({ ...l, cards: f(l.cards) }))} selection="" active docText={async () => look.text} ask={look.ask} simple={onPhone()} />
        </div>
      </div>
    </aside>
  ) : null;
  return { api, pane, open: !!shown, close: () => (shown === 'tutor' ? closeTutor() : setTab(null)) };
}

/**
 * The "Look up" button over a highlight inside `root` (the answered question and its explanation). Highlighting on a
 * phone happens without a mouse, so it follows the selection itself rather than mouse-up.
 */
export function LookUpChip({ root, on }: { root: HTMLElement | null; on: boolean }) {
  const side = useStudySide();
  const [hit, setHit] = useState<{ text: string; x: number; y: number } | null>(null);
  useEffect(() => {
    if (!on || !root) return setHit(null);
    const read = () => {
      const sel = window.getSelection();
      const text = sel?.toString().replace(/\s+/g, ' ').trim() || '';
      if (!sel || !sel.rangeCount || !text || text.length > 200 || !root.contains(sel.anchorNode) || !root.contains(sel.focusNode)) return setHit(null);
      const r = sel.getRangeAt(0).getBoundingClientRect();
      // (Nothing to point at when it's scrolled out of sight.)
      if ((!r.width && !r.height) || r.bottom < 0 || r.top > window.innerHeight) return setHit(null);
      // (Under the highlight: a phone puts its own Copy / Select all bar above it.)
      setHit({ text, x: Math.min(window.innerWidth - 60, Math.max(60, r.left + r.width / 2)), y: Math.min(window.innerHeight - 44, r.bottom + 8) });
    };
    let t: ReturnType<typeof setTimeout>;
    const later = () => (clearTimeout(t), (t = setTimeout(read, 120)));
    document.addEventListener('selectionchange', later);
    root.addEventListener('scroll', later, true);
    return () => (clearTimeout(t), document.removeEventListener('selectionchange', later), root.removeEventListener('scroll', later, true));
  }, [root, on]);
  if (!hit || !side) return null;
  const go = (f: () => void) => {
    f();
    window.getSelection()?.removeAllRanges();
    setHit(null);
  };
  return (
    <div
      className="st-lookup-chip"
      style={{ left: hit.x, top: hit.y }}
      // (Pressed without taking the highlight away first.)
      onPointerDown={(e) => e.preventDefault()}
    >
      {side.canTeach && (
        <button className="btn sm primary" onPointerDown={(e) => e.preventDefault()} onClick={() => go(() => side.teach(hit.text))}>
          <GraduationCap size={13} /> Teach
        </button>
      )}
      <button className="btn sm tonal" onPointerDown={(e) => e.preventDefault()} onClick={() => go(() => side.lookUp(hit.text))}>
        {onPhone() ? (
          <>
            <Lightbulb size={13} /> Explain
          </>
        ) : (
          <>
            <Search size={13} /> Look up
          </>
        )}
      </button>
    </div>
  );
}
