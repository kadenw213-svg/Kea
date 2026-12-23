// Sessions (opt-in: Settings → AI & tools → Advanced → "Claude Code and Codex sessions"): the Claude Code and Codex
// sessions on this PC, any project. Four views:
// - Projects (Kea 0.152, ProjectsView.tsx): a folder linked to its sessions, opened where you left off; its sessions can
//   travel with a synced folder, and Kea's connections can be offered to them.
// - Sessions: every session grouped by folder (the one you linked it to, else the one it ran in), searchable by name,
//   description, tags and what was said; one opens read-only, with Continue to keep chatting in Kea. Sessions running
//   in Kea now are listed on top.
// - Background: a queue of silent sessions (task, folder, limits), their progress, permission prompts and reports.
// - Setup: which tools are installed and signed in, and how to fix what isn't (Kea never signs in for you).
// Only this area says "Claude Code" and "Codex". Transcripts are read on this PC and never leave it.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Bot, ChevronDown, ChevronRight, CircleCheck, CircleAlert, FolderOpen, Plus, RefreshCw, Search, Settings2, TerminalSquare, X } from 'lucide-react';
import { useSessions, loadSessions, loadStatus, loadRuns, wireSessions, sessionsApi, groupByFolder, filterSessions, sessionName, folderLabel, whenText, shortModel, tokensText, CLI_NAME, RUN_LABEL, runEnded, useSessionsOn, type SearchHit, type SessionSummary, type Run, type Cli } from '../../lib/sessions';
import { useSetting, openSettings } from '../../core/settings';
import { useSettings } from '../../core/settings';
import { SessionDetail } from './SessionDetail';
import { RunView } from './RunView';
import { NewSession } from './NewSession';
import { BackgroundQueue } from './BackgroundQueue';
import { ProjectsView } from './ProjectsView';
import { closeSessions } from './sessionsNav';
import './sessions.css';

/** The width of the area (one pane at a time below 900 px). */
function useNarrow(ref: React.RefObject<HTMLDivElement | null>, shown: boolean) {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setNarrow(el.clientWidth < 900));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, shown]);
  return narrow;
}

function SessionRow({ s, hit, on, onClick }: { s: SessionSummary; hit?: SearchHit; on: boolean; onClick: () => void }) {
  const m = useSessions((x) => x.meta[s.key]);
  return (
    <button className={`ss-item ${on ? 'on' : ''}`} onClick={onClick} data-testid="session-row">
      <div className="ss-item-top">
        <span className={`ss-dot ${s.cli}`} title={CLI_NAME[s.cli]} />
        <span className="ss-item-name" title={sessionName(s, m)}>{sessionName(s, m)}</span>
        <span className="muted ss-small ss-nowrap">{whenText(s.last)}</span>
      </div>
      {hit?.snippet ? (
        <div className="ss-item-sub ss-snip">…{hit.snippet}…</div>
      ) : (
        <div className="ss-item-sub">{m?.description || (m?.name || s.title ? s.firstPrompt : '')}</div>
      )}
      <div className="ss-item-meta muted ss-small">
        <span>{s.messages} msgs</span>
        {s.model && <span>{shortModel(s.model)}</span>}
        {tokensText(s.tokens) && <span>{tokensText(s.tokens)}</span>}
        {s.files.length > 0 && <span>{s.files.length} files</span>}
        {(m?.tags || []).slice(0, 3).map((t) => (
          <span key={t} className="ss-tag">
            {t}
          </span>
        ))}
      </div>
    </button>
  );
}

function RunRow({ r, on, onClick }: { r: Run; on: boolean; onClick: () => void }) {
  return (
    <button className={`ss-item live ${on ? 'on' : ''}`} onClick={onClick} data-testid="run-row">
      <div className="ss-item-top">
        <span className={`ss-dot ${r.cli} ${runEnded(r) ? '' : 'pulse'}`} />
        <span className="ss-item-name">{r.name || (r.kind === 'chat' ? 'New session' : 'Background task')}</span>
        <span className={`ss-status ${r.status}`}>{RUN_LABEL[r.status]}</span>
      </div>
      <div className="ss-item-sub">{r.status === 'asking' ? `Asks to use ${r.prompts[0]?.tool}` : r.currentTool || r.folder}</div>
    </button>
  );
}

