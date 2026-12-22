// The side panel on the right of a pipeline (Kea 0.133): the selected step's Settings, generated from its type's fields
// (specs.ts), so a new node type needs no panel code; and its Input and Output in the run shown (table, JSON or files),
// with "Run this step", "Pin as sample data" and, when it failed, "Fix it". Special field types (files, folder, model,
// module, tool, json, rows, code, file) get their own controls; settings that allow {{ }} references get chips, the
// value picker and a live preview (ExprField.tsx). Advanced fields sit under Advanced. With no step selected: the
// pipeline's own settings and what would stop it running.
import { paidSteps } from '../../lib/pipelines/planGate';
import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, FolderOpen, Loader2, Search, Trash2, X, AlertTriangle, CircleAlert, Plus, Play, Pin, PinOff, Wand2 } from 'lucide-react';
import { api } from '../../lib/api';
import { BrainPicker, WhichAiDoesWhat } from '../../components/BrainPicker';
import { fieldShown, fieldsOf, specOf, categoryOf, portsOf } from '../../lib/pipelines/specs';
import { inputItems, DAILY_SPEND_DEFAULT } from '../../lib/pipelines/engine';
import { inputsOf, type Problem } from '../../lib/pipelines/graph';
import { discoverTools, knownTools, type ToolInfo } from '../../lib/pipelines/moduleTools';
import type { Execution, FieldSpec, Flow, FlowNode, Pin as PinData } from '../../lib/pipelines/types';
import { ExprField } from './ExprField';
import { ItemsView } from './ItemsView';
import { runFieldAction } from '../../lib/pipelines/fieldActions';
import { NodeIcon, colorOf } from './icons';
import { PickerField } from './TriggerBar';
import { RemoteHookField } from './RemoteHookField';
import { REMOTE_PICKERS } from '../../lib/pipelines/remoteSpecs';
import { FailAlertSettings } from './FailAlertSettings';
import { VariantsEditor } from './VariantsEditor';
import { PlacesButton, PlaceText, WorkOrgField } from './BizFields';
import { OrgTargetField } from './OrgFields';
import { LocalModelField } from './LocalModelField';
import { GenServiceField } from './GenServiceField';
import { SchemaForm } from './SchemaForm';
import { McpToolField, knownMcpTool } from './McpToolField';
import { PipelineCallField } from './PipelineCallField';
import { UsageView } from './UsageView';
import { InlineConnect } from '../../components/connections/QuickConnect';
import { McpConnect, SiteConnect } from '../../components/connections/ConnectInPlace';
import { AiToolsField } from './AiToolsField';
import { connectionOf } from '../../lib/pipelines/genSpecs';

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
          {busy ? <Loader2 size={14} className="spin-slow" /> : <Search size={14} />} Find this editor’s actions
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

/** What a setting's control needs besides its value. */
interface FieldCtx {
  flow: Flow;
  run: Execution | null;
  raw: boolean;
  /** The pipeline's own file (Kea 0.143: "Run a pipeline" doesn't offer the pipeline itself). */
  path?: string | null;
}

