// Add a class → Make your own class: a topic, a level and a course length in hours, and the person's own AI builds a
// whole self-paced class (Kea 0.164: the AI decides how many chapters the curriculum needs; the person sees it first as
// a class map, ClassMap.tsx, and builds it from there): research first, then chapters (and subchapters) in learning order, real open readings, and the questions for
// each concept, studied by mastery (Mastery.tsx: chapter tests open the next chapter). No notes or readings written by
// the AI (owner, 2026-12-11: no fake textbook for any class): teaching happens only in the Teach panel.
// The work itself runs as a scan of its own (electron/scholar/ownClass.cjs), shown in Scans like every other run.
// Since Kea 0.155 (audit M4) "Which AI makes it" lists Claude (their plan or Anthropic key) and, with Kea Plus, every
// model of their own AI connections (OpenAI, Gemini, OpenRouter, local models…). Claude stays the default and the
// recommended choice; nobody is moved off it. The choice is remembered (scholar.ownClassModel), in the form that
// follows them to their other PCs, where a connection that isn't there says so with Connect.
import { useEffect, useMemo, useState } from 'react';
import { BookOpen, ChevronRight, Info, Loader2, Plug, RotateCcw, Sparkles, Trash2 } from 'lucide-react';
import { api, OwnClassBuild, OwnClassReady, OwnClassRequest } from '../../lib/api';
import { openSettings, useSettings } from '../../core/settings';
import { findConnIn, optionRef, parseBrain, splitRef } from '../../lib/brains';
import { modelsOf, ownModelId, useOwnAi, type OwnConnection } from '../../lib/ownAi';
import { ask, toast } from '../../store';
import { useScholar, reloadScholar } from './scholarStore';
import { ClassMap } from './ClassMap';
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
/** Course lengths offered (total study hours, everything included); Advanced takes any number from 5 to 300. */
const LENGTHS = [
  { hours: 10, label: '10 hours · a short course' },
  { hours: 20, label: '20 hours' },
  { hours: 40, label: '40 hours · a typical course' },
  { hours: 60, label: '60 hours' },
  { hours: 90, label: '90 hours · a full college course' },
  { hours: 135, label: '135 hours · an in-depth course' },
];

/**
 * What making a class needs, in one line, said the same way everywhere (the "Make your own class" card, the form). The
 * truth in code: every own-AI route, Claude plan and Claude API key included, sits behind Kea Plus wherever Kea Plus is
 * on sale (ownAi.cjs gateFor; `allowed` is true once they have it, or where it isn't sold). 2026-12-13 retest: the card
 * read as if a Claude plan worked without Plus, while its only button was "See Kea Plus".
 */
export function makeClassNeeds(allowed: boolean) {
  return allowed
    ? 'Needs: your own AI (your Claude plan, a Claude API key, or another AI you connect). Kea’s free AI doesn’t make whole classes.'
    : 'Needs: Kea Plus ($5 a month), which lets Kea use your own AI (your Claude plan, a Claude API key, or another AI you connect). Kea’s free AI doesn’t make whole classes.';
}
/** The needs line on the "Make your own class" card (ScholarScreen.tsx). */
export function MakeClassNeeds({ className = 'add-needs' }: { className?: string }) {
  const own = useOwnAi();
  useEffect(() => {
    if (!own.loaded) void own.load().catch(() => {});
  }, []);
  return <div className={className}>{makeClassNeeds(own.allowed)}</div>;
}

/** What's needed before a class can be made, in plain words. */
// (M4, audit 2026-12-11: making a class runs on Claude only, so the words say exactly which own AI works. An own
// Gemini, OpenAI or local model connection isn't used for it yet.)
// (2026-12-13: one plain line each; the way forward is OwnAiSetup's one button, not a paragraph of provider names.)
function needText(r: OwnClassReady) {
  if (r.why === 'own') return 'Making a class takes a lot of writing, so it runs on your own AI, not Kea’s.';
  if (r.why === 'nokey') return 'Your own API key is chosen, but no Anthropic key is saved on this computer yet.';
  if (r.why === 'noclaude') return 'Your Claude plan is chosen, but Claude Code isn’t set up on this computer yet (Settings → AI says how).';
  if (r.why === 'signedout') return 'Your Claude plan is signed out on this computer. Sign in again in Settings → AI.';
  return '';
}

