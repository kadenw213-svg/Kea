// Study materials: practice exams and flashcard decks. Claude writes a whole set at once, only when the student asks;
// Kea keeps it and shuffles, samples and grades it here, as often as the student likes, with no Claude involved.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, ClipboardList, HelpCircle, Layers, Loader2, RotateCcw, Shuffle, Trash2, X, AlertTriangle, Pencil, Bookmark, Brain, Shapes, FileCheck, Repeat, Headphones } from 'lucide-react';
import { api, StudyCard, StudyHistory, StudyKind, StudyQuestion, StudySet, StudySetFull } from '../../lib/api';
import { toast } from '../../store';
import { MenuButton } from '../Popover';
import { useScholar } from './scholarStore';
import { studyRoute } from './studyIds';
import { Bar, progressOf, span, useLiveRun, useNow } from './ScansView';
import { ReadingContext, ReadingTarget, useMissReading } from './ReadingPane';
import { StudySideContext, useStudySideState } from './StudySide';
import { judgeBlank } from '../../lib/blank';
import { Listen } from './Listen';
import { CardTest, Learn, Match, Review, SetEditor, SpeakButton, StarButton } from './StudyModes';
import { openStudyHub, parseScope, StudyHub } from './StudyHub';
import '../../styles/study.css';
import { MathText } from './MathText';
import { Explanation } from './Explanation';
import { StudyImage } from './StudyImage';
import { StudyStream, parseStream, streamTitle } from './StudyStream';
import { Saved } from './Saved';
import { NotebookButton, NotebookPane } from './Notebook';
import { MasteryView, masteryTitle, parseMasteryId } from './Mastery';
import { useSetting, useSettings } from '../../lib/settings';

// ---------- Shared state ----------
/** Every set, reloaded when Kea says something changed (a set finished) and while one is being made. */
const NO_BOOKS = new Map<string, string>();

export function useStudySets() {
  const version = useScholar((s) => s.version);
  const [sets, setSets] = useState<StudySet[] | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => api.scholar.studyList().then((s) => live && setSets(s));
    load();
    // (A run reports every step; the sets only change when one starts or ends.)
    let wasRunning: boolean | null = null;
    const offs = [
      api.scholar.onRun((r) => {
        if (r.running !== wasRunning) load();
        wasRunning = r.running;
      }),
      api.scholar.onChanged(load)
    ];
    return () => {
      live = false;
      offs.forEach((f) => f());
    };
  }, [version]);
  return sets;
}

/**
 * Whether new sets can be made here (scholar:makeRoute: Kea's own AI needs only the Kea account; the person's own
 * Claude plan needs Claude Code), and why not. Asked again whenever the AI setting changes or Kea comes back into view.
 */
let makeWhy = '';
export const cantMakeWhy = () => makeWhy || 'Sign in to your Kea account (top right) to make study sets.';
export function useCanMake() {
  const [ok, setOk] = useState<boolean | null>(null);
  const provider = useSetting<string>('assistant.provider');
  const ownOnly = useSetting<boolean>('claude.ownOnly');
  useEffect(() => {
    let live = true;
    const ask = () =>
      (api.scholar.makeRoute
        ? api.scholar.makeRoute().then((r) => ((makeWhy = r.why || ''), r.ok))
        : api.scholar.check().then((c) => !!(c.claude && c.account?.loggedIn && c.engineReady))
      )
        .then((v) => live && setOk(v))
        .catch(() => live && setOk(false));
    ask();
    window.addEventListener('focus', ask);
    return () => {
      live = false;
      window.removeEventListener('focus', ask);
    };
  }, [provider, ownOnly]);
  return ok;
}

export const openStudySet = (id: string) => useScholar.getState().set({ study: id });

const SIZES: Record<StudyKind, number[]> = { exam: [25, 50, 100], cards: [30, 60, 100] };
const pct = (f: number | null) => (f == null ? '' : `${Math.round(f * 100)}%`);
const madeOn = (at: string) => new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

type Target = { itemId?: string; chapters?: string[] };
type Mode = 'mix' | 'saved' | 'new';

async function make(kind: StudyKind, courseId: string, count: number, target: Target, mode: Mode = 'mix') {
  try {
    const id = await api.scholar.studyMake({ kind, courseId, count, mode, ...target });
    useScholar.getState().set({ version: useScholar.getState().version + 1 });
    // From saved questions it's ready now: open it.
    if (mode === 'saved') openStudySet(id);
    else toast(`Making your ${kind === 'exam' ? 'practice exam' : 'flashcards'}. It's usually ready in a minute or two.`, 'success');
  } catch (err: any) {
    toast(err.message, 'error');
  }
}

/** Share of a mixed set that's reused (the rest is new): matches the main process. */
const REUSE = 0.6;

/** The menu: a set from saved questions (instant, no Claude), or a new one that reuses some and adds new ones. */
export function MakeMenu({ kind, courseId, target, canMake, close }: { kind: StudyKind; courseId: string; target: Target; canMake: boolean | null; close(): void }) {
  const [saved, setSaved] = useState<number | null>(null);
  useEffect(() => {
    api.scholar.studySaved({ kind, courseId, ...target }).then((r) => setSaved(r.count)).catch(() => setSaved(0));
  }, []);
  const noun = kind === 'exam' ? 'questions' : 'cards';
  const go = (n: number, mode: Mode) => (close(), make(kind, courseId, n, target, mode));
  const fromSaved = saved ? [10, 25, 50].filter((n) => n < saved) : [];
  return (
    <>
      {saved != null && saved >= 5 && (
        <>
          <div className="st-menu-label">From your {saved} saved {noun} · ready now</div>
          {fromSaved.map((n) => (
            <button key={n} className="menu-item" onClick={() => go(n, 'saved')}>
              {n} saved {noun}
            </button>
          ))}
          <button className="menu-item" onClick={() => go(saved, 'saved')}>
            All {saved} saved {noun}
          </button>
          <div className="menu-sep" />
        </>
      )}
      <div className="st-menu-label">{saved ? `New set (adds new ${noun} to your saved ones)` : kind === 'exam' ? 'Exam-style questions, with answers' : 'Cards'}</div>
      {SIZES[kind].map((n) => {
        const reuse = Math.min(saved || 0, Math.floor(n * REUSE));
        return (
          <button key={n} className="menu-item" disabled={canMake === false} title={canMake === false ? cantMakeWhy() : undefined} onClick={() => go(n, 'mix')}>
            {n} {noun}
            {reuse > 0 && (
              <span className="muted st-menu-note">
                {reuse} saved + {n - reuse} new
              </span>
            )}
          </button>
        );
      })}
    </>
  );
}

