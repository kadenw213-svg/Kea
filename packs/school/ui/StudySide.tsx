// The study player's side pane: the tutor ("Teach me this") on a concept. In the Study stream, highlight something in an
// answered question and a "Teach" button appears over it. Before answering, all of it waits: a new question closes
// the pane.
//
// Teach isn't a tab here any more (the Study redesign, 2026-12-03): the lesson takes the stream's own column
// (Teach.tsx TeachStage). The stream registers itself with stage(), and teach() (a highlight's Teach button) goes there.
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { GraduationCap } from 'lucide-react';
import type { TeachSubject } from './Teach';
import { Tutor, type TutorTarget } from './Tutor';
import { api as keaApi } from '../../../src/core/packs/api/app';
import { useSetting } from '../../../src/core/packs/api/settings';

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
  const provider = useSetting<string>('ai.engine');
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

export type SideTab = 'tutor';

/** What the questions can do with the pane. */
export interface StudySide {
  tab: SideTab | null;
  show(tab: SideTab | null): void;
  /** The question on screen isn't answered yet: the pane waits. */
  lock(): void;
  /** Answered: Teach works on this question. */
  answered(subject: TeachSubject | null): void;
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

/** The pane's state, kept by the player while it's open. */
export function useStudySideState() {
  const [tab, setTab] = useState<SideTab | null>(null);
  const [locked, setLocked] = useState(false);
  const [subject, setSubject] = useState<TeachSubject | null>(null);
  const stageRef = useRef<((text: string) => void) | null>(null);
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
    answered: (s) => {
      setLocked(false);
      setSubject(s);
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
  ) : null;
  return { api, pane, open: !!shown, close: () => (shown === 'tutor' ? closeTutor() : setTab(null)) };
}

/**
 * The "Teach" button over a highlight inside `root` (the answered question and its explanation), where Teach can write
 * a lesson. It follows the selection itself rather than mouse-up, so a highlight made from the keyboard gets it too.
 */
export function TeachChip({ root, on }: { root: HTMLElement | null; on: boolean }) {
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
      setHit({ text, x: Math.min(window.innerWidth - 60, Math.max(60, r.left + r.width / 2)), y: Math.min(window.innerHeight - 44, r.bottom + 8) });
    };
    let t: ReturnType<typeof setTimeout>;
    const later = () => (clearTimeout(t), (t = setTimeout(read, 120)));
    document.addEventListener('selectionchange', later);
    root.addEventListener('scroll', later, true);
    return () => (clearTimeout(t), document.removeEventListener('selectionchange', later), root.removeEventListener('scroll', later, true));
  }, [root, on]);
  if (!hit || !side?.canTeach) return null;
  const go = (f: () => void) => {
    f();
    window.getSelection()?.removeAllRanges();
    setHit(null);
  };
  return (
    <div
      className="st-teach-chip"
      style={{ left: hit.x, top: hit.y }}
      // (Pressed without taking the highlight away first.)
      onPointerDown={(e) => e.preventDefault()}
    >
      <button className="btn sm primary" onPointerDown={(e) => e.preventDefault()} onClick={() => go(() => side.teach(hit.text))}>
        <GraduationCap size={13} /> Teach
      </button>
    </div>
  );
}