const STATUS: Record<OwnClassBuild['status'], string> = {
  outline: 'Drawing the class map…',
  map: 'Class map ready: look it over',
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
  const busy = (b: OwnClassBuild) => ['outline', 'questions'].includes(b.status);
  // (A class map waiting to be looked over comes first, open.)
  const sorted = [...list].sort((a, b) => Number(b.status === 'map') - Number(a.status === 'map'));
  return (
    <div className="mk-builds">
      {sorted.map((b) => (
        <div key={b.id} className={`mk-build ${b.status}`}>
          <div className="mk-build-text">
            <b>{b.code ? `${b.code} · ` : ''}{b.title}</b>
            <span className="muted">
              {busy(b) && <Loader2 size={12} className="spin" />} {STATUS[b.status]}
              {b.chapters ? ` · ${b.chapters} chapters` : ''}
              {b.hours ? ` · about ${b.hours} h` : ''}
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
                if ((await ask(`Remove ${b.title}?`, 'Its chapters and practice questions leave your class list.', [{ id: 'no', label: 'Cancel' }, { id: 'yes', label: 'Remove', danger: true }])) !== 'yes') return;
                await api.scholar.ownClass.remove(b.id);
                reload();
                reloadScholar();
              }}
            >
              <Trash2 size={14} />
            </button>
          </div>
          {b.status === 'map' && b.map && <ClassMap build={b} map={b.map} onDone={reload} />}
        </div>
      ))}
    </div>
  );
}

/**
 * "Set up your own AI", where it's needed (2026-12-13 usability review: the button used to land on Settings → AI, under
 * a "$5 a month" Kea Plus box, with the Claude routes hidden behind Advanced). One plain line and one action, opening
 * the real choices right here: your Claude plan, your own Anthropic API key, or (with Kea Plus) any AI you connect.
 * Truthfully: every own-AI route, Claude included, is part of Kea Plus wherever Kea Plus is on sale (ownAi.cjs gateFor,
 * memory kea-plus-own-ai.md); when it isn't (`allowed`), the routes simply work.
 */
