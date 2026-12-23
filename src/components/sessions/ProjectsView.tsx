// Sessions → Projects (Kea 0.152): a folder linked to its Claude Code sessions. "Open" goes back to where you left off
// (the folder's last session continues in Kea, or in a terminal), so you never hunt for the path. A project in a synced
// folder (Kea cloud, OneDrive, a USB drive you carry) can take its sessions with it, after you agree: on another PC,
// opening it puts them back so they continue there. Kea's connections can be offered to its sessions too.
import { useEffect, useState } from 'react';
import { ArrowLeft, Briefcase, Cable, FolderOpen, FolderPlus, Megaphone, Play, RefreshCw, ShieldCheck, TerminalSquare, Trash2 } from 'lucide-react';
import { api } from '../../lib/api';
import { ask, toast } from '../../store';
import { useSessions, loadProjects, loadSessions, sessionsApi, sessionName, whenText, CLI_NAME, syncText, folderLabel, type ProjectView } from '../../lib/sessions';
import { AiToolsField } from '../../../packs/pipelines/ui/flow/AiToolsField';
import { RunView } from './RunView';
import { openClaudeChat } from '../ClaudePage';
import { gatherBrief } from '../../lib/projectLive';
import { loose, under, useActiveSpace } from '../../lib/spaces';

/** What a social media project's setup asks first, in the sidebar (project_setup_social asks the rest). */
export const SOCIAL_STARTER = 'Set up a social media project for me in Kea. Ask me what you need to know, one short question at a time.';

/** "Trusted for normal work": what it allows and what still asks, agreed once (2026-12-11, electron/sessions/trust.cjs). */
export function TrustDialog({ name, folder, onAnswer }: { name: string; folder: string; onAnswer: (yes: boolean) => void }) {
  const [info, setInfo] = useState<{ allows: { id: string; label: string }[]; asks: string[] } | null>(null);
  useEffect(() => {
    sessionsApi.trustInfo().then(setInfo, () => setInfo({ allows: [], asks: [] }));
  }, []);
  return (
    <div className="ss-trust-dialog" role="dialog" aria-modal="true" aria-label="Trust this project for normal work" data-testid="trust-dialog" onKeyDown={(e) => e.key === 'Escape' && onAnswer(false)}>
      <div className="ss-trust-box">
        <h3>
          <ShieldCheck size={17} /> Trust “{name}” for normal work?
        </h3>
        <div className="muted ss-small ss-ellipsis" title={folder}>
          {folder}
        </div>
        <p className="ss-small" style={{ margin: 0 }}>
          Claude Code sessions opened from this project stop asking for everyday work. Claude Code still runs with its permission checks on; Kea answers only these, and writes each one in the session’s log.
        </p>
        <div className="ss-h">Allowed without asking</div>
        <ul data-testid="trust-allows">{(info?.allows || []).map((a) => <li key={a.id}>{a.label}</li>)}</ul>
        <div className="ss-h">Still asks you first</div>
        <ul data-testid="trust-asks">{(info?.asks || []).map((a) => <li key={a}>{a}</li>)}</ul>
        <p className="muted ss-small" style={{ margin: 0 }}>
          A pipeline’s own Claude Code step is never trusted this way. You can turn this off at any time.
        </p>
        <div className="ss-row">
          <span className="ss-fill" />
          <button className="btn sm" onClick={() => onAnswer(false)} autoFocus>
            Not now
          </button>
          <button className="btn sm primary" disabled={!info} onClick={() => onAnswer(true)} data-testid="trust-yes">
            Trust it for normal work
          </button>
        </div>
      </div>
    </div>
  );
}

