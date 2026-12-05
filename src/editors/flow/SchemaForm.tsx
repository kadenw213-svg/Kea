// A tool's settings as a real form (Kea 0.138, gap audit #24): the "Use a Kea editor" and MCP-server steps draw the
// chosen tool's input schema with plain labels, the right control for each setting (text with chips for earlier
// steps' values, numbers, switches, lists to choose from, one-per-line lists, grouped settings), the rest under "More
// settings", and the raw JSON only at the bottom for those who want it. The fields come from lib/pipelines/schemaForm.ts.
import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { coerce, missingRequired, schemaFields, shown, type SchemaField } from '../../lib/pipelines/schemaForm';
import type { Execution, Flow, FlowNode } from '../../lib/pipelines/types';
import { ExprField } from './ExprField';
import './integ.css';

interface Ctx {
  flow: Flow;
  run: Execution | null;
  raw: boolean;
}

function Switch({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <button role="switch" aria-checked={!!value} className={`switch ${value ? 'on' : ''}`} onClick={() => onChange(!value)}>
      <span />
    </button>
  );
}

function One({ f, value, onChange, ctx, node, path }: { f: SchemaField; value: any; onChange: (v: any, coalesce?: boolean) => void; ctx: Ctx; node: FlowNode; path: string }) {
  const v = shown(f, value);
  let control: JSX.Element;
  if (f.kind === 'group') {
    const obj = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    control = (
      <div className="fl-schema-group">
        <Fields fields={f.fields || []} value={obj} onChange={(x, co) => onChange(Object.keys(x).length ? x : undefined, co)} ctx={ctx} node={node} path={`${path}.`} />
      </div>
    );
  } else if (f.kind === 'select')
    control = (
      <select className="select" value={value === undefined ? '' : String(value)} onChange={(e) => onChange(e.target.value === '' ? undefined : f.options!.find((o) => String(o.value) === e.target.value)?.value ?? e.target.value)}>
        <option value="">{f.default !== undefined ? `Default (${f.options?.find((o) => o.value === f.default)?.label ?? String(f.default)})` : 'Choose…'}</option>
        {(f.options || []).map((o) => (
          <option key={String(o.value)} value={String(o.value)}>
            {o.label}
          </option>
        ))}
      </select>
    );
  else if (f.kind === 'toggle') control = <Switch value={!!v} onChange={(b) => onChange(b)} />;
  else if (f.kind === 'number')
    control =
      typeof value === 'string' && value.includes('{{') ? (
        <ExprField value={value} onChange={(x, co) => onChange(coerce(f, x), co)} flow={ctx.flow} run={ctx.run} node={node} raw={ctx.raw} caretKey={`${node.id}.${path}`} />
      ) : (
        <input className="input" type="number" value={v} min={f.min} max={f.max} placeholder={f.default !== undefined ? `Default ${f.default}` : ''} onChange={(e) => onChange(coerce(f, e.target.value), true)} />
      );
  else if (f.kind === 'json' || f.kind === 'list')
    control = <textarea className={`input ${f.kind === 'json' ? 'fl-code' : 'fl-text'}`} rows={3} placeholder={f.placeholder} defaultValue={v} onBlur={(e) => onChange(coerce(f, e.target.value))} />;
  else control = <ExprField value={String(v ?? '')} onChange={(x, co) => onChange(coerce(f, x), co)} flow={ctx.flow} run={ctx.run} node={node} multiline={f.kind === 'longtext'} raw={ctx.raw} placeholder={f.placeholder || (f.default !== undefined ? `Default: ${String(f.default)}` : '')} rows={3} caretKey={`${node.id}.${path}`} />;
  return (
    <div className={`fl-field ${f.kind === 'toggle' ? 'inline' : ''}`} data-schema-field={path}>
      <span className="fl-label">
        {f.label}
        {f.required ? ' *' : ''}
      </span>
      {control}
      {f.help && <span className="fl-help">{f.help}</span>}
    </div>
  );
}

function Fields({ fields, value, onChange, ctx, node, path }: { fields: SchemaField[]; value: Record<string, any>; onChange: (v: Record<string, any>, coalesce?: boolean) => void; ctx: Ctx; node: FlowNode; path: string }) {
  const [more, setMore] = useState(() => fields.some((f) => f.advanced && value[f.key] !== undefined));
  const set = (k: string, x: any, co?: boolean) => {
    const next = { ...value };
    if (x === undefined) delete next[k];
    else next[k] = x;
    onChange(next, co);
  };
  const main = fields.filter((f) => !f.advanced);
  const extra = fields.filter((f) => f.advanced);
  return (
    <>
      {main.map((f) => (
        <One key={f.key} f={f} value={value[f.key]} onChange={(x, co) => set(f.key, x, co)} ctx={ctx} node={node} path={`${path}${f.key}`} />
      ))}
      {extra.length > 0 && (
        <>
          <button className="fl-adv-head sm" onClick={() => setMore(!more)}>
            {more ? <ChevronDown size={14} /> : <ChevronRight size={14} />} More settings ({extra.length})
          </button>
          {more && extra.map((f) => <One key={f.key} f={f} value={value[f.key]} onChange={(x, co) => set(f.key, x, co)} ctx={ctx} node={node} path={`${path}${f.key}`} />)}
        </>
      )}
    </>
  );
}

/** The whole form for a tool's input schema, with the JSON at the bottom. */
export function SchemaForm({ schema, value, onChange, ctx, node }: { schema: any; value: Record<string, any>; onChange: (v: Record<string, any>, coalesce?: boolean) => void; ctx: Ctx; node: FlowNode }) {
  const fields = useMemo(() => schemaFields(schema), [JSON.stringify(schema)]);
  const missing = missingRequired(fields, value);
  const [raw, setRaw] = useState(JSON.stringify(value || {}, null, 1));
  const [bad, setBad] = useState(false);
  useEffect(() => setRaw(JSON.stringify(value || {}, null, 1)), [JSON.stringify(value)]);
  return (
    <div className="fl-schema" data-testid="flow-schema-form">
      {!fields.length && <span className="fl-help">This action has no settings.</span>}
      <Fields fields={fields} value={value || {}} onChange={onChange} ctx={ctx} node={node} path="" />
      {missing.length > 0 && <span className="fl-help bad">Still needed: {missing.join(', ')}.</span>}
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
