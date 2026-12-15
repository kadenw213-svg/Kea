// "Teach me this": the loader for the lesson chat (TeachChat.tsx, Kea 0.178). It asks Kea for the concept's lesson
// (electron/scholar/lesson.cjs open: sections, chunks.cjs) and hands it to the one panel every host uses: the class
// page, a class you made, and the drawer beside a question in Study.
// A lesson saved before 0.178 (a whole lesson, or 0.177's small parts) arrives in the same shape, read as sections,
// without an AI call. A new lesson needs internet ("Lessons need internet").
// Nothing here counts towards what's learned: the questions between sections are practice.
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { uid } from '../../lib/util';
import type { TeachLesson } from '../../lib/teachChat';
import { LessonEnvContext } from './lesson/env';
import { DESKTOP_LESSON_ENV } from './Teach';
import { TeachChat } from './TeachChat';

/** What "Teach me this" was pressed on: a concept of a chapter, or a question (Kea finds its concept). */
export interface TutorTarget {
  code: string;
  chapter: string;
  courseId?: string;
  conceptId?: string;
  /** A made class's concept, by its id in the class outline. */
  outlineId?: string;
  k?: string;
  question?: unknown;
  /** The question isn't answered yet: nothing that would give it away is shown. */
  hide?: boolean;
  answer?: unknown;
  right?: boolean | null;
  dunno?: boolean;
  /** Only a lesson already saved (no AI here): nothing is written. */
  saved?: boolean;
  /** The words at the top while the lesson opens (the concept's name, when it is known already). */
  name?: string;
}
export interface TutorResult {
  concept?: { id: string; name: string; chapter: string; code: string };
  /** The lesson: its sections as they stand (the rest arrives as it is written). */
  chunked?: TeachLesson;
  error?: string;
  offline?: boolean;
  fallback?: boolean;
}

const NOT_NOW = 'Kea couldn’t open this lesson just now. Close it and choose Teach me this again in a moment.';
const targetKey = (t: TutorTarget) => [t.code, t.chapter, t.conceptId || '', t.outlineId || '', t.k || '', t.hide ? 'h' : ''].join('|');

export function Tutor({ target, onClose, closeLabel, onFallback, onFinished }: { target: TutorTarget; onClose(): void; closeLabel?: string; /** This isn't something Kea can teach as a concept (no chapter or map): the older lesson takes over. */ onFallback?(): void; /** The lesson's last button was pressed (before onClose). */ onFinished?(): void }) {
  const [res, setRes] = useState<TutorResult | null>(null);
  const [stage, setStage] = useState('');
  const [tries, setTries] = useState(0);
  const key = targetKey(target);
  useEffect(() => {
    let live = true;
    const id = uid();
    setRes(null);
    setStage('');
    const off = api.scholar.onLesson?.((m) => live && m.id === id && m.stage && setStage(m.stage));
    const { name: _name, ...req } = target;
    (api.scholar.lessonOpen ? api.scholar.lessonOpen(id, req) : Promise.resolve({ fallback: true } as TutorResult))
      .then((r) => {
        if (!live) return;
        if (r?.fallback && onFallback) return onFallback();
        setRes(r?.chunked && r.concept ? r : { error: r?.error || NOT_NOW, offline: !!r?.offline });
      })
      .catch((e) => live && setRes({ error: String(e?.message || e) }));
    return () => {
      live = false;
      off?.();
    };
  }, [key, tries]);
  return (
    <LessonEnvContext.Provider value={DESKTOP_LESSON_ENV}>
      <TeachChat key={`${key}|${tries}`} target={target} res={res} stage={stage} onRetry={() => setTries((n) => n + 1)} onClose={onClose} closeLabel={closeLabel} onFinished={onFinished} />
    </LessonEnvContext.Provider>
  );
}