function MakeButton({ kind, disabled, canMake, courseId, target, label }: { kind: StudyKind; disabled: boolean; canMake: boolean | null; courseId: string; target: Target; label?: string }) {
  return (
    <MenuButton
      button={() => (
        <button className="btn sm" disabled={disabled}>
          {kind === 'exam' ? <ClipboardList size={14} /> : <Layers size={14} />} {label || (kind === 'exam' ? 'Practice exam' : 'Flashcards')}
        </button>
      )}
    >
      {(close) => <MakeMenu kind={kind} courseId={courseId} target={target} canMake={canMake} close={close} />}
    </MenuButton>
  );
}

/** A set being made: a bar with the time left, or its place in line. */
function MakingProgress({ id }: { id: string }) {
  const { run, queue } = useLiveRun();
  const mine = run && run.arg.split(/\s+/)[0] === id ? run : null;
  const now = useNow(!!mine);
  if (mine) {
    const p = progressOf(mine, [], now);
    return (
      <div className="st-progress">
        <Bar value={p.overall} />
        <span className="muted">
          {mine.phase === 'claude' ? `About ${span(p.left)} left` : mine.step || 'Getting ready…'} · {Math.round(p.overall * 100)}%
        </span>
      </div>
    );
  }
  const at = queue.findIndex((q) => q.arg.split(/\s+/)[0] === id);
  if (at >= 0) {
    const wait = (run ? progressOf(run, [], now).left : 0) + queue.slice(0, at).reduce((n, q) => n + (q.expectedMs || 0), 0) + (queue[at].expectedMs || 0);
    return (
      <div className="st-progress">
        <Bar value={0.02} />
        <span className="muted">
          Waiting for {at + (run ? 1 : 0)} scan{at + (run ? 1 : 0) === 1 ? '' : 's'} ahead · ready in about {span(wait)}
        </span>
      </div>
    );
  }
  return null;
}

export function SetRow({ s, showCourse = false }: { s: StudySet; showCourse?: boolean }) {
  const [sure, setSure] = useState(false);
  const Icon = s.kind === 'exam' ? ClipboardList : Layers;
  const meta =
    s.status === 'making'
      ? (s as any).waiting || 'Being made…'
      : s.status === 'failed'
        ? s.error || 'Didn’t work'
        : [
            `${s.count} ${s.kind === 'exam' ? 'questions' : 'cards'}${s.source === 'saved' ? ', from saved ones' : s.reused ? ` (${s.reused} saved, ${s.count - s.reused} new)` : ''}`,
            s.source === 'mine' && s.editedAt && s.editedAt.slice(0, 10) !== s.createdAt.slice(0, 10) ? `edited ${madeOn(s.editedAt)}` : `made ${madeOn(s.createdAt)}`,
            // (A Study stream's bucket has no score: it never ends.)
            s.kind === 'exam' && s.best != null && !s.id.startsWith('stream-') ? `best ${pct(s.best)} (${s.attempts} tr${s.attempts === 1 ? 'y' : 'ies'})` : '',
            s.kind === 'cards' && s.known ? `${s.known} known` : ''
          ]
            .filter(Boolean)
            .join(' · ');
  return (
    <div className={`st-row ${s.status}`}>
      {s.status === 'making' ? <Loader2 size={16} className="spin" /> : s.status === 'failed' ? <AlertTriangle size={16} /> : <Icon size={16} />}
      <div className="st-text">
        <div className="st-title">
          {showCourse && <span className="st-code">{s.courseCode}</span>}
          {s.itemTitle || (s.chapters.length > 2 ? `Chapters ${s.chapters.map((c) => c.replace(/^Chapter /, '')).join(', ')}` : s.title.replace(/^(Practice exam|Flashcards): /, ''))}
        </div>
        <div className="muted st-meta">
          {s.kind === 'exam' ? 'Practice exam' : s.source === 'mine' ? 'Your set' : 'Flashcards'} · {meta}
        </div>
        {s.status === 'making' && <MakingProgress id={s.id} />}
      </div>
      {s.status === 'ready' && s.source === 'mine' && (
        <button className="icon-btn sm" title="Edit" onClick={() => openStudySet(`edit:${s.id}`)}>
          <Pencil size={14} />
        </button>
      )}
      {s.status === 'ready' && (
        <button className="btn sm tonal" onClick={() => openStudySet(s.id)}>
          {s.kind === 'exam' ? 'Take' : 'Study'}
        </button>
      )}
      {/* (A set asked for on the phone can be removed while it waits for the computer.) */}
      {(s.status !== 'making' || (s as any).phone) &&
        (sure ? (
          <button className="btn sm danger" onClick={() => api.scholar.studyDelete(s.id).then(() => useScholar.getState().set({ version: useScholar.getState().version + 1 }))} onMouseLeave={() => setSure(false)}>
            Delete?
          </button>
        ) : (
          <button className="icon-btn sm" title="Delete" onClick={() => setSure(true)}>
            <Trash2 size={14} />
          </button>
        ))}
    </div>
  );
}

/**
 * Practice for one test or assignment, or for chapters: the sets already made for it (with scores), and buttons to make
 * another practice exam or deck.
 */
