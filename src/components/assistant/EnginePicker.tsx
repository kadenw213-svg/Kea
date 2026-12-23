// Which AI answers: the engine, its model and how hard it thinks. One picker, in two places: a small menu under the
// chat's header, and the same three choices at the top of Settings → AI. It is the one choice for all of Kea
// (ai.engine, ai.model, ai.effort): the sidebar, pipeline steps on "Default", and School's own AI on the engines it
// knows. Everything else about AI is under Advanced in Settings → AI.
import { useEffect } from 'react';
import { create } from 'zustand';
import { Check, ChevronDown, Sparkles } from 'lucide-react';
import { MenuButton } from '../Popover';
import { api } from '../../lib/api';
import type { EngineInfo } from '../../lib/api/tools';
import { openSettings, useSettings } from '../../core/settings';
import { EFFORTS, type EngineId } from '../../core/account/plus';
import { chooseEngine, useEngineChoice } from '../../core/account/plusUi';
import { MODEL_CHOICES } from '../../lib/assistant';

export const ENGINE_NAMES: Record<EngineId, { name: string; note: string }> = {
  'kea-account': { name: 'Kea’s AI', note: 'Included with your Kea account' },
  'claude-code': { name: 'Claude', note: 'Your own Claude plan, through Claude Code' },
  codex: { name: 'Codex', note: 'Your own ChatGPT plan, through Codex' },
  'gemini-cli': { name: 'Gemini', note: 'Your own Google account, through Gemini CLI' },
  antigravity: { name: 'Antigravity', note: 'Your own Google account, through Antigravity' },
  api: { name: 'An API key or a model on this PC', note: 'Any AI you connected under Your own AI' }
};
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
}

/** The models to offer for an engine: "Automatic" first, then what the engine says it has. */
function modelsFor(engine: EngineId, info?: EngineInfo): { id: string; name: string; note?: string }[] {
  if (engine === 'kea-account') return [{ id: '', name: 'Automatic', note: 'Kea picks the model for each message' }];
  if (engine === 'claude-code') return [{ id: '', name: 'Automatic', note: 'Picks per message: quick jobs on Haiku, hard work on Opus' }, ...MODEL_CHOICES.map((m) => ({ id: m.id, name: m.label, note: m.note }))];
  const own = (Array.isArray(info?.models) ? info!.models : []).filter((m) => m.id !== 'auto').map((m) => ({ id: m.id, name: m.name || m.id }));
  if (engine === 'api') return own;
  return [{ id: '', name: 'Automatic', note: `${ENGINE_NAMES[engine].name}’s own choice` }, ...own];
}
const notReady = (i?: EngineInfo) => (!i?.status ? '' : !i.status.installed ? 'Not installed on this PC' : !i.status.loggedIn ? 'Not signed in' : '');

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

/** The chip under the chat's header. */
export function EnginePicker({ compact = false }: { compact?: boolean }) {
  const { c, list, models, model, efforts } = useChoices();
  useEffect(() => void loadEngines(), []);
  const label = c.engine === 'kea-account' ? 'Kea’s AI' : model?.id ? model.name.split(' · ')[0] : ENGINE_NAMES[c.engine].name.replace(/^An API key.*/, 'Choose a model');
  return (
    <MenuButton
      align="right"
      title="Which AI answers"
      button={(open) => (
        <button className={`model-chip ${compact ? 'compact' : ''} ${open ? 'open' : ''}`} data-testid="engine-picker" onMouseDown={() => void loadEngines(true)}>
          <Sparkles size={13} />
          <span>{label}</span>
          <ChevronDown size={12} className="model-caret" />
        </button>
      )}
    >
      {(close) => (
        <div className="model-menu" data-testid="engine-menu">
          <div className="menu-title">AI</div>
          {(Object.keys(ENGINE_NAMES) as EngineId[]).map((id) => {
            const on = id === c.engine;
            const why = notReady(list.find((e) => e.id === id));
            return (
              <button key={id} className={`menu-item ${on ? 'checked' : ''}`} onClick={() => pickEngine(id, list)}>
                <span className="menu-grow">
                  {ENGINE_NAMES[id].name}
                  <span className="model-note">{why || ENGINE_NAMES[id].note}</span>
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
          <button className="menu-item" onClick={() => (openSettings('assistant'), close())}>
            <span className="menu-grow">Advanced…</span>
          </button>
        </div>
      )}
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
            {(Object.keys(ENGINE_NAMES) as EngineId[]).map((id) => (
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
          {ENGINE_NAMES[c.engine].note}.{why ? ` ${why}${info?.status?.help ? `: ${info.status.help}` : '.'}` : ''}
          {c.engine === 'api' && !models.length ? ' Connect one under Your own AI, below.' : ''}
          {['codex', 'gemini-cli', 'antigravity'].includes(c.engine) ? ' The sidebar and pipeline steps run on it; class scans, lessons and study questions run on Kea’s AI for now.' : ''}
        </p>
      </section>
    </div>
  );
}
