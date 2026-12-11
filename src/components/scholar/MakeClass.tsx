// Add a class → Make your own class: a topic, a level, how long and how fast, and the person's own AI builds a whole
// class: research first, then chapters (and subchapters) in learning order, notes to read, open readings, and the
// questions for each concept, studied by mastery (Mastery.tsx: chapter tests open the next chapter).
// The work itself runs as a scan of its own (electron/scholar/ownClass.cjs), shown in Scans like every other run.
// Since Kea 0.155 (audit M4) "Which AI makes it" lists Claude (their plan or Anthropic key) and, with Kea Plus, every
// model of their own AI connections (OpenAI, Gemini, OpenRouter, local models…). Claude stays the default and the
// recommended choice; nobody is moved off it. The choice is remembered (scholar.ownClassModel), in the form that
// follows them to their other PCs, where a connection that isn't there says so with Connect.
import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, BookOpen, Info, Loader2, Plug, RotateCcw, Sparkles, Trash2 } from 'lucide-react';
import { api, OwnClassBuild, OwnClassReady, OwnClassRequest } from '../../lib/api';
import { openSettings, useSettings } from '../../lib/settings';
import { findConnIn, optionRef, parseBrain, splitRef } from '../../lib/brains';
import { modelsOf, ownModelId, useOwnAi, type OwnConnection } from '../../lib/ownAi';
import { ask, toast } from '../../store';
import { useScholar, reloadScholar } from './scholarStore';
import { LessonText } from './lesson/LessonText';
import './makeClass.css';

// (The Claude models a class can be made with: ownClass.cjs MODELS.)
const MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus (best, costs most)' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet (good, cheaper)' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku (quick, cheapest)' },
];
const isOwn = (v: string) => v.startsWith('own:');

