// The settings panel on the right of a pipeline: generated from the selected node type's fields (specs.ts), so a new
// node type needs no panel code. Special field types (files, folder, model, module, tool, json) get their own controls;
// the rest are plain inputs. Advanced fields sit under Advanced. With no node selected: the pipeline's own settings
// and what would stop it running.
import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, FolderOpen, Loader2, Plus, Search, Trash2, X, AlertTriangle, CircleAlert } from 'lucide-react';
import { api } from '../../lib/api';
import { MODEL_CHOICES, onKea, onOwnPlan } from '../../lib/assistant';
import { fieldShown, fieldsOf, specOf, categoryOf } from '../../lib/pipelines/specs';
import { inputsOf, type Problem } from '../../lib/pipelines/graph';
import { discoverTools, knownTools, type ToolInfo } from '../../lib/pipelines/moduleTools';
import { runFieldAction } from '../../lib/pipelines/fieldActions';
import type { FieldSpec, Flow, FlowNode } from '../../lib/pipelines/types';
import { NodeIcon, colorOf } from './icons';
import { PickerField } from './TriggerBar';

const fileName = (p: string) => p.split(/[\\/]/).pop() || p;

function Toggle({ value, onChange, disabled }: { value: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button role="switch" aria-checked={!!value} className={`switch ${value ? 'on' : ''}`} disabled={disabled} onClick={() => onChange(!value)}>
      <span />
    </button>
  );
}

/** A tool's input, drawn as a form from its own schema (top-level properties), with the raw JSON under it. */
function ToolInput({ tool, value, onChange }: { tool: ToolInfo | undefined; value: Record<string, any>; onChange: (v: Record<string, any>) => void }) {
  const [raw, setRaw] = useState(JSON.stringify(value || {}, null, 1));
  const [bad, setBad] = useState(false);
  useEffect(() => {
    setRaw(JSON.stringify(value || {}, null, 1));
  }, [JSON.stringify(value)]);
  const props = Object.entries<any>(tool?.input_schema?.properties || {});
  const required = new Set(tool?.input_schema?.required || []);
  const set = (k: string, v: any) => {
    const next = { ...(value || {}) };
    if (v === '' || v === undefined) delete next[k];
    else next[k] = v;
    onChange(next);
  };
  return (
    <div className="fl-toolin">
      {props.map(([k, s]) => {
        const v = value?.[k];
        const label = `${k}${required.has(k) ? ' *' : ''}`;
        const kind = Array.isArray(s?.type) ? s.type[0] : s?.type;
        return (
          <label key={k} className="fl-field" title={s?.description || ''}>
            <span className="fl-label">{label}</span>
            {Array.isArray(s?.enum) ? (
              <select className="select" value={v ?? ''} onChange={(e) => set(k, e.target.value || undefined)}>
                <option value="">(default)</option>
                {s.enum.map((o: any) => (
                  <option key={String(o)} value={o}>
                    {String(o)}
                  </option>
                ))}
              </select>
            ) : kind === 'boolean' ? (
              <Toggle value={!!v} onChange={(b) => set(k, b)} />
            ) : kind === 'number' || kind === 'integer' ? (
              <input className="input" type="number" value={v ?? ''} onChange={(e) => set(k, e.target.value === '' ? undefined : Number(e.target.value))} />
            ) : kind === 'string' || !kind ? (
              <input className="input" value={typeof v === 'string' ? v : v === undefined ? '' : JSON.stringify(v)} onChange={(e) => set(k, e.target.value)} />
            ) : (
              <textarea
                className="input fl-code"
                rows={2}
                defaultValue={v === undefined ? '' : JSON.stringify(v)}
                onBlur={(e) => {
                  try {
                    set(k, e.target.value.trim() ? JSON.parse(e.target.value) : undefined);
                  } catch {}
                }}
              />
            )}
            {s?.description && <span className="fl-help">{String(s.description).slice(0, 180)}</span>}
          </label>
        );
      })}
      <details className="fl-raw">
        <summary>As JSON</summary>
        <textarea
          className={`input fl-code ${bad ? 'bad' : ''}`}
          rows={4}
          value={raw}
          onChange={(e) => {
            setRaw(e.target.value);
            try {
              const j = JSON.parse(e.target.value || '{}');
              if (j && typeof j === 'object' && !Array.isArray(j)) {
                setBad(false);
                onChange(j);
              } else setBad(true);
            } catch {
              setBad(true);
            }
          }}
        />
      </details>
    </div>
  );
}

