// Add a class → Make your own class: a topic, a level, how long and how fast, and the person's own AI builds a whole
// class: research first, then chapters (and subchapters) in learning order, notes to read, open readings, and the
// questions for each concept, studied by mastery (Mastery.tsx: chapter tests open the next chapter).
// The work itself runs as a scan of its own (electron/scholar/ownClass.cjs), shown in Scans like every other run.
import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, BookOpen, Loader2, RotateCcw, Sparkles, Trash2 } from 'lucide-react';
import { api, OwnClassBuild, OwnClassReady, OwnClassRequest } from '../../lib/api';
import { openSettings } from '../../lib/settings';
import { ask, toast } from '../../store';
import { useScholar, reloadScholar } from './scholarStore';
import { LessonText } from './lesson/LessonText';
import './makeClass.css';

// (The Claude models a class can be made with: ownClass.cjs MODELS.)
const MODELS = [
  { id: 'claude-opus-5-5', label: 'Opus (best, costs most)' },
  { id: 'claude-sonnet-5-5', label: 'Sonnet (good, cheaper)' },
  { id: 'claude-haiku-5-5', label: 'Haiku (quick, cheapest)' },
];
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
// (M4, audit 2026-12-11: making a class runs on Claude only, so the words say exactly which own AI works. An own
// Gemini, OpenAI or local model connection isn't used for it yet.)
function needText(r: OwnClassReady) {
  if (r.why === 'own') return 'Making a whole class takes a lot of writing, so it runs on your own Claude: your own Claude plan on this computer, or your own Anthropic (Claude) API key with Kea Plus. Kea’s own AI isn’t used for this, and other AI you connect (Gemini, OpenAI, a local model) can’t make a class yet.';
  if (r.why === 'nokey') return 'Your own API key is chosen for AI, but no Anthropic (Claude) key is saved yet. Making a class needs a Claude key: add one in Settings → AI.';
  if (r.why === 'noclaude') return 'Your own Claude plan is chosen for AI, but Claude isn’t set up on this computer yet. Set it up in Settings → AI.';
  if (r.why === 'signedout') return 'Your Claude plan is signed out on this computer. Sign in again in Settings → AI.';
  return '';
}

