// Add a class → Make your own class: a topic, a level, how long and how fast, and the person's own AI builds a whole
// class (chapters that build on each other, notes to read, open readings, a question bank per chapter, checkpoints).
// The work itself runs as a scan of its own (electron/scholar/ownClass.cjs), shown in Scans like every other run.
import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, BookOpen, Loader2, RotateCcw, Sparkles, Trash2 } from 'lucide-react';
import { api, OwnClassBuild, OwnClassReady, OwnClassRequest } from '../../lib/api';
import { openSettings } from '../../lib/settings';
import { ask, toast } from '../../store';
import { useScholar, reloadScholar } from './scholarStore';
import { LessonText } from './lesson/LessonText';
import './makeClass.css';

const LEVELS = ['Beginner', 'High school', 'Introductory college', 'Advanced college', 'Graduate', 'Professional'];
const PACING = {
  light: { label: 'Light', hours: '2–4 h a week', perWeek: 0.75 },
  moderate: { label: 'Moderate', hours: '5–8 h a week', perWeek: 1 },
  intensive: { label: 'Intensive', hours: '9–14 h a week', perWeek: 1.5 },
} as const;
type Pacing = keyof typeof PACING;

const pad = (n: number) => String(n).padStart(2, '0');
/** The coming Monday (today when it is Monday). */
export function comingMonday(now = new Date()) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  d.setDate(d.getDate() + ((8 - d.getDay()) % 7));
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** What's needed before a class can be made, in plain words. */
function needText(r: OwnClassReady) {
  if (r.why === 'own') return 'Making a whole class takes a lot of writing, so it runs on your own AI: your own Claude plan, or your own API key with Kea Plus. Kea’s own AI isn’t used for this.';
  if (r.why === 'nokey') return 'Your own API key is chosen for AI, but no key is saved yet. Add it in Settings → AI.';
  if (r.why === 'noclaude') return 'Your own Claude plan is chosen for AI, but Claude isn’t set up on this computer yet. Set it up in Settings → AI.';
  if (r.why === 'signedout') return 'Your Claude plan is signed out on this computer. Sign in again in Settings → AI.';
  return '';
}

const STATUS: Record<OwnClassBuild['status'], string> = {
  outline: 'Writing the outline…',
  notes: 'Writing the chapter notes…',
  questions: 'Writing each chapter’s practice questions…',
  done: 'Ready',
  stopped: 'Stopped',
  failed: 'Didn’t finish',
  'needs-ai': 'Needs your own AI',
  removed: 'Removed',
};

