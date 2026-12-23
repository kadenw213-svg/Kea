// "Which AI" (Kea 0.147): the picker on every AI step (AI, the AI presets, Follow my guidelines, Search the web, the
// Web agent, Compare's AI judge) and for Settings → Pipelines' default. Every connected AI at once: Kea's AI, the
// person's Claude plan or Claude API key, each of their own connections' models (lib/ownAi.ts), and the models Kea
// downloads to this PC. Each shows what it can do (pictures, video in, tools, cheap, best for writing or reasoning) and
// a rough price per run (lib/brains.ts). Claude is the default for every task and nothing nudges anyone to switch
// (owner: "claude should be able to do everything ... i just want the customizability"). "Default" shows what it means
// for this kind of task ("Default (Writing → Claude)": Which AI does what, Settings → Pipelines, or the pipeline's own).
// An AI the step names that isn't connected here says so with a "Connect …" right in the step, never a quiet fallback.
import { useEffect, useMemo, useState } from 'react';
import { Check, ChevronDown, Cpu, Plug, Sparkles } from 'lucide-react';
import { BADGE_TEXT, brainGroups, describeBrain, kindKey, kindOf, optionRef, portableBrain, TASK_KINDS, type Badge, type BrainOption } from '../lib/brains';
import { brainEnvOf, loadBrainExtras, ownCall, ownModelId, useBrainExtras, useOwnAi } from '../lib/ownAi';
import { usePlus } from '../core/account/plus';
import { useAiProvider, useEngineChoice } from '../core/account/plusUi';
import { openSettings, useSettings } from '../core/settings';
import { PasteKey } from './connections/QuickConnect';
import './brainPicker.css';

/** Providers whose key can be pasted right in the step (pipelines/keyServices.cjs ids). */
const PASTE = new Set(['anthropic', 'openai', 'gemini', 'xai', 'mistral', 'deepseek', 'openrouter', 'groq']);

export function Badges({ list, max = 6 }: { list: Badge[]; max?: number }) {
  return (
    <span className="bp-badges">
      {list.slice(0, max).map((b) => (
        <span key={b} className={`bp-badge bp-${b}`}>
          {BADGE_TEXT[b]}
        </span>
      ))}
    </span>
  );
}

/** What's connected, from the stores (re-renders when any of it changes). */
export function useBrainEnv() {
  const own = useOwnAi();
  const extras = useBrainExtras();
  const usual = useAiProvider();
  const signedIn = usePlus((s) => s.state?.signedIn) !== false;
  const pipelineDefault = String(useSettings((s) => s.values['pipelines.model']) || 'default');
  const ownNow = useEngineChoice().engine === 'api' ? useEngineChoice().model : '';
  const kindsSig = useSettings((s) => TASK_KINDS.map((k) => String(s.values[kindKey(k.id)] || 'default')).join('|'));
  useEffect(() => {
    own.load();
    loadBrainExtras();
  }, []);
  return useMemo(() => {
    const vals = kindsSig.split('|');
    const kinds = Object.fromEntries(TASK_KINDS.map((k, i) => [k.id, vals[i]]));
    return brainEnvOf(own, extras, { usual, ownMain: ownNow, signedIn, pipelineDefault, kinds });
  }, [own, extras, usual, ownNow, signedIn, pipelineDefault, kindsSig]);
}

