// The run log under the canvas: each step's status (waiting / running / done / needs you / failed / skipped), what
// it's doing, what it gave (files to open, text) and the AI's steps; the question a checkpoint asks, with Done; and the
// earlier runs kept beside the pipeline.
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, FileText, FolderOpen, History, X } from 'lucide-react';
import { api } from '../../lib/api';
import { openPaths } from '../../lib/open';
import { topoOrder } from '../../lib/pipelines/graph';
import type { PendingAsk } from '../../lib/pipelines/runner';
import type { Execution, Flow, NodeExec } from '../../lib/pipelines/types';
import { STATUS_LABEL, StatusIcon } from './Canvas';
import { NodeIcon } from './icons';
import { AskForm } from './TriggerBar';

const fileName = (p: string) => p.split(/[\\/]/).pop() || p;
const RUN_LABEL: Record<Execution['status'], string> = { running: 'Running', needs: 'Needs you', done: 'Finished', failed: 'Stopped: a step failed', stopped: 'Stopped' };
const when = (t: number) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const took = (n: NodeExec) => (n.startedAt && n.endedAt ? `${Math.max(1, Math.round((n.endedAt - n.startedAt) / 1000))} s` : '');

function Ask({ ask }: { ask: PendingAsk }) {
  const [files, setFiles] = useState<string[]>(ask.files || []);
  const box = useRef<HTMLDivElement>(null);
  // (Braces: scrollIntoView returns a Promise in this Chromium, and an effect must not return one.)
  useEffect(() => {
    box.current?.scrollIntoView({ block: 'nearest' });
  }, []);
  const [text, setText] = useState(ask.text?.value || '');
  const ready = ask.text ? !!text.trim() : !ask.needFiles || files.length > 0;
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

function Row({ id, flow, n, ask }: { id: string; flow: Flow; n: NodeExec; ask?: PendingAsk }) {
  const node = flow.nodes.find((x) => x.id === id);
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState(false);
  if (!node) return null;
  const files = [...new Set(n.items.flatMap((i) => i.files || []))];
  const text = n.items.map((i) => i.text || '').filter((t) => t.trim()).join('\n\n');
  return (
    <div className={`fl-log-row st-${n.status}`}>
      <div className="fl-log-head">
        <span className={`fl-log-st st-${n.status}`}>
          <StatusIcon s={n.status} />
        </span>
        <NodeIcon type={node.type} size={14} />
        <b className="fl-log-title">{node.title}</b>
        <span className="fl-log-word">{STATUS_LABEL[n.status]}</span>
        {(n.attempts || 0) > 1 && <span className="fl-log-word">· tried {n.attempts} times</span>}
        <span className="fl-log-time">{took(n)}</span>
      </div>
      {n.note && n.status !== 'needs' && <div className="fl-log-note">{n.note}</div>}
      {n.error && <div className="fl-log-err">{n.error}</div>}
      {ask && ask.nodeId === id && <Ask ask={ask} />}
      {files.length > 0 && (
        <div className="fl-log-files">
          {files.map((p) => (
            <button key={p} className="fl-file" title={`Open ${p}`} onClick={() => openPaths([p])}>
              <FileText size={13} /> {fileName(p)}
            </button>
          ))}
        </div>
      )}
      {text && (
        <div className={`fl-log-text ${more ? 'all' : ''}`} onClick={() => setMore((m) => !m)} title={more ? 'Show less' : 'Show all'}>
          {text}
        </div>
      )}
      {!!n.steps?.length && (
        <div className="fl-log-steps">
          <button className="link-btn sm" onClick={() => setOpen((o) => !o)}>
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

export function RunLog({ flow, run, ask, history, onPick, onClose }: { flow: Flow; run: Execution; ask?: PendingAsk; history: Execution[]; onPick: (r: Execution) => void; onClose: () => void }) {
  let order: string[];
  try {
    order = topoOrder(flow);
  } catch {
    order = flow.nodes.map((n) => n.id);
  }
  order = order.filter((id) => run.nodes[id]);
  const [list, setList] = useState(false);
  useEffect(() => {
    setList(false);
  }, [run.id]);
  return (
    <section className="fl-log" data-testid="flow-log">
      <div className="fl-log-bar">
        <b>Run</b>
        <span className={`fl-run-st st-${run.status}`}>{RUN_LABEL[run.status]}</span>
        <span className="fl-help">
          {when(run.startedAt)}
          {run.trigger !== 'manual' ? ` · started by ${run.trigger === 'ai' ? 'the AI' : run.trigger}` : ''}
        </span>
        <span className="tb-spacer" />
        {history.length > 1 && (
          <div className="fl-hist">
            <button className="btn sm ghost" onClick={() => setList((l) => !l)} title="Earlier runs of this pipeline">
              <History size={14} /> Earlier runs
            </button>
            {list && (
              <div className="fl-hist-list">
                {history.map((r) => (
                  <button key={r.id} className={`menu-item ${r.id === run.id ? 'on' : ''}`} onClick={() => (onPick(r), setList(false))}>
                    {when(r.startedAt)} · {RUN_LABEL[r.status]}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        <button className="icon-btn sm" title="Hide the run log" onClick={onClose}>
          <X size={15} />
        </button>
      </div>
      <div className="fl-log-body">
        {order.map((id) => (
          <Row key={id} id={id} flow={flow} n={run.nodes[id]} ask={ask} />
        ))}
      </div>
    </section>
  );
}