export function OwnAiSetup({ line, onDone }: { line: string; onDone?(): void }) {
  const own = useOwnAi();
  const provider = String(useSettings((s) => s.values['assistant.provider']) || 'kea');
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState('');
  useEffect(() => {
    if (!own.loaded) void own.load().catch(() => {});
  }, []);
  const use = (p: 'plan' | 'api') => {
    useSettings.getState().set({ 'assistant.provider': p });
    setSaid(p === 'plan' ? 'Your Claude plan is chosen. Kea uses the Claude Code sign-in on this computer; if it isn’t installed or signed in yet, Settings → AI says how.' : '');
    onDone?.();
  };
  const saveKey = async () => {
    if (!key.trim()) return;
    setBusy(true);
    const r = await api.assistant.setKey(key.trim()).catch((e: any) => ({ ok: false, error: e?.message || 'Kea couldn’t save the key.' }));
    setBusy(false);
    if (!r.ok) return setSaid(r.error || 'That key didn’t work. Check it and try again.');
    setKey('');
    use('api');
    setSaid('Your key is saved on this computer. Classes are now made on your own API key.');
  };
  if (!own.allowed)
    return (
      <div className="mk-setup" data-testid="mk-setup">
        <p>
          {line} Using your own AI in Kea (your Claude plan, a Claude API key, or another AI) is part of Kea Plus ($5 a month).
        </p>
        <button className="btn sm" onClick={() => openSettings('plus')}>
          See Kea Plus
        </button>
      </div>
    );
  return (
    <div className="mk-setup" data-testid="mk-setup">
      <p>{line}</p>
      {!open ? (
        <button className="btn sm" onClick={() => setOpen(true)}>
          Set up your own AI
        </button>
      ) : (
        <div className="mk-setup-ways">
          <div className="mk-way">
            <b>Your Claude plan (Pro or Max)</b>
            <span className="muted">Uses Claude Code signed in on this computer; it counts against your plan’s limits.</span>
            <button className={`btn sm ${provider === 'plan' ? 'primary' : ''}`} onClick={() => use('plan')} disabled={!own.claudePlan}>
              {provider === 'plan' ? 'Chosen' : 'Use my Claude plan'}
            </button>
            {!own.claudePlan && <span className="muted">Not available in Kea right now.</span>}
          </div>
          <div className="mk-way">
            <b>Your own Anthropic API key</b>
            <span className="muted">You pay Anthropic for what you use. The key stays on this computer.</span>
            <div className="mk-key">
              <input className="input sm" type="password" value={key} placeholder="sk-ant-…" onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && saveKey()} aria-label="Your Anthropic API key" autoComplete="off" spellCheck={false} />
              <button className="btn sm" disabled={busy || !key.trim()} onClick={saveKey}>
                {busy ? <Loader2 size={13} className="spin" /> : null} Save key
              </button>
            </div>
          </div>
          <div className="mk-way">
            <b>Another AI (OpenAI, Gemini, a local model…)</b>
            <button className="btn sm" onClick={() => openSettings('connections')}>
              <Plug size={13} /> Connect one
            </button>
          </div>
          <span className="muted mk-setup-note">Kea’s other AI features use what you choose here too; switch back any time in Settings → AI.</span>
        </div>
      )}
      {said && <p className="muted">{said}</p>}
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
  // Course length: total study hours (the AI sizes the chapters to it). Advanced: any number from 5 to 300.
  const [hours, setHours] = useState(40);
  const [readings, setReadings] = useState(true);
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
  const plan = useMemo(() => {
    const parts = [`a class map to look over first: as many chapters as about ${hours} hours of study needs, in the order they’re best learned (with subchapters where a chapter has parts)`, `exam-style questions on every concept in ${types} different ways`, 'a lesson beside the question on any concept you don’t know yet', `a ${testSize}-question test per chapter: ${passMark}% opens the next one`];
    if (reviewEvery) parts.push(`a ${reviewSize}-question cumulative review every ${reviewEvery} chapters`);
    if (readings) parts.push('real open readings (open textbooks and university course pages) where Kea finds good ones');
    return parts;
  }, [hours, types, testSize, passMark, readings, reviewEvery, reviewSize]);
  const make = async () => {
    if (!topic.trim()) return toast('Type the topic you want to learn.', 'error');
    setBusy(true);
    try {
      const req: OwnClassRequest = { topic: topic.trim(), notes: notes.trim(), level, hours, advanced: { readings, ...(ai ? { model: ai } : {}), ...(itemsModel ? { itemsModel } : {}), mastery: { typesPerKeyword: types, spares, testSize, passMark, spacing, reviewEvery, reviewSize, reviewPassMark } } };
      await api.scholar.ownClass.start(req);
      toast('Kea is drawing your class map. It shows here when it’s ready to look over; its progress is in Scans.', 'success');
      load();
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
      {/* (No heading: the card above already says "Make your own class". One line of intro, in full-contrast text.) */}
      <p className="mk-intro">Tell Kea what you want to learn and how many hours you want to put in. Your own AI researches it and draws a map of the class for you to look over; then it builds the chapters, open readings and practice questions.</p>
      <Builds list={builds} reload={load} />
      <label className="field-label" htmlFor="mk-topic">
        Topic
      </label>
      <input id="mk-topic" className="input" value={topic} maxLength={200} placeholder="Linear algebra, Spanish for travel, wilderness first aid…" onChange={(e) => setTopic(e.target.value)} />
      <details className="mk-notes fold" open={!!notes}>
        <summary>
          <ChevronRight size={14} className="fold-chev" />
          Add your own notes or an outline (optional)
        </summary>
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
          <label className="field-label" htmlFor="mk-hours">
            Course length
          </label>
          <select id="mk-hours" className="select" value={LENGTHS.some((l) => l.hours === hours) ? hours : 'custom'} onChange={(e) => e.target.value !== 'custom' && setHours(Number(e.target.value))}>
            {LENGTHS.map((l) => (
              <option key={l.hours} value={l.hours}>
                {l.label}
              </option>
            ))}
            {!LENGTHS.some((l) => l.hours === hours) && <option value="custom">{hours} hours</option>}
          </select>
        </div>
      </div>
      <div className="muted mk-length-note">Self-paced: work through it in order at your own speed. The hours are everything: practice, chapter tests and readings.</div>
      {/* (Which AI makes it: only when there's a choice to make. With none set up, the line above says what's needed
          and how, instead of a lone "Pick an AI".) */}
      {(groups.length > 0 || isOwn(ai)) && (
        <>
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
        </>
      )}
      {ready && !can && !isOwn(ai) && (
        <div className="mk-need">
          <Info size={15} />
          <OwnAiSetup line={needText(ready)} onDone={load} />
        </div>
      )}
      {ready && isOwn(ai) && !plus && (
        <div className="mk-need" data-testid="mk-need-plus">
          <Info size={15} />
          <div>
            <div>Making a class on your own AI (Claude or any other) is part of Kea Plus ($5 a month).</div>
            <button className="btn sm" onClick={() => openSettings('plus')}>
              See Kea Plus
            </button>
          </div>
        </div>
      )}
      {ready && plus && ownMissing && (
        <div className="mk-need" data-testid="mk-need-conn">
          <Info size={15} />
          <div>
            <div>{choiceLabel(ai, own.providers)} isn’t connected on this PC. Connect it here, or pick another AI.</div>
            <button className="btn sm primary" onClick={() => openSettings('connections')}>
              <Plug size={13} /> Connect {own.providers.find((p) => p.id === splitRef(chosen.conn || '').provider)?.label.replace(/ \(on this PC\)$/, '') || 'it'}
            </button>
          </div>
        </div>
      )}

      <details className="gate-adv mk-adv fold">
        <summary>
          <ChevronRight size={14} className="fold-chev" />
          Advanced
        </summary>
        <div className="mk-row">
          <div>
            <label className="field-label" htmlFor="mk-hours-exact">
              Exact course length (hours)
            </label>
            <input id="mk-hours-exact" className="input mk-num" type="number" min={5} max={300} value={hours} onChange={(e) => setHours(Math.max(5, Math.min(300, Math.round(Number(e.target.value)) || 5)))} />
          </div>
          <div>
            <label className="field-label">AI for the questions</label>
            <span className="mk-hint">Which AI writes the practice questions once the class map is approved.</span>
            {aiSelect(itemsModel, setItemsModel, isOwn(ai) ? 'The same AI as the course' : 'Kea’s choice (Claude Sonnet)', 'mk-items-model')}
            {itemsOwn && <span className="mk-build-err">That AI isn’t connected on this PC.</span>}
          </div>
        </div>
        <label className="pe-check">
          <input type="checkbox" checked={readings} onChange={(e) => setReadings(e.target.checked)} /> Find open readings on the web (open textbooks and university course pages; Kea opens each one first)
        </label>
        <div className="mk-row">
          <div>
            <label className="field-label">Ways to ask each concept</label>
            <span className="mk-hint">Each way (explain it, apply it, work it out…) is one skill to master.</span>
            <select className="select" value={types} onChange={(e) => setTypes(Number(e.target.value))}>
              <option value={2}>2 (quicker)</option>
              <option value={3}>3 (recommended)</option>
              <option value={4}>4 (most thorough)</option>
            </select>
          </div>
          <div>
            <label className="field-label">Extra questions written ahead</label>
            <span className="mk-hint">Per skill, so a new question is ready when you miss one.</span>
            <select className="select" value={spares} onChange={(e) => setSpares(Number(e.target.value))}>
              <option value={2}>2 per skill</option>
              <option value={3}>3 per skill</option>
            </select>
          </div>
          <div>
            <label className="field-label">A missed skill comes back after</label>
            <span className="mk-hint">A new question on it, after this many others.</span>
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
            <span className="mk-hint">The test that opens the next chapter.</span>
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
            <span className="mk-hint">A fail sends only what you missed back to practice.</span>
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
            <span className="mk-hint">A test over every chapter so far.</span>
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
        {/* (Greyed out: says why, in one line.) */}
        <span className="muted" data-testid="mk-why">
          {!topic.trim()
            ? 'Type a topic first.'
            : !can
              ? 'Set up your own AI above first.'
              : itemsOwn
                ? 'The AI for the questions (Advanced) isn’t connected here.'
                : `Runs on ${isOwn(ai) ? (ownConn ? `${chosen.model} · ${ownConn.name}` : 'your own AI') : ready?.route === 'plan' ? 'your own Claude plan' : ready?.route === 'api' ? 'your own API key' : 'your own AI'}. It takes a while; you can keep using Kea.`}
        </span>
      </div>
    </div>
  );
}
