// Settings → AI → Your own AI (Kea 0.137): connect AI you pay for or run yourself (Claude, OpenAI, Gemini, xAI,
// Mistral, DeepSeek, OpenRouter, any OpenAI-compatible service, Ollama, LM Studio or another server on your network).
// Each connection: Test (one tiny request), its models (read from the provider), Edit and Remove. Keys are saved in the
// main process with Windows' protection (electron/core/engine/ownAi.cjs) and never shown again; only their last 4 characters.
// Kea's own AI and the existing Claude choices above stay as they are.
import { useEffect, useRef, useState } from 'react';
import { Cpu, Plus, RefreshCw, Sparkles, Trash2 } from 'lucide-react';
import { toast, ask } from '../../store';
import { useSettings } from '../../core/settings';
import { modelsOf, ownCall, useOwnAi, type OwnConnection, type OwnProvider } from '../../lib/ownAi';
import '../../editors/flow/triggers.css';
import { usePlus } from '../../core/account/plus';
import { useOwnRoutePaused } from '../../core/account/plusUi';
import { PlusUpsell } from './PlusPanel';
import { GuideBox, useKeyServices } from '../connections/QuickConnect';

interface Form {
  id?: string;
  provider: string;
  name: string;
  key: string;
  baseUrl: string;
  model: string;
  org: string;
  project: string;
  timeout: string;
  maxTokens: string;
  temperature: string;
}
const blank = (p: OwnProvider): Form => ({ provider: p.id, name: p.label, key: '', baseUrl: p.key === 'optional' && !p.local ? '' : p.base, model: '', org: '', project: '', timeout: '', maxTokens: '', temperature: '' });
const fromConn = (c: OwnConnection): Form => ({ id: c.id, provider: c.provider, name: c.name, key: '', baseUrl: c.baseUrl || c.defaultBase, model: c.model, org: c.org, project: c.project, timeout: c.timeout == null ? '' : String(c.timeout), maxTokens: c.maxTokens == null ? '' : String(c.maxTokens), temperature: c.temperature == null ? '' : String(c.temperature) });

