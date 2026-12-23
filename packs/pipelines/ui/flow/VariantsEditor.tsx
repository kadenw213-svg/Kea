// "Try versions" (Kea P8) under a step's settings: run the step 2–6 times side by side, each version with some
// settings changed (a small table: one row per version, one column per setting that changes). Off by default. The
// defaults: the prompt changes, 3 at once, a $2 spend cap for all of them together (the last two under Advanced).
// Link a Compare step after it to pick the best (the person, or the AI with a rubric).
import { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Copy } from 'lucide-react';
import { MODEL_CHOICES } from '../../../../src/core/packs/api/assistant';
import { modelsOf, ownChoiceId, stepTakesAnyModel, useOwnAi } from '../../../../src/core/packs/api/ownAi';
import { fieldsOf, specOf } from '../../lib/specs';
import { DEFAULT_CAP, DEFAULT_PARALLEL, VARIANT_MAX, startVariants, type VariantsConfig } from '../../lib/variants';
import type { FieldSpec, FlowNode } from '../../lib/types';

/** Settings a version may change: plain values (not files, buttons, rows or code), and never the common ones. */
const varyable = (f: FieldSpec) => ['text', 'longtext', 'number', 'toggle', 'select', 'model', 'folder'].includes(f.type) && !['retries', 'onError', 'timeout', 'notes', 'each', 'maxItems'].includes(f.key);

function Cell({ f, value, own, onChange, stepType }: { f: FieldSpec; value: any; own: any; onChange: (v: any) => void; stepType?: string }) {
  const ownAi = useOwnAi();
  useEffect(() => {
    if (f.type === 'model') ownAi.load();
  }, [f.type]);
  const ph = `Same as the step${own !== undefined && own !== '' ? `: ${String(own).replace(/\s+/g, ' ').slice(0, 40)}` : ''}`;
  if (f.type === 'select' || f.type === 'model') {
    // (A model may be one of your own AI connections' too, for the steps that run on any model: lib/ownAi.ts.)
    const ownOpts = f.type === 'model' && stepTakesAnyModel(stepType) && ownAi.allowed ? ownAi.connections.flatMap((c) => modelsOf(c, ownAi.models[c.id]).map((m) => ({ value: ownChoiceId(c, m.id), label: `${m.label} · ${c.name}` }))) : [];
    const opts = f.type === 'model' ? [{ value: 'default', label: 'Default' }, ...MODEL_CHOICES.map((m) => ({ value: m.id, label: m.label })), ...ownOpts] : f.options || [];
    return (
      <select className="select" value={value === undefined ? '' : String(value)} onChange={(e) => onChange(e.target.value === '' ? undefined : (opts.find((o) => String(o.value) === e.target.value)?.value ?? e.target.value))}>
        <option value="">Same as the step</option>
        {opts.map((o) => (
          <option key={String(o.value)} value={String(o.value)}>
            {o.label}
          </option>
        ))}
      </select>
    );
  }
  if (f.type === 'toggle')
    return (
      <select className="select" value={value === undefined ? '' : value ? 'on' : 'off'} onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value === 'on')}>
        <option value="">Same as the step</option>
        <option value="on">On</option>
        <option value="off">Off</option>
      </select>
    );
  if (f.type === 'number') return <input className="input" type="number" placeholder={ph} value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))} />;
  if (f.type === 'longtext') return <textarea className="input fl-text" rows={3} placeholder={ph} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
  return <input className="input" placeholder={ph} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
}