interface AiOption {
  value: string;
  label: string;
}
interface AiGroup {
  label: string;
  options: AiOption[];
}
/** Every AI a class can be made with here: Claude (when theirs is ready), then each own connection's models (Kea Plus). */
function aiGroups(ready: OwnClassReady | null, conns: OwnConnection[], models: ReturnType<typeof useOwnAi.getState>['models'], plus: boolean): AiGroup[] {
  const out: AiGroup[] = [];
  if (ready?.claude) out.push({ label: ready.route === 'plan' ? 'Your Claude plan' : 'Your Claude API key', options: MODELS.map((m) => ({ value: m.id, label: m.label })) });
  if (plus) {
    const brainConns = conns.map((c) => ({ id: c.id, name: c.name, provider: c.provider, providerLabel: c.providerLabel, type: c.type || 'openai', local: c.local, models: [] }));
    for (const c of conns) {
      const ref = optionRef(brainConns.find((x) => x.id === c.id)!, brainConns);
      out.push({ label: c.name === c.providerLabel ? c.name : `${c.name} (${c.providerLabel})`, options: modelsOf(c, models[c.id]).map((m) => ({ value: ownModelId(ref, m.id), label: `${m.label} · ${c.name}` })) });
    }
  }
  return out;
}
/** A choice in words, for one that isn't in the list (not connected here). */
function choiceLabel(v: string, providers: { id: string; label: string }[]) {
  const b = parseBrain(v);
  if (b.kind !== 'own') return MODELS.find((m) => m.id === v)?.label || v;
  const { provider, label } = splitRef(b.conn!);
  const p = providers.find((x) => x.id === provider)?.label || provider;
  return `${b.model} · ${label || p}`;
}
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
  if (r.why === 'own') return 'Making a whole class takes a lot of writing, so it runs on your own AI: your own Claude plan on this computer, your own Anthropic (Claude) API key, or with Kea Plus any AI you connect (OpenAI, Gemini, OpenRouter, a local model). Kea’s own AI isn’t used for this.';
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
  // Which AI makes it: '' is Kea's choice on Claude (Opus for the course, Sonnet for the questions); a Claude model; or
  // one of their own connections' models. Remembered (and carried to their other PCs) in scholar.ownClassModel.
  const saved = String(useSettings((s) => s.values['scholar.ownClassModel']) || '');
  const [model, setModel] = useState<string | null>(null);
  const [itemsModel, setItemsModel] = useState('');
  const [busy, setBusy] = useState(false);
  const own = useOwnAi();
  const load = () => {
    api.scholar.ownClass.ready().then(setReady, () => setReady({ ok: false, route: 'kea', why: 'own' }));
    api.scholar.ownClass.list().then(setBuilds, () => setBuilds([]));
  };
  useEffect(() => {
    load();
    void own.load();
    const off = api.scholar.onChanged(() => api.scholar.ownClass.list().then(setBuilds, () => {}));
    return off;
  }, []);
  useEffect(() => {
    for (const c of own.connections) void own.loadModels(c.id);
  }, [own.connections]);
  const plus = !!ready?.plus && own.allowed;
  const groups = useMemo(() => aiGroups(ready, own.connections, own.models, plus), [ready, own.connections, own.models, plus]);
  // (First choice: what they chose before; else Claude when theirs is ready; else, with no Claude of their own, the
  // first model of their own connections, with the note that Claude is recommended. Never moved off Claude.)
  const firstOwn = groups.find((g) => g.options.some((o) => isOwn(o.value)))?.options[0]?.value || '';
  const ai = model ?? (saved || (ready && !ready.claude && firstOwn ? firstOwn : ''));
  const chosen = parseBrain(ai);
  const ownConn = chosen.kind === 'own' ? findConnIn(own.connections, chosen.conn!, chosen.model) : null;
  const listed = groups.some((g) => g.options.some((o) => o.value === ai));
  const pick = (v: string) => {
    setModel(v);
    useSettings.getState().set({ 'scholar.ownClassModel': v || null });
  };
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
      const req: OwnClassRequest = { topic: topic.trim(), notes: notes.trim(), level, selfPaced, weeks, pacing, start, advanced: { chapters: chapters || undefined, readings, notesLength, ...(ai ? { model: ai } : {}), ...(itemsModel ? { itemsModel } : {}), mastery: { typesPerKeyword: types, spares, testSize, passMark, spacing, reviewEvery, reviewSize, reviewPassMark } } };
      await api.scholar.ownClass.start(req);
      toast('Kea is making your class. It shows in your class list once the outline is written; its progress is in Scans.', 'success');
      useScholar.getState().set({ view: { name: 'scans' } });
    } catch (err: any) {
      toast(err?.message || 'Kea couldn’t start making the class.', 'error');
    } finally {
      setBusy(false);
    }
  };
  // (Their own connection: Kea Plus and the connection here. Claude: theirs set up.)
  const ownMissing = isOwn(ai) && !ownConn;
  const can = isOwn(ai) ? plus && !!ownConn : !!ready?.claude;
  const itemsOwn = isOwn(itemsModel) && !findConnIn(own.connections, parseBrain(itemsModel).conn || '', parseBrain(itemsModel).model);
  const aiSelect = (value: string, onPick: (v: string) => void, first: string, testid: string) => (
    <select className="select" value={value} onChange={(e) => onPick(e.target.value)} data-testid={testid}>
      {(ready?.claude || !value) && <option value="">{first}</option>}
      {value && !groups.some((g) => g.options.some((o) => o.value === value)) && <option value={value}>{choiceLabel(value, own.providers)} (not connected here)</option>}
      {groups.map((g) => (
        <optgroup key={g.label} label={g.label}>
          {g.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
  return (
    <div className="gate mk">
      <h2>Make your own class</h2>
      <p>Tell Kea what you want to learn and how long you have. Your own AI researches the topic first, then writes a whole course in the order it’s best learned: chapters (with subchapters where they help), notes, real open readings, and exam-style questions on every concept.</p>
      <p className="muted mk-how">You learn one question at a time. Know it? Move on. Don’t? Press “I don’t know” and the lesson opens beside the question. Everything goes in order: master a subchapter and the next opens; master a chapter, pass its test, and the next chapter opens. Every few chapters, a cumulative review keeps the earlier ones fresh.</p>
      <Builds list={builds} reload={load} />
      {ready && !can && !isOwn(ai) && (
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
      {ready && isOwn(ai) && !plus && (
        <div className="mk-need" data-testid="mk-need-plus">
          <AlertTriangle size={16} />
          <div>
            <div>Making a class on AI you connect yourself is part of Kea Plus. Claude of your own (your Claude plan, or your Anthropic key) works without it.</div>
            <button className="btn sm" onClick={() => openSettings('plus')}>
              Get Kea Plus
            </button>
          </div>
        </div>
      )}
      {ready && plus && ownMissing && (
        <div className="mk-need" data-testid="mk-need-conn">
          <AlertTriangle size={16} />
          <div>
            <div>{choiceLabel(ai, own.providers)} isn’t connected on this PC. Connect it here, or pick another AI below.</div>
            <button className="btn sm primary" onClick={() => openSettings('connections')}>
              <Plug size={13} /> Connect {own.providers.find((p) => p.id === splitRef(chosen.conn || '').provider)?.label.replace(/ \(on this PC\)$/, '') || 'it'}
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
      <label className="field-label" htmlFor="mk-ai">
        Which AI makes it
      </label>
      <div className="mk-ai" id="mk-ai">
        {aiSelect(ai, pick, ready?.claude ? 'Claude: Kea’s choice (Opus, Sonnet for the questions) · recommended' : 'Pick an AI', 'mk-model')}
        {isOwn(ai) && listed && (
          <p className="mk-ai-note" data-testid="mk-ai-note">
            <Info size={13} /> Claude is recommended for the best results: Kea’s class-making was built and tested on it. {ownConn ? `${ownConn.providerLabel}` : 'This AI'} {ready?.claude ? 'works too' : 'works'}, with the same instructions and checks; research uses its own web search where it has one, else open textbooks Kea reads itself.
          </p>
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
            <label className="field-label">AI for the questions</label>
            {aiSelect(itemsModel, setItemsModel, isOwn(ai) ? 'The same AI as the course' : 'Kea’s choice (Claude Sonnet)', 'mk-items-model')}
            {itemsOwn && <span className="mk-build-err">That AI isn’t connected on this PC.</span>}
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
        <button className="btn primary" disabled={!can || itemsOwn || busy || !topic.trim()} onClick={make}>
          {busy ? <Loader2 size={15} className="spin" /> : <Sparkles size={15} />} Make my class
        </button>
        <span className="muted">Runs on {isOwn(ai) ? (ownConn ? `${chosen.model} · ${ownConn.name}` : 'your own AI') : ready?.route === 'plan' ? 'your own Claude plan' : ready?.route === 'api' ? 'your own API key' : 'your own AI'}. It takes a while; you can keep using Kea.</span>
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
