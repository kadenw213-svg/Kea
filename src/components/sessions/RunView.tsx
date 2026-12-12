// A session running in Kea: a chat (continued or new), a background agent or a pipeline's "Ask Claude Code" step.
// Its messages stream in, tool calls fold into one line each, permission prompts show as cards, and Stop ends the
// program with everything it started. A chat takes more messages; a finished background run shows its report.
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, BookOpen, Check, ChevronRight, CircleStop, FileText, Loader2, NotebookPen, RotateCcw, Send, ShieldCheck, Trash2, Wrench, X } from 'lucide-react';
import { sessionsApi, useSessions, CLI_NAME, CLAUDE_MODES, CODEX_SANDBOXES, RUN_LABEL, runEnded, tokensText, shortModel, type Run, type RunItem } from '../../lib/sessions';
import { openPaths } from '../../lib/open';
import { toast } from '../../store';
import { PromptCard } from './PromptCard';
import { Markdownish } from './Markdownish';

const abs = (folder: string, f: string) => (/^([a-z]:[\\/]|[\\/])/i.test(f) ? f : `${folder.replace(/[\\/]+$/, '')}\\${f.replace(/\//g, '\\')}`);
export const openChanged = (folder: string, f: string) => openPaths([abs(folder, f)]).catch((e) => toast(String(e?.message || e), 'error'));

function Item({ it, cli }: { it: RunItem; cli: Run['cli'] }) {
  if (it.t === 'user')
    return (
      <div className="ss-msg you">
        <div className="ss-who">You</div>
        <div className="ss-bubble">{it.text}</div>
      </div>
    );
  if (it.t === 'text')
    return (
      <div className="ss-msg ai">
        <div className="ss-who">{cli === 'codex' ? 'Codex' : 'Claude'}</div>
        <div className="ss-bubble">
          <Markdownish text={it.text || ''} />
        </div>
      </div>
    );
  if (it.t === 'tool')
    return (
      <details className={`ss-tool ${it.error ? 'err' : ''}`}>
        <summary>
          <ChevronRight size={13} className="ss-chev" />
          <Wrench size={13} />
          <b>{it.name}</b>
          <span className="ss-tool-sum">{it.summary}</span>
        </summary>
        {it.result ? <pre className="ss-pre">{it.result}</pre> : <div className="muted ss-small">No output yet.</div>}
      </details>
    );
  if (it.t === 'error') return <div className="ss-note err">{it.text}</div>;
  // (A project session's brief: what Kea told it when it started, folded.)
  if (it.t === 'brief')
    return (
      <details className="ss-tool ss-brief" data-testid="session-brief">
        <summary>
          <ChevronRight size={13} className="ss-chev" />
          <BookOpen size={13} />
          <b>Project brief</b>
          <span className="ss-tool-sum">What Kea told it at the start · about {Math.ceil((it.text || '').length / 4)} tokens</span>
        </summary>
        <pre className="ss-pre">{it.text}</pre>
      </details>
    );
  // (A trusted project: a prompt Kea allowed by itself, and which of the approved kinds it fell in.)
  if (it.t === 'auto')
    return (
      <div className="ss-auto" data-testid="session-auto" title={it.text}>
        <Check size={12} />
        <span>
          Allowed <b>{it.name}</b>
          {it.summary ? <span className="ss-tool-sum"> {it.summary}</span> : null}
        </span>
        <span className="ss-auto-why">{AUTO_WORD[it.cls || ''] || 'Trusted'}</span>
      </div>
    );
  return <div className="ss-note">{it.text}</div>;
}

const AUTO_WORD: Record<string, string> = { files: 'Files in the folder', kea: 'Kea’s project tools', web: 'Web', pipelines: 'Its pipelines', commands: 'Looking command' };

