// "Teach me this": the loader for the lesson chat (TeachChat.tsx). It asks Kea for the concept's lesson
// (packs/school/main/lesson.cjs open, chunks.cjs: the messages the student already got and where they stopped) and
// hands it to the one panel every host uses: the class page, a class you made, and the drawer beside a question in
// Study. The rest of the lesson is written live by the panel, a message at a time (Kea 0.179).
// A lesson saved by an older Kea arrives in the same shape, read as it is, without an AI call. A new message needs
// internet ("Lessons need internet").
// The questions between messages never count; a finished lesson makes the idea Learning.
import { useEffect, useState } from 'react';
import { api } from '../../../src/core/packs/api/app';
import { uid } from '../../../src/lib/util';
import type { TeachLesson } from '../lib/teachChat';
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
  /** The lesson: the messages the student already got and where they are (the rest is written as they get to it). */
  chunked?: TeachLesson;
  error?: string;
  offline?: boolean;
  fallback?: boolean;
}

const NOT_NOW = 'Kea couldn’t open this lesson just now. Close it and choose Teach me this again in a moment.';
const targetKey = (t: TutorTarget) => [t.code, t.chapter, t.conceptId || '', t.outlineId || '', t.k || '', t.hide ? 'h' : ''].join('|');

export function Tutor({ target, onClose, closeLabel, onFallback, onFinished }: { target: TutorTarget; onClose(): void; closeLabel?: string; /** This isn't something Kea can teach as a concept (no chapter or map): the older lesson takes over. */ onFallback?(): void; /** The lesson was finished (every message passed). */ onFinished?(): void }) {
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