function ToolPicker({ module, value, onChange }: { module: string; value: string; onChange: (v: string) => void }) {
  const [tools, setTools] = useState<ToolInfo[] | null>(() => knownTools(module));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    setTools(knownTools(module));
    setErr('');
  }, [module]);
  const find = async () => {
    setBusy(true);
    setErr('');
    try {
      setTools(await discoverTools(module));
    } catch (e: any) {
      setErr(String(e?.message || e));
    } finally {
      setBusy(false);
    }
  };
  const shown = (tools || []).filter((t) => !q || `${t.name} ${t.description}`.toLowerCase().includes(q.toLowerCase()));
  const cur = tools?.find((t) => t.name === value);
  return (
    <div className="fl-tools">
      {!tools ? (
        <button className="btn sm tonal" onClick={find} disabled={busy}>
          {busy ? <Loader2 size={14} className="spin-slow" /> : <Search size={14} />} Find this module’s actions
        </button>
      ) : (
        <>
          <div className="fl-row">
            <input className="input" placeholder={`Search ${tools.length} actions`} value={q} onChange={(e) => setQ(e.target.value)} />
            <button className="icon-btn sm" title="Look for new actions again" onClick={find} disabled={busy}>
              {busy ? <Loader2 size={14} className="spin-slow" /> : <Search size={14} />}
            </button>
          </div>
          <select className="select" size={Math.min(8, Math.max(3, shown.length))} value={value} onChange={(e) => onChange(e.target.value)}>
            {shown.map((t) => (
              <option key={t.name} value={t.name}>
                {t.name.replace(/_/g, ' ')}
              </option>
            ))}
          </select>
          {cur && <span className="fl-help">{cur.description.slice(0, 260)}</span>}
        </>
      )}
      {err && <span className="fl-help bad">{err}</span>}
    </div>
  );
}