export function PracticeBox({ courseId, itemId, chapters, title = 'Practice' }: { courseId: string; itemId?: string; chapters?: string[]; title?: string }) {
  const sets = useStudySets();
  const canMake = useCanMake();
  const key = (chapters || []).join('|');
  const mine = (sets || []).filter((s) => s.courseId === courseId && (itemId ? s.itemId === itemId : !s.itemId && s.chapters.join('|') === key));
  const target = itemId ? { itemId } : { chapters };
  return (
    <section className="st-box">
      <div className="tb-h">{title}</div>
      {mine.length > 0 && (
        <div className="st-list">
          {mine.map((s) => (
            <SetRow key={s.id} s={s} />
          ))}
        </div>
      )}
      <div className="st-make">
        <MakeButton kind="exam" disabled={false} canMake={canMake} courseId={courseId} target={target} label={mine.some((s) => s.kind === 'exam') ? 'Another practice exam' : undefined} />
        <MakeButton kind="cards" disabled={false} canMake={canMake} courseId={courseId} target={target} label={mine.some((s) => s.kind === 'cards') ? 'More flashcards' : undefined} />
      </div>
      {!mine.length && <div className="muted st-hint">Written once from your chapters and the class's review sheets, then shuffled into a new exam every time you take it.</div>}
    </section>
  );
}

// ---------- Taking a set ----------
type DeckMode = 'cards' | 'learn' | 'test' | 'match' | 'listen';
const DECK_MODES: [DeckMode, string, typeof Layers][] = [
  ['cards', 'Flashcards', Layers],
  ['learn', 'Learn', Brain],
  ['test', 'Test', FileCheck],
  ['match', 'Match', Shapes],
  ['listen', 'Listen', Headphones]
];

/**
 * The full-window player. `id` is a set's id, or "review:<courseId|all>" for spaced review, or "edit:<id>",
 * "edit:new" and "edit:import" for the set editor.
 */
export function StudyPlayer({ id: fullId, onClose }: { id: string; onClose(): void }) {
  // ("<set id>#learn" opens a deck at Learn, "#match" at Match: the Study page's buttons.)
  const [id, startMode] = fullId.split('#') as [string, DeckMode | undefined];
  const [set, setSet] = useState<StudySetFull | null>(null);
  const [mode, setMode] = useState<DeckMode>(startMode || 'cards');
  const hub = studyRoute(id).kind === 'page' ? parseScope(id) : null;
  // "stream:<scope>": the Study stream; "saved:<courseId|all>": the bookmarked questions.
  const stream = id.startsWith('stream:') ? parseStream(id) : null;
  const saved = id.startsWith('saved:') ? id.slice(6) : null;
  // (Kea 0.118: the readings Kea used to write are gone, so there is no book beside the questions: Teach and the
  // Encyclopedia are the side pane.)
  const pdfs = NO_BOOKS;
  const [reading, setReading] = useState<ReadingTarget | null>(null);
  const [pdfCourse, setPdfCourse] = useState('');
  // "review:<courseId|all>" or "review:<courseId>:<chapters>" (one chapter's or one test's review).
  const reviewParts = id.startsWith('review:') ? id.slice(7).split(':') : null;
  const review = reviewParts ? reviewParts[0] : null;
  const reviewChapters = reviewParts?.[1] ? decodeURIComponent(reviewParts[1]).split('|').filter(Boolean) : [];
  const reviewSections = reviewParts?.[2] ? decodeURIComponent(reviewParts[2]).split('|').filter(Boolean) : [];
  const edit = id.startsWith('edit:') ? id.slice(5) : null;
  // "mastery:learn:…" and "mastery:test:…": a made-by-you class, studied by mastery (Mastery.tsx).
  const mastery = id.startsWith('mastery:') ? parseMasteryId(id) : null;
  useEffect(() => {
    setSet(null);
    setMode(startMode || 'cards');
    if (hub) setPdfCourse(hub.courseId);
    if (stream) setPdfCourse(stream.courseId);
    if (mastery) setPdfCourse(mastery.courseId);
    if (review != null || edit != null || hub || stream || saved != null || mastery) return;
    const asCards = id.startsWith('qcards:');
    api.scholar.studyGet(asCards ? id.slice(7) : id).then((s) => {
      if (!s) return onClose();
      setSet(asCards ? questionCards(s) : s);
      if (s.courseId) setPdfCourse(s.courseId);
    });
  }, [fullId]);
  // Teach and the Encyclopedia beside the questions (in the stream, once each question is answered).
  const side = useStudySideState(pdfs, reading, setReading);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && (side.open ? side.close() : onClose());
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [side.open]);
  const streaming = !!stream || (!!set && set.kind === 'exam');
  // The notebook beside the questions (not on the Study page or in the set editor); open or closed is remembered.
  const notebookHere = !hub && edit == null;
  const notebookOpen = useSetting<boolean>('study.notebook.open') === true && notebookHere;
  const notebookSide = useSetting<string>('study.notebook.side') === 'right' ? 'right' : 'left';
  const toggleNotebook = () => useSettings.getState().set({ 'study.notebook.open': !notebookOpen });
  const notebook = notebookOpen ? <NotebookPane courseId={pdfCourse || review || saved || ''} side={notebookSide} onClose={toggleNotebook} /> : null;
  const title = mastery ? masteryTitle(mastery) : stream ? (stream.title ? [stream.code, stream.title].filter(Boolean).join(" · ") : streamTitle(stream.code, stream.chapters, stream.bookmarks, !!stream.weak?.length)) : saved != null ? 'Saved' : set?.kind === 'exam' ? streamTitle(set.courseCode, set.itemTitle ? [set.itemTitle] : set.chapters) : hub ? 'Study' : review != null ? 'Review' : edit != null ? (edit === 'new' || edit === 'import' ? 'New set' : 'Edit set') : set?.title || '';
  const body = mastery ? (
    <MasteryView id={id} onClose={onClose} />
  ) : stream ? (
    <StudyStream scope={stream} />
  ) : saved != null ? (
    <Saved courseId={saved === 'all' ? '' : saved} />
  ) : hub ? (
    <StudyHub scope={hub} />
  ) : review != null ? (
      <Review courseId={review === 'all' ? '' : review} chapters={reviewChapters} sections={reviewSections} />
    ) : edit != null ? (
      <SetEditor id={edit === 'new' || edit === 'import' ? undefined : edit} startWithImport={edit === 'import'} onClose={onClose} />
    ) : !set ? (
      <div className="spinner" />
    ) : set.kind === 'exam' ? (
      // (Exam, the scored practice exam, stays for graded quizzes later; a saved set is studied as a stream now.)
      <StudyStream set={set} />
    ) : mode === 'learn' ? (
      <Learn set={set} />
    ) : mode === 'test' ? (
      <CardTest set={set} />
    ) : mode === 'match' ? (
      <Match set={set} />
    ) : mode === 'listen' ? (
      <Listen set={set} />
    ) : (
      <Cards set={set} />
    );
  return (
    <ReadingContext.Provider value={{ has: (ch) => !!ch && pdfs.has(ch), open: (t) => (setReading(t), side.api.show('book')), current: side.api.tab === 'book' ? reading : null, course: (cid) => cid !== pdfCourse && (setReading(null), setPdfCourse(cid)) }}>
      <StudySideContext.Provider value={side.api}>
      <div className={`st-player ${side.open ? 'with-reading' : ''} ${streaming ? 'streaming' : ''} ${notebook ? 'with-notebook' : ''}`}>
        <div className="st-player-head">
          {!streaming && (
            <button className="icon-btn" onClick={onClose} title="Close (Esc)">
              <X size={18} />
            </button>
          )}
          <div className="st-player-title">{title}</div>
          {notebookHere && <NotebookButton open={notebookOpen} onClick={toggleNotebook} />}
          {streaming && (
            <button className="btn sm st-exit" onClick={onClose} title="Exit (Esc)">
              Exit
            </button>
          )}
          {set?.kind === 'cards' && (
            <div className="st-seg st-modes">
              {DECK_MODES.map(([m, label, Icon]) => (
                <button key={m} className={mode === m ? 'on' : ''} onClick={() => setMode(m)}>
                  <Icon size={13} /> {label}
                </button>
              ))}
            </div>
          )}
          {set?.source === 'mine' && (
            <button className="btn sm" onClick={() => useScholar.getState().set({ study: `edit:${set.id}` })}>
              <Pencil size={13} /> Edit
            </button>
          )}
        </div>
        <div className="st-player-body">
          {notebookSide === 'left' && notebook}
          <div className="st-main">{body}</div>
          {notebookSide === 'right' && notebook}
          {side.pane}
        </div>
      </div>
      </StudySideContext.Provider>
    </ReadingContext.Provider>
  );
}