/** The connections a project's sessions may use (the same picker as an AI step's "Outside tools it may use"). */
export function ConnectorsPicker({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  return <AiToolsField f={{ key: 'connectors', type: 'picker', picker: 'aitools', label: '' } as any} node={{ id: 'session', type: 'session', title: '', x: 0, y: 0, config: { connectors: value } } as any} onChange={(_k, v) => onChange(Array.isArray(v) ? v : [])} />;
}

function AddProject({ onDone }: { onDone: (p?: ProjectView) => void }) {
  const [folder, setFolder] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState<'folder' | 'social' | 'business'>('folder');
  const [what, setWhat] = useState('');
  const go = async () => {
    setBusy(true);
    try {
      const p = await sessionsApi.saveProject({ folder, name: name.trim() });
      await loadProjects();
      onDone(p);
    } catch (err: any) {
      toast(String(err?.message || err), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="ss-new" data-testid="project-new">
      <div className="ss-h">New project</div>
      <div className="ss-template" data-testid="project-templates">
        <button className={kind === 'folder' ? 'on' : ''} onClick={() => setKind('folder')}>
          <b>
            <FolderOpen size={13} /> A folder
          </b>
          <span>One you already work in</span>
        </button>
        <button className={kind === 'social' ? 'on' : ''} onClick={() => setKind('social')} data-testid="template-social">
          <b>
            <Megaphone size={13} /> Social media
          </b>
          <span>Trends, videos, a post queue, weekly review</span>
        </button>
        <button className={kind === 'business' ? 'on' : ''} onClick={() => setKind('business')} data-testid="template-business">
          <b>
            <Briefcase size={13} /> A business
          </b>
          <span>Describe it; the AI sets it up</span>
        </button>
      </div>
      {kind === 'social' && (
        <>
          <p className="muted ss-small">The sidebar asks you about the niche, the platforms, the voice, how often to post and which accounts to watch, then makes the folder: its notes, its own skills and four pipelines, and shows what to connect.</p>
          <div className="ss-row">
            <span className="ss-fill" />
            <button className="btn sm" onClick={() => onDone()}>
              Cancel
            </button>
            <button
              className="btn sm primary"
              data-testid="template-social-go"
              onClick={() => {
                openClaudeChat(null, SOCIAL_STARTER);
                onDone();
              }}
            >
              Set it up in the sidebar
            </button>
          </div>
        </>
      )}
      {kind === 'business' && (
        <>
          <label className="ss-grow">
            <span className="ss-small">What does it do, and what should Kea run for it?</span>
            <textarea className="input" rows={3} value={what} placeholder="e.g. A house cleaning business: bookings from my site, confirmations, invoices, review requests and social posts" onChange={(e) => setWhat(e.target.value)} />
          </label>
          <div className="ss-row">
            <span className="ss-fill" />
            <button className="btn sm" onClick={() => onDone()}>
              Cancel
            </button>
            <button
              className="btn sm primary"
              disabled={!what.trim()}
              onClick={() => {
                openClaudeChat(null, `Set up my business as a Kea project: ${what.trim()}. Ask me what you need to know first, one short question at a time.`);
                onDone();
              }}
            >
              Set it up in the sidebar
            </button>
          </div>
        </>
      )}
      {kind === 'folder' && (
      <>
      <p className="muted ss-small">Pick the folder you work on with Claude Code. Its sessions are found by themselves; Open always goes back to the last one.</p>
      <div className="ss-form">
        <label className="ss-grow">
          <span>Folder</span>
          <span className="ss-row">
            <input className="input" value={folder} placeholder="Pick or paste a folder" title="Any folder: on this PC, in Kea cloud or OneDrive" onChange={(e) => setFolder(e.target.value)} />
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
        <label className="ss-grow">
          <span>Name (optional)</span>
          <input className="input" value={name} placeholder="The folder’s name" onChange={(e) => setName(e.target.value)} />
        </label>
      </div>
      <div className="ss-row">
        <span className="ss-fill" />
        <button className="btn sm" onClick={() => onDone()}>
          Cancel
        </button>
        <button className="btn sm primary" disabled={!folder.trim() || busy} onClick={go}>
          Add project
        </button>
      </div>
      </>
      )}
    </div>
  );
}

function ProjectRow({ p, on, onClick }: { p: ProjectView; on: boolean; onClick: () => void }) {
  const meta = useSessions((s) => (p.lastSession ? s.meta[p.lastSession.key] : undefined));
  return (
    <button className={`ss-item ${on ? 'on' : ''}`} onClick={onClick} data-testid="project-row">
      <div className="ss-item-top">
        <FolderOpen size={14} className="ss-proj-ico" />
        <span className="ss-item-name" title={p.name}>{p.name}</span>
        {p.lastSession && <span className="muted ss-small ss-nowrap">{whenText(p.lastSession.last)}</span>}
      </div>
      <div className="ss-item-sub">{p.lastSession ? `Last: ${sessionName(p.lastSession, meta)}` : 'No sessions yet'}</div>
      <div className="ss-item-meta muted ss-small">
        <span title={p.folder}>{folderLabel(p.folder)}</span>
        <span>
          {p.count} {p.count === 1 ? 'session' : 'sessions'}
        </span>
        {p.portable && <span className="ss-tag">Travels with the folder</span>}
        {(p.connectors || []).length > 0 && <span className="ss-tag">Kea connections</span>}
        {p.trustedWork?.on && <span className="ss-tag">Trusted</span>}
        {!p.exists && <span className="ss-tag warn">Folder not on this PC</span>}
      </div>
    </button>
  );
}

function ProjectDetail({ p, onBack }: { p: ProjectView; onBack?: () => void }) {
  const sessions = useSessions((s) => s.sessions);
  const meta = useSessions((s) => s.meta);
  const runs = useSessions((s) => s.runs);
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  const [runId, setRunId] = useState<string | null>(null);
  const [conn, setConn] = useState<string[]>(p.connectors || []);
  const [showConn, setShowConn] = useState(false);
  const [trusting, setTrusting] = useState(false);
  const [desc, setDesc] = useState(p.description || '');
  useEffect(() => {
    setDesc(p.description || '');
    setConn(p.connectors || []);
    setRunId(null);
    setNote('');
  }, [p.id]);
  const mine = sessions
    .filter((s) => (p.sessions || []).includes(s.key) || (s.folder && (s.folder.toLowerCase() + '\\').startsWith(p.folder.toLowerCase().replace(/[\\/]+$/, '') + '\\')) || (meta[s.key]?.folder || '').toLowerCase() === p.folder.toLowerCase())
    .sort((a, b) => b.last - a.last);
  const run = runId ? runs[runId] : null;
  if (run) return <RunView run={run} onBack={() => setRunId(null)} />;
  const open = async (terminal = false, confirm = '') => {
    setBusy(terminal ? 'terminal' : 'open');
    try {
      // (The brief the session starts with: the folder's description, notes, pipelines, queue and stats. projectBrief.ts.)
      const brief = terminal ? '' : await gatherBrief({ name: p.name, folder: p.folder, description: p.description, trusted: !!p.trustedWork?.on }).catch(() => '');
      const r = await sessionsApi.openProject(p.id, terminal, confirm, brief);
      const said = 'error' in (r.sync || {}) ? `Couldn’t sync the folder: ${(r.sync as any).error}` : syncText(r.sync as any);
      setNote(said);
      // (A session brought in from the folder is never continued by itself: the person reads it or chooses to go on.)
      if (r.confirm && r.session) {
        setBusy('');
        const b = await ask(
          `This session came from ${r.fromPc || 'another PC'}`,
          `Kea brought it in from “${p.folder}\\.kea\\sessions”. Anyone who can write to that folder could have put a conversation there, and continuing it lets Claude Code act on it in this folder.\n\nRead it first if you didn’t work on it yourself on ${r.fromPc || 'that PC'}.`,
          [
            { id: 'no', label: 'Not now' },
            { id: 'read', label: 'Read it first' },
            { id: 'yes', label: 'Continue it here', primary: true }
          ]
        );
        if (b === 'read') useSessions.setState({ view: 'sessions', selected: { key: r.session } });
        else if (b === 'yes') return void (await open(terminal, r.session));
        void loadProjects();
        return;
      }
      if (r.run) {
        useSessions.setState((s) => ({ runs: { ...s.runs, [r.run!.id]: r.run! } }));
        setRunId(r.run.id);
      }
      void loadProjects();
      void loadSessions();
    } catch (err: any) {
      toast(String(err?.message || err), 'error');
    } finally {
      setBusy('');
    }
  };
  const setPortable = async (on: boolean) => {
    if (on) {
      const b = await ask(
        'Take this project’s sessions with its folder?',
        `Kea will keep a copy of each of this project’s Claude Code sessions in “${p.folder}\\.kea\\sessions”, so they go wherever the folder goes (${p.synced === 'Kea cloud' ? 'Kea cloud: the copies are kept on Kea’s server with your other cloud files' : p.synced || 'a synced folder or a drive you carry'}). On another PC, opening the project puts them back so they continue there.\n\nThe copies hold the whole conversations, and Claude Code writes your Claude account’s email into them, so anyone who can open the folder can read them.${p.git ? '\n\nThis folder is in a git repository. Kea adds a .gitignore so the copies stay out of commits, but check before you push it anywhere public.' : ''}${p.copies ? `\n\nThe folder already holds ${p.copies} session ${p.copies === 1 ? 'copy' : 'copies'} from elsewhere. Kea brings them into Claude Code on this PC, but never continues one until you choose to.` : ''}`,
        [
          { id: 'no', label: 'Not now' },
          { id: 'yes', label: 'Keep copies in the folder', primary: true }
        ]
      );
      if (b !== 'yes') return;
    }
    try {
      await sessionsApi.saveProject({ id: p.id, portable: on }, on);
      if (on) {
        setBusy('sync');
        setNote(syncText(await sessionsApi.syncProject(p.id)) || 'Up to date.');
      }
      await loadProjects();
    } catch (err: any) {
      toast(String(err?.message || err), 'error');
    } finally {
      setBusy('');
    }
  };
  const saveField = async (patch: Partial<ProjectView>, trustConsent = false) => {
    await sessionsApi.saveProject({ id: p.id, ...patch }, false, trustConsent).catch((err) => toast(String(err?.message || err), 'error'));
    void loadProjects();
  };
  const saveConn = async (v: string[]) => {
    setConn(v);
    await sessionsApi.saveProject({ id: p.id, connectors: v }).catch((err) => toast(String(err?.message || err), 'error'));
    void loadProjects();
  };
  return (
    <div className="ss-detail ss-project" data-testid="project-detail">
      <div className="ss-title-line">
        {onBack && (
          <button className="icon-btn sm" onClick={onBack} title="Back">
            <ArrowLeft size={15} />
          </button>
        )}
        <FolderOpen size={17} />
        <b className="ss-ellipsis">{p.name}</b>
      </div>
      <div className="muted ss-small ss-ellipsis" title={p.folder}>
        {p.folder}
        {p.synced ? ` · syncs with ${p.synced}` : ''}
      </div>
      {!p.exists && <div className="ss-note err">This folder isn’t on this PC. If it’s somewhere else here (another drive letter), remove the project and add that folder: its sessions come with it.</div>}
      <div className="ss-proj-open">
        <button className="btn primary" disabled={!p.exists || !!busy} onClick={() => open(false)} data-testid="project-open">
          <Play size={15} /> {p.lastSession ? 'Open where I left off' : 'Start a session here'}
        </button>
        <button className="btn" disabled={!p.exists || !p.lastSession || !!busy} onClick={() => open(true)} title="Continue the last session in a terminal">
          <TerminalSquare size={15} /> In a terminal
        </button>
        {busy && <span className="spinner sm" />}
      </div>
      {p.lastSession && (
        <div className="muted ss-small">
          Last: <b>{sessionName(p.lastSession, meta[p.lastSession.key])}</b> · {CLI_NAME[p.lastSession.cli]} · {whenText(p.lastSession.last)}
        </div>
      )}
      {note && <div className="ss-note">{note}</div>}

      <div className="ss-h">About this project</div>
      <div className="ss-proj-fields" data-testid="project-fields">
        <label className="wide">
          <span className="muted">What it’s for (every session starts with this)</span>
          <textarea className="input" rows={2} value={desc} placeholder="e.g. Short videos about budget cooking for TikTok and Reels, 3 a week" onChange={(e) => setDesc(e.target.value)} onBlur={() => desc !== (p.description || '') && saveField({ description: desc })} />
        </label>
        <label>
          <span className="muted">Claude model for its sessions</span>
          <select className="input" value={p.model || ''} onChange={(e) => saveField({ model: e.target.value })}>
            <option value="">Claude Code’s own default</option>
            <option value="opus">Opus (best for building)</option>
            <option value="sonnet">Sonnet</option>
            <option value="haiku">Haiku</option>
          </select>
        </label>
        <label>
          <span className="muted">Daily spending limit ($, 0: none)</span>
          <input className="input" type="number" min={0} max={1000} step={1} defaultValue={p.dailyLimit || 0} onBlur={(e) => Number(e.target.value) !== (p.dailyLimit || 0) && saveField({ dailyLimit: Number(e.target.value) || 0 })} />
        </label>
      </div>
      <label className="ss-check">
        <input
          type="checkbox"
          checked={!!p.trustedWork?.on}
          disabled={!p.exists}
          onChange={(e) => (e.target.checked ? setTrusting(true) : saveField({ trustedWork: null }))}
          data-testid="project-trusted"
        />
        <span>
          <b>Trusted for normal work</b>: its sessions don’t stop to ask for edits inside the folder, Kea’s project tools, web search or running its pipelines. Anything else still asks.
        </span>
      </label>
      {trusting && (
        <TrustDialog
          name={p.name}
          folder={p.folder}
          onAnswer={(yes) => {
            setTrusting(false);
            if (yes) void saveField({ trustedWork: { on: true, at: Date.now() } }, true);
          }}
        />
      )}

      <div className="ss-h">Sessions travel with the folder</div>
      <label className="ss-check">
        <input type="checkbox" checked={!!p.portable} disabled={!p.exists || !!busy} onChange={(e) => setPortable(e.target.checked)} data-testid="project-portable" />
        <span>
          Keep copies of this project’s sessions in its folder, so they open on any PC
          {p.portable && p.copies ? ` (${p.copies} in the folder)` : ''}
        </span>
      </label>
      {!p.portable && p.copies > 0 && (
        <div className="muted ss-small" data-testid="project-copies-waiting">
          This folder holds {p.copies} session {p.copies === 1 ? 'copy' : 'copies'} from another PC. Kea leaves {p.copies === 1 ? 'it' : 'them'} alone unless you tick this.
        </div>
      )}
      {p.portable && (
        <div className="ss-row">
          <button
            className="btn sm"
            disabled={!!busy}
            onClick={async () => {
              setBusy('sync');
              try {
                setNote(syncText(await sessionsApi.syncProject(p.id)) || 'Up to date.');
                void loadProjects();
              } catch (err: any) {
                toast(String(err?.message || err), 'error');
              } finally {
                setBusy('');
              }
            }}
          >
            <RefreshCw size={14} /> Sync now
          </button>
          <span className="muted ss-small">Also after each message in a session here. A session continued on two PCs is kept both ways, never merged.</span>
        </div>
      )}

      <div className="ss-h">
        <Cable size={14} /> Kea’s connections for its sessions
      </div>
      <p className="muted ss-small">
        Sessions opened from this project can use these connections as Kea has them set up: Kea signs in, the session never sees a key, and anything that changes or sends things asks you first.
        {conn.length ? ` ${conn.length} chosen.` : ' None chosen.'}{' '}
        <button className="link-btn" onClick={() => setShowConn(!showConn)} data-testid="project-connectors-toggle">
          {showConn ? 'Hide' : 'Choose'}
        </button>
      </p>
      {showConn && (
        <>
          <ConnectorsPicker value={conn} onChange={saveConn} />
          <label className="ss-check ss-small">
            <input
              type="checkbox"
              checked={!!p.onlyKea}
              disabled={!conn.length}
              onChange={async (e) => {
                await sessionsApi.saveProject({ id: p.id, onlyKea: e.target.checked }).catch((err) => toast(String(err?.message || err), 'error'));
                void loadProjects();
              }}
            />
            <span>Only Kea’s connections: your own Claude Code MCP servers and your plugins’ servers stay off in this project’s sessions, so a plugin uses Kea’s connection instead of its own</span>
          </label>
        </>
      )}

      <div className="ss-h">Its sessions</div>
      {!mine.length && <div className="muted ss-small">None yet. Open starts the first one in this folder.</div>}
      {mine.slice(0, 50).map((s) => (
        <button key={s.key} className="ss-item" onClick={() => useSessions.setState({ view: 'sessions', selected: { key: s.key } })}>
          <div className="ss-item-top">
            <span className={`ss-dot ${s.cli}`} />
            <span className="ss-item-name" title={sessionName(s, meta[s.key])}>{sessionName(s, meta[s.key])}</span>
            {p.foreign?.[s.id] && <span className="ss-tag warn">From {p.foreign[s.id]}</span>}
            <span className="muted ss-small ss-nowrap">{whenText(s.last)}</span>
          </div>
          <div className="ss-item-sub">{s.folder}</div>
        </button>
      ))}
      <div className="ss-row ss-proj-foot">
        <span className="ss-fill" />
        <button
          className="btn sm danger-text"
          onClick={async () => {
            const b = await ask('Remove this project from Kea?', 'Its folder, its sessions and any copies in the folder stay as they are.', [
              { id: 'no', label: 'Keep it' },
              { id: 'yes', label: 'Remove', danger: true }
            ]);
            if (b !== 'yes') return;
            await sessionsApi.removeProject(p.id);
            useSessions.setState({ selected: null });
            void loadProjects();
          }}
        >
          <Trash2 size={14} /> Remove project
        </button>
      </div>
    </div>
  );
}

/** The Projects view: the list on the left, the chosen one on the right (one at a time on a narrow window). */
export function ProjectsView({ narrow }: { narrow: boolean }) {
  // (A space picked: only the projects in its folder. Kea 0.184.)
  const space = useActiveSpace();
  const all = useSessions((s) => s.projects);
  // (Everything: only projects in no workspace, Kea 0.192.)
  const projects = space ? all.filter((p) => under(p.folder, space.dir)) : all.filter((p) => loose(p.folder));
  const selected = useSessions((s) => s.selected);
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    void loadProjects();
  }, []);
  const sel = projects.find((p) => p.id === selected?.project) || null;
  const back = narrow ? () => useSessions.setState({ selected: null }) : undefined;
  return (
    <div className={`ss-panes ${sel ? 'has-detail' : ''}`}>
      <div className="ss-left">
        <div className="ss-list" data-testid="projects-list">
          <div className="ss-list-head">
            <div className="ss-filters">
              <span className="muted ss-small">A folder and its sessions, opened where you left off.</span>
              <span className="ss-fill" />
              <button className="btn sm primary" onClick={() => setAdding(!adding)} data-testid="project-add">
                <FolderPlus size={14} /> New project
              </button>
            </div>
          </div>
          <div className="ss-list-body">
            {adding && (
              <AddProject
                onDone={(p) => {
                  setAdding(false);
                  if (p) useSessions.setState({ selected: { project: p.id } });
                }}
              />
            )}
            {!projects.length && !adding && <div className="muted ss-pad">No projects yet. Add the folders you work on with Claude Code, and open any of them where you left off.</div>}
            {projects.map((p) => (
              <ProjectRow key={p.id} p={p} on={sel?.id === p.id} onClick={() => useSessions.setState({ selected: { project: p.id } })} />
            ))}
          </div>
        </div>
      </div>
      <div className="ss-right">
        {sel ? (
          <ProjectDetail p={sel} onBack={back} />
        ) : (
          <div className="ss-blank muted">
            <FolderOpen size={28} />
            <div>Pick a project to open it where you left off.</div>
          </div>
        )}
      </div>
    </div>
  );
}