export function BrainPicker({
  value,
  onChange,
  stepType,
  config = {},
  includeDefault = true,
  defaultLabel,
  kind,
  flowKinds,
  defaultsFrom = 'step',
  startOpen = false
}: {
  value: string;
  onChange: (v: string) => void;
  stepType?: string;
  config?: Record<string, any>;
  includeDefault?: boolean;
  defaultLabel?: string;
  /** The kind of task ("writing"…): from the step type when not given. */
  kind?: string;
  /** The pipeline's own choices per kind (its settings), for a step's "Default". */
  flowKinds?: Record<string, string>;
  /**
   * What "Default" means here: 'step' (the pipeline's choice, else Which AI does what, else Claude); 'pipeline' (a
   * pipeline's own row: Which AI does what, else Claude); 'settings' (a row in Which AI does what: Claude, the usual AI).
   */
  defaultsFrom?: 'step' | 'pipeline' | 'settings';
  /** Open the list at once (the model chip on a step's box: one click to the choices). */
  startOpen?: boolean;
}) {
  const own = useOwnAi();
  const env0 = useBrainEnv();
  const env = useMemo(() => (defaultsFrom === 'settings' ? { ...env0, pipelineDefault: 'default', kinds: {} } : defaultsFrom === 'pipeline' ? env0 : { ...env0, flowKinds }), [env0, defaultsFrom, flowKinds]);
  const k = kind || kindOf(stepType)?.id;
  const [open, setOpen] = useState(startOpen);
  const [typing, setTyping] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [connecting, setConnecting] = useState(false);
  const v = String(value || (includeDefault ? 'default' : 'claude-opus-5-5'));
  const state = describeBrain(v, env, k);
  const groups = useMemo(() => brainGroups(env, stepType, config), [env, stepType, config]);
  const loadAll = () => env.connections.forEach((c) => own.loadModels(c.id));
  useEffect(() => {
    if (startOpen) loadAll();
  }, [startOpen, env.connections.length]);
  const choose = (id: string) => {
    onChange(id);
    setOpen(false);
    setConnecting(false);
  };
  const useTyped = async () => {
    const m = name.trim();
    if (!typing || !m) return setTyping(null);
    // (Saved in the form that follows the person to other PCs: the provider and the connection's name, Kea 0.155.)
    const conn = env.connections.find((c) => c.id === typing);
    choose(ownModelId(conn ? optionRef(conn, env.connections) : typing, m));
    setTyping(null);
    setName('');
    await ownCall('addModel', { id: typing, model: m }).catch(() => {});
    useOwnAi.getState().load(true);
  };
  // (A choice saved before 0.155 names a connection by its id here: the same option as its portable form.)
  const on = (o: BrainOption) => o.id === v || o.id === portableBrain(v, env.connections);
  const row = (o: BrainOption) => (
    <button key={o.id} type="button" role="option" aria-selected={on(o)} className={`bp-opt ${on(o) ? 'on' : ''}`} disabled={!!o.disabled} title={o.disabled || undefined} onClick={() => choose(o.id)} data-brain={o.id}>
      <span className="bp-opt-main">
        <span className="bp-opt-name">
          {on(o) && <Check size={13} className="bp-check" />}
          {o.label}
        </span>
        <span className="bp-opt-sub">{o.disabled ? o.disabled : [o.sub, o.price].filter(Boolean).join(' · ')}</span>
      </span>
      {!o.disabled && <Badges list={o.badges} />}
    </button>
  );
  const connect = state.connect;
  return (
    <div className="bp" data-testid="brain-picker">
      <button type="button" className={`bp-current ${state.connected ? '' : 'missing'}`} aria-expanded={open} aria-haspopup="listbox" onClick={() => (setOpen(!open), !open && loadAll())} data-testid="brain-current">
        {state.via === 'local' ? <Cpu size={15} className="bp-ico" /> : <Sparkles size={15} className="bp-ico" />}
        <span className="bp-cur-main">
          <span className="bp-cur-name">{v === 'default' && defaultLabel ? defaultLabel : state.label}</span>
          <span className="bp-cur-sub">{[state.sub, state.connected ? '' : 'not connected here'].filter(Boolean).join(' · ')}</span>
        </span>
        {state.connected && <Badges list={brainBadges(state.facts)} max={3} />}
        <ChevronDown size={14} className="bp-chev" />
      </button>
      {!state.connected && (
        <div className="bp-missing" data-testid="brain-missing">
          <span>{state.why}</span>
          {connect && !connecting && (
            <span className="bp-acts">
              <button
                type="button"
                className="btn sm primary"
                data-testid="brain-connect"
                onClick={() => {
                  if (connect.kind === 'own' && connect.provider && PASTE.has(connect.provider)) return setConnecting(true);
                  openSettings(connect.kind === 'plus' ? 'plus' : connect.kind === 'account' ? 'account' : connect.kind === 'plan' ? 'connections' : 'assistant');
                }}
              >
                <Plug size={13} /> {connect.label}
              </button>
              <button type="button" className="btn sm ghost" onClick={() => setOpen(true)}>
                Pick another AI
              </button>
            </span>
          )}
          {connecting && connect?.provider && (
            <PasteKey
              service={connect.provider}
              autoFocus
              onSaved={() => {
                setConnecting(false);
                own.load(true);
              }}
            />
          )}
        </div>
      )}
      {defaultsFrom === 'step' && k && (
        <span className="bp-kinds-hint">
          The default for every {TASK_KINDS.find((x) => x.id === k)?.label.toLowerCase()} step is set in{' '}
          <button type="button" className="link-btn" onClick={() => openSettings('pipelines')}>
            Which AI does what
          </button>
          .
        </span>
      )}
      {open && (
        <div className="bp-list" role="listbox" aria-label="Which AI" data-testid="brain-list">
          {includeDefault && (
            <div className="bp-group">
              <button type="button" role="option" aria-selected={v === 'default'} className={`bp-opt ${v === 'default' ? 'on' : ''}`} onClick={() => choose('default')} data-brain="default">
                <span className="bp-opt-main">
                  <span className="bp-opt-name">
                    {v === 'default' && <Check size={13} className="bp-check" />}
                    {defaultLabel || describeBrain('default', env, k).label}
                  </span>
                  <span className="bp-opt-sub">{defaultsFrom === 'settings' ? 'Your usual AI (Settings → AI)' : defaultsFrom === 'pipeline' ? 'As set in Which AI does what' : 'This kind of task’s AI: Which AI does what'}</span>
                </span>
              </button>
            </div>
          )}
          {groups.map((g) => (
            <div key={g.id} className="bp-group">
              <div className="bp-group-label">
                {g.label}
                {g.conn && own.models[g.conn.id]?.loading ? ' · reading its models…' : ''}
              </div>
              {g.options.map(row)}
              {g.conn && (
                <button type="button" className="bp-opt bp-type" onClick={() => (setTyping(g.conn!.id), setName(''))}>
                  Type a model name…
                </button>
              )}
              {typing && g.conn?.id === typing && (
                <span className="bp-typed">
                  <input
                    className="input"
                    autoFocus
                    placeholder="Model name, e.g. llama3.2:3b"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') useTyped();
                      if (e.key === 'Escape') setTyping(null);
                    }}
                  />
                  <button type="button" className="btn sm" onClick={useTyped}>
                    Use
                  </button>
                </span>
              )}
            </div>
          ))}
          <div className="bp-foot">
            {defaultsFrom !== 'settings' && (
              <button type="button" className="link-btn" onClick={() => openSettings('pipelines')} data-testid="brain-kinds-link">
                Which AI does what…
              </button>
            )}
            <button type="button" className="link-btn" onClick={() => openSettings('connections')}>
              Connect another AI…
            </button>
            <span className="muted">Prices are rough, at each provider’s list price for a typical run.</span>
          </div>
        </div>
      )}
    </div>
  );
}

