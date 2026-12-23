// Pipelines, triggers on this PC (Kea 0.133): the pipeline editor's trigger pieces, kept out of the editor's own files.
//   - ActiveSwitch (toolbar): turns the pipeline's triggers on or off, like n8n's Active switch. It runs the saved
//     file, so turning it on saves first.
//   - TriggerCardStatus (under a trigger step on the canvas): on or off, last fired, next run, last error.
//   - PickerField (settings panel): Choose form / Choose sheet in Google's own picker.
//   - AskForm (run log): the form a "Manual start with a form" asks for.
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { AlertTriangle, FolderOpen, Power } from 'lucide-react';
import { api } from '../../../../src/core/packs/api/api';
import { editorRegistry, toast, useTabs } from '../../../../src/core/packs/api/store';
import { AUTO_TRIGGERS } from '../../lib/triggerSpecs';
import { ago, must, triggers, type PipelineStatus } from '../../lib/triggerApi';
import type { FieldSpec, Flow, FlowNode } from '../../lib/types';
import './triggers.css';

// ---------- One status per pipeline file, shared by the switch and the cards ----------
const useStatus = create<{ byPath: Record<string, PipelineStatus | undefined> }>(() => ({ byPath: {} }));
const watching = new Map<string, number>();
async function refreshStatus(path: string) {
  const s = await triggers.status(path).catch(() => null);
  if (s) useStatus.setState((x) => ({ byPath: { ...x.byPath, [path.toLowerCase()]: s } }));
}
let offChanged: (() => void) | null = null;
function watchStatus(path: string) {
  watching.set(path, (watching.get(path) || 0) + 1);
  refreshStatus(path);
  if (!offChanged) offChanged = triggers.onChanged(() => watching.forEach((_n, p) => refreshStatus(p)));
  const t = setInterval(() => refreshStatus(path), 15000);
  return () => {
    clearInterval(t);
    const n = (watching.get(path) || 1) - 1;
    if (n) watching.set(path, n);
    else watching.delete(path);
  };
}
function usePipelineStatus(path: string | null): PipelineStatus | undefined {
  useEffect(() => (path ? watchStatus(path) : undefined), [path]);
  return useStatus((s) => (path ? s.byPath[path.toLowerCase()] : undefined));
}
export const hasAutoTrigger = (flow: Flow) => flow.nodes.some((n) => AUTO_TRIGGERS.has(n.type));

export function ActiveSwitch({ tabId, flow }: { tabId: string; flow: Flow }) {
  const path = useTabs((s) => s.tabs.find((t) => t.id === tabId)?.path || null);
  const dirty = useTabs((s) => !!s.tabs.find((t) => t.id === tabId)?.dirty);
  const st = usePipelineStatus(path);
  const [busy, setBusy] = useState(false);
  if (!hasAutoTrigger(flow) && !st?.active) return null;
  const on = !!st?.active;
  const flip = async () => {
    setBusy(true);
    try {
      let p = path;
      // (Triggers run the saved file: save first, so what runs is what's on screen.)
      if (!on && (dirty || !p)) {
        await editorRegistry.get(tabId)?.save(false);
        p = useTabs.getState().tabs.find((t) => t.id === tabId)?.path || null;
        if (!p || useTabs.getState().tabs.find((t) => t.id === tabId)?.dirty) throw new Error('Save the pipeline first, then turn it on.');
      }
      const s = await must(triggers.setActive(p!, !on));
      useStatus.setState((x) => ({ byPath: { ...x.byPath, [p!.toLowerCase()]: s } }));
      toast(s.active ? `On: it runs by itself while Kea is running${s.background ? ', even with the window closed' : ''}.` : 'Off: it runs only when you press Run.', s.active ? 'success' : undefined);
    } catch (e: any) {
      toast(String(e?.message || e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <label className={`fl-active ${on ? 'on' : ''}`} title={on ? 'Its triggers are on: it runs by itself. Changes run once you save.' : 'Turn its triggers on, so it runs by itself (Schedule, File in folder, Google Form…)'} data-testid="flow-active">
      <Power size={14} />
      <span>{on ? 'Active' : 'Off'}</span>
      <button role="switch" aria-checked={on} className={`switch ${on ? 'on' : ''}`} disabled={busy} onClick={flip}>
        <span />
      </button>
      {on && dirty && <span className="fl-help">Save to use your changes</span>}
    </label>
  );
}

/** The line under a trigger step: on or off, last fired, next run, last error. */
export function TriggerCardStatus({ tabId, node }: { tabId: string; node: FlowNode }) {
  const path = useTabs((s) => s.tabs.find((t) => t.id === tabId)?.path || null);
  const st = usePipelineStatus(AUTO_TRIGGERS.has(node.type) ? path : null);
  const [, tickNow] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tickNow((x) => x + 1), 30000);
    return () => clearInterval(t);
  }, []);
  if (!AUTO_TRIGGERS.has(node.type)) return null;
  const t = st?.triggers[node.id];
  const on = !!st?.active && !!t;
  const parts = [on ? 'On' : 'Off'];
  if (t?.lastFired) parts.push(`ran ${ago(t.lastFired)}`);
  if (on && t?.nextRun) parts.push(`next ${ago(t.nextRun)}`);
  return (
    <div className={`fl-trig-st ${on ? 'on' : ''} ${t?.lastError ? 'bad' : ''}`} title={[t?.note, t?.lastError].filter(Boolean).join('\n')} data-testid="trigger-status">
      <span className="fl-trig-dot" />
      {parts.join(' · ')}
      {t?.lastError && (
        <span className="fl-trig-err">
          <AlertTriangle size={11} /> {t.lastError}
        </span>
      )}
    </div>
  );
}