export function shuffle<T>(a: T[]): T[] {
  const b = [...a];
  for (let i = b.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [b[i], b[j]] = [b[j], b[i]];
  }
  return b;
}

/** A question as shown: choices in a fresh order, with the stored answer mapped to it. */
export interface Shown {
  q: StudyQuestion;
  order: number[]; // shown position → original choice index
}
export type Answer = number | number[] | boolean | string | null;
/** A question ready to show: choices (or a matching question's right sides) in a fresh order. */
export const showQuestion = (q: StudyQuestion): Shown => ({ q, order: 'choices' in q ? shuffle(q.choices.map((_, i) => i)) : q.type === 'match' ? shuffle(q.pairs.map((_, i) => i)) : [] });

const SUPERSCRIPT: Record<string, string> = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁻': '-', '⁺': '+' };

/**
 * The number a typed answer starts with, its unit or words after it ignored: "−5.0" (any minus sign), "1,250.5",
 * "6.02×10^23", "6.02 x 10^(23)", "6.02×10²³", "1.2e-3", "1.2E3", "1/2", "2.45 mole", "12 seconds", "$8,000",
 * "x = 4". Null when it doesn't start with a number.
 */
export function parseNumber(s: string): number | null {
  let t = String(s ?? '')
    .trim()
    .replace(/[−‒–—﹣－]/g, '-')
    .replace(/[   ]/g, ' ')
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺]+/g, (m) => `^${[...m].map((c) => SUPERSCRIPT[c]).join('')}`)
    // (What can come before the number: "x = ", "≈", a currency sign.)
    .replace(/^[A-Za-z][\w]*\s*=\s*/, '')
    .replace(/^[~≈]\s*/, '');
  let sign = 1;
  const signed = /^([+-])\s*/.exec(t);
  if (signed) (sign = signed[1] === '-' ? -1 : 1), (t = t.slice(signed[0].length));
  t = t.replace(/^[$€£¥]\s*/, '');
  // Thousands commas only in groups of three ("1,250.5"); otherwise a comma ends the number.
  const m = /^(\d{1,3}(?:,\d{3})+(?:\.\d*)?|\d+(?:\.\d*)?|\.\d+)/.exec(t);
  if (!m) return null;
  let n = Number(m[1].replace(/,/g, ''));
  let rest = t.slice(m[0].length);
  // A comma that isn't thousands grouping ("1,5"): too unclear to read as a number.
  if (/^,\d/.test(rest)) return null;
  let x: RegExpExecArray | null;
  if ((x = /^[eE]([+-]?\d+)/.exec(rest))) {
    n *= 10 ** Number(x[1]);
    rest = rest.slice(x[0].length);
  } else if ((x = /^\s*(?:[x×*·]|\\times|\\cdot)\s*10\s*(?:\^|\*\*)\s*(?:\(\s*([+-]?\d+)\s*\)|\{\s*([+-]?\d+)\s*\}|([+-]?\d+))/i.exec(rest))) {
    n *= 10 ** Number(x[1] ?? x[2] ?? x[3]);
    rest = rest.slice(x[0].length);
  } else if ((x = /^\s*(?:\^|\*\*)\s*(?:\(\s*([+-]?\d+(?:\.\d+)?)\s*\)|([+-]?\d+(?:\.\d+)?))/.exec(rest))) {
    n **= Number(x[1] ?? x[2]);
    rest = rest.slice(x[0].length);
  } else if ((x = /^\s*\/\s*(\d+(?:\.\d+)?|\.\d+)(?![\d,])/.exec(rest))) {
    const d = Number(x[1]);
    if (!d) return null;
    n /= d;
  }
  n *= sign;
  return Number.isFinite(n) ? n : null;
}

/**
 * Right or wrong (short answers are marked by the student: null until then; a blank is marked by judgeBlank, null while
 * it decides, and the student can overrule it).
 */
export function grade(s: Shown, a: Answer, self?: boolean, judged?: boolean): boolean | null {
  const q = s.q;
  if (q.type === 'blank') return self ?? judged ?? null;
  if (q.type === 'mc') return typeof a === 'number' && s.order[a] === q.answer;
  if (q.type === 'multi') {
    if (!Array.isArray(a)) return false;
    const got = a.map((i) => s.order[i]).sort();
    return got.length === q.answer.length && got.every((x, i) => x === q.answer[i]);
  }
  if (q.type === 'tf') return a === q.answer;
  // (Matching: for each term, the shown position of what was picked for it.)
  if (q.type === 'match') return Array.isArray(a) && q.pairs.every((_, i) => typeof a[i] === 'number' && a[i] >= 0 && s.order[a[i]] === i);
  if (q.type === 'num') {
    const n = typeof a === 'string' ? parseNumber(a) : null;
    return n != null && Math.abs(n - q.answer) <= q.tolerance + 1e-12;
  }
  return self ?? null;
}

/**
 * Which questions a practice exam asks: ones missed last time first, then ones never tried, then the longest since
 * last seen, with some chance in it; ones right every time and seen lately come last, so a bank isn't repeated
 * question for question but misses come back. Then shuffled.
 */