/** A connected brain's main abilities for the closed picker. */
function brainBadges(f: { vision: boolean; video: boolean; cheap: boolean; free?: boolean; good: string[] }): Badge[] {
  const out: Badge[] = [];
  if (f.video) out.push('video');
  else if (f.vision) out.push('vision');
  if (f.free) out.push('free');
  else if (f.cheap) out.push('cheap');
  if (f.good.includes('writing')) out.push('writing');
  else if (f.good.includes('reasoning')) out.push('reasoning');
  return out;
}

/**
 * "Which AI does what" (Kea 0.147): one AI per kind of task, all Claude (the usual AI) unless changed. In Settings →
 * Pipelines (`flow` missing) it sets the defaults for every pipeline; in a pipeline's settings, that pipeline's own.
 */
export function WhichAiDoesWhat({ flowKinds, onFlowKinds }: { flowKinds?: Record<string, string>; onFlowKinds?: (next: Record<string, string>) => void }) {
  const values = useSettings((s) => s.values);
  const set = (patch: Record<string, unknown>) => useSettings.getState().set(patch);
  const inPipeline = !!onFlowKinds;
  const legacy = String(values['pipelines.model'] || 'default');
  return (
    <div className="bp-kinds" data-testid="which-ai-does-what">
      {!inPipeline && <p className="bp-kinds-note">Every task runs on Claude (your usual AI) unless you pick another AI for it here. A pipeline can choose its own in its settings, and any box can choose its own: click the AI chip on the box.</p>}
      {TASK_KINDS.map((k) => (
        <div key={k.id} className="bp-kind" data-kind={k.id}>
          <span className="bp-kind-label">
            <b>{k.label}</b>
            <span className="muted">{k.what}</span>
          </span>
          <BrainPicker
            value={String((inPipeline ? flowKinds?.[k.id] : values[kindKey(k.id)]) || 'default')}
            onChange={(v) => (inPipeline ? onFlowKinds!({ ...(flowKinds || {}), [k.id]: v }) : set({ [kindKey(k.id)]: v }))}
            stepType={k.steps[0]}
            kind={k.id}
            defaultsFrom={inPipeline ? 'pipeline' : 'settings'}
            defaultLabel={inPipeline ? undefined : 'Claude (your usual AI)'}
          />
        </div>
      ))}
      {!inPipeline && legacy !== 'default' && (
        <div className="bp-kind" data-kind="all">
          <span className="bp-kind-label">
            <b>Every other AI step</b>
            <span className="muted">An earlier setting, used where a kind above is left on Claude</span>
          </span>
          <BrainPicker value={legacy} onChange={(v) => set({ 'pipelines.model': v })} defaultsFrom="settings" defaultLabel="Claude (your usual AI)" />
        </div>
      )}
    </div>
  );
}