/** A 'rows' setting: a small table of rows with the field's columns (conditions, fields to set, sort keys…). */
function Rows({ f, value, onChange, ctx, node }: { f: FieldSpec; value: any; onChange: (v: any[], coalesce?: boolean) => void; ctx: FieldCtx; node: FlowNode }) {
  const rows: any[] = Array.isArray(value) ? value : [];
  const cols = f.columns || [];
  const blank = () => Object.fromEntries(cols.map((c) => [c.key, c.default ?? (c.toggle ? false : c.options ? c.options[0]?.value : '')]));
  const set = (i: number, k: string, v: any, coalesce = false) => onChange(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)), coalesce);
  return (
    <div className="fl-rows" data-testid={`flow-rows-${f.key}`}>
      {rows.map((r, i) => (
        <div key={i} className="fl-row-item">
          {cols.map((c) => {
            if (c.hideIf && c.hideIf.in.includes(r?.[c.key === c.hideIf.key ? '' : c.hideIf.key])) return null;
            const v = r?.[c.key] ?? '';
            return (
              <label key={c.key} className={`fl-cell t-${c.toggle ? 'toggle' : c.type || (c.options ? 'select' : 'text')}`}>
                <span className="fl-cell-k">{c.label}</span>
                {c.toggle ? (
                  <Toggle value={!!r?.[c.key]} onChange={(b) => set(i, c.key, b)} />
                ) : c.type === 'select' || c.options ? (
                  <select className="select" value={String(v)} onChange={(e) => set(i, c.key, c.options!.find((o) => String(o.value) === e.target.value)?.value ?? e.target.value)}>
                    {(c.options || []).map((o) => (
                      <option key={String(o.value)} value={String(o.value)}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                ) : c.expressions ? (
                  <ExprField value={String(v)} onChange={(x, co) => set(i, c.key, x, co)} flow={ctx.flow} run={ctx.run} node={node} raw={ctx.raw} placeholder={c.placeholder} caretKey={`${node.id}.${f.key}.${i}.${c.key}`} />
                ) : (
                  <input className="input" type={c.type === 'number' ? 'number' : 'text'} placeholder={c.placeholder} value={String(v)} onChange={(e) => set(i, c.key, c.type === 'number' ? Number(e.target.value) : e.target.value, true)} />
                )}
              </label>
            );
          })}
          <button className="icon-btn sm fl-row-x" title="Remove this row" onClick={() => onChange(rows.filter((_, j) => j !== i))}>
            <X size={13} />
          </button>
        </div>
      ))}
      <button className="btn sm ghost" onClick={() => onChange([...rows, blank()])}>
        <Plus size={14} /> Add {f.key === 'conditions' ? 'a condition' : f.key === 'rules' ? 'a rule' : 'a row'}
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

function Control({ f, node, onChange, ctx }: { f: FieldSpec; node: FlowNode; onChange: (key: string, v: any, coalesce?: boolean) => void; ctx: FieldCtx }) {
  const v = node.config[f.key];
  const set = (x: any, coalesce = false) => onChange(f.key, x, coalesce);
  if (f.expressions && (f.type === 'text' || f.type === 'longtext')) return <ExprField value={String(v ?? '')} onChange={(x, co) => set(x, co)} flow={ctx.flow} run={ctx.run} node={node} multiline={f.type === 'longtext'} raw={ctx.raw} placeholder={f.placeholder} rows={f.key === 'prompt' ? 6 : 3} caretKey={`${node.id}.${f.key}`} />;
  switch (f.type) {
    case 'toggle': {
      return <Toggle value={!!v} onChange={set} />;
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
    case 'model':
      // (Kea 0.147, "Which AI": every connected AI with what it can do and a rough price: components/BrainPicker.tsx.)
      return <BrainPicker value={String(v || 'default')} onChange={(x) => set(x)} stepType={node.type} config={node.config} kind={f.key === 'judgeModel' ? 'judging' : undefined} flowKinds={(ctx.flow.settings as any)?.ai} />;
    case 'number':
      // (Its placeholder shows, e.g. "Default: the AI decides"; a number whose default is empty can be cleared back to it.
      // UI audit 2026-12-11.)
      return (
        <input
          className="input"
          type="number"
          value={v ?? ''}
          min={f.min}
          max={f.max}
          placeholder={f.placeholder}
          onChange={(e) => (e.target.value !== '' ? set(Math.min(f.max ?? Infinity, Math.max(f.min ?? -Infinity, Number(e.target.value))), true) : f.default === '' && set('', true))}
        />
      );
    case 'longtext':
      return <textarea className="input fl-text" rows={f.key === 'prompt' ? 6 : 3} placeholder={f.placeholder} value={String(v ?? '')} onChange={(e) => set(e.target.value, true)} />;
    case 'code':
      return (
        <textarea
          className="input fl-code fl-codebox"
          rows={10}
          spellCheck={false}
          value={String(v ?? '')}
          onChange={(e) => set(e.target.value, true)}
          onKeyDown={(e) => {
            if (e.key !== 'Tab') return;
            e.preventDefault();
            const t = e.currentTarget;
            const s = t.selectionStart;
            const next = `${t.value.slice(0, s)}  ${t.value.slice(t.selectionEnd)}`;
            set(next, true);
            requestAnimationFrame(() => t.setSelectionRange(s + 2, s + 2));
          }}
        />
      );
    case 'rows':
      return <Rows f={f} value={v} onChange={(x, co) => set(x, co)} ctx={ctx} node={node} />;
    case 'file':
      // (Kea 0.143: "Run a pipeline" picks from My pipelines and shows what the pipeline takes and gives back.)
      if (node.type === 'subflow' && f.key === 'file') return <PipelineCallField node={node} onChange={onChange} flow={ctx.flow} run={ctx.run} raw={ctx.raw} selfPath={ctx.path} />;
      return (
        <div className="fl-row">
          <input className="input" value={String(v ?? '')} placeholder={f.placeholder || 'A .keaflow file'} onChange={(e) => set(e.target.value, true)} />
          <button
            className="icon-btn sm"
            title={f.key === 'template' ? 'Choose a template' : 'Choose a pipeline'}
            onClick={async () => {
              const picked = await api.context.pickFiles({ title: f.key === 'template' ? 'Choose a template (.docx, .md or .html)' : 'Choose a pipeline (.keaflow)' }).catch(() => []);
              if (picked[0]) set(picked[0]);
            }}
          >
            <FolderOpen size={15} />
          </button>
        </div>
      );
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
          <PlacesButton value={String(v ?? '')} onPick={(x) => set(x)} />
          <PlaceText value={String(v ?? '')} />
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
    case 'action':
      return <ActionButton f={f} node={node} onChange={(k, x) => onChange(k, x)} />;
    case 'localmodel':
      return <LocalModelField f={f} node={node} onChange={(k, x) => onChange(k, x)} />;
    case 'picker':
      if (f.picker === 'genservice') return <GenServiceField f={f} node={node} onChange={(k, x) => onChange(k, x)} />;
      if (f.picker === 'workorg') return <WorkOrgField f={f} node={node} onChange={onChange} />;
      if (f.picker === 'mcptool') return <McpToolField f={f} node={node} onChange={(k, x) => onChange(k, x)} />;
      if (f.picker === 'aitools') return <AiToolsField f={f} node={node} onChange={(k, x) => onChange(k, x)} />;
      if (f.picker === 'orgtarget') return <OrgTargetField f={f} node={node} onChange={onChange} />;
      return REMOTE_PICKERS.has(f.picker || '') ? <RemoteHookField f={f} node={node} onChange={onChange} /> : <PickerField f={f} node={node} onChange={onChange} />;
    case 'tool':
      return <ToolPicker module={String(node.config.module || '')} value={String(v || '')} onChange={(t) => onChange('*', { tool: t, input: {} })} />;
    case 'json': {
      // (Kea 0.138: the chosen tool's settings as a real form, from its own schema: SchemaForm.)
      const tool = node.type === 'module' ? knownTools(String(node.config.module || ''))?.find((t) => t.name === node.config.tool) : node.type === 'mcp' ? knownMcpTool(node.config.url, node.config.tool) : undefined;
      if (node.type === 'module' && !node.config.tool) return <span className="fl-help">Pick an action first.</span>;
      if (node.type === 'mcp' && !node.config.tool) return <span className="fl-help">Choose a tool first.</span>;
      if (tool?.input_schema && typeof tool.input_schema === 'object') return <SchemaForm schema={tool.input_schema} value={v && typeof v === 'object' ? v : {}} onChange={(x, co) => set(x, co)} ctx={ctx} node={node} />;
      return <ToolInput tool={tool} value={v && typeof v === 'object' ? v : {}} onChange={(x) => set(x, true)} />;
    }
    default:
      return <input className="input" value={String(v ?? '')} placeholder={f.placeholder} onChange={(e) => set(e.target.value, true)} />;
  }
}

function Fields({ fields, node, onChange, ctx }: { fields: FieldSpec[]; node: FlowNode; onChange: (key: string, v: any, coalesce?: boolean) => void; ctx: FieldCtx }) {
  return (
    <>
      {fields
        .filter((f) => fieldShown(f, node.config))
        .map((f) => (
          <div key={f.key} className={`fl-field ${f.type === 'toggle' ? 'inline' : ''}`} data-field={f.key}>
            {f.type !== 'action' && (
              <span className="fl-label">
                {f.label}
                {f.required ? ' *' : ''}
              </span>
            )}
            <Control f={f} node={node} onChange={onChange} ctx={ctx} />
            {(f.key === 'connection' || f.key === 'credential') && <StepConnect node={node} field={f.key} onChange={onChange} />}
            {f.help && <span className="fl-help">{f.help}</span>}
          </div>
        ))}
    </>
  );
}

/**
 * Kea 0.143: a step that uses a service's key shows whether it's connected, or a paste box right here ("Connect
 * ElevenLabs"), so a missing key never means a trip to Settings. Generate steps by their provider; app steps by type.
 */
function StepConnect({ node, field, onChange }: { node: FlowNode; field: string; onChange: (key: string, v: any) => void }) {
  const c = node.config || {};
  // (Kea 0.150: an HTTP step's saved sign-in, and an MCP step's server, connect right here too.)
  if (node.type === 'http' && field === 'credential') return c.authType && c.authType !== 'none' && String(c.credential || '').trim() ? <SiteConnect name={String(c.credential)} url={String(c.url || '')} authType={String(c.authType)} headerName={c.authHeader} paramName={c.authParam} /> : null;
  if (node.type === 'mcp' && field === 'connection') return String(c.url || '').trim() && !/\{\{/.test(String(c.url)) ? <McpConnect url={String(c.url).trim()} connection={String(c.connection || '')} onConnected={(conn) => onChange('connection', conn)} /> : null;
  if (field !== 'connection') return null;
  if (node.type.startsWith('gen-') && c.provider && c.provider !== 'local') return <InlineConnect service={String(c.provider)} name={connectionOf(c)} />;
  if (['notion', 'airtable', 'stripe'].includes(node.type) && String(c.connection || '').trim()) return <InlineConnect service={node.type} name={String(c.connection).trim()} />;
  return null;
}


type Tab = 'settings' | 'input' | 'output';
const RAW_KEY = 'kea.pipelines.rawRefs';

export function NodePanel({
  flow,
  node,
  problems,
  run,
  running,
  onNode,
  onRemove,
  onFlow,
  onRunStep,
  onPin,
  onFix,
  tab: tabProp,
  setTab: setTabProp,
  onClose,
  path,
  viewOnly = false
}: {
  /** On the map (Kea 0.193): a step's input and output only, no settings (the AI changes steps; ⋯ → Edit by hand). */
  viewOnly?: boolean;
  /** The pipeline's file (its usage, and "Run a pipeline" leaving itself out). */
  path?: string | null;
  /** In a narrow editor the panel is a drawer: this closes it. */
  onClose?: () => void;
  flow: Flow;
  node: FlowNode | null;
  problems: Problem[];
  /** The run on screen (live, picked from Runs, or the last one). */
  run: Execution | null;
  running: boolean;
  onNode: (patch: Partial<FlowNode>, label: string, coalesce?: string) => void;
  onRemove: () => void;
  onFlow: (patch: Partial<Flow>, label: string, coalesce?: string) => void;
  onRunStep: (id: string) => void;
  /** Pin this output (items), or unpin (null). */
  onPin: (id: string, pin: PinData | null) => void;
  onFix: (id: string) => void;
  tab: Tab;
  setTab: (t: Tab) => void;
}) {
  const [adv, setAdv] = useState(false);
  // (Paid steps: the person types the limit before it runs, Kea 0.167.1: planGate.ts.)
  const needLimit = paidSteps(flow).length > 0 && (flow.settings?.dailySpend === undefined || flow.settings?.dailySpend === null);
  const [raw, setRaw] = useState(() => {
    try {
      return localStorage.getItem(RAW_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [aiKinds, setAiKinds] = useState(false);
  const toggleRaw = (v: boolean) => {
    setRaw(v);
    try {
      localStorage.setItem(RAW_KEY, v ? '1' : '0');
    } catch {}
  };
  const spec = node ? specOf(node.type) : null;
  const fields = useMemo(() => (spec ? fieldsOf(spec) : []), [spec]);
  const ctx: FieldCtx = { flow, run, raw, path };
  if (!node)
    return (
      <aside className="fl-side">
        <div className="fl-side-head">
          <span className="fl-side-title">Pipeline</span>
          {onClose && (
            <button className="icon-btn sm fl-side-x" title="Close" aria-label="Close" onClick={onClose}>
              <X size={15} />
            </button>
          )}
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
          <FailAlertSettings flow={flow} onFlow={onFlow} />
          <div className="fl-adv" data-field="whichAi">
            <button className="fl-adv-head" onClick={() => setAiKinds((a) => !a)} data-testid="flow-which-ai">
              {aiKinds ? <ChevronDown size={15} /> : <ChevronRight size={15} />} Which AI does what in this pipeline
            </button>
            {aiKinds && (
              <>
                <span className="fl-help">Default: as in Settings → Pipelines (Claude unless you changed it). Each box can still pick its own: click the AI chip on the box (it wins over these).</span>
                <WhichAiDoesWhat flowKinds={(flow.settings as any)?.ai || {}} onFlowKinds={(ai) => onFlow({ settings: { ...flow.settings, ai } }, 'Which AI does what')} />
              </>
            )}
          </div>
          <UsageView path={path} />
          <div className="fl-adv">
            <button className="fl-adv-head" onClick={() => setAdv((a) => !a)}>
              {adv ? <ChevronDown size={15} /> : <ChevronRight size={15} />} Advanced
            </button>
            {(adv || needLimit) && (
              <div className="fl-field" data-field="dailySpend">
                <span className="fl-label">Daily spending limit ($){needLimit ? ': set it before it runs' : ''}</span>
                <input
                  className="input"
                  type="number"
                  min={0}
                  step={1}
                  placeholder={needLimit ? 'Type a limit' : `${DAILY_SPEND_DEFAULT} (until you set one)`}
                  value={flow.settings?.dailySpend ?? ''}
                  onChange={(e) => onFlow({ settings: { ...flow.settings, dailySpend: Math.max(0, Number(e.target.value) || 0) } }, 'Daily spending limit', 'dailySpend')}
                />
                <span className="fl-help">The most this pipeline spends in one day, all its runs together: AI steps, Search the web, the Web agent and Generate steps (at API prices, on Kea’s AI or your own accounts). When it’s reached, paid steps wait until tomorrow. 0: no limit.</span>
              </div>
            )}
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
          <p className="fl-help">
            Click a step to change it. Drag from a step’s right dot to another step to link them, or press + to add the next step. Shift+drag selects several; Ctrl+C / Ctrl+V copy and paste them (as JSON, so you can paste a pipeline from anywhere). Ask the AI (✦) to build or change the pipeline for you.
          </p>
        </div>
      </aside>
    );
  // (Kea 0.147: "Which AI" comes first on an AI step, not under Advanced.)
  const basic = [...fields.filter((f) => !f.advanced && f.type === 'model'), ...fields.filter((f) => !f.advanced && f.type !== 'model')];
  const more = fields.filter((f) => f.advanced);
  const ins = inputsOf(flow, node.id).map((id) => flow.nodes.find((n) => n.id === id)?.title || id);
  const mine = problems.filter((p) => p.node === node.id);
  // (Key "*": several settings at once, e.g. a new action and its cleared settings. Two calls in a row would each start
  // from the same old settings, so the second would undo the first.)
  const change = (key: string, v: any, coalesce?: boolean) => onNode({ config: key === '*' ? { ...node.config, ...v } : { ...node.config, [key]: v } }, `Change ${node.title}`, coalesce ? `${node.id}.${key}` : undefined);
  const rec = run?.nodes[node.id];
  const pin = flow.pins?.[node.id];
  const input = run && rec ? inputItems(flow, run, node.id) : [];
  const tab: Tab = viewOnly && tabProp === 'settings' ? 'output' : tabProp;
  const failed = rec?.status === 'failed';
  return (
    <aside className="fl-side" data-testid="flow-side">
      <div className="fl-side-head">
        <span className="fl-badge" style={{ background: colorOf(node.type) }}>
          <NodeIcon type={node.type} size={14} />
        </span>
        <span className="fl-side-kind">{spec ? `${spec.title} · ${categoryOf(spec.category).label}` : `Unknown step (${node.type})`}</span>
        {!viewOnly && (
          <button className="icon-btn sm" title="Remove this step (Delete)" onClick={onRemove}>
            <Trash2 size={15} />
          </button>
        )}
        {onClose && (
          <button className="icon-btn sm" title="Close" aria-label="Close" onClick={onClose}>
            <X size={15} />
          </button>
        )}
      </div>
      <div className="fl-tabs" role="tablist">
        {((viewOnly ? ['input', 'output'] : ['settings', 'input', 'output']) as Tab[]).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTabProp(t)} data-testid={`flow-tab-${t}`}>
            {t === 'settings' ? 'Settings' : t === 'input' ? `Input${rec ? ` (${input.length})` : ''}` : `Output${rec?.status === 'done' ? ` (${rec.items.length})` : pin ? ` (${pin.items.length})` : ''}`}
          </button>
        ))}
      </div>
      {failed && (
        <div className="fl-fail">
          <div className="fl-fail-msg">
            <CircleAlert size={14} /> {rec!.error}
          </div>
          <button className="btn sm primary" onClick={() => onFix(node.id)} data-testid="flow-fix">
            <Wand2 size={14} /> Fix it
          </button>
        </div>
      )}
      <div className="fl-side-body">
        {tab === 'settings' && (
          <>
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
            <Fields fields={basic} node={node} onChange={change} ctx={ctx} />
            <VariantsEditor node={node} onChange={(v, co) => change('variants', v, co)} />
            <div className="fl-adv">
              <button className="fl-adv-head" onClick={() => setAdv((a) => !a)}>
                {adv ? <ChevronDown size={15} /> : <ChevronRight size={15} />} Advanced
              </button>
              {adv && (
                <>
                  <Fields fields={more} node={node} onChange={change} ctx={ctx} />
                  <div className="fl-field inline">
                    <span className="fl-label">Show references as raw text</span>
                    <Toggle value={raw} onChange={toggleRaw} />
                    <span className="fl-help">The {'{{ }}'} text behind the chips, to edit by hand (for example {'{{ $node["write"].json.title }}'}).</span>
                  </div>
                  <div className="fl-field">
                    <span className="fl-label">Step id</span>
                    <code className="fl-id">{node.id}</code>
                  </div>
                </>
              )}
            </div>
          </>
        )}
        {tab !== 'settings' && (
          <div className="fl-data">
            <div className="fl-data-actions">
              <button className="btn sm tonal" disabled={running} onClick={() => onRunStep(node.id)} title="Run just this step, with what the steps before it gave last time (they run too if they have nothing saved)" data-testid="flow-run-step">
                <Play size={13} /> Run this step
              </button>
              {tab === 'output' &&
                (pin ? (
                  <button className="btn sm ghost" onClick={() => onPin(node.id, null)} title="Runs run this step again">
                    <PinOff size={13} /> Unpin
                  </button>
                ) : (
                  <button className="btn sm ghost" disabled={rec?.status !== 'done'} onClick={() => rec && onPin(node.id, { items: rec.items, ...(rec.ports ? { ports: rec.ports } : {}), at: Date.now() })} title="Keep this output as sample data: runs use it instead of running this step (good for slow or costly AI steps while you build the rest)" data-testid="flow-pin">
                    <Pin size={13} /> Pin as sample data
                  </button>
                ))}
            </div>
            {tab === 'input' ? (
              <ItemsView items={input} empty={rec ? 'Nothing came into this step.' : 'Run the pipeline (or this step) to see what comes in.'} />
            ) : pin && !rec?.pinned && rec?.status !== 'done' ? (
              <>
                <p className="fl-help">Pinned sample data:</p>
                <ItemsView items={pin.items} />
              </>
            ) : rec?.status === 'done' && rec.ports && Object.keys(rec.ports).length > 1 ? (
              Object.entries(rec.ports).map(([p, its]) => (
                <div key={p} className="fl-port-out">
                  <div className="fl-label">{portsOf(node.type, node.config).outputs.find((x) => x.id === p)?.label || p}</div>
                  <ItemsView items={its} empty="Nothing went this way." />
                </div>
              ))
            ) : (
              <ItemsView items={rec?.status === 'done' ? rec.items : []} empty={rec ? (rec.error ? `It failed: ${rec.error}` : rec.note || 'It gave nothing.') : 'Run the pipeline (or this step) to see what it gives.'} />
            )}
            {!!rec?.steps?.length && (
              <details className="fl-log-steps">
                <summary>{rec.steps.length} step{rec.steps.length === 1 ? '' : 's'} it took</summary>
                <ol>
                  {rec.steps.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ol>
              </details>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