function choose(all: StudyQuestion[], n: number, history: Record<string, StudyHistory>) {
  const now = Date.now();
  const score = (q: StudyQuestion) => {
    const h = q.k ? history[q.k] : undefined;
    if (!h) return 3 + Math.random();
    const days = (now - Date.parse(h.last)) / 864e5;
    return (h.lastRight === false ? 4 : 1 - h.right / Math.max(1, h.seen)) + Math.min(2, days / 7) + Math.random() * 0.75;
  };
  return shuffle(
    all
      .map((q) => ({ q, s: score(q) }))
      .sort((a, b) => b.s - a.s)
      .slice(0, n)
      .map((x) => x.q)
  );
}

/** `auto`: opened from the Study page, already sized: start at once, answers at the end or after each question. */
export function Exam({ set, auto }: { set: StudySetFull; auto?: 'end' | 'instant' }) {
  const all = set.questions || [];
  const [n, setN] = useState(auto ? all.length : Math.min(all.length, 25));
  // (One question at a time unless the exam was opened to give answers at the end.)
  const [instant, setInstant] = useState(auto !== 'end');
  const [run, setRun] = useState<Shown[] | null>(null);
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [selfMarks, setSelfMarks] = useState<(boolean | undefined)[]>([]);
  const [judged, setJudged] = useState<(boolean | undefined)[]>([]);
  const [checked, setChecked] = useState<boolean[]>([]);
  /** Questions answered "I don't know": missed, with the answer and its walkthrough shown straight away. */
  const [dunno, setDunno] = useState<boolean[]>([]);
  const [submitted, setSubmitted] = useState(false);
  const [saved, setSaved] = useState(false);
  /** After each question: the one on screen (one at a time, checked, then Next). */
  const [cur, setCur] = useState(0);

  const start = () => {
    // (The exam before this one, if it wasn't saved yet.)
    persist();
    const picked = choose(all, n, set.history || {});
    setRun(picked.map(showQuestion));
    setAnswers(picked.map(() => null));
    setSelfMarks([]);
    setJudged([]);
    setChecked([]);
    setDunno([]);
    setSubmitted(false);
    setSaved(false);
    setCur(0);
  };
  useEffect(() => {
    if (auto && all.length) start();
  }, [set.id]);
  const results = useMemo(() => (run ? run.map((s, i) => (dunno[i] ? false : grade(s, answers[i], selfMarks[i], judged[i]))) : []), [run, answers, selfMarks, judged, dunno]);
  const dontKnow = (i: number) => {
    setDunno((p) => {
      const c = [...p];
      c[i] = true;
      return c;
    });
    setChecked((p) => {
      const c = [...p];
      c[i] = true;
      return c;
    });
  };
  // Blanks are marked as they're revealed: Kea's own matching, then the local model for anything it can't place.
  useEffect(() => {
    if (!run) return;
    run.forEach((s, i) => {
      const q = s.q;
      if (q.type !== 'blank' || dunno[i] || judged[i] !== undefined || !(submitted || checked[i])) return;
      judgeBlank(typeof answers[i] === 'string' ? (answers[i] as string) : '', q.answer, q.accept || [], q.q).then((ok) =>
        setJudged((p) => {
          const c = [...p];
          c[i] = ok;
          return c;
        })
      );
    });
  }, [run, submitted, checked]);
  const score = results.filter((r) => r === true).length;
  const unmarked = results.filter((r) => r === null).length;
  // Save the attempt once, with what's marked: as soon as everything is marked after Finish, or otherwise when the exam
  // closes, a new one starts, or the window goes (an unmarked written answer, or an unanswered question of an exam not
  // finished, counts neither way). A miss on a question whose stored answer may be wrong isn't recorded as a miss.
  const latest = useRef({ id: set.id, run, answers, results, submitted, saved, dunno });
  latest.current = { id: set.id, run, answers, results, submitted, saved, dunno };
  const persist = () => {
    const { id, run: r, answers: ans, results: res, submitted: done, saved: was, dunno: idk } = latest.current;
    if (!r || was) return;
    const given = (a: Answer) => a !== null && a !== '' && !(Array.isArray(a) && !a.length);
    const items: [string, boolean | null][] = [];
    r.forEach((s, i) => {
      if (!s.q.k || (!done && !given(ans[i]) && !idk[i])) return;
      const ok = res[i] === false && s.q.answerDisputed ? null : res[i];
      items.push([s.q.k, ok ?? null]);
    });
    if (!items.length || (!done && !items.some(([, ok]) => ok != null))) return;
    latest.current.saved = true;
    setSaved(true);
    const marked = items.filter(([, ok]) => ok != null);
    api.scholar.studyAttempt(id, { score: marked.filter(([, ok]) => ok).length, total: marked.length, n: r.length, items });
  };
  useEffect(() => {
    if (submitted && !saved && run && unmarked === 0) persist();
  }, [submitted, unmarked, saved]);
  useEffect(() => {
    const gone = () => persist();
    window.addEventListener('beforeunload', gone);
    return () => (window.removeEventListener('beforeunload', gone), persist());
  }, []);

  if (!run) {
    const counts = [10, 25, 50, all.length].filter((x, i, a) => x <= all.length && a.indexOf(x) === i);
    return (
      <div className="st-setup">
        <h2>{all.length} questions in this set</h2>
        <p className="muted">Each practice exam asks the questions you missed or haven't seen in a while first, with the choices in a new order.</p>
        <div className="st-setup-row">
          <span>Questions</span>
          <div className="st-seg">
            {counts.map((c) => (
              <button key={c} className={n === c ? 'on' : ''} onClick={() => setN(c)}>
                {c === all.length ? `All ${c}` : c}
              </button>
            ))}
          </div>
        </div>
        <div className="st-setup-row">
          <span>Answers</span>
          <div className="st-seg">
            <button className={instant ? 'on' : ''} onClick={() => setInstant(true)}>
              After each question
            </button>
            <button className={!instant ? 'on' : ''} onClick={() => setInstant(false)}>
              At the end, like an exam
            </button>
          </div>
        </div>
        <button className="btn primary" onClick={start}>
          Start
        </button>
      </div>
    );
  }

  const setAnswer = (i: number, a: Answer) => !submitted && !checked[i] && setAnswers((p) => p.map((x, k) => (k === i ? a : x)));
  const given = (a: Answer) => a !== null && a !== '' && !(Array.isArray(a) && !a.length);
  const answered = answers.filter(given).length;
  const finish = () => (setSubmitted(true), document.querySelector('.st-main')?.scrollTo({ top: 0, behavior: 'smooth' }));
  if (instant && !submitted)
    return (
      <OneAtATime
        run={run}
        cur={cur}
        answers={answers}
        results={results}
        checked={checked}
        setAnswer={setAnswer}
        onSelf={(i, ok) =>
          setSelfMarks((p) => {
            const c = [...p];
            c[i] = ok;
            return c;
          })
        }
        check={(i) =>
          setChecked((p) => {
            const c = [...p];
            c[i] = true;
            return c;
          })
        }
        go={(i) => (setCur(i), document.querySelector('.st-main')?.scrollTo({ top: 0 }))}
        dontKnow={dontKnow}
        dunno={dunno}
        finish={finish}
        finishEarly={() => {
          // (Only the questions checked so far count: the rest weren't tried.)
          const keep = run.map((_, i) => i).filter((i) => checked[i]);
          setRun(keep.map((i) => run[i]));
          setAnswers(keep.map((i) => answers[i]));
          setSelfMarks(keep.map((i) => selfMarks[i]));
          setJudged(keep.map((i) => judged[i]));
          setDunno(keep.map((i) => dunno[i]));
          setChecked(keep.map(() => true));
          finish();
        }}
        given={given}
      />
    );
  return (
    <div className="st-exam">
      {submitted && (
        <div className="st-score">
          <div className="st-score-big">{unmarked ? `${score}/${run.length - unmarked}` : `${Math.round((score / run.length) * 100)}%`}</div>
          <div>
            <b>
              {score} of {run.length} right
            </b>
            {unmarked > 0 && <div className="muted">Mark your {unmarked} written answer{unmarked === 1 ? '' : 's'} below to finish.</div>}
          </div>
          <button className="btn tonal" onClick={start}>
            <RotateCcw size={14} /> New practice exam
          </button>
        </div>
      )}
      {run.map((s, i) => (
        <QuestionCard
          key={i}
          num={i + 1}
          s={s}
          answer={answers[i]}
          setAnswer={(a) => setAnswer(i, a)}
          reveal={submitted || !!checked[i]}
          result={results[i]}
          dunno={!!dunno[i]}
          onDontKnow={!submitted && !checked[i] ? () => dontKnow(i) : undefined}
          onSelf={(ok) => setSelfMarks((p) => {
            const c = [...p];
            c[i] = ok;
            return c;
          })}
          onCheck={instant && !checked[i] && !submitted ? () => setChecked((p) => {
            const c = [...p];
            c[i] = true;
            return c;
          }) : undefined}
        />
      ))}
      {!submitted && (
        <div className="st-submit">
          <span className="muted">
            {answered} of {run.length} answered
          </span>
          <button className="btn primary" onClick={finish}>
            Finish and see my score
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Answers after each question: one question on screen. Check marks it (the card turns green or red and the explanation
 * opens), then Next; the dots along the top jump back to any question. Enter checks, then goes on.
 */
function OneAtATime({ run, cur, answers, results, checked, setAnswer, onSelf, check, go, finish, finishEarly, given, dontKnow, dunno }: { run: Shown[]; cur: number; answers: Answer[]; results: (boolean | null)[]; checked: boolean[]; setAnswer(i: number, a: Answer): void; onSelf(i: number, ok: boolean): void; check(i: number): void; go(i: number): void; finish(): void; finishEarly(): void; given(a: Answer): boolean; dontKnow(i: number): void; dunno: boolean[] }) {
  const s = run[cur];
  const done = !!checked[cur];
  const last = cur === run.length - 1;
  const right = results.filter((r, i) => checked[i] && r === true).length;
  const marked = checked.filter(Boolean).length;
  const next = () => {
    const after = run.findIndex((_, i) => i > cur && !checked[i]);
    const any = run.findIndex((_, i) => !checked[i]);
    if (after >= 0) go(after);
    else if (any >= 0 && any !== cur) go(any);
    else finish();
  };
  const latest = useRef({ done, next, ok: given(answers[cur]), cur });
  latest.current = { done, next, ok: given(answers[cur]), cur };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.shiftKey || (e.target as HTMLElement)?.tagName === 'TEXTAREA') return;
      const l = latest.current;
      if (l.done) (e.preventDefault(), l.next());
      else if (l.ok) (e.preventDefault(), check(l.cur));
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  const allDone = marked === run.length;
  return (
    <div className="st-exam st-one">
      <div className="st-one-top">
        <span className="st-one-count">
          Question {cur + 1} <span className="muted">of {run.length}</span>
        </span>
        <span className="muted">{marked ? `${right} of ${marked} right` : ''}</span>
      </div>
      <div className="st-dots" role="tablist">
        {run.map((_, i) => (
          <button key={i} className={`${i === cur ? 'cur' : ''} ${checked[i] ? (results[i] === true ? 'right' : results[i] === false ? 'wrong' : 'mark') : given(answers[i]) ? 'answered' : ''}`} onClick={() => go(i)} aria-label={`Question ${i + 1}`} />
        ))}
      </div>
      <QuestionCard key={cur} num={cur + 1} s={s} answer={answers[cur]} setAnswer={(a) => setAnswer(cur, a)} reveal={done} result={results[cur]} onSelf={(ok) => onSelf(cur, ok)} dunno={!!dunno[cur]} onDontKnow={!done ? () => dontKnow(cur) : undefined} />
      <div className="st-one-nav">
        {cur > 0 && (
          <button className="btn" onClick={() => go(cur - 1)}>
            <ArrowLeft size={14} /> Back
          </button>
        )}
        <span className="grow" />
        {!done ? (
          <>
            {!last && (
              <button className="btn" onClick={() => go(cur + 1)}>
                Skip
              </button>
            )}
            <button className="btn primary" disabled={!given(answers[cur])} onClick={() => check(cur)}>
              Check
            </button>
          </>
        ) : allDone ? (
          <button className="btn primary" onClick={finish}>
            See my score
          </button>
        ) : (
          <button className="btn primary" onClick={next}>
            Next <ArrowRight size={14} />
          </button>
        )}
      </div>
      {!allDone && marked > 0 && (
        <div className="st-one-end">
          <button className="btn sm" onClick={finishEarly}>
            Finish now and see my score
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * A question set as flashcards: the question on the front, the right answer on the back (and for a calculation, the
 * answer with its unit). So every set can be studied in Flashcards and Learn, as on Quizlet, before any cards are
 * written. Written-answer questions stay in practice exams.
 */
function questionCards(s: StudySetFull): StudySetFull {
  const back = (q: StudyQuestion) =>
    q.type === 'tf' ? (q.answer ? 'True' : 'False') : q.type === 'num' ? `${q.answer}${q.unit ? ` ${q.unit}` : ''}` : answerText(q);
  const cards = (s.questions || [])
    .filter((q) => q.type !== 'short' && q.type !== 'match')
    .map((q) => ({ k: q.k, front: q.type === 'tf' ? `True or false: ${q.q}` : q.q, back: back(q), chapter: q.chapter, section: q.section, topic: q.topic, image: q.image, image_credit: q.image_credit, ...('choices' in q ? { choices: q.choices } : {}), ...(q.type === 'multi' ? { multi: true } : {}), explain: q.explain }));
  // (The same id as the questions' own set, so Learn and known-card progress are kept between sessions.)
  return { ...s, kind: 'cards', cards, questions: undefined, count: cards.length };
}

/** A question's right answer in words (what the book should say). */
const answerText = (q: StudyQuestion) =>
  q.type === 'mc' ? q.choices[q.answer] : q.type === 'multi' ? q.answer.map((i) => q.choices[i]).join(' ') : q.type === 'tf' ? '' : q.type === 'num' ? q.unit || '' : q.type === 'match' ? q.pairs.map(([a, b]) => `${a}: ${b}`).join('; ') : q.answer;

/**
 * One question. "I don't know" (where it's offered) counts it as missed and shows the answer with its explanation and
 * walkthrough at once, written with the question, so there's nothing to wait for.
 */
export function QuestionCard({ num, s, answer, setAnswer, reveal, result, onSelf, onCheck, onDontKnow, dunno, brief, lessonComing }: { num?: number; s: Shown; answer: Answer; setAnswer(a: Answer): void; reveal: boolean; result: boolean | null; onSelf(ok: boolean): void; onCheck?: () => void; onDontKnow?: () => void; dunno?: boolean; /** The Study stream: no number, and a right answer's explanation folded to its first sentence. */ brief?: boolean; /** The Study stream with a lesson on its way: a miss shows only its verdict line (the lesson stage has the rest). */ lessonComing?: boolean }) {
  const q = s.q;
  const state = !reveal ? '' : dunno ? 'help' : result === true ? 'right' : result === false ? 'wrong' : 'mark';
  return (
    <div className={`st-q ${state}`}>
      <div className="st-q-head">
        {num != null && <span className="st-num">{num}</span>}
        <div className="st-stem">
          <MathText text={q.q} />
          <StudyImage src={q.image} credit={q.image_credit} />
        </div>
        {onDontKnow && !reveal && (
          <button className="st-idk" onClick={onDontKnow} title="Show the answer and how it's worked out (counts as missed)">
            <HelpCircle size={15} /> I don’t know
          </button>
        )}
      </div>
      {(q.type === 'mc' || q.type === 'multi') && (
        <div className="st-choices">
          {s.order.map((orig, pos) => {
            const on = q.type === 'mc' ? answer === pos : Array.isArray(answer) && answer.includes(pos);
            const correct = q.type === 'mc' ? q.answer === orig : q.answer.includes(orig);
            return (
              <button
                key={pos}
                className={`st-choice ${on ? 'on' : ''} ${reveal && correct ? 'correct' : ''} ${reveal && on && !correct ? 'incorrect' : ''}`}
                onClick={() => (q.type === 'mc' ? setAnswer(pos) : setAnswer(on ? (answer as number[]).filter((x) => x !== pos) : [...((answer as number[]) || []), pos]))}
              >
                <span className="st-letter">{String.fromCharCode(65 + pos)}</span>
                <span><MathText text={q.choices[orig]} /></span>
              </button>
            );
          })}
          {q.type === 'multi' && !reveal && <div className="muted st-hint">Select all that apply.</div>}
        </div>
      )}
      {q.type === 'tf' && (
        <div className="st-choices row">
          {[true, false].map((v) => (
            <button key={String(v)} className={`st-choice ${answer === v ? 'on' : ''} ${reveal && q.answer === v ? 'correct' : ''} ${reveal && answer === v && q.answer !== v ? 'incorrect' : ''}`} onClick={() => setAnswer(v)}>
              {v ? 'True' : 'False'}
            </button>
          ))}
        </div>
      )}
      {q.type === 'num' && (
        <div className="st-num-in">
          <input value={typeof answer === 'string' ? answer : ''} onChange={(e) => setAnswer(e.target.value)} placeholder="Your answer" disabled={reveal} inputMode="decimal" />
          {q.unit && <span className="muted">{q.unit}</span>}
          {reveal && (
            <span className="st-correct-val">
              Answer: {q.answer}
              {q.unit ? ` ${q.unit}` : ''}
            </span>
          )}
        </div>
      )}
      {q.type === 'blank' && (
        <div className="st-num-in">
          <input value={typeof answer === 'string' ? answer : ''} onChange={(e) => setAnswer(e.target.value)} placeholder="A word or two" disabled={reveal} autoCapitalize="off" spellCheck={false} />
          {reveal && result === null && <span className="muted">Checking…</span>}
          {reveal && result !== null && <span className="st-correct-val">Answer: {q.answer}</span>}
          {reveal && result === false && !dunno && (
            <button className="btn sm" onClick={() => onSelf(true)} title="Kea marked this wrong, but it means the same thing">
              <Check size={13} /> I was right
            </button>
          )}
        </div>
      )}
      {q.type === 'match' && <MatchQuestion q={q} s={s} answer={answer} setAnswer={setAnswer} reveal={reveal} />}
      {q.type === 'short' && <textarea className="st-short" value={typeof answer === 'string' ? answer : ''} onChange={(e) => setAnswer(e.target.value)} placeholder="Write your answer" disabled={reveal} rows={3} />}
      {onCheck && (
        <button className="btn sm" onClick={onCheck}>
          Check
        </button>
      )}
      {reveal && <Explanation q={q} s={s} answer={answer} result={result} onSelf={onSelf} dunno={dunno} brief={brief} lessonComing={lessonComing} />}
    </div>
  );
}

/** Matching: each term with a list of the (shuffled) right sides to pick from; after checking, each row right or wrong. */
function MatchQuestion({ q, s, answer, setAnswer, reveal }: { q: Extract<StudyQuestion, { type: 'match' }>; s: Shown; answer: Answer; setAnswer(a: Answer): void; reveal: boolean }) {
  const picks = Array.isArray(answer) ? answer : [];
  const pick = (i: number, pos: number) => {
    const next = q.pairs.map((_, k) => (typeof picks[k] === 'number' ? picks[k] : -1));
    next[i] = pos;
    setAnswer(next.some((x) => x >= 0) ? next : null);
  };
  const used = new Set(picks.filter((x) => typeof x === 'number' && x >= 0));
  return (
    <div className="st-match">
      {q.pairs.map(([term], i) => {
        const pos = typeof picks[i] === 'number' ? picks[i] : -1;
        const ok = pos >= 0 && s.order[pos] === i;
        return (
          <div key={i} className={`st-match-row ${reveal ? (ok ? 'correct' : 'incorrect') : ''}`}>
            <span className="st-match-term">
              <MathText text={term} />
            </span>
            <select value={pos} disabled={reveal} onChange={(e) => pick(i, Number(e.target.value))}>
              <option value={-1}>Choose…</option>
              {s.order.map((orig, p) => (
                <option key={p} value={p}>
                  {used.has(p) && p !== pos ? '✓ ' : ''}
                  {q.pairs[orig][1]}
                </option>
              ))}
            </select>
            {reveal && !ok && (
              <span className="st-match-right">
                <MathText text={q.pairs[i][1]} />
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** A set's known cards as keys (an older copy may list card positions). */
export function knownOf(set: StudySetFull): string[] {
  const cards = set.cards || [];
  return ((set.known || []) as (number | string)[]).map((x) => (typeof x === 'number' ? cards[x]?.k : x)).filter((k): k is string => !!k);
}

function Cards({ set }: { set: StudySetFull }) {
  const cards = set.cards || [];
  // (Known cards are kept by key, so deleting or adding a card doesn't move the marks.)
  const [knownKeys, setKnownKeys] = useState<string[]>(() => knownOf(set));
  const known = useMemo(() => cards.map((c, i) => (c.k && knownKeys.includes(c.k) ? i : -1)).filter((i) => i >= 0), [cards, knownKeys]);
  const setKnown = (idx: number[]) => {
    const keys = [...new Set(idx.map((i) => cards[i]?.k).filter((k): k is string => !!k))];
    setKnownKeys(keys);
    api.scholar.studyKnown(set.id, keys);
  };
  const [onlyLearning, setOnlyLearning] = useState(false);
  const [starred, setStarred] = useState<string[]>(set.starred || []);
  const [onlyStarred, setOnlyStarred] = useState(false);
  const [order, setOrder] = useState<number[]>(() => cards.map((_, i) => i));
  const [pos, setPos] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const deck = order.filter((i) => (!onlyLearning || !known.includes(i)) && (!onlyStarred || starred.includes(cards[i].k!)));
  const idx = deck[Math.min(pos, deck.length - 1)];
  const card: StudyCard | undefined = cards[idx];
  const move = (d: number) => {
    setFlipped(false);
    setPos((p) => Math.max(0, Math.min(deck.length - 1, p + d)));
  };
  const missReading = useMissReading();
  const mark = (isKnown: boolean) => {
    if (!isKnown && card) missReading({ chapter: card.chapter, section: card.section, topic: card.topic, query: `${card.front} ${card.back}`, key: card.k });
    const next = isKnown ? [...new Set([...known, idx])] : known.filter((x) => x !== idx);
    setKnown(next);
    setFlipped(false);
    if (!onlyLearning || !isKnown) setPos((p) => Math.min(deck.length - 1, p + 1));
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.key === ' ' || e.key === 'Enter') (e.preventDefault(), setFlipped((f) => !f));
      if (e.key === 'ArrowRight') move(1);
      if (e.key === 'ArrowLeft') move(-1);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  return (
    <div className="st-cards">
      <div className="st-cards-bar">
        <span className="muted">
          {deck.length ? `${Math.min(pos, deck.length - 1) + 1} / ${deck.length}` : 'All known'} · {known.length} of {cards.length} known
        </span>
        <button className="btn sm" onClick={() => (setOrder(shuffle(cards.map((_, i) => i))), setPos(0), setFlipped(false))}>
          <Shuffle size={13} /> Shuffle
        </button>
        <button className={`btn sm ${onlyLearning ? 'tonal' : ''}`} onClick={() => (setOnlyLearning(!onlyLearning), setPos(0), setFlipped(false))}>
          Only ones I'm learning
        </button>
        {starred.length > 0 && (
          <button className={`btn sm ${onlyStarred ? 'tonal' : ''}`} onClick={() => (setOnlyStarred(!onlyStarred), setPos(0), setFlipped(false))}>
            <Bookmark size={13} /> Bookmarked ({starred.length})
          </button>
        )}
      </div>
      {card ? (
        <>
          <button className={`st-card ${flipped ? 'flipped' : ''}`} onClick={() => setFlipped(!flipped)} title="Click or press Space to flip">
            <div className="st-card-side">
              {!flipped && <StudyImage src={card.image} credit={card.image_credit} />}
              <MathText text={flipped ? card.back : card.front} />
            </div>
            <div className="muted st-card-foot">
              {flipped ? 'Answer' : 'Click to flip'}
              {card.chapter ? ` · ${card.chapter}` : ''}
              {known.includes(idx) ? ' · Known' : ''}
            </div>
          </button>
          <div className="st-cards-nav">
            <button className="icon-btn" onClick={() => move(-1)} disabled={pos === 0} title="Previous (←)">
              <ArrowLeft size={18} />
            </button>
            <button className="btn" onClick={() => mark(false)}>
              Still learning
            </button>
            <button className="btn primary" onClick={() => mark(true)}>
              <Check size={14} /> I know it
            </button>
            <button className="icon-btn" onClick={() => move(1)} disabled={pos >= deck.length - 1} title="Next (→)">
              <ArrowRight size={18} />
            </button>
            <StarButton k={card.k} starred={starred.includes(card.k!)} onChange={(on) => setStarred((s) => (on ? [...s, card.k!] : s.filter((x) => x !== card.k)))} />
            <SpeakButton text={flipped ? card.back : card.front} />
          </div>
        </>
      ) : onlyStarred ? (
        <div className="sch-empty">No bookmarked cards left here.</div>
      ) : (
        <div className="sch-empty">
          You know every card in this deck.
          <button className="btn sm" onClick={() => (setKnown([]), setOnlyLearning(false))}>
            Start over
          </button>
        </div>
      )}
    </div>
  );
}
