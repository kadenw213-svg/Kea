// Which AI answers: the engine, its model and how hard it thinks. One picker, in two places: the one chip in a chat's
// message box (which also holds what the chat used, the plan's limits and a quiet mark when the budget is close), and
// the same three choices at the top of Settings → AI. It is the one choice for all of Kea
// (ai.engine, ai.model, ai.effort): the sidebar, pipeline steps on "Default", and School's own AI on the engines it
// knows. Everything else about AI is under Advanced in Settings → AI.
// The order and the notes are the recommendation (owner, 2026-12-25): a Claude or ChatGPT plan, through Claude Code or
// Codex, is the main choice; Google's are listed after them. Kea's included AI is not a choice: it only sets the
// person's own AI up (electron/core/engine/includedAi.cjs), so a Kea with nothing chosen shows the set-up card
// (AiSetup.tsx). An AI that isn't on this PC yet is set up by Kea when it is chosen: nothing to install by hand.
import { useEffect, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import { Check, ChevronDown, ChevronLeft } from 'lucide-react';
import type { GovernorState } from '../../lib/api/jobs';
import { UsageBody } from './UsageMenu';
import { MenuButton } from '../../components/Popover';
import { api } from '../../lib/api';
import type { EngineInfo } from '../../lib/api/tools';
import { openSettings, useSettings } from '../settings';
import { EFFORTS, type EngineId } from '../account/aiChoice';
import { chooseEngine, useEngineChoice } from '../account/aiChoiceUi';
import { MODEL_CHOICES } from '../../lib/assistant';
import { toast } from '../../store';
import { ConnectRun } from '../connect/ConnectRun';

export const ENGINE_NAMES: Record<EngineId, { name: string; note: string }> = {
  'claude-code': { name: 'Claude', note: 'Your own Claude plan (Pro or Max), through Claude Code. The main choice' },
  codex: { name: 'Codex', note: 'Your own ChatGPT plan, through Codex. The main choice if you use ChatGPT' },
  'gemini-cli': { name: 'Gemini', note: 'A paid Google plan, through Gemini CLI. Google’s free accounts use Antigravity' },
  antigravity: { name: 'Antigravity', note: 'Google’s Gemini models, free with a Google account, through Antigravity' },
  api: { name: 'An API key or a model on this PC', note: 'Any AI you connected under Your own AI' },
  'kea-account': { name: 'Not set up', note: 'Kea needs an AI of your own. Choose one and Kea sets it up' }
};
/** The AIs a person can choose. (Kea's included AI only sets these up; it runs nothing else.) */
export const CHOICES = (Object.keys(ENGINE_NAMES) as EngineId[]).filter((id) => id !== 'kea-account');
const PROGRAMS: EngineId[] = ['claude-code', 'codex', 'gemini-cli', 'antigravity'];
/** What Settings → AI says under the choice while no AI is chosen. */
export const RECOMMEND = 'Everything in Kea runs on an AI of your own. Claude (a Pro or Max plan) or Codex (a ChatGPT plan) is the main choice: choose one and Kea sets it up for you. Antigravity is free with a Google account, with small limits. A model on your own PC (Ollama and others, under Your own AI below) is private and works offline, but is weaker.';

/** The person's own AI that is ready on this PC, best first, or '' (an engine that can't say counts as ready). */
export function ownReady(list: EngineInfo[]): EngineId | '' {
  for (const id of ['claude-code', 'codex', 'gemini-cli', 'antigravity'] as EngineId[]) {
    const e = list.find((x) => x.id === id);
    if (e && e.status?.installed && e.status?.loggedIn) return id;
  }
  return list.find((x) => x.id === 'api')?.models?.length ? 'api' : '';
}
/**
 * With nothing chosen and an AI of the person's own ready on this PC, Kea moves to it and says so once.
 * (`ai.keepIncluded`, set by hand in the settings file, keeps Kea's included AI: the owner's own tests.)
 */
function leaveIncluded(list: EngineInfo[]) {
  const v = useSettings.getState().values;
  if (String(v['ai.engine'] || 'kea-account') !== 'kea-account' || v['ai.keepIncluded'] === true) return;
  const own = ownReady(list);
  if (!own) return;
  pickEngine(own, list);
  toast(`Kea runs on ${own === 'api' ? 'the AI you connected' : ENGINE_NAMES[own].name} now.`, 'info');
}
const EFFORT_NAMES: Record<string, string> = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Maximum' };

// What main knows about each engine (ready or not, its models). Asked when a picker is first shown and again when
// it is opened, never on a timer: asking a program for its models starts it.
const useEngines = create<{ list: EngineInfo[]; at: number; loading: boolean }>(() => ({ list: [], at: 0, loading: false }));
export async function loadEngines(force = false) {
  const s = useEngines.getState();
  if (s.loading || (!force && Date.now() - s.at < 5 * 60_000 && s.list.length)) return;
  useEngines.setState({ loading: true });
  const list = await api.aiEngine
    .list()
    .catch(() => [] as EngineInfo[]);
  useEngines.setState({ list, at: Date.now(), loading: false });
  leaveIncluded(list);
}

/** The models to offer for an engine: "Automatic" first, then what the engine says it has. */
function modelsFor(engine: EngineId, info?: EngineInfo): { id: string; name: string; note?: string }[] {
  if (engine === 'kea-account') return [{ id: '', name: 'Automatic', note: 'Kea picks the model for each message' }];
  if (engine === 'claude-code') return [{ id: '', name: 'Automatic', note: 'Picks per message: quick jobs on Haiku, hard work on Opus' }, ...MODEL_CHOICES.map((m) => ({ id: m.id, name: m.label, note: m.note }))];
  const own = (Array.isArray(info?.models) ? info!.models : []).filter((m) => m.id !== 'auto').map((m) => ({ id: m.id, name: m.name || m.id }));
  if (engine === 'api') return own;
  return [{ id: '', name: 'Automatic', note: `${ENGINE_NAMES[engine].name}’s own choice` }, ...own];
}
const notReady = (i?: EngineInfo) => (!i?.status ? '' : !i.status.installed ? 'Not on this PC yet: Kea sets it up' : !i.status.loggedIn ? 'Not signed in: Kea signs it in' : '');
/** What main says about one engine, in a component (asked when first needed). */
export function useEngineInfo(id: EngineId): EngineInfo | undefined {
  useEffect(() => void loadEngines(), []);
  return useEngines((s) => s.list.find((e) => e.id === id));
}
/** Whether the chosen AI still has to be set up: nothing chosen, or a program that isn't on this PC or isn't signed in. */
export function needsSetUp(engine: EngineId, info: EngineInfo | undefined, keepIncluded: boolean): boolean {
  if (engine === 'kea-account') return !keepIncluded;
  return PROGRAMS.includes(engine) && !!info?.status && (!info.status.installed || !info.status.loggedIn);
}

function useChoices() {
  const c = useEngineChoice();
  const list = useEngines((s) => s.list);
  const info = list.find((e) => e.id === c.engine);
  const models = modelsFor(c.engine, info);
  // (A model that is set but not in the list, a name typed by hand or one from another PC, is still shown.)
  if (c.model && !models.some((m) => m.id === c.model)) models.push({ id: c.model, name: c.model.replace(/^own:[^:]*:/, '') });
  const model = models.find((m) => m.id === c.model) || models[0];
  const efforts = (info?.models?.find((m) => m.id === (c.model || 'auto'))?.efforts || []).filter((e) => EFFORTS.includes(e));
  return { c, list, info, models, model, efforts: efforts.length ? efforts : EFFORTS };
}
const setEffort = (e: string) => useSettings.getState().set({ 'ai.effort': e });
/** Choosing "An API key or a model on this PC" starts on its first model. */
function pickEngine(id: EngineId, list: EngineInfo[]) {
  if (id !== 'api') return chooseEngine(id);
  const kept = (useSettings.getState().values['ai.models'] as Record<string, string> | undefined)?.api;
  const first = list.find((e) => e.id === 'api')?.models?.[0]?.id;
  chooseEngine('api', kept || first || '');
}

// How close the chosen AI is to its limits (electron/core/governor): asked once, then followed.
const useGovernor = create<{ state: GovernorState | null }>(() => ({ state: null }));
let governed = false;
function watchGovernor() {
  if (governed || !window.api.governor) return;
  governed = true;
  void window.api.governor.state().then((state) => useGovernor.setState({ state })).catch(() => {});
  window.api.governor.onEvent((state) => useGovernor.setState({ state }));
}
const until = (ms: number | null) => (ms ? ` It opens up again about ${new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}.` : '');

/**
 * The chip in a chat's message box: which AI answers, as one word. Its menu holds the AI, the model, how hard it
 * thinks, and Usage (what Kea used, and `extra`: this chat's own figures and the plan's limits).
 */
export function EnginePicker({ extra, onPlan = false, showBars = true }: { extra?: ReactNode; onPlan?: boolean; showBars?: boolean }) {
  const { c, list, models, model, efforts } = useChoices();
  const [usage, setUsage] = useState(false);
  useEffect(() => void loadEngines(), []);
  useEffect(() => watchGovernor(), []);
  const level = useGovernor((s) => s.state?.engines?.[c.engine]);
  const label = c.engine === 'kea-account' ? 'Choose an AI' : model?.id ? model.name.split(' · ')[0] : ENGINE_NAMES[c.engine].name.replace(/^An API key.*/, 'Choose a model');
  const mark = level?.level === 'hard' ? 'hard' : level?.level === 'soft' ? 'soft' : '';
  const why = mark ? `${level!.why || (mark === 'hard' ? 'This AI’s limit is reached.' : 'This AI is close to its limit.')}${until(level!.resetsAt)}` : '';
  return (
    <MenuButton
      align="right"
      title={why || 'Which AI answers'}
      button={(open) => (
        <button className={`engine-chip ${open ? 'open' : ''}`} data-testid="engine-picker" data-budget={mark || undefined} onMouseDown={() => (void loadEngines(true), setUsage(false))}>
          {mark && <span className={`engine-mark ${mark}`} />}
          <span>{label}</span>
          <ChevronDown size={12} className="model-caret" />
        </button>
      )}
    >
      {(close) =>
        usage ? (
          <div className="model-menu" data-testid="usage-menu">
            <button className="menu-item" onClick={() => setUsage(false)}>
              <ChevronLeft size={14} /> <span className="menu-grow">Usage</span>
            </button>
            {extra}
            <UsageBody onPlan={onPlan} showBars={showBars} />
          </div>
        ) : (
          <div className="model-menu" data-testid="engine-menu">
            {why && <div className={`menu-note engine-why ${mark}`}>{why}</div>}
            <div className="menu-title">AI</div>
            {CHOICES.map((id) => {
              const on = id === c.engine;
              const no = notReady(list.find((e) => e.id === id));
              return (
                <button key={id} className={`menu-item ${on ? 'checked' : ''}`} onClick={() => pickEngine(id, list)}>
                  <span className="menu-grow">
                    {ENGINE_NAMES[id].name}
                    <span className="model-note">{no || ENGINE_NAMES[id].note}</span>
                  </span>
                  {on && <Check size={14} />}
                </button>
              );
            })}
            {models.length > 1 && (
              <>
                <div className="menu-sep" />
                <div className="menu-title">Model</div>
                {models.map((m) => {
                  const on = m.id === (model?.id ?? '');
                  return (
                    <button key={m.id || 'auto'} className={`menu-item ${on ? 'checked' : ''}`} onClick={() => (chooseEngine(c.engine, m.id), close())}>
                      <span className="menu-grow">
                        {m.name}
                        {m.note && <span className="model-note">{m.note}</span>}
                      </span>
                      {on && <Check size={14} />}
                    </button>
                  );
                })}
              </>
            )}
            <div className="menu-sep" />
            <div className="menu-title">How hard it thinks</div>
            <div className="model-efforts">
              {efforts.map((e) => (
                <button key={e} className={`btn sm text ${e === c.effort ? 'on' : ''}`} onClick={() => setEffort(e)}>
                  {EFFORT_NAMES[e]}
                </button>
              ))}
            </div>
            <div className="menu-sep" />
            <button className="menu-item" onClick={() => setUsage(true)} data-testid="engine-usage">
              <span className="menu-grow">Usage</span>
            </button>
            <button className="menu-item" onClick={() => (openSettings('assistant'), close())}>
              <span className="menu-grow">Advanced…</span>
            </button>
          </div>
        )
      }
    </MenuButton>
  );
}

/** The same three choices at the top of Settings → AI. */
export function EngineSettings() {
  const { c, list, info, models, model, efforts } = useChoices();
  useEffect(() => void loadEngines(true), []);
  const why = notReady(info);
  return (
    <div className="sextras pl-panel" style={{ display: 'block' }} data-testid="engine-settings">
      <section>
        <h3>Which AI runs Kea</h3>
        <div className="pl-row">
          <label className="pl-sub" style={{ margin: 0 }}>
            <b>AI</b>
          </label>
          <select className="select" value={c.engine} onChange={(e) => pickEngine(e.target.value as EngineId, list)} aria-label="Which AI runs Kea" data-testid="engine-select">
            {c.engine === 'kea-account' && <option value="kea-account">Choose an AI</option>}
            {CHOICES.map((id) => (
              <option key={id} value={id}>
                {ENGINE_NAMES[id].name}
              </option>
            ))}
          </select>
        </div>
        {models.length > 0 && (
          <div className="pl-row">
            <label className="pl-sub" style={{ margin: 0 }}>
              <b>Model</b>
            </label>
            <select className="select" value={model?.id ?? ''} onChange={(e) => chooseEngine(c.engine, e.target.value)} aria-label="Model" data-testid="engine-model">
              {models.map((m) => (
                <option key={m.id || 'auto'} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="pl-row">
          <label className="pl-sub" style={{ margin: 0 }}>
            <b>How hard it thinks</b>
          </label>
          <select className="select" value={efforts.includes(c.effort) ? c.effort : 'medium'} onChange={(e) => setEffort(e.target.value)} aria-label="How hard the AI thinks" data-testid="engine-effort">
            {efforts.map((e) => (
              <option key={e} value={e}>
                {EFFORT_NAMES[e]}
              </option>
            ))}
          </select>
        </div>
        <p className="pl-sub">
          {ENGINE_NAMES[c.engine].note}.{c.engine === 'api' && !models.length ? ' Connect one under Your own AI, below.' : ''}
          {['codex', 'gemini-cli', 'antigravity'].includes(c.engine) ? ' Chats, pipelines, lessons and study questions run on it. Class scans need a Claude plan of your own; your classes still update without one.' : ''}
          {c.engine === 'kea-account' ? ` ${RECOMMEND}` : ''}
        </p>
        {why && PROGRAMS.includes(c.engine) && <ConnectRun key={c.engine} input={{ engine: c.engine }} label={ENGINE_NAMES[c.engine].name} onDone={() => void loadEngines(true)} onSwitch={(to) => pickEngine(to as EngineId, list)} />}
      </section>
    </div>
  );
}