function SessionsList({ narrow }: { narrow: boolean }) {
  const { sessions, meta, tags, loading, loaded, error, runs, selected } = useSessions();
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [cli, setCli] = useState<Cli | ''>('');
  const [tag, setTag] = useState('');
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const [adding, setAdding] = useState(false);
  const keaRuns = useSetting('sessions.showKeaRuns') === true;
  useEffect(() => {
    const t = q.trim();
    if (!t) return setHits(null);
    let live = true;
    const h = setTimeout(
      () =>
        sessionsApi
          .search(t)
          .then((r) => live && setHits(r))
          .catch(() => live && setHits([])),
      180
    );
    return () => {
      live = false;
      clearTimeout(h);
    };
  }, [q, sessions]);
  const shown = useMemo(() => {
    const f = filterSessions(sessions, meta, { cli, keaRuns, tag });
    if (!hits) return f;
    const ok = new Map(f.map((s) => [s.key, s]));
    return hits.map((h) => ok.get(h.key)).filter(Boolean) as SessionSummary[];
  }, [sessions, meta, cli, keaRuns, tag, hits]);
  const hitOf = useMemo(() => new Map((hits || []).map((h) => [h.key, h])), [hits]);
  const groups = useMemo(() => (hits ? null : groupByFolder(shown, meta)), [shown, meta, hits]);
  const hidden = sessions.filter((s) => s.kea && !meta[s.key]).length;
  const live = Object.values(runs)
    .filter((r) => r.kind === 'chat')
    .sort((a, b) => b.created - a.created);
  const pick = (key: string) => useSessions.setState({ selected: { key } });
  return (
    <div className="ss-list" data-testid="sessions-list">
      <div className="ss-list-head">
        <div className="ss-search">
          <Search size={15} />
          <input value={q} placeholder="Search names, descriptions, tags and what was said" onChange={(e) => setQ(e.target.value)} aria-label="Search sessions" />
          {q && (
            <button className="icon-btn sm" title="Clear" onClick={() => setQ('')}>
              <X size={13} />
            </button>
          )}
        </div>
        <div className="ss-filters">
          <select className="select sm" value={cli} onChange={(e) => setCli(e.target.value as Cli | '')} aria-label="Which tool">
            <option value="">Claude Code and Codex</option>
            <option value="claude">Claude Code</option>
            <option value="codex">Codex</option>
          </select>
          {tags.length > 0 && (
            <select className="select sm" value={tag} onChange={(e) => setTag(e.target.value)} aria-label="Tag">
              <option value="">Any tag</option>
              {tags.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          )}
          <span className="ss-fill" />
          <button className="icon-btn sm" title="Read the sessions again" onClick={() => loadSessions(true)}>
            <RefreshCw size={14} className={loading ? 'spin' : ''} />
          </button>
          <button className="btn sm primary" onClick={() => setAdding(!adding)}>
            <Plus size={14} /> New
          </button>
        </div>
      </div>
      <div className="ss-list-body">
        {adding && <NewSession kind="chat" onDone={() => setAdding(false)} />}
        {live.length > 0 && (
          <div className="ss-group">
            <div className="ss-group-h">
              <Bot size={14} /> Running in Kea
            </div>
            {live.map((r) => (
              <RunRow key={r.id} r={r} on={selected?.run === r.id} onClick={() => useSessions.setState({ selected: { run: r.id } })} />
            ))}
          </div>
        )}
        {error && <div className="ss-note err">{error}</div>}
        {!loaded && loading && (
          <div className="ss-loading">
            <span className="spinner sm" /> Reading the sessions on this PC…
          </div>
        )}
        {loaded && !shown.length && <div className="muted ss-pad">{q ? 'No session matches.' : 'No Claude Code or Codex sessions on this PC yet.'}</div>}
        {hits && shown.map((s) => <SessionRow key={s.key} s={s} hit={hitOf.get(s.key)} on={selected?.key === s.key} onClick={() => pick(s.key)} />)}
        {groups &&
          groups.map((g) => {
            const k = g.folder || '-';
            const isClosed = closed[k] ?? (groups.length > 6 && groups.indexOf(g) > 4);
            return (
              <div key={k} className="ss-group">
                <button className="ss-group-h" onClick={() => setClosed({ ...closed, [k]: !isClosed })} title={g.folder}>
                  {isClosed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                  <FolderOpen size={14} />
                  <span className="ss-ellipsis">{g.label}</span>
                  <span className="muted ss-small">{g.sessions.length}</span>
                </button>
                {!isClosed && g.sessions.map((s) => <SessionRow key={s.key} s={s} on={selected?.key === s.key} onClick={() => pick(s.key)} />)}
              </div>
            );
          })}
        {loaded && hidden > 0 && !keaRuns && (
          <div className="muted ss-small ss-pad">
            {hidden} of Kea’s own runs are hidden.{' '}
            <button className="link-btn" onClick={() => useSettings.getState().set({ 'sessions.showKeaRuns': true })}>
              Show them
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function Setup() {
  const status = useSessions((s) => s.status);
  const [busy, setBusy] = useState(false);
  const refresh = async () => {
    setBusy(true);
    await loadStatus(true);
    setBusy(false);
  };
  const card = (c: Cli) => {
    const st = status?.[c];
    const ok = st?.installed && st.loggedIn;
    return (
      <div className="ss-setup-card" key={c} data-testid={`setup-${c}`}>
        <div className="ss-title-line">
          {ok ? <CircleCheck size={16} className="ok" /> : <CircleAlert size={16} className="bad" />}
          <b>{CLI_NAME[c]}</b>
          {st?.version && <span className="muted ss-small">{st.version}</span>}
        </div>
        {!st ? (
          <div className="muted">Checking…</div>
        ) : ok ? (
          <div className="muted ss-small">
            Installed and signed in{st.account ? ` as ${st.account}` : ''}
            {st.plan ? ` (${st.plan})` : ''}
            {st.method && !st.account ? ` (${st.method})` : ''}.
          </div>
        ) : (
          <div className="ss-small">{st.help}</div>
        )}
      </div>
    );
  };
  return (
    <div className="ss-setup">
      <div className="ss-h">Setup</div>
      <p className="muted ss-small">Sessions run as your own {CLI_NAME.claude} and {CLI_NAME.codex}, with your own account and settings. Kea never signs in for you and never reads or keeps your keys or tokens.</p>
      <div className="ss-setup-grid">{(['claude', 'codex'] as Cli[]).map(card)}</div>
      <div className="ss-row">
        <button className="btn sm" onClick={refresh} disabled={busy}>
          <RefreshCw size={14} className={busy ? 'spin' : ''} /> Check again
        </button>
        <button className="btn sm" onClick={() => openSettings('assistant')}>
          <Settings2 size={14} /> Settings
        </button>
      </div>
      <div className="ss-h">Where the sessions are</div>
      <ul className="ss-small ss-where">
        <li>
          <b>{CLI_NAME.claude}:</b> %USERPROFILE%\.claude\projects (one file per session). Kea reads them; it never changes them.
        </li>
        <li>
          <b>{CLI_NAME.codex}:</b> %USERPROFILE%\.codex\sessions (by date). Codex runs from Kea with <code>codex exec</code>; it can’t ask permission mid-task, so you pick what it may do before it starts.
        </li>
        <li>Kea’s names, descriptions, tags and folder links stay in Kea on this PC. A conversation is only copied into a folder when you choose that, and Kea asks first if the folder syncs.</li>
      </ul>
    </div>
  );
}

export function SessionsScreen() {
  const on = useSessionsOn();
  // (Settings arrive a moment after start: a Sessions tab restored then isn't closed as "off" before they're read.)
  const loaded = useSettings((s) => s.loaded);
  const ref = useRef<HTMLDivElement>(null);
  const narrow = useNarrow(ref, on);
  const { view, selected, sessions, runs } = useSessions();
  useEffect(() => {
    if (!on) return void (loaded && closeSessions());
    wireSessions();
    loadStatus();
    loadSessions();
    loadRuns();
    const t = setInterval(() => document.visibilityState === 'visible' && loadSessions(), 20000);
    return () => clearInterval(t);
  }, [on, loaded]);
  if (!on) return null;
  const sel = selected?.key ? sessions.find((s) => s.key === selected.key) : null;
  const run = selected?.run ? runs[selected.run] : null;
  const back = narrow ? () => useSessions.setState({ selected: null }) : undefined;
  const asking = Object.values(runs).filter((r) => r.kind !== 'chat' && r.status === 'asking').length;
  const detail = run ? <RunView run={run} onBack={back} /> : sel ? <SessionDetail s={sel} onBack={back} /> : null;
  const showDetail = !!detail;
  return (
    <div className={`ss ${narrow ? 'narrow' : ''}`} ref={ref} data-testid="sessions-screen">
      <div className="ss-top">
        <TerminalSquare size={18} />
        <h1>Sessions</h1>
        <div className="ss-views" role="tablist">
          {(
            [
              ['projects', 'Projects'],
              ['sessions', 'My sessions'],
              ['background', 'Background'],
              ['setup', 'Setup']
            ] as const
          ).map(([v, label]) => (
            <button key={v} role="tab" aria-selected={view === v} className={view === v ? 'on' : ''} onClick={() => useSessions.setState({ view: v, selected: null })}>
              {label}
              {v === 'background' && asking > 0 && <span className="ss-count" title={`${asking} waiting for your permission`}>{asking}</span>}
            </button>
          ))}
        </div>
      </div>
      {view === 'setup' ? (
        <div className="ss-scroll">
          <Setup />
        </div>
      ) : view === 'projects' ? (
        <ProjectsView narrow={narrow} />
      ) : (
        <div className={`ss-panes ${showDetail ? 'has-detail' : ''}`}>
          <div className="ss-left">{view === 'sessions' ? <SessionsList narrow={narrow} /> : <BackgroundQueue />}</div>
          <div className="ss-right">
            {detail || (
              <div className="ss-blank muted">
                <TerminalSquare size={28} />
                <div>{view === 'sessions' ? 'Pick a session to read it, name it and continue it.' : 'Add a task, or pick one to see its progress and report.'}</div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