export function RunView({ run, onBack }: { run: Run; onBack?: () => void }) {
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const ended = runEnded(run);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [run.items.length, run.prompts.length]);
  const send = async () => {
    const t = text.trim();
    if (!t) return;
    try {
      await sessionsApi.send(run.id, t);
      setText('');
    } catch (err: any) {
      toast(String(err?.message || err), 'error');
    }
  };
  const working = run.status === 'working' || run.status === 'starting' || run.status === 'asking';
  const mode = run.cli === 'codex' ? CODEX_SANDBOXES.find((m) => m.value === (run.sandbox || 'read-only'))?.label : CLAUDE_MODES.find((m) => m.value === run.mode)?.label;
  return (
    <div className="ss-run" data-testid="session-run">
      <div className="ss-run-head">
        {onBack && (
          <button className="icon-btn" title="Back" onClick={onBack}>
            <ArrowLeft size={16} />
          </button>
        )}
        <div className="ss-run-title">
          <div className="ss-title-line">
            <span className={`ss-badge ${run.cli}`}>{CLI_NAME[run.cli]}</span>
            <b>{run.name || (run.kind === 'chat' ? 'New session' : 'Background task')}</b>
          </div>
          <div className="muted ss-small ss-ellipsis" title={run.folder}>
            {run.folder}
            {run.sessionId ? ` · ${run.sessionId.slice(0, 8)}` : ''}
            {run.liveModel || run.model ? ` · ${shortModel(run.liveModel || run.model)}` : ''}
            {mode ? ` · ${mode}` : ''}
          </div>
        </div>
        {run.trust && (
          <span className="ss-tag ss-trust-tag" title={`Trusted for normal work: edits inside the folder, Kea’s project tools, web search and running its pipelines don’t ask. Anything else does.${run.autoAllowed ? ` Allowed by itself in this session: ${run.autoAllowed}.` : ''}`} data-testid="session-trusted">
            <ShieldCheck size={12} /> Trusted{run.autoAllowed ? ` · ${run.autoAllowed}` : ''}
          </span>
        )}
        <span className={`ss-status ${run.status}`}>{RUN_LABEL[run.status]}</span>
        {working && (
          <button className="btn sm" onClick={() => sessionsApi.stop(run.id)} title="Ends the program and everything it started">
            <CircleStop size={14} /> Stop
          </button>
        )}
        {run.kind === 'chat' && run.project && run.sessionId && !working && (
          <button className="btn sm" title="Ask it to keep what it learned in the folder’s notes (one short message)" onClick={() => sessionsApi.wrapUp(run.id).catch((err) => toast(String(err?.message || err), 'error'))} data-testid="session-wrapup">
            <NotebookPen size={14} /> Save what it learned
          </button>
        )}
        {run.kind === 'chat' ? (
          <button className="icon-btn" title="Close (the session stays in its history; Continue picks it up again)" onClick={() => sessionsApi.close(run.id).then(() => useSessions.setState({ selected: null }))}>
            <X size={16} />
          </button>
        ) : (
          ended && (
            <>
              <button className="btn sm" onClick={() => sessionsApi.again(run.id).then((r) => useSessions.setState({ selected: { run: r.id } }))}>
                <RotateCcw size={14} /> Run again
              </button>
              <button className="icon-btn" title="Remove from the list" onClick={() => sessionsApi.remove(run.id).then(() => useSessions.setState({ selected: null }))}>
                <Trash2 size={15} />
              </button>
            </>
          )
        )}
      </div>
      {run.kind !== 'chat' && run.task && (
        <div className="ss-task">
          <span className="muted ss-small">Task</span>
          <div>{run.task}</div>
        </div>
      )}
      <div className="ss-run-body">
        {run.items.map((it, i) => (
          <Item key={i} it={it} cli={run.cli} />
        ))}
        {working && run.status !== 'asking' && (
          <div className="ss-now">
            <Loader2 size={14} className="spin" /> {run.currentTool || (run.status === 'starting' ? 'Starting…' : 'Thinking…')}
          </div>
        )}
        {run.prompts.map((p) => (
          <PromptCard key={p.requestId} run={run} prompt={p} />
        ))}
        {run.kind !== 'chat' && ended && (
          <div className="ss-report" data-testid="session-report">
            <div className="ss-h">{run.status === 'done' ? 'Report' : run.status === 'failed' ? 'It failed' : 'Stopped'}</div>
            {run.error && <div className="ss-note err">{run.error}</div>}
            {run.text && <Markdownish text={run.text} />}
            <Files run={run} />
            <div className="muted ss-small">{usageLine(run)}</div>
          </div>
        )}
        {run.kind === 'chat' && !run.items.length && <div className="muted ss-empty-chat">{run.sessionId ? 'Type a message to continue this session here.' : 'Type the first message to start the session.'}</div>}
        <div ref={end} />
      </div>
      {run.kind === 'chat' && (
        <div className="ss-compose">
          {run.files.length > 0 && <Files run={run} inline />}
          <div className="ss-compose-row">
            <textarea
              className="input"
              rows={2}
              value={text}
              placeholder={run.cli === 'codex' && working ? 'Codex is working…' : `Message ${CLI_NAME[run.cli]}`}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  send();
                }
              }}
              aria-label="Message"
            />
            <button className="btn primary" disabled={!text.trim() || (run.cli === 'codex' && working)} onClick={send} title="Send (Enter)">
              <Send size={15} />
            </button>
          </div>
          <div className="muted ss-small">{usageLine(run)}</div>
        </div>
      )}
    </div>
  );
}

export function usageLine(run: Run) {
  const t = tokensText(run.usage);
  const parts = [t, run.usage.turns ? `${run.usage.turns} turn${run.usage.turns === 1 ? '' : 's'}` : '', run.usage.cost ? `about $${run.usage.cost.toFixed(2)} at API prices` : ''].filter(Boolean);
  return parts.length ? `Used: ${parts.join(' · ')}` : '';
}

function Files({ run, inline }: { run: Run; inline?: boolean }) {
  if (!run.files.length) return inline ? null : <div className="muted ss-small">No files changed.</div>;
  return (
    <div className={`ss-files ${inline ? 'inline' : ''}`}>
      <span className="muted ss-small">Files changed ({run.files.length}):</span>
      {run.files.map((f) => (
        <button key={f} className="ss-file" title={`Open ${f} in Kea`} onClick={() => openChanged(run.folder, f)}>
          <FileText size={13} /> {f.split(/[\\/]/).pop()}
        </button>
      ))}
    </div>
  );
}
