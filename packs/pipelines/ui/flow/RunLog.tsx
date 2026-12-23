// The Runs panel under the canvas (Kea 0.133): on the left every run kept for this pipeline (status, when, how long,
// what started it; test runs and "Run this step" runs marked), on the right the chosen run step by step: status, what
// it's doing, items in and out, files to open, the AI's steps, the error with "Fix it", and the question a checkpoint
// asks, with Done. Clicking a step shows its input and output in the side panel.
import { useEffect, useRef, useState } from 'react';
import { toast } from '../../../../src/core/packs/api/store';
import { InlineConnect } from '../../../../src/core/packs/api/QuickConnect';
import { SiteConnect } from '../../../../src/core/packs/api/ConnectInPlace';
import { ChevronDown, ChevronRight, Columns3, FileText, FlaskConical, FolderOpen, MonitorPlay, Wand2, X, Crosshair } from 'lucide-react';
import { api } from '../../../../src/core/packs/api/api';
import { openPaths } from '../../../../src/core/packs/api/open';
import { topoOrder } from '../../lib/graph';
import type { PendingAsk } from '../../lib/runner';
import type { Execution, Flow, NodeExec } from '../../lib/types';
import { STATUS_LABEL, StatusIcon } from './Canvas';
import { NodeIcon } from './icons';
import { AskForm } from './TriggerBar';
import { CompareView } from './CompareView';
import { Teleprompter } from './Teleprompter';
import { money } from '../../lib/variants';
import { ApprovalCard } from './ApprovalCard';
import { ActivityButton } from './ActivityLog';
import './functions.css';
import { dollars, runUsage, usageWords } from '../../lib/usage';
import type { SubRun } from '../../lib/types';