export function VariantsEditor({ node, onChange }: { node: FlowNode; onChange: (v: VariantsConfig | undefined, coalesce?: boolean) => void }) {
  const spec = specOf(node.type);
  const [adv, setAdv] = useState(false);
  if (!spec || spec.category === 'trigger') return null;
  const fields = fieldsOf(spec).filter(varyable);
  if (!fields.length) return null;
  const v: VariantsConfig | undefined = node.config.variants && typeof node.config.variants === 'object' ? node.config.variants : undefined;
  const count = Number(v?.count) || 0;
  const on = count >= 2;
  const vary = (v?.vary || []).filter((k) => fields.some((f) => f.key === k));
  const rows = Array.from({ length: Math.min(VARIANT_MAX, count) }, (_, i) => v?.rows?.[i] || { label: `Version ${i + 1}`, set: {} });
  const put = (patch: Partial<VariantsConfig>, coalesce = false) => onChange({ ...v, ...patch }, coalesce);
  const setCount = (n: number) => {
    if (n < 2) return onChange(undefined);
    if (!on) return onChange(startVariants(node, n, fields.some((f) => f.key === 'prompt') ? ['prompt'] : [fields[0].key]));
    const next = Array.from({ length: n }, (_, i) => rows[i] || { label: `Version ${i + 1}`, set: Object.fromEntries(vary.map((k) => [k, node.config[k]])) });
    put({ count: n, rows: next });
  };
  const setCell = (i: number, key: string, val: any) => put({ rows: rows.map((r, j) => (j === i ? { ...r, set: Object.fromEntries(Object.entries({ ...(r.set || {}), [key]: val }).filter(([, x]) => x !== undefined)) } : r)) }, true);
  const toggleVary = (key: string) => {
    if (vary.includes(key)) put({ vary: vary.filter((k) => k !== key), rows: rows.map((r) => ({ ...r, set: Object.fromEntries(Object.entries(r.set || {}).filter(([k]) => k !== key)) })) });
    else put({ vary: [...vary, key], rows: rows.map((r) => ({ ...r, set: { ...(r.set || {}), [key]: node.config[key] } })) });
  };
  return (
    <div className="fl-variants" data-testid="flow-variants">
      <div className="fl-field inline">
        <span className="fl-label">Try versions</span>
        <select className="select fl-vcount" value={on ? String(count) : '1'} onChange={(e) => setCount(Number(e.target.value))} data-testid="flow-variants-count">
          <option value="1">Off (run once)</option>
          {[2, 3, 4, 5, 6].map((n) => (
            <option key={n} value={n}>
              {n} versions
            </option>
          ))}
        </select>
      </div>
      {!on ? (
        <span className="fl-help">Run this step 2–6 ways at once (different wording, a different model…) and compare them. Add a Compare step after it to keep the best.</span>
      ) : (
        <>
          <div className="fl-vary">
            <span className="fl-help">What changes:</span>
            {fields.map((f) => (
              <button key={f.key} className={`fl-vary-chip ${vary.includes(f.key) ? 'on' : ''}`} onClick={() => toggleVary(f.key)} title={vary.includes(f.key) ? 'Stop changing this' : 'Change this in each version'}>
                {f.label}
              </button>
            ))}
          </div>
          <div className="fl-vrows">
            {rows.map((r, i) => (
              <div key={i} className="fl-vrow" data-variant={i + 1}>
                <div className="fl-vrow-head">
                  <span className="fl-vnum">{i + 1}</span>
                  <input className="input fl-vlabel" value={r.label || ''} placeholder={`Version ${i + 1}`} onChange={(e) => put({ rows: rows.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) }, true)} aria-label={`Name of version ${i + 1}`} />
                  {i > 0 && (
                    <button className="icon-btn sm" title="Copy the version above" onClick={() => put({ rows: rows.map((x, j) => (j === i ? { ...x, set: { ...(rows[i - 1].set || {}) } } : x)) })}>
                      <Copy size={13} />
                    </button>
                  )}
                </div>
                {vary.map((k) => {
                  const f = fields.find((x) => x.key === k)!;
                  return (
                    <label key={k} className="fl-vcell">
                      {vary.length > 1 && <span className="fl-cell-k">{f.label}</span>}
                      <Cell f={f} value={r.set?.[k]} own={node.config[k]} onChange={(x) => setCell(i, k, x)} stepType={node.type} />
                    </label>
                  );
                })}
                {!vary.length && <span className="fl-help">Same settings as the step (pick what changes above).</span>}
              </div>
            ))}
          </div>
          <button className="fl-adv-head sm" onClick={() => setAdv((a) => !a)}>
            {adv ? <ChevronDown size={14} /> : <ChevronRight size={14} />} Versions: advanced
          </button>
          {adv && (
            <>
              <div className="fl-field">
                <span className="fl-label">At most this many at once</span>
                <input className="input" type="number" min={1} max={VARIANT_MAX} value={v?.parallel ?? DEFAULT_PARALLEL} onChange={(e) => put({ parallel: Math.max(1, Math.min(VARIANT_MAX, Number(e.target.value) || 1)) }, true)} />
                <span className="fl-help">1 runs them one after another (for heavy steps like video, or an AI plan with limits).</span>
              </div>
              <div className="fl-field">
                <span className="fl-label">Spend cap for all versions ($)</span>
                <input className="input" type="number" min={0} step={0.5} value={v?.cap ?? DEFAULT_CAP} onChange={(e) => put({ cap: Math.max(0, Number(e.target.value) || 0) }, true)} data-testid="flow-variants-cap" />
                <span className="fl-help">At API prices. Once the versions have spent this together, no more start and the ones running stop. 0: no cap.</span>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
