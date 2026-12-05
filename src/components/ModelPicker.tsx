// The model picker (Kea 0.137): one menu wherever a model is chosen (a pipeline step's Model, Settings → Pipelines'
// default). Grouped: Default, Claude (the person's usual route), each of their own AI connections (Settings → AI →
// Your own AI) with its models read from the provider, plus "Type a model name…", and the models Kea can download to
// this PC. Steps that need Claude's tools list the other models greyed out, and say why underneath.
import { useEffect, useState } from 'react';
import { MODEL_CHOICES, onKea, onOwnPlan } from '../lib/assistant';
import { LOCAL_MODELS } from '../lib/pipelines/localModels';
import { CLAUDE_ONLY_WHY, LOCAL, modelsOf, ownCall, ownModelId, ownModelLabel, stepTakesAnyModel, useOwnAi } from '../lib/ownAi';

const TYPE = '__type:';

export function ModelPicker({ value, onChange, stepType, defaultLabel = 'Default (Settings → Pipelines)', includeDefault = true }: { value: string; onChange: (v: string) => void; stepType?: string; defaultLabel?: string; includeDefault?: boolean }) {
  const own = useOwnAi();
  const [typing, setTyping] = useState<string | null>(null);
  const [name, setName] = useState('');
  useEffect(() => {
    own.load();
  }, []);
  const anyOk = stepTakesAnyModel(stepType);
  const conns = own.allowed ? own.connections : [];
  const loadAll = () => conns.forEach((c) => own.loadModels(c.id));
  const v = String(value || (includeDefault ? 'default' : MODEL_CHOICES[2].id));
  const kea = onKea();
  const plan = onOwnPlan();
  const claude = MODEL_CHOICES.filter((m) => !m.planOnly || plan);
  const groups = conns.map((c) => ({ c, models: modelsOf(c, own.models[c.id]) }));
  const locals = LOCAL_MODELS.filter((m) => m.task === 'text');
  const known = new Set<string>([...(includeDefault ? ['default'] : []), ...claude.map((m) => m.id), ...groups.flatMap((g) => g.models.map((m) => ownModelId(g.c.id, m.id))), ...locals.map((m) => LOCAL + m.key)]);
  const useTyped = async () => {
    const m = name.trim();
    if (!typing || !m) return setTyping(null);
    onChange(ownModelId(typing, m));
    setTyping(null);
    setName('');
    // (Remembered on the connection, so it's in the list next time.)
    await ownCall('addModel', { id: typing, model: m }).catch(() => {});
    useOwnAi.getState().load(true);
  };
  return (
    <div className="model-picker" style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
      <select
        className="select"
        value={v}
        onFocus={loadAll}
        onMouseDown={loadAll}
        onChange={(e) => {
          const x = e.target.value;
          if (x.startsWith(TYPE)) {
            setTyping(x.slice(TYPE.length));
            setName('');
          } else onChange(x);
        }}
      >
        {includeDefault && <option value="default">{defaultLabel}</option>}
        <optgroup label={kea ? 'Claude (on Kea’s AI, Kea picks the model)' : 'Claude'}>
          {claude.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label} · {m.note}
            </option>
          ))}
        </optgroup>
        {groups.map(({ c, models }) => (
          <optgroup key={c.id} label={`${c.name}${anyOk ? '' : ' (can’t do this step)'}${own.models[c.id]?.loading ? ' · loading…' : ''}`}>
            {models.map((m) => (
              <option key={m.id} value={ownModelId(c.id, m.id)} disabled={!anyOk}>
                {m.label}
              </option>
            ))}
            {anyOk && <option value={TYPE + c.id}>Type a model name…</option>}
          </optgroup>
        ))}
        {anyOk && (
          <optgroup label="On this PC (free; downloads once)">
            {locals.map((m) => (
              <option key={m.key} value={LOCAL + m.key}>
                {m.label}
              </option>
            ))}
          </optgroup>
        )}
        {!known.has(v) && <option value={v}>{ownModelLabel(v)}</option>}
      </select>
      {typing && (
        <span style={{ display: 'flex', gap: 4 }}>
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
          <button className="btn sm" onClick={useTyped}>
            Use
          </button>
        </span>
      )}
      {!anyOk && conns.length > 0 && <span className="muted" style={{ fontSize: 12 }}>{CLAUDE_ONLY_WHY}</span>}
    </div>
  );
}