/** "Choose form" / "Choose sheet": Google's own picker (only what's picked is shared with Kea). */
export function PickerField({ f, node, onChange }: { f: FieldSpec; node: FlowNode; onChange: (key: string, v: any, coalesce?: boolean) => void }) {
  const isForm = f.picker !== 'gsheet';
  const nameKey = isForm ? 'formName' : 'sheetName';
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState('');
  const id = String(node.config[f.key] || '');
  return (
    <div className="fl-pick">
      {id && <span className="fl-chip" title={id}>{String(node.config[nameKey] || (isForm ? 'A Google Form' : 'A Google Sheet'))}</span>}
      <button
        className="btn sm"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setInfo('');
          try {
            const r = await must(triggers.pickGoogle(isForm ? 'form' : 'sheet'));
            if (!r) return;
            onChange(f.key, r.id);
            onChange(nameKey, r.name);
            setInfo(r.warning || (r.questions?.length ? `Questions: ${r.questions.slice(0, 8).join(', ')}${r.questions.length > 8 ? '…' : ''}` : r.tabs?.length ? `Tabs: ${r.tabs.join(', ')}` : ''));
          } catch (e: any) {
            toast(String(e?.message || e), 'error');
          } finally {
            setBusy(false);
          }
        }}
      >
        <FolderOpen size={14} /> {id ? 'Choose another…' : isForm ? 'Choose form…' : 'Choose sheet…'}
      </button>
      {info && <span className="fl-help">{info}</span>}
    </div>
  );
}

type AskField = { label: string; kind: string; required: boolean; options?: string[] };
/** The form a "Manual start with a form" asks for; Done gives the values. */
export function AskForm({ fields, onDone }: { fields: AskField[]; onDone: (values: Record<string, any>) => void }) {
  const [v, setV] = useState<Record<string, any>>({});
  const set = (k: string, x: any) => setV((o) => ({ ...o, [k]: x }));
  const missing = fields.filter((f) => f.required && (v[f.label] === undefined || v[f.label] === '' || (Array.isArray(v[f.label]) && !v[f.label].length)));
  return (
    <div className="fl-askform" data-testid="flow-askform">
      {fields.map((f) => (
        <label key={f.label} className={`fl-field ${f.kind === 'yesno' ? 'inline' : ''}`}>
          <span className="fl-label">
            {f.label}
            {f.required ? ' *' : ''}
          </span>
          {f.kind === 'longtext' ? (
            <textarea className="input" rows={3} value={v[f.label] || ''} onChange={(e) => set(f.label, e.target.value)} />
          ) : f.kind === 'choice' ? (
            <select className="select" value={v[f.label] || ''} onChange={(e) => set(f.label, e.target.value)}>
              <option value="">Choose…</option>
              {(f.options || []).map((o) => (
                <option key={o}>{o}</option>
              ))}
            </select>
          ) : f.kind === 'yesno' ? (
            <button role="switch" aria-checked={!!v[f.label]} className={`switch ${v[f.label] ? 'on' : ''}`} onClick={(e) => (e.preventDefault(), set(f.label, !v[f.label]))}>
              <span />
            </button>
          ) : f.kind === 'file' ? (
            <span className="fl-files">
              {(v[f.label] || []).map((p: string) => (
                <span key={p} className="fl-chip">
                  {p.split(/[\\/]/).pop()}
                </span>
              ))}
              <button
                className="btn sm"
                onClick={async (e) => {
                  e.preventDefault();
                  const picked = await api.context.pickFiles({ title: f.label }).catch(() => []);
                  if (picked.length) set(f.label, [...(v[f.label] || []), ...picked]);
                }}
              >
                <FolderOpen size={14} /> Choose…
              </button>
            </span>
          ) : (
            <input className="input" type={f.kind === 'number' ? 'number' : f.kind === 'date' ? 'date' : 'text'} value={v[f.label] ?? ''} onChange={(e) => set(f.label, e.target.value)} />
          )}
        </label>
      ))}
      <div className="fl-ask-actions">
        {missing.length > 0 && <span className="fl-help">Fill in {missing.map((m) => `“${m.label}”`).join(', ')}.</span>}
        <button className="btn primary sm" disabled={missing.length > 0} onClick={() => onDone(v)} data-testid="flow-form-start">
          Start
        </button>
      </div>
    </div>
  );
}
