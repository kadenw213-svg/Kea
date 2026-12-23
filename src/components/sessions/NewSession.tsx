// Start a Claude Code or Codex session in a folder: a chat (shown at once), or a background agent (queued, silent,
// with a report at the end). Simple by default; Advanced has the model, allowed tools, turn cap and budget.
import { useState } from 'react';
import { Cable, FolderOpen, TriangleAlert } from 'lucide-react';
import { ConnectorsPicker } from './ProjectsView';
import { api } from '../../lib/api';
import { sessionsApi, useSessions, CLI_NAME, CLAUDE_MODES, CODEX_SANDBOXES, modeWarning, type Cli } from '../../lib/sessions';
import { useSetting } from '../../core/settings';
import { toast } from '../../store';

export function NewSession({ kind, onDone, folder: startFolder = '' }: { kind: 'chat' | 'background'; onDone?: () => void; folder?: string }) {
  const status = useSessions((s) => s.status);
  const defaultMode = useSetting('sessions.defaultMode') || '';
  const [cli, setCli] = useState<Cli>(status && !status.claude.installed && status.codex.installed ? 'codex' : 'claude');
  const [folder, setFolder] = useState(startFolder);
  const [prompt, setPrompt] = useState('');
  const [name, setName] = useState('');
  const [mode, setMode] = useState<string>(defaultMode);
  const [sandbox, setSandbox] = useState(kind === 'background' ? 'workspace-write' : 'read-only');
  const [adv, setAdv] = useState(false);
  const [model, setModel] = useState('');
  const [tools, setTools] = useState('');
  const [turns, setTurns] = useState(kind === 'background' ? 50 : 0);
  const [budget, setBudget] = useState(0);
  const [busy, setBusy] = useState(false);
  // (Kea 0.152: the person's connections in Kea the session may use; Claude Code only.)
  const [conn, setConn] = useState<string[]>([]);
  const [showConn, setShowConn] = useState(false);
  const [onlyKea, setOnlyKea] = useState(false);
  const warn = modeWarning(cli, cli === 'codex' ? sandbox : mode);
  const ready = !!folder && (kind === 'chat' || !!prompt.trim());
  const go = async () => {
    setBusy(true);
    try {
      const r = await sessionsApi.start({ kind, cli, folder, prompt: prompt.trim(), name: name.trim(), model: model.trim(), mode: cli === 'claude' ? mode : undefined, sandbox: cli === 'codex' ? sandbox : undefined, allowedTools: cli === 'claude' ? tools : undefined, maxTurns: cli === 'claude' ? turns : 0, budget: cli === 'claude' ? budget : 0, connectors: cli === 'claude' ? conn : [], onlyKea: cli === 'claude' && conn.length > 0 && onlyKea });
      useSessions.setState({ selected: { run: r.id } });
      setPrompt('');
      setName('');
      onDone?.();
    } catch (err: any) {
      toast(String(err?.message || err), 'error');
    } finally {
      setBusy(false);
    }
  };
  const missing = status && !status[cli].installed;
  return (
    <div className="ss-new" data-testid={`session-new-${kind}`}>
      <div className="ss-h">{kind === 'chat' ? 'New session' : 'New background task'}</div>
      {kind === 'background' && <p className="muted ss-small">It runs silently in its folder. Permission prompts come to you as Kea notifications, and you get a report (its answer and the files it changed) when it’s done.</p>}
      <div className="ss-form">
        <label>
          <span>Tool</span>
          <select className="select" value={cli} onChange={(e) => setCli(e.target.value as Cli)}>
            <option value="claude">{CLI_NAME.claude}</option>
            <option value="codex">{CLI_NAME.codex}</option>
          </select>
        </label>
        <label className="ss-grow">
          <span>Folder</span>
          <span className="ss-row">
            <input className="input" value={folder} placeholder="The folder it works in" onChange={(e) => setFolder(e.target.value)} />
            <button
              className="icon-btn"
              title="Choose folder"
              onClick={async () => {
                const d = await api.openFolderDialog();
                if (d) setFolder(d);
              }}
            >
              <FolderOpen size={15} />
            </button>
          </span>
        </label>
      </div>
      {missing && <div className="ss-note err">{status![cli].help}</div>}
      <label className="ss-field">
        <span>{kind === 'chat' ? 'First message (optional)' : 'Task'}</span>
        <textarea className="input" rows={kind === 'chat' ? 2 : 4} value={prompt} placeholder={kind === 'chat' ? 'You can also type it in the chat' : 'What it should do, start to finish. For example: “Update the dependencies, run the tests and fix what breaks.”'} onChange={(e) => setPrompt(e.target.value)} />
      </label>
      <div className="ss-form">
        <label className="ss-grow">
          <span>{cli === 'codex' ? 'What Codex may do' : 'Permissions'}</span>
          {cli === 'codex' ? (
            <select className="select" value={sandbox} onChange={(e) => setSandbox(e.target.value)}>
              {CODEX_SANDBOXES.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          ) : (
            <select className="select" value={mode} onChange={(e) => setMode(e.target.value)}>
              {CLAUDE_MODES.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          )}
        </label>
        <label className="ss-grow">
          <span>Name (optional)</span>
          <input className="input" value={name} placeholder="To find it later" onChange={(e) => setName(e.target.value)} />
        </label>
      </div>
      {warn && (
        <div className="ss-warn" role="alert">
          <TriangleAlert size={15} /> {warn}
        </div>
      )}
      {cli === 'codex' && <div className="muted ss-small">Codex can’t ask you mid-task from Kea, so what it may do is set here.</div>}
      {cli === 'claude' && (
        <div className="ss-conn" data-testid="session-connectors">
          <button className="link-btn ss-small" onClick={() => setShowConn(!showConn)}>
            <Cable size={13} /> Kea’s connections it may use{conn.length ? ` (${conn.length})` : ''}
          </button>
          {showConn && (
            <>
              <div className="muted ss-small">Your MCP servers and saved APIs as Kea has them: Kea signs in, the session never sees a key, and anything that changes or sends things asks you first.</div>
              <ConnectorsPicker value={conn} onChange={setConn} />
              <label className="ss-check ss-small">
                <input type="checkbox" checked={onlyKea} disabled={!conn.length} onChange={(e) => setOnlyKea(e.target.checked)} />
                <span>Only Kea’s connections (your own Claude Code MCP servers and your plugins’ servers stay off for this session)</span>
              </label>
            </>
          )}
        </div>
      )}
      <button className="link-btn ss-small" onClick={() => setAdv(!adv)}>
        {adv ? 'Hide advanced' : 'Advanced'}
      </button>
      {adv && (
        <div className="ss-form">
          <label className="ss-grow">
            <span>Model</span>
            <input className="input" value={model} placeholder={cli === 'codex' ? 'Codex’s default' : 'Claude Code’s default (for example sonnet, opus)'} onChange={(e) => setModel(e.target.value)} />
          </label>
          {cli === 'claude' && (
            <>
              <label className="ss-grow">
                <span>Allowed without asking</span>
                <input className="input" value={tools} placeholder="e.g. Read, Edit, Bash(npm test:*)" onChange={(e) => setTools(e.target.value)} />
              </label>
              <label>
                <span>Turn limit</span>
                <input className="input sm" type="number" min={0} max={1000} value={turns} onChange={(e) => setTurns(Math.max(0, Number(e.target.value) || 0))} title="0: no limit" />
              </label>
              <label>
                <span>Spending limit ($)</span>
                <input className="input sm" type="number" min={0} step={0.5} value={budget} onChange={(e) => setBudget(Math.max(0, Number(e.target.value) || 0))} title="0: no limit. Counted at API prices (Claude Code’s --max-budget-usd)." />
              </label>
            </>
          )}
        </div>
      )}
      <div className="ss-row">
        <span className="ss-fill" />
        {onDone && (
          <button className="btn sm" onClick={onDone}>
            Cancel
          </button>
        )}
        <button className="btn sm primary" disabled={!ready || busy || !!missing} onClick={go}>
          {kind === 'chat' ? 'Start' : 'Add to the queue'}
        </button>
      </div>
    </div>
  );
}