/** The pipelines a "Run a pipeline" step called (Kea 0.143): each with how its steps went, nested like the run itself. */
function SubCalls({ calls, depth = 0 }: { calls: SubRun[]; depth?: number }) {
  return (
    <div className="fl-log-calls" data-testid="flow-log-calls">
      {calls.map((c, i) => (
        <SubCall key={i} c={c} n={calls.length > 1 ? i + 1 : 0} depth={depth} />
      ))}
    </div>
  );
}
function SubCall({ c, n, depth }: { c: SubRun; n: number; depth: number }) {
  const [open, setOpen] = useState(c.status !== 'done');
  const canOpen = /[\\/]/.test(c.file);
  return (
    <div className={`fl-log-call st-${c.status}`}>
      <div className="fl-log-call-head">
        <button className="link-btn sm" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          <span className={`fl-run-dot st-${c.status}`} />
          <b>{c.name}</b>
        </button>
        <span className="fl-log-word">
          {n ? `call ${n} · ` : ''}
          {RUN_LABEL[c.status]}
          {c.ms !== undefined ? ` · ${c.ms < 1000 ? '<1 s' : `${Math.round(c.ms / 1000)} s`}` : ''}
          {c.usage?.cost ? ` · ${dollars(c.usage.cost)}` : ''}
        </span>
        {canOpen && (
          <button className="link-btn sm" onClick={() => openPaths([c.file])} title={`Open ${c.file}`}>
            Open
          </button>
        )}
      </div>
      {open && (
        <ol className="fl-log-call-steps">
          {c.steps.map((st) => (
            <li key={st.id} className={`st-${st.status}`}>
              <span className={`fl-log-st st-${st.status}`}>
                <StatusIcon s={st.status} />
              </span>
              <NodeIcon type={st.type} size={13} />
              <span className="fl-log-call-title">{st.title}</span>
              <span className="fl-help">
                {STATUS_LABEL[st.status]}
                {st.inCount !== undefined && st.status !== 'skipped' ? ` · ${st.inCount} in${st.outCount !== undefined ? ` → ${st.outCount} out` : ''}` : ''}
                {st.cost ? ` · ${dollars(st.cost)}` : ''}
              </span>
              {st.error && <div className="fl-log-err fl-log-call-err">{st.error}</div>}
              {!!st.calls?.length && depth < 4 && <SubCalls calls={st.calls} depth={depth + 1} />}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

const fileName = (p: string) => p.split(/[\\/]/).pop() || p;
export const RUN_LABEL: Record<Execution['status'], string> = { running: 'Running', needs: 'Needs you', done: 'Finished', failed: 'Failed', stopped: 'Stopped' };
const when = (t: number) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const secs = (a?: number, b?: number) => {
  if (!a || !b) return '';
  if (b - a < 1000) return '<1 s';
  const s = Math.max(0, Math.round((b - a) / 1000));
  return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min ${s % 60 ? `${s % 60} s` : ''}`.trim() : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`;
};
const TRIGGER: Record<string, string> = { manual: 'Run button', ai: 'The AI', test: 'Test run', step: 'Run this step' };
const triggerLabel = (r: Execution) => (r.partial ? 'Run this step' : TRIGGER[r.trigger] || r.trigger.replace(/^\w/, (c) => c.toUpperCase()));

/** What a waiting run asks, with Done (also used by Studio for runs with no tab open). An approval: the approval card. */
export function AskPanel({ ask }: { ask: PendingAsk }) {
  return ask.approve ? <ApprovalCard ask={ask} /> : <AskPanelInner ask={ask} />;
}
function AskPanelInner({ ask }: { ask: PendingAsk }) {
  const [files, setFiles] = useState<string[]>(ask.files || []);
  const box = useRef<HTMLDivElement>(null);
  // (Kea P8–P9: a Compare opens its side-by-side view, and "Do a task: record" its teleprompter, at once.)
  const [big, setBig] = useState(!!(ask.compare || ask.teleprompter));
  // (Braces: scrollIntoView returns a Promise in this Chromium, and an effect must not return one.)
  useEffect(() => {
    box.current?.scrollIntoView({ block: 'nearest' });
  }, []);
  const [text, setText] = useState(ask.text?.value || '');
  const ready = ask.text ? !!text.trim() : !ask.needFiles || files.length > 0;
  if (ask.compare)
    return (
      <div className="fl-ask" data-testid="flow-ask" ref={box}>
        <div className="fl-ask-msg">{ask.message}</div>
        <div className="fl-ask-actions">
          <span className="fl-help">{ask.compare.options.length === 1 ? 'One version.' : `${ask.compare.options.length} versions side by side${ask.compare.blind ? ', names hidden' : ''}.`}</span>
          <button className="btn primary sm" onClick={() => setBig(true)} data-testid="flow-open-compare">
            <Columns3 size={14} /> Compare them
          </button>
        </div>
        {big && <CompareView compare={ask.compare} message={ask.message} onPick={(pick) => (setBig(false), ask.answer({ files: [], pick }))} onClose={() => setBig(false)} />}
      </div>
    );
  if (ask.teleprompter)
    return (
      <div className="fl-ask" data-testid="flow-ask" ref={box}>
        <div className="fl-ask-msg">{ask.message}</div>
        <div className="fl-ask-actions">
          <span className="fl-help">{files.length ? `${files.length} take${files.length === 1 ? '' : 's'} ready.` : 'The script is in the teleprompter.'}</span>
          <button className="btn primary sm" onClick={() => setBig(true)} data-testid="flow-open-teleprompter">
            <MonitorPlay size={14} /> Open the teleprompter
          </button>
          <button className="btn sm" disabled={!ready} onClick={() => ask.answer({ files })}>
            Done
          </button>
        </div>
        {big && <Teleprompter t={ask.teleprompter} message={ask.message} files={files} setFiles={setFiles} needFiles={!!ask.needFiles} onDone={() => (setBig(false), ask.answer({ files }))} onClose={() => setBig(false)} />}
      </div>
    );
  return (
    <div className="fl-ask" data-testid="flow-ask" ref={box}>
      <div className="fl-ask-msg">{ask.message}</div>
      {ask.form && <AskForm fields={ask.form} onDone={(values) => ask.answer({ files: [], values })} />}
      {ask.text && <textarea className="input" rows={3} autoFocus placeholder={ask.text.label} value={text} onChange={(e) => setText(e.target.value)} />}
      {ask.attach && !ask.form && (
        <div className="fl-files">
          {files.map((p) => (
            <span key={p} className="fl-chip" title={p}>
              {fileName(p)}
              <button className="icon-btn sm" title="Remove" onClick={() => setFiles((f) => f.filter((x) => x !== p))}>
                <X size={12} />
              </button>
            </span>
          ))}
          <button
            className="btn sm"
            onClick={async () => {
              const picked = await api.context.pickFiles({ title: 'Attach files' }).catch(() => []);
              if (picked.length) setFiles((f) => [...f, ...picked.filter((p) => !f.includes(p))]);
            }}
          >
            <FolderOpen size={14} /> Attach files…
          </button>
        </div>
      )}
      {!ask.form && (
      <div className="fl-ask-actions">
        {ask.needFiles && !files.length && <span className="fl-help">Attach at least one file to carry on.</span>}
        <button className="btn primary sm" disabled={!ready} onClick={() => ask.answer({ files, ...(ask.text ? { text } : {}) })} data-testid="flow-done">
          Done
        </button>
      </div>
      )}
    </div>
  );
}

/** Kea 0.143: a step that failed for want of its key offers to connect it right here; then Continue carries on. */
function MissingKey({ node, error }: { node: Flow['nodes'][number]; error: string }) {
  const m = /no Connection called “([^”]+)”|no connection called “([^”]+)”|saved sign-in “([^”]+)” isn’t set up/i.exec(error);
  if (!m) return null;
  const name = m[1] || m[2] || m[3];
  const c = node.config || {};
  // (Kea 0.150: an HTTP step's own key connects here too, for its site only.)
  if (node.type === 'http')
    return (
      <div className="fl-log-connect">
        <SiteConnect name={name} url={String(c.url || '')} authType={String(c.authType || 'bearer')} headerName={c.authHeader} paramName={c.authParam} onSaved={() => toast('Connected. Press Continue to carry on from this step.', 'success')} />
      </div>
    );
  const service = node.type.startsWith('gen-') ? String(c.provider || '') : ['notion', 'airtable', 'stripe'].includes(node.type) ? node.type : '';
  if (!service) return null;
  return (
    <div className="fl-log-connect">
      <InlineConnect service={service} name={name} onSaved={() => toast('Connected. Press Continue to carry on from this step.', 'success')} />
    </div>
  );
}

function Row({ id, flow, n, ask, onShow, onFix, on }: { id: string; flow: Flow; n: NodeExec; ask?: PendingAsk; onShow: (id: string) => void; onFix?: (id: string) => void; on: boolean }) {
  const node = flow.nodes.find((x) => x.id === id);
  const [openSet, setOpen] = useState<boolean | null>(null);
  // (A test run's "would send" previews are open from the start: they're the point of the test.)
  const open = openSet ?? /^Test run: would send/.test(n.steps?.[0] || '');
  const [more, setMore] = useState(false);
  if (!node) return null;
  const files = [...new Set(n.items.flatMap((i) => i.files || []))];
  const text = n.items.map((i) => i.text || '').filter((t) => t.trim()).join('\n\n');
  return (
    <div className={`fl-log-row st-${n.status} ${on ? 'on' : ''}`} data-run-step={id}>
      <div className="fl-log-head" onClick={() => onShow(id)} title="Show this step’s input and output">
        <span className={`fl-log-st st-${n.status}`}>
          <StatusIcon s={n.status} />
        </span>
        <NodeIcon type={node.type} size={14} />
        <b className="fl-log-title" title={node.title}>
          {node.title}
        </b>
        {(() => {
          const word = n.empty ? 'Not reached (nothing came down this branch)' : n.pinned ? 'Pinned data' : STATUS_LABEL[n.status];
          return (
            <span className="fl-log-word" title={word}>
              {word}
            </span>
          );
        })()}
        {(n.attempts || 0) > 1 && <span className="fl-log-word">· tried {n.attempts} times</span>}
        {n.inCount !== undefined && n.status !== 'skipped' && (
          <span className="fl-log-io" title={n.usage ? usageWords(n.usage) : undefined}>
            {n.inCount} in{n.status === 'done' ? ` → ${n.items.length} out` : ''}
            {n.usage?.cost ? ` · ${dollars(n.usage.cost)}` : ''}
          </span>
        )}
        <span className="fl-log-time">{secs(n.startedAt, n.endedAt)}</span>
        <Crosshair size={13} className="fl-log-go" />
      </div>
      {n.note && n.status !== 'needs' && !n.empty && <div className="fl-log-note">{n.note}</div>}
      {n.error && (
        <div className="fl-log-err">
          <span>{n.error}</span>
          {onFix && n.status === 'failed' && (
            <button className="btn sm tonal" onClick={() => onFix(id)} title="Open the AI with this error and ask it to fix the step">
              <Wand2 size={13} /> Fix it
            </button>
          )}
        </div>
      )}
      {n.error && n.status === 'failed' && <MissingKey node={node} error={n.error} />}
      {ask && ask.nodeId === id && <AskPanel ask={ask} />}
      {!!n.variants?.length && (
        <div className="fl-log-vers" data-testid="flow-log-variants">
          {n.variants.map((v, i) => (
            <span key={i} className={`fl-log-ver st-${v.status === 'skipped' ? 'skipped' : v.status}`} title={v.error || ''}>
              <b>{v.label}</b> {v.status === 'done' ? `${(v.ms || 0) < 1000 ? '<1 s' : `${Math.round((v.ms || 0) / 1000)} s`}${v.cost ? ` · ${money(v.cost)}` : ''}` : v.status === 'running' ? 'running…' : v.status === 'waiting' ? 'waiting' : v.status === 'skipped' ? 'not run' : 'failed'}
            </span>
          ))}
        </div>
      )}
      {!!n.calls?.length && <SubCalls calls={n.calls} />}
      {files.length > 0 && (
        <div className="fl-log-files">
          {files.slice(0, 12).map((p) => (
            <button key={p} className="fl-file" title={`Open ${p}`} onClick={() => openPaths([p])}>
              <FileText size={13} /> {fileName(p)}
            </button>
          ))}
          {files.length > 12 && <span className="fl-help">+{files.length - 12} more</span>}
        </div>
      )}
      {text && (
        <div className={`fl-log-text ${more ? 'all' : ''}`} onClick={() => setMore((m) => !m)} title={more ? 'Show less' : 'Show all'}>
          {text}
        </div>
      )}
      {!!n.steps?.length && (
        <div className="fl-log-steps">
          <button className="link-btn sm" onClick={() => setOpen(!open)}>
            {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />} {n.steps.length} step{n.steps.length === 1 ? '' : 's'}
          </button>
          {open && (
            <ol>
              {n.steps.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ol>
          )}
        </div>
      )}
    </div>
  );
}

export function RunLog({
  flow,
  run,
  current,
  ask,
  history,
  onPick,
  onClose,
  onShow,
  onFix,
  shownNode,
  path
}: {
  /** The pipeline's file (for its activity log). */
  path?: string | null;
  flow: Flow;
  /** The run shown. */
  run: Execution;
  /** The live or last run (picking it goes back to following it). */
  current: Execution | null;
  ask?: PendingAsk;
  history: Execution[];
  onPick: (r: Execution) => void;
  onClose: () => void;
  onShow: (id: string) => void;
  onFix?: (id: string) => void;
  shownNode?: string | null;
}) {
  let order: string[];
  try {
    order = topoOrder(flow);
  } catch {
    order = flow.nodes.map((n) => n.id);
  }
  order = order.filter((id) => run.nodes[id]);
  const list = current && !history.some((h) => h.id === current.id) ? [current, ...history] : history;
  return (
    <section className="fl-log" data-testid="flow-log">
      <div className="fl-runs" data-testid="flow-runs">
        <div className="fl-runs-head">
          <b>Runs</b>
          <span className="fl-help">{list.length}</span>
          <ActivityButton path={path} name={flow.name} />
        </div>
        <div className="fl-runs-list">
          {list.map((r) => (
            <button key={r.id} className={`fl-run-item ${r.id === run.id ? 'on' : ''}`} onClick={() => onPick(r)} data-run={r.id}>
              <span className={`fl-run-dot st-${r.status}`} />
              <span className="fl-run-main">
                <span className="fl-run-when">{when(r.startedAt)}</span>
                <span className="fl-run-sub">
                  {RUN_LABEL[r.status]}
                  {r.endedAt ? ` · ${secs(r.startedAt, r.endedAt)}` : ''} · {triggerLabel(r)}
                </span>
              </span>
              {r.dry && (
                <span className="fl-run-tag" title="A test run: nothing was sent, AI steps answered with placeholders">
                  <FlaskConical size={12} /> Test
                </span>
              )}
            </button>
          ))}
          {!list.length && <div className="fl-help">No runs yet.</div>}
        </div>
      </div>
      <div className="fl-log-main">
        <div className="fl-log-bar">
          <b>{run.dry ? 'Test run' : 'Run'}</b>
          <span className={`fl-run-st st-${run.status}`}>{RUN_LABEL[run.status]}</span>
          <span className="fl-help">
            {when(run.startedAt)}
            {run.endedAt ? ` · took ${secs(run.startedAt, run.endedAt)}` : ''} · {triggerLabel(run)}
            {(() => {
              const u = runUsage(run);
              return u.cost || u.ai || u.api ? ` · ${usageWords(u)}` : '';
            })()}
          </span>
          <span className="tb-spacer" />
          <button className="icon-btn sm" title="Hide runs" onClick={onClose}>
            <X size={15} />
          </button>
        </div>
        <div className="fl-log-body">
          {order.map((id) => (
            <Row key={id} id={id} flow={flow} n={run.nodes[id]} ask={ask} onShow={onShow} onFix={onFix} on={shownNode === id} />
          ))}
        </div>
      </div>
    </section>
  );
}