function ConnectionForm({ start, onDone }: { start: Form; onDone: () => void }) {
  const own = useOwnAi();
  const advanced = useSettings((s) => !!s.values['ui.showAdvanced']);
  const [f, setF] = useState<Form>(start);
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [models, setModels] = useState<{ id: string; label: string }[]>([]);
  const p = own.providers.find((x) => x.id === f.provider) || own.providers[0];
  // (Kea 0.150, guided setup: the same steps and key page as Connections, for the providers Kea has a guide for.)
  const guide = useKeyServices().find((s) => s.id === f.provider);
  const saved = f.id ? own.connections.find((c) => c.id === f.id) : undefined;
  const needsAddress = p && (p.local || p.key === 'optional');
  const put = (patch: Partial<Form>) => (setF({ ...f, ...patch }), setResult(null));
  const fields = () => ({ id: f.id, provider: f.provider, name: f.name, key: f.key || undefined, baseUrl: f.baseUrl === p?.base ? '' : f.baseUrl, model: f.model, org: f.org, project: f.project, timeout: f.timeout, maxTokens: f.maxTokens, temperature: f.temperature });
  // (Saved connections list their models from the provider; a new one shows Kea's list until it's saved.)
  useEffect(() => {
    if (!f.id) return setModels((p?.models || []).map((m) => ({ id: m, label: m })));
    ownCall('models', { id: f.id }).then((r) => setModels(r.models || [])).catch(() => {});
  }, [f.id, f.provider]);
  const test = async () => {
    setBusy('test');
    try {
      const r = await ownCall('test', fields());
      setResult(r.ok ? { ok: true, text: `It works${r.model ? ` (${r.model}${r.text ? ` answered “${r.text}”` : ''})` : ''}.` } : { ok: false, text: r.error || 'It didn’t work.' });
    } catch (e: any) {
      setResult({ ok: false, text: String(e?.message || e) });
    }
    setBusy('');
  };
  const save = async () => {
    setBusy('save');
    try {
      await ownCall('save', fields());
      await own.load(true);
      toast(f.key ? 'Saved. Kea won’t show the key again; you can replace it.' : 'Saved.', 'success');
      onDone();
    } catch (e: any) {
      toast(String(e?.message || e), 'error');
    }
    setBusy('');
  };
  if (!p) return null;
  return (
    <div className="pl-form" data-testid="ownai-form">
      <div className="pl-two">
        <label className="fl-field">
          <span className="fl-label">AI</span>
          <select className="select" value={f.provider} disabled={!!f.id} onChange={(e) => setF(blank(own.providers.find((x) => x.id === e.target.value)!))}>
            <optgroup label="Their own APIs">
              {own.providers.filter((x) => !x.local && (x.id === 'anthropic' || x.id === 'gemini')).map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </optgroup>
            <optgroup label="OpenAI-compatible (the address is filled in)">
              {own.providers.filter((x) => !x.local && x.id !== 'anthropic' && x.id !== 'gemini').map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </optgroup>
            <optgroup label="On this PC or your network (free)">
              {own.providers.filter((x) => x.local).map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
        <label className="fl-field">
          <span className="fl-label">Name</span>
          <input className="input" value={f.name} onChange={(e) => put({ name: e.target.value })} />
        </label>
      </div>
      {p.key !== 'no' && (
        <label className="fl-field">
          <span className="fl-label">{p.key === 'optional' ? 'API key (if it needs one)' : 'API key'}</span>
          <input className="input" type="password" autoComplete="off" value={f.key} placeholder={saved?.credential ? `Uses the key in “${saved.credential}” (Settings → Connections, ${saved.hint || 'empty'}). A new key here replaces it there too` : saved?.hasKey ? `Saved (${saved.hint}). Paste a new key to replace it` : p.keyHelp ? `From ${p.keyHelp}` : 'Paste the key'} onChange={(e) => put({ key: e.target.value })} />
        </label>
      )}
      {p.key === 'yes' && !saved?.hasKey && guide && <GuideBox svc={guide} compact />}
      {(needsAddress || advanced) && (
        <label className="fl-field">
          <span className="fl-label">Address{needsAddress ? '' : ' (Advanced: only to use a different address)'}</span>
          <input className="input" value={f.baseUrl} placeholder={p.base || 'https://api.example.com/v1'} onChange={(e) => put({ baseUrl: e.target.value })} />
        </label>
      )}
      <label className="fl-field">
        <span className="fl-label">Model to test with (steps choose their own)</span>
        <span style={{ display: 'flex', gap: 6 }}>
          <input className="input" list={`ownai-models-${f.provider}`} value={f.model} placeholder={p.local ? 'Empty: the first model the server has' : models[0]?.id || 'Type a model name'} onChange={(e) => put({ model: e.target.value })} />
          <datalist id={`ownai-models-${f.provider}`}>
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </datalist>
        </span>
      </label>
      {advanced && (
        <div className="pl-two">
          {p.org && (
            <>
              <label className="fl-field">
                <span className="fl-label">Organization id (optional)</span>
                <input className="input" value={f.org} placeholder="org-…" onChange={(e) => put({ org: e.target.value })} />
              </label>
              <label className="fl-field">
                <span className="fl-label">Project id (optional)</span>
                <input className="input" value={f.project} placeholder="proj_…" onChange={(e) => put({ project: e.target.value })} />
              </label>
            </>
          )}
          <label className="fl-field">
            <span className="fl-label">Time limit (seconds)</span>
            <input className="input" type="number" min={5} max={1800} value={f.timeout} placeholder={p.local ? '300' : '120'} onChange={(e) => put({ timeout: e.target.value })} />
          </label>
          <label className="fl-field">
            <span className="fl-label">Longest answer (tokens)</span>
            <input className="input" type="number" min={16} max={200000} value={f.maxTokens} placeholder="4096" onChange={(e) => put({ maxTokens: e.target.value })} />
          </label>
          <label className="fl-field">
            <span className="fl-label">Temperature (0–2; empty: the model’s own)</span>
            <input className="input" type="number" min={0} max={2} step={0.1} value={f.temperature} placeholder="Model’s default" onChange={(e) => put({ temperature: e.target.value })} />
          </label>
        </div>
      )}
      {result && <span className={`pl-sub ${result.ok ? '' : 'bad'}`}>{result.text}</span>}
      <div className="fl-ask-actions">
        <button className="btn sm ghost" onClick={onDone}>
          Cancel
        </button>
        <button className="btn sm" disabled={!!busy} onClick={test}>
          {busy === 'test' ? 'Testing…' : 'Test connection'}
        </button>
        <button className="btn primary sm" disabled={!!busy} onClick={save}>
          Save
        </button>
      </div>
    </div>
  );
}

function Row({ c, onEdit }: { c: OwnConnection; onEdit: () => void }) {
  const own = useOwnAi();
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [showModels, setShowModels] = useState(false);
  const list = own.models[c.id];
  const test = async () => {
    setStatus({ ok: true, text: 'Testing…' });
    try {
      const r = await ownCall('test', { id: c.id });
      setStatus(r.ok ? { ok: true, text: `Works (${r.model}).` } : { ok: false, text: r.error || 'It didn’t work.' });
    } catch (e: any) {
      setStatus({ ok: false, text: String(e?.message || e) });
    }
  };
  const remove = async () => {
    if ((await ask(`Remove “${c.name}”?`, 'Its key is deleted from this PC. Pipeline steps that use its models will say so when they run, until you pick another model.', [{ id: 'cancel', label: 'Cancel' }, { id: 'rm', label: 'Remove', danger: true, primary: true }])) !== 'rm') return;
    await ownCall('remove', { id: c.id }).catch((e) => toast(String(e.message), 'error'));
    own.load(true);
  };
  const models = modelsOf(c, list);
  return (
    <div className="pl-row" style={{ flexWrap: 'wrap' }}>
      {c.local ? <Cpu size={16} /> : <Sparkles size={16} />}
      <div className="pl-main">
        <span className="pl-name">{c.name}</span>
        <span className="pl-sub">
          {c.providerLabel}
          {c.type === 'gemini' ? ' · Gemini API (pictures, video and sound in)' : c.type === 'anthropic' ? ' · Anthropic API' : c.provider !== 'openai' ? ' · OpenAI-compatible' : ''}
          {c.credential ? ` · key from “${c.credential}” (Settings → Connections)` : c.hasKey ? ` · key ${c.hint}` : ''}
          {c.baseUrl ? ` · ${c.baseUrl}` : c.local ? ` · ${c.defaultBase}` : ''}
        </span>
        {status && <span className={`pl-sub ${status.ok ? '' : 'bad'}`}>{status.text}</span>}
        {showModels && (
          <span className="pl-sub">
            {list?.loading ? 'Reading its models…' : `${models.length} model${models.length === 1 ? '' : 's'}${list?.live ? '' : ' (Kea’s list: the provider’s own list couldn’t be read)'}: ${models.map((m) => m.id).join(', ') || 'none'}`}
            {list?.error ? ` · ${list.error}` : ''}{' '}
            <button className="link-btn" title="Read the list again" onClick={() => own.loadModels(c.id, true)}>
              <RefreshCw size={11} />
            </button>
          </span>
        )}
      </div>
      <button className="btn sm ghost" onClick={test}>
        Test
      </button>
      <button className="btn sm ghost" onClick={() => (setShowModels(!showModels), own.loadModels(c.id))}>
        Models
      </button>
      <button className="btn sm ghost" onClick={onEdit}>
        Edit…
      </button>
      <button className="icon-btn sm" title="Remove" onClick={remove}>
        <Trash2 size={14} />
      </button>
    </div>
  );
}

/**
 * "Run everything on" (Kea 0.186, the owner 2026-12-20: "connect to any AI with no Claude connected at all and have
 * Kea's functions work"): one of these connections runs every AI feature (the sidebar, pipelines, School, research).
 */
function RunEverything() {
  const own = useOwnAi();
  const provider = useSettings((s) => String(s.values['assistant.provider'] || 'kea'));
  const chosen = useSettings((s) => String(s.values['assistant.ownModel'] || ''));
  if (!own.allowed || !own.connections.length) return null;
  const value = provider === 'own' ? chosen : '';
  const pick = (v: string) => {
    if (v) useSettings.getState().set({ 'assistant.provider': 'own', 'assistant.ownModel': v });
    else useSettings.getState().set({ 'assistant.provider': 'kea' });
  };
  return (
    <div className="pl-row" data-testid="ownai-everything">
      <label className="pl-sub" style={{ margin: 0 }}>
        <b>Run all of Kea’s AI on</b>
      </label>
      <select className="select" value={value} onChange={(e) => pick(e.target.value)} aria-label="Run all of Kea’s AI on">
        <option value="">Kea’s AI or Claude (Settings → AI: Run AI features on)</option>
        {own.connections.map((c) => (
          <optgroup key={c.id} label={c.name}>
            {modelsOf(c).map((m) => (
              <option key={m.id} value={`own:${c.id}:${m.id}`}>
                {m.label} · {c.name}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      {value && <p className="pl-sub">The sidebar, pipelines, School (scans, lessons, questions, marking) and research all use it, with no Claude needed. A pipeline step can still pick another AI under Which AI.</p>}
    </div>
  );
}

export function OwnAiPanel() {
  const own = useOwnAi();
  const provider = useSettings((s) => String(s.values['assistant.provider'] || 'kea'));
  const [form, setForm] = useState<Form | null>(null);
  const paused = useOwnRoutePaused();
  const openConnect = usePlus((x) => x.openConnect);
  const plusWhy = usePlus((x) => x.state?.why);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    own.load(true);
  }, []);
  // (Kea Plus just turned on: "Connect an AI" opens here at once.)
  useEffect(() => {
    if (!openConnect || !own.allowed || !own.providers.length) return;
    usePlus.setState({ openConnect: false });
    setForm(blank(own.providers[0]));
    setTimeout(() => box.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 50);
  }, [openConnect, own.allowed, own.providers.length]);
  return (
    <div className="sextras pl-panel" style={{ display: 'block' }} data-testid="ownai-panel" ref={box}>
      <section>
        <h3>Your own AI</h3>
        <p className="pl-sub">
          Connect as many AI as you like, all at once: Claude, OpenAI, Gemini, Grok, Mistral, DeepSeek, OpenRouter, Groq, any OpenAI-compatible service, or a model on your own PC (Ollama, LM Studio, llama.cpp). Every AI step in a pipeline then has them under “Which AI”, so each step can use a different one; the default is in Settings → Pipelines. Pick one below to run all of Kea’s AI on it instead of Claude.
        </p>
        <p className="pl-sub">Keys are saved on this PC with Windows’ protection, sent only to that provider, and never shown again. Requests go straight from this PC to the provider, on your own account; they never use Kea’s AI credits.</p>
        {own.allowed && (plusWhy === 'active' || plusWhy === 'owner') && (
          <p className="pl-sub" data-testid="ownai-plus">
            Kea Plus is on{plusWhy === 'owner' ? ' (included for the owner)' : ''}.
          </p>
        )}
        {provider === 'plan' && !own.claudePlan && <p className="pl-sub bad">Using your own Claude plan in Kea is switched off for now, so AI features run on Kea’s AI. Connect an API key here instead.</p>}
        {!own.allowed && <PlusUpsell />}
        {paused && <p className="pl-sub">Run AI features on is set to your own {provider === 'plan' ? 'Claude plan' : 'API key'}, which is part of Kea Plus, so AI features run on Kea’s AI for now. They go back to yours when Kea Plus is on.</p>}
        {!own.allowed && own.connections.length > 0 && <p className="pl-sub">Your saved connections stay on this PC and work again when Kea Plus is on. Pipeline steps that use them run on Kea’s AI until then.</p>}
        {own.problem && <p className="pl-sub bad">{own.problem}</p>}
        {!own.available && <p className="pl-sub bad">Windows’ protection for saved passwords isn’t available on this PC, so Kea can’t save AI connections here.</p>}
        <RunEverything />
        <div className="pl-list" data-testid="ownai-list">
          {own.connections.map((c) => (
            <Row key={c.id} c={c} onEdit={() => setForm(fromConn(c))} />
          ))}
        </div>
        {form ? (
          <ConnectionForm key={form.id || form.provider} start={form} onDone={() => setForm(null)} />
        ) : (
          own.allowed &&
          own.providers.length > 0 && (
            <div className="pl-row-acts">
              <button className="btn sm" onClick={() => setForm(blank(own.providers[0]))} data-testid="ownai-add">
                <Plus size={14} /> Connect an AI
              </button>
              <button className="btn sm" onClick={() => setForm(blank(own.providers.find((p) => p.id === 'ollama') || own.providers[0]))}>
                <Plus size={14} /> Connect a model on this PC
              </button>
            </div>
          )
        )}
      </section>
    </div>
  );
}