/** The classes being made (or that stopped), with Continue, Open and Remove. */
function Builds({ list, reload }: { list: OwnClassBuild[]; reload(): void }) {
  if (!list.length) return null;
  const busy = (b: OwnClassBuild) => ['outline', 'notes', 'questions'].includes(b.status);
  return (
    <div className="mk-builds">
      {list.map((b) => (
        <div key={b.id} className={`mk-build ${b.status}`}>
          <div className="mk-build-text">
            <b>{b.code ? `${b.code} · ` : ''}{b.title}</b>
            <span className="muted">
              {busy(b) && <Loader2 size={12} className="spin" />} {STATUS[b.status]}
              {b.status === 'notes' || (b.status !== 'done' && b.notes) ? ` · notes for ${b.notes} of ${b.chapters} chapters` : ` · ${b.chapters} chapters`}
              {b.selfPaced ? ' · self-paced' : ` · ${b.weeks} weeks`}
            </span>
            {b.error && b.status !== 'done' && <span className="mk-build-err">{b.error}</span>}
          </div>
          <div className="mk-build-btns">
            {b.courseId && (
              <button className="btn sm" onClick={() => useScholar.getState().set({ view: { name: 'class', courseId: b.courseId! } })}>
                Open
              </button>
            )}
            {['stopped', 'failed', 'needs-ai'].includes(b.status) && (
              <button
                className="btn sm"
                onClick={async () => {
                  await api.scholar.ownClass.continue(b.id);
                  toast('Continuing your class. Its progress is in Scans.', 'success');
                  reload();
                }}
              >
                <RotateCcw size={13} /> Continue
              </button>
            )}
            <button
              className="icon-btn sm"
              title="Remove this class"
              onClick={async () => {
                if ((await ask(`Remove ${b.title}?`, 'Its chapters, notes and practice questions leave your class list.', [{ id: 'no', label: 'Cancel' }, { id: 'yes', label: 'Remove', danger: true }])) !== 'yes') return;
                await api.scholar.ownClass.remove(b.id);
                reload();
                reloadScholar();
              }}
            >
              <Trash2 size={14} />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

/** The form: topic, notes, level, length, pacing and start, with every other choice under Advanced. */
export function MakeClass() {
  const [ready, setReady] = useState<OwnClassReady | null>(null);
  const [builds, setBuilds] = useState<OwnClassBuild[]>([]);
  const [topic, setTopic] = useState('');
  const [notes, setNotes] = useState('');
  const [level, setLevel] = useState('Introductory college');
  const [selfPaced, setSelfPaced] = useState(false);
  const [weeks, setWeeks] = useState(8);
  const [pacing, setPacing] = useState<Pacing>('moderate');
  const [start, setStart] = useState(comingMonday());
  const [chapters, setChapters] = useState(0);
  const [questions, setQuestions] = useState(25);
  const [readings, setReadings] = useState(true);
  const [checkpoints, setCheckpoints] = useState(true);
  const [every, setEvery] = useState(3);
  const [notesLength, setNotesLength] = useState<'short' | 'standard' | 'long'>('standard');
  const [busy, setBusy] = useState(false);
  const load = () => {
    api.scholar.ownClass.ready().then(setReady, () => setReady({ ok: false, route: 'kea', why: 'own' }));
    api.scholar.ownClass.list().then(setBuilds, () => setBuilds([]));
  };
  useEffect(() => {
    load();
    const off = api.scholar.onChanged(() => api.scholar.ownClass.list().then(setBuilds, () => {}));
    return off;
  }, []);
  const count = chapters || (selfPaced ? 10 : Math.max(3, Math.min(40, Math.round(weeks * PACING[pacing].perWeek))));
  const plan = useMemo(() => {
    const parts = [`${count} chapters in the order they build on each other`, 'notes to read for each', `${questions} practice questions per chapter`];
    if (readings) parts.push('open readings from the web where Kea finds good ones');
    if (checkpoints) parts.push(count > every ? `a checkpoint every ${every} chapters and a final review` : 'a final review');
    return parts;
  }, [count, questions, readings, checkpoints, every]);
  const make = async () => {
    if (!topic.trim()) return toast('Type the topic you want to learn.', 'error');
    setBusy(true);
    try {
      const req: OwnClassRequest = { topic: topic.trim(), notes: notes.trim(), level, selfPaced, weeks, pacing, start, advanced: { chapters: chapters || undefined, questions, readings, checkpoints, checkpointEvery: every, notesLength } };
      await api.scholar.ownClass.start(req);
      toast('Kea is making your class. It shows in your class list once the outline is written; its progress is in Scans.', 'success');
      useScholar.getState().set({ view: { name: 'scans' } });
    } catch (err: any) {
      toast(err?.message || 'Kea couldn’t start making the class.', 'error');
    } finally {
      setBusy(false);
    }
  };
  const can = !!ready?.ok;
  return (
    <div className="gate mk">
      <h2>Make your own class</h2>
      <p>Tell Kea what you want to learn. Your own AI writes a whole class: chapters that build on each other, notes for each chapter, real open readings, and practice questions for Study, flashcards and review.</p>
      <Builds list={builds} reload={load} />
      {ready && !ready.ok && (
        <div className="mk-need">
          <AlertTriangle size={16} />
          <div>
            <div>{needText(ready)}</div>
            <button className="btn sm" onClick={() => openSettings('assistant')}>
              Set up your own AI
            </button>
          </div>
        </div>
      )}
      <label className="field-label" htmlFor="mk-topic">
        Topic
      </label>
      <input id="mk-topic" className="input" value={topic} maxLength={200} placeholder="Linear algebra, Spanish for travel, wilderness first aid…" onChange={(e) => setTopic(e.target.value)} />
      <details className="mk-notes" open={!!notes}>
        <summary>Add your own notes or an outline (optional)</summary>
        <textarea className="input" rows={5} value={notes} maxLength={20000} placeholder="Paste a syllabus, a list of topics, or notes on what you want covered. Kea keeps their order and fills the gaps." onChange={(e) => setNotes(e.target.value)} />
      </details>
      <div className="mk-row">
        <div>
          <label className="field-label">Level</label>
          <select className="select" value={level} onChange={(e) => setLevel(e.target.value)}>
            {LEVELS.map((l) => (
              <option key={l}>{l}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="field-label">Length</label>
          <div className="mk-length">
            <select className="select" value={selfPaced ? 'self' : 'weeks'} onChange={(e) => setSelfPaced(e.target.value === 'self')}>
              <option value="weeks">On a schedule</option>
              <option value="self">Self-paced, no dates</option>
            </select>
            {!selfPaced && (
              <>
                <input className="input mk-num" type="number" min={1} max={52} value={weeks} onChange={(e) => setWeeks(Math.max(1, Math.min(52, Number(e.target.value) || 1)))} aria-label="Weeks" />
                <span className="muted">weeks</span>
              </>
            )}
          </div>
        </div>
        {!selfPaced && (
          <div>
            <label className="field-label">Starts</label>
            <input className="input" type="date" value={start} onChange={(e) => setStart(e.target.value || comingMonday())} />
          </div>
        )}
      </div>
      {!selfPaced && (
        <>
          <label className="field-label">Pacing</label>
          <div className="mk-pace" role="radiogroup" aria-label="Pacing">
            {(Object.keys(PACING) as Pacing[]).map((p) => (
              <button key={p} role="radio" aria-checked={pacing === p} className={pacing === p ? 'on' : ''} onClick={() => setPacing(p)}>
                <b>{PACING[p].label}</b>
                <span>{PACING[p].hours}</span>
              </button>
            ))}
          </div>
        </>
      )}
      <details className="gate-adv mk-adv">
        <summary>Advanced</summary>
        <div className="mk-row">
          <div>
            <label className="field-label">Chapters</label>
            <select className="select" value={chapters} onChange={(e) => setChapters(Number(e.target.value))}>
              <option value={0}>Automatic ({selfPaced ? 10 : Math.max(3, Math.min(40, Math.round(weeks * PACING[pacing].perWeek)))})</option>
              {Array.from({ length: 38 }, (_, i) => i + 3).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="field-label">Practice questions per chapter</label>
            <select className="select" value={questions} onChange={(e) => setQuestions(Number(e.target.value))}>
              {[10, 25, 50, 75, 100].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="field-label">Chapter notes</label>
            <select className="select" value={notesLength} onChange={(e) => setNotesLength(e.target.value as any)}>
              <option value="short">Short (about 800 words)</option>
              <option value="standard">Standard (about 1,600 words)</option>
              <option value="long">Long (about 2,800 words)</option>
            </select>
          </div>
        </div>
        <label className="pe-check">
          <input type="checkbox" checked={readings} onChange={(e) => setReadings(e.target.checked)} /> Find open readings on the web (open textbooks and university course pages; Kea opens each one first)
        </label>
        <label className="pe-check">
          <input type="checkbox" checked={checkpoints} onChange={(e) => setCheckpoints(e.target.checked)} /> Checkpoint tests that cover every chapter so far
        </label>
        {checkpoints && (
          <div className="mk-every">
            Every{' '}
            <select className="select" value={every} onChange={(e) => setEvery(Number(e.target.value))}>
              {[2, 3, 4, 5, 6, 8].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>{' '}
            chapters, plus a final review{selfPaced ? '' : ' (on your calendar, never marked missing)'}.
          </div>
        )}
      </details>
      <div className="mk-plan">
        <BookOpen size={15} /> <span>You get {plan.join(', ')}.</span>
      </div>
      <div className="mk-go">
        <button className="btn primary" disabled={!can || busy || !topic.trim()} onClick={make}>
          {busy ? <Loader2 size={15} className="spin" /> : <Sparkles size={15} />} Make my class
        </button>
        <span className="muted">Runs on {ready?.route === 'plan' ? 'your own Claude plan' : ready?.route === 'api' ? 'your own API key' : 'your own AI'}. It takes a while; you can keep using Kea.</span>
      </div>
    </div>
  );
}

/** A made class's chapter notes in Textbook: Read opens them in place. */
export function ChapterNotes({ courseId, label }: { courseId: string; label: string }) {
  const [text, setText] = useState<string | null | undefined>(undefined);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let live = true;
    api.scholar.ownClass.notes(courseId, label).then((t) => live && setText(t), () => live && setText(null));
    return () => {
      live = false;
    };
  }, [courseId, label]);
  if (!text) return null;
  return (
    <div className="mk-read">
      <button className="btn sm" onClick={() => setOpen(!open)}>
        <BookOpen size={13} /> {open ? 'Close the notes' : 'Read the notes'}
      </button>
      {open && <LessonText className="mk-notes-text" text={text} />}
    </div>
  );
}