/** A 'rows' field: a small table, one row per entry, with the field's own columns (text, a choice, or yes/no). */
function RowsEditor({ f, value, onChange }: { f: FieldSpec; value: any; onChange: (v: any[], coalesce?: boolean) => void }) {
  const rows: Record<string, any>[] = Array.isArray(value) ? value : [];
  const cols = f.columns || [];
  const blank = () => Object.fromEntries(cols.map((c) => [c.key, c.toggle ? false : c.options ? c.options[0]?.value ?? '' : '']));
  const setCell = (i: number, k: string, v: any, coalesce = false) => onChange(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)), coalesce);
  return (
    <div className="fl-rows" data-field={f.key}>
      {rows.length > 0 && (
        <div className="fl-rows-grid" style={{ gridTemplateColumns: `${cols.map((c) => (c.toggle ? 'auto' : 'minmax(0, 1fr)')).join(' ')} auto` }}>
          {cols.map((c) => (
            <span key={c.key} className="fl-rows-head">
              {c.label}
            </span>
          ))}
          <span />
          {rows.map((r, i) => (
            <div key={i} className="fl-rows-row">
              {cols.map((c) =>
                c.toggle ? (
                  <input key={c.key} type="checkbox" title={c.label} checked={!!r[c.key]} onChange={(e) => setCell(i, c.key, e.target.checked)} />
                ) : c.options ? (
                  <select key={c.key} className="select" value={String(r[c.key] ?? '')} onChange={(e) => setCell(i, c.key, e.target.value)}>
                    {c.options.map((o) => (
                      <option key={String(o.value)} value={String(o.value)}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input key={c.key} className="input" placeholder={c.placeholder || c.label} value={String(r[c.key] ?? '')} onChange={(e) => setCell(i, c.key, e.target.value, true)} />
                )
              )}
              <button className="icon-btn sm" title="Remove this row" onClick={() => onChange(rows.filter((_, j) => j !== i))}>
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
      )}
      <button className="btn sm" onClick={() => onChange([...rows, blank()])}>
        <Plus size={14} /> Add a row
      </button>
    </div>
  );
}

function ActionButton({ f, node, onChange }: { f: FieldSpec; node: FlowNode; onChange: (key: string, v: any) => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      className="btn sm tonal"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await runFieldAction(f.action, node, (k, v) => onChange(k, v));
        } finally {
          setBusy(false);
        }
      }}
    >
      {busy && <Loader2 size={14} className="spin-slow" />} {f.label}
    </button>
  );
}

function Control({ f, node, onChange }: { f: FieldSpec; node: FlowNode; onChange: (key: string, v: any, coalesce?: boolean) => void }) {
  const v = node.config[f.key];
  const set = (x: any, coalesce = false) => onChange(f.key, x, coalesce);
  switch (f.type) {
    case 'toggle': {
      const webOff = f.key === 'web' && node.type === 'ai' && !onOwnPlan();
      return <Toggle value={!!v} onChange={set} disabled={webOff && !v} />;
    }
    case 'select':
    case 'module':
      return (
        <select className="select" value={String(v ?? '')} onChange={(e) => set(f.options!.find((o) => String(o.value) === e.target.value)?.value ?? e.target.value)}>
          {(f.options || []).map((o) => (
            <option key={String(o.value)} value={String(o.value)}>
              {o.label}
            </option>
          ))}
        </select>
      );
    case 'model': {
      const kea = onKea();
      const own = onOwnPlan();
      return (
        <select className="select" value={String(v || 'default')} onChange={(e) => set(e.target.value)}>
          <option value="default">Default (Settings → Pipelines)</option>
          {MODEL_CHOICES.filter((m) => !m.planOnly || own).map((m) => (
            <option key={m.id} value={m.id}>
              {m.label} · {m.note}
            </option>
          ))}
          {kea && <option disabled>(On Kea’s AI, Kea picks the model)</option>}
        </select>
      );
    }
    case 'number':
      return <input className="input" type="number" value={v ?? ''} min={f.min} max={f.max} onChange={(e) => e.target.value !== '' && set(Math.min(f.max ?? Infinity, Math.max(f.min ?? -Infinity, Number(e.target.value))), true)} />;
    case 'longtext':
      return <textarea className="input fl-text" rows={f.key === 'prompt' ? 6 : 3} placeholder={f.placeholder} value={String(v ?? '')} onChange={(e) => set(e.target.value, true)} />;
    case 'files': {
      const list: string[] = Array.isArray(v) ? v : [];
      return (
        <div className="fl-files">
          {list.map((p) => (
            <span key={p} className="fl-chip" title={p}>
              {fileName(p)}
              <button className="icon-btn sm" title="Remove" onClick={() => set(list.filter((x) => x !== p))}>
                <X size={12} />
              </button>
            </span>
          ))}
          <button
            className="btn sm"
            onClick={async () => {
              const picked = await api.context.pickFiles({ title: 'Choose files' }).catch(() => []);
              if (picked.length) set([...list, ...picked.filter((p) => !list.includes(p))]);
            }}
          >
            <FolderOpen size={14} /> Choose files…
          </button>
        </div>
      );
    }
    case 'folder':
      return (
        <div className="fl-row">
          <input className="input" value={String(v ?? '')} placeholder="The pipeline’s folder" onChange={(e) => set(e.target.value, true)} />
          <button
            className="icon-btn sm"
            title="Choose a folder"
            onClick={async () => {
              const d = await api.openFolderDialog().catch(() => null);
              if (d) set(d);
            }}
          >
            <FolderOpen size={15} />
          </button>
        </div>
      );
    case 'rows':
      return <RowsEditor f={f} value={v} onChange={(x, c) => set(x, c)} />;
    case 'action':
      return <ActionButton f={f} node={node} onChange={(k, x) => onChange(k, x)} />;
    case 'picker':
      return <PickerField f={f} node={node} onChange={onChange} />;
    case 'tool':
      return <ToolPicker module={String(node.config.module || '')} value={String(v || '')} onChange={(t) => (onChange('tool', t), onChange('input', {}))} />;
    case 'json': {
      const tool = node.type === 'module' ? knownTools(String(node.config.module || ''))?.find((t) => t.name === node.config.tool) : undefined;
      if (node.type === 'module' && !node.config.tool) return <span className="fl-help">Pick an action first.</span>;
      return <ToolInput tool={tool} value={v && typeof v === 'object' ? v : {}} onChange={(x) => set(x, true)} />;
    }
    default:
      return <input className="input" value={String(v ?? '')} placeholder={f.placeholder} onChange={(e) => set(e.target.value, true)} />;
  }
}

function Fields({ fields, node, onChange }: { fields: FieldSpec[]; node: FlowNode; onChange: (key: string, v: any, coalesce?: boolean) => void }) {
  return (
    <>
      {fields
        .filter((f) => fieldShown(f, node.config))
        .map((f) => (
          <div key={f.key} className={`fl-field ${f.type === 'toggle' ? 'inline' : ''}`}>
            {f.type !== 'action' && (
              <span className="fl-label">
                {f.label}
                {f.required ? ' *' : ''}
              </span>
            )}
            <Control f={f} node={node} onChange={onChange} />
            {f.help && <span className="fl-help">{f.key === 'web' && node.type === 'ai' && !onOwnPlan() ? 'Web search works when the AI runs on your own Claude plan (Settings → AI → Advanced). On Kea’s AI or an API key there is no web search yet, so this stays off.' : f.help}</span>}
          </div>
        ))}
    </>
  );
}

export function NodePanel({
  flow,
  node,
  problems,
  onNode,
  onRemove,
  onFlow
}: {
  flow: Flow;
  node: FlowNode | null;
  problems: Problem[];
  onNode: (patch: Partial<FlowNode>, label: string, coalesce?: string) => void;
  onRemove: () => void;
  onFlow: (patch: Partial<Flow>, label: string, coalesce?: string) => void;
}) {
  const [adv, setAdv] = useState(false);
  const spec = node ? specOf(node.type) : null;
  const fields = useMemo(() => (spec ? fieldsOf(spec) : []), [spec]);
  if (!node)
    return (
      <aside className="fl-side">
        <div className="fl-side-head">
          <span className="fl-side-title">Pipeline</span>
        </div>
        <div className="fl-side-body">
          <div className="fl-field">
            <span className="fl-label">Name</span>
            <input className="input" value={flow.name} onChange={(e) => onFlow({ name: e.target.value }, 'Rename', 'name')} />
          </div>
          <div className="fl-field">
            <span className="fl-label">Where steps put new files</span>
            <div className="fl-row">
              <input className="input" placeholder="The pipeline’s own folder" value={flow.settings?.folder || ''} onChange={(e) => onFlow({ settings: { ...flow.settings, folder: e.target.value } }, 'Work folder', 'folder')} />
              <button
                className="icon-btn sm"
                title="Choose a folder"
                onClick={async () => {
                  const d = await api.openFolderDialog().catch(() => null);
                  if (d) onFlow({ settings: { ...flow.settings, folder: d } }, 'Work folder');
                }}
              >
                <FolderOpen size={15} />
              </button>
            </div>
            <span className="fl-help">Empty: the folder this pipeline is saved in (Documents until it’s saved). Keep the pipeline in a shared work folder and your team has it too.</span>
          </div>
          <div className="fl-field">
            <span className="fl-label">Before it can run</span>
            {problems.length ? (
              <ul className="fl-problems">
                {problems.map((p, i) => (
                  <li key={i} className={p.level}>
                    {p.level === 'error' ? <CircleAlert size={14} /> : <AlertTriangle size={14} />} {p.text}
                  </li>
                ))}
              </ul>
            ) : (
              <span className="fl-help">Nothing is missing: press Run.</span>
            )}
          </div>
          <p className="fl-help">Click a step to change it. Drag from a step’s right dot to another step’s left dot to link them, or press + on the dot to add the next step. Ask the AI (✦) to build or change the pipeline for you.</p>
        </div>
      </aside>
    );
  const basic = fields.filter((f) => !f.advanced);
  const more = fields.filter((f) => f.advanced);
  const ins = inputsOf(flow, node.id).map((id) => flow.nodes.find((n) => n.id === id)?.title || id);
  const mine = problems.filter((p) => p.node === node.id);
  const change = (key: string, v: any, coalesce?: boolean) => onNode({ config: { ...node.config, [key]: v } }, `Change ${node.title}`, coalesce ? `${node.id}.${key}` : undefined);
  return (
    <aside className="fl-side">
      <div className="fl-side-head">
        <span className="fl-badge" style={{ background: colorOf(node.type) }}>
          <NodeIcon type={node.type} size={14} />
        </span>
        <span className="fl-side-kind">{spec ? `${spec.title} · ${categoryOf(spec.category).label}` : `Unknown step (${node.type})`}</span>
        <button className="icon-btn sm" title="Remove this step (Delete)" onClick={onRemove}>
          <Trash2 size={15} />
        </button>
      </div>
      <div className="fl-side-body">
        <div className="fl-field">
          <span className="fl-label">Name</span>
          <input className="input" value={node.title} onChange={(e) => onNode({ title: e.target.value }, 'Rename step', `${node.id}.title`)} />
        </div>
        {spec && <p className="fl-help fl-what">{spec.what}</p>}
        {mine.length > 0 && (
          <ul className="fl-problems">
            {mine.map((p, i) => (
              <li key={i} className={p.level}>
                {p.level === 'error' ? <CircleAlert size={14} /> : <AlertTriangle size={14} />} {p.text}
              </li>
            ))}
          </ul>
        )}
        {spec && spec.inputs.length > 0 && <p className="fl-help">{ins.length ? `Gets what comes from: ${ins.join(', ')}.` : 'Nothing is linked into this step yet.'}</p>}
        <Fields fields={basic} node={node} onChange={change} />
        {more.length > 0 && (
          <div className="fl-adv">
            <button className="fl-adv-head" onClick={() => setAdv((a) => !a)}>
              {adv ? <ChevronDown size={15} /> : <ChevronRight size={15} />} Advanced
            </button>
            {adv && <Fields fields={more} node={node} onChange={change} />}
          </div>
        )}
      </div>
    </aside>
  );
}