const STATUS: Record<OwnClassBuild['status'], string> = {
  outline: 'Writing the outline…',
  notes: 'Writing the chapter notes…',
  questions: 'Writing Chapter 1’s questions…',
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
  const [readings, setReadings] = useState(true);
  const [notesLength, setNotesLength] = useState<'short' | 'standard' | 'long'>('standard');
  // Mastery (Advanced): question kinds per concept, spare questions per item, the chapter test, the batch spacing and
  // the cumulative reviews (every few chapters, or off).
  const [types, setTypes] = useState(3);
  const [spares, setSpares] = useState(2);
  const [testSize, setTestSize] = useState(15);
  const [passMark, setPassMark] = useState(80);
  const [spacing, setSpacing] = useState('3-6');
  const [reviewEvery, setReviewEvery] = useState(3);
  const [reviewSize, setReviewSize] = useState(20);
  const [reviewPassMark, setReviewPassMark] = useState(80);
  // (The Claude models: '' is Kea's choice, Opus for the course and Sonnet for the questions.)
  const [model, setModel] = useState('');
  const [itemsModel, setItemsModel] = useState('');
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
    const parts = [`${count} chapters in the order they’re best learned (with subchapters where a chapter has parts)`, 'notes to read for each', `exam-style questions on every concept in ${types} different ways`, `a ${testSize}-question test per chapter: ${passMark}% opens the next one`];
    if (reviewEvery) parts.push(`a ${reviewSize}-question cumulative review every ${reviewEvery} chapters`);
    if (readings) parts.push('open readings from the web where Kea finds good ones');
    if (!selfPaced) parts.push('a target date for each chapter test on your calendar');
    return parts;
  }, [count, types, testSize, passMark, readings, selfPaced, reviewEvery, reviewSize]);
  const make = async () => {
    if (!topic.trim()) return toast('Type the topic you want to learn.', 'error');
    setBusy(true);
    try {
      const req: OwnClassRequest = { topic: topic.trim(), notes: notes.trim(), level, selfPaced, weeks, pacing, start, advanced: { chapters: chapters || undefined, readings, notesLength, ...(model ? { model } : {}), ...(itemsModel ? { itemsModel } : {}), mastery: { typesPerKeyword: types, spares, testSize, passMark, spacing, reviewEvery, reviewSize, reviewPassMark } } };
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
      <p>Tell Kea what you want to learn and how long you have. Your own AI researches the topic first, then writes a whole course in the order it’s best learned: chapters (with subchapters where they help), notes, real open readings, and exam-style questions on every concept.</p>
      <p className="muted mk-how">You learn one question at a time. Know it? Move on. Don’t? Press “I don’t know” and the lesson opens beside the question. Everything goes in order: master a subchapter and the next opens; master a chapter, pass its test, and the next chapter opens. Every few chapters, a cumulative review keeps the earlier ones fresh.</p>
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
            <label className="field-label">Chapter notes</label>
            <select className="select" value={notesLength} onChange={(e) => setNotesLength(e.target.value as any)}>
              <option value="short">Short (about 800 words)</option>
              <option value="standard">Standard (about 1,600 words)</option>
              <option value="long">Long (about 2,800 words)</option>
            </select>
          </div>
        </div>
        <div className="mk-row">
          <div>
            <label className="field-label">Claude model for the course</label>
            <select className="select" value={model} onChange={(e) => setModel(e.target.value)} data-testid="mk-model">
              <option value="">Kea’s choice (Opus)</option>
              {MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="field-label">Claude model for the questions</label>
            <select className="select" value={itemsModel} onChange={(e) => setItemsModel(e.target.value)} data-testid="mk-items-model">
              <option value="">Kea’s choice (Sonnet)</option>
              {MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>
        </div>
        <label className="pe-check">
          <input type="checkbox" checked={readings} onChange={(e) => setReadings(e.target.checked)} /> Find open readings on the web (open textbooks and university course pages; Kea opens each one first)
        </label>
        <div className="mk-row">
          <div>
            <label className="field-label">Question kinds per concept</label>
            <select className="select" value={types} onChange={(e) => setTypes(Number(e.target.value))}>
              <option value={2}>2 (quicker)</option>
              <option value={3}>3 (recommended)</option>
              <option value={4}>4 (most thorough)</option>
            </select>
          </div>
          <div>
            <label className="field-label">Spare questions per item</label>
            <select className="select" value={spares} onChange={(e) => setSpares(Number(e.target.value))}>
              <option value={2}>2</option>
              <option value={3}>3</option>
            </select>
          </div>
          <div>
            <label className="field-label">“I don’t know” comes back after</label>
            <select className="select" value={spacing} onChange={(e) => setSpacing(e.target.value)}>
              <option value="2-4">2 to 4 questions</option>
              <option value="3-6">3 to 6 questions</option>
              <option value="5-8">5 to 8 questions</option>
            </select>
          </div>
        </div>
        <div className="mk-row">
          <div>
            <label className="field-label">Chapter test questions</label>
            <select className="select" value={testSize} onChange={(e) => setTestSize(Number(e.target.value))}>
              {[10, 15, 20, 25].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="field-label">Score to pass</label>
            <select className="select" value={passMark} onChange={(e) => setPassMark(Number(e.target.value))}>
              {[70, 75, 80, 85, 90, 100].map((n) => (
                <option key={n} value={n}>
                  {n}%
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="mk-row">
          <div>
            <label className="field-label">Cumulative review</label>
            <select className="select" value={reviewEvery} onChange={(e) => setReviewEvery(Number(e.target.value))}>
              <option value={0}>Off</option>
              {[2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  Every {n} chapters{n === 3 ? ' (recommended)' : ''}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="field-label">Review questions</label>
            <select className="select" value={reviewSize} disabled={!reviewEvery} onChange={(e) => setReviewSize(Number(e.target.value))}>
              {[10, 15, 20, 25, 30, 40].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="field-label">Review score to continue</label>
            <select className="select" value={reviewPassMark} disabled={!reviewEvery} onChange={(e) => setReviewPassMark(Number(e.target.value))}>
              {[70, 75, 80, 85, 90, 100].map((n) => (
                <option key={n} value={n}>
                  {n}%
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="muted mk-adv-note">Each chapter’s questions are written as you get close to it, and new ones are written when a question you missed needs a fresh one, so nothing is written for chapters you never reach.</div>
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
