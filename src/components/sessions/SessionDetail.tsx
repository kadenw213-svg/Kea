// One Claude Code or Codex session from this PC, read-only: Kea's notes on it (a name, a description, tags and a
// linked folder, kept in Kea's profile), the conversation with tool calls folded, and the files it changed (opened in
// Kea's editors). Continue picks it up in Kea; Open in terminal continues it in the tool's own screen.
import { useEffect, useState } from 'react';
import { ArrowLeft, ChevronRight, FileText, FolderOpen, Link2, MessageSquare, Pencil, Play, SquareTerminal, Wrench } from 'lucide-react';
import { api } from '../../lib/api';
import { sessionsApi, saveMeta, useSessions, CLI_NAME, sessionName, tokensText, whenText, shortModel, type SessionRead, type SessionSummary, type SessionMeta } from '../../lib/sessions';
import { useSetting } from '../../core/settings';
import { ask, toast } from '../../store';
import { Markdownish } from './Markdownish';
import { openChanged } from './RunView';

/** Link a session to a folder. A folder that syncs (Kea cloud, OneDrive…) asks first: link only, or save a copy too. */
async function linkFolder(s: SessionSummary, folder: string) {
  const synced = folder ? await sessionsApi.synced(folder).catch(() => '') : '';
  let copy = false;
  if (synced) {
    const b = await ask(
      `This folder syncs to ${synced}`,
      `Linking only remembers the folder on this PC: the conversation itself stays here and isn’t synced. Kea can also save a copy of the conversation into the folder, and then it syncs to ${synced} like any file there.`,
      [
        { id: 'cancel', label: 'Cancel' },
        { id: 'copy', label: 'Link and save a copy' },
        { id: 'link', label: 'Just link it', primary: true }
      ]
    );
    if (b === 'cancel' || !b) return;
    copy = b === 'copy';
  }
  await saveMeta(s.key, { folder });
  if (copy) {
    const f = await sessionsApi.saveCopy(s.key, folder);
    toast(`Saved a copy: ${f.split(/[\\/]/).pop()}`, 'success');
  }
}

function MetaEditor({ s, m, onDone }: { s: SessionSummary; m: SessionMeta; onDone: () => void }) {
  const [name, setName] = useState(m.name || '');
  const [description, setDescription] = useState(m.description || '');
  const [tags, setTags] = useState((m.tags || []).join(', '));
  const allTags = useSessions((x) => x.tags);
  const save = async () => {
    try {
      await saveMeta(s.key, { name, description, tags: tags.split(',') });
      onDone();
    } catch (err: any) {
      toast(String(err?.message || err), 'error');
    }
  };
  return (
    <div className="ss-meta-edit" data-testid="session-meta-edit">
      <label>
        <span>Name</span>
        <input className="input" value={name} placeholder={s.title || s.firstPrompt} onChange={(e) => setName(e.target.value)} autoFocus />
      </label>
      <label>
        <span>Description</span>
        <textarea className="input" rows={3} value={description} placeholder="What it was for, what’s left to do, anything you’ll want to find it by" onChange={(e) => setDescription(e.target.value)} />
      </label>
      <label>
        <span>Tags</span>
        <input className="input" value={tags} placeholder="Separated by commas" list="ss-tags" onChange={(e) => setTags(e.target.value)} />
        <datalist id="ss-tags">
          {allTags.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
      </label>
      <div className="ss-row">
        <span className="ss-fill" />
        <button className="btn sm" onClick={onDone}>
          Cancel
        </button>
        <button className="btn sm primary" onClick={save}>
          Save
        </button>
      </div>
    </div>
  );
}

export function SessionDetail({ s, onBack }: { s: SessionSummary; onBack?: () => void }) {
  const m = useSessions((x) => x.meta[s.key]) || {};
  const [read, setRead] = useState<SessionRead | null>(null);
  const [err, setErr] = useState('');
  const [tab, setTab] = useState<'chat' | 'files'>('chat');
  const [editing, setEditing] = useState(false);
  const defaultMode = useSetting('sessions.defaultMode') || '';
  useEffect(() => {
    let live = true;
    setRead(null);
    setErr('');
    sessionsApi
      .read(s.key)
      .then((r) => live && setRead(r))
      .catch((e) => live && setErr(String(e?.message || e)));
    return () => {
      live = false;
    };
  }, [s.key, s.last]);
  const cont = async () => {
    try {
      const r = await sessionsApi.start({ kind: 'chat', cli: s.cli, folder: s.folder, resume: s.id, name: sessionName(s, m), mode: s.cli === 'claude' ? defaultMode : undefined, sandbox: s.cli === 'codex' ? 'read-only' : undefined });
      useSessions.setState({ selected: { run: r.id } });
    } catch (e: any) {
      toast(String(e?.message || e), 'error');
    }
  };
  const files = read?.files || s.files.map((p) => ({ path: p, edits: 1 }));
  return (
    <div className="ss-detail" data-testid="session-detail">
      <div className="ss-run-head">
        {onBack && (
          <button className="icon-btn" title="Back to the list" onClick={onBack}>
            <ArrowLeft size={16} />
          </button>
        )}
        <div className="ss-run-title">
          <div className="ss-title-line">
            <span className={`ss-badge ${s.cli}`}>{CLI_NAME[s.cli]}</span>
            <b className="ss-ellipsis">{sessionName(s, m)}</b>
            <button className="icon-btn sm" title="Name, description and tags" onClick={() => setEditing(!editing)}>
              <Pencil size={13} />
            </button>
          </div>
          <div className="muted ss-small ss-ellipsis" title={s.folder}>
            {s.folder || 'No folder recorded'} · {whenText(s.start)} to {whenText(s.last)}
          </div>
        </div>
        <button className="btn sm primary" onClick={cont} title={`Continue this session in Kea (${CLI_NAME[s.cli]} with your own account and settings)`}>
          <Play size={14} /> Continue
        </button>
        <button className="btn sm" onClick={() => sessionsApi.terminal(s.key).catch((e) => toast(String(e?.message || e), 'error'))} title={`Open a terminal in its folder with ${s.cli === 'codex' ? 'codex resume' : 'claude --resume'}`}>
          <SquareTerminal size={14} /> <span className="ss-hide-narrow">Open in terminal</span>
        </button>
      </div>
      {editing ? (
        <MetaEditor s={s} m={m} onDone={() => setEditing(false)} />
      ) : (
        (m.description || (m.tags || []).length > 0) && (
          <div className="ss-meta">
            {m.description && <div className="ss-desc">{m.description}</div>}
            {(m.tags || []).length > 0 && (
              <div className="ss-tags">
                {m.tags!.map((t) => (
                  <span key={t} className="ss-tag">
                    {t}
                  </span>
                ))}
              </div>
            )}
          </div>
        )
      )}
      <div className="ss-facts">
        <span>
          <MessageSquare size={13} /> {s.messages} messages
        </span>
        {s.model && <span>{shortModel(s.model)}</span>}
        {tokensText(s.tokens) && <span title={`Input ${s.tokens.input}, output ${s.tokens.output}, cache read ${s.tokens.cacheRead}, cache written ${s.tokens.cacheWrite}`}>{tokensText(s.tokens)}</span>}
        {s.branch && <span>branch {s.branch}</span>}
        <span className="ss-link">
          <Link2 size={13} />
          {m.folder ? (
            <>
              Linked to <b title={m.folder}>{m.folder.split(/[\\/]/).pop()}</b>
              <button className="link-btn" onClick={() => saveMeta(s.key, { folder: '' })}>
                Unlink
              </button>
            </>
          ) : (
            <button
              className="link-btn"
              onClick={async () => {
                const d = await api.openFolderDialog();
                if (d) linkFolder(s, d).catch((e) => toast(String(e?.message || e), 'error'));
              }}
            >
              Link to a folder
            </button>
          )}
        </span>
      </div>
      <div className="ss-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'chat'} className={tab === 'chat' ? 'on' : ''} onClick={() => setTab('chat')}>
          Conversation
        </button>
        <button role="tab" aria-selected={tab === 'files'} className={tab === 'files' ? 'on' : ''} onClick={() => setTab('files')}>
          Files changed ({files.length})
        </button>
      </div>
      <div className="ss-run-body">
        {err && <div className="ss-note err">{err}</div>}
        {!read && !err && (
          <div className="center-fill">
            <div className="spinner" />
          </div>
        )}
        {read && tab === 'chat' && (
          <>
            {read.truncated > 0 && <div className="ss-note">The first {read.truncated} messages aren’t shown (the most recent 3,000 are).</div>}
            {read.messages.map((x, i) =>
              x.role === 'user' ? (
                <div key={i} className="ss-msg you">
                  <div className="ss-who">You</div>
                  <div className="ss-bubble">{x.text}</div>
                </div>
              ) : (
                <div key={i} className="ss-msg ai">
                  {x.text && (
                    <>
                      <div className="ss-who">{s.cli === 'codex' ? 'Codex' : 'Claude'}</div>
                      <div className="ss-bubble">
                        <Markdownish text={x.text} />
                      </div>
                    </>
                  )}
                  {(x.tools || []).length > 0 && (
                    <details className="ss-tool">
                      <summary>
                        <ChevronRight size={13} className="ss-chev" />
                        <Wrench size={13} />
                        <b>
                          {x.tools!.length === 1 ? x.tools![0].name : `${x.tools!.length} tool calls`}
                        </b>
                        <span className="ss-tool-sum">{x.tools!.length === 1 ? x.tools![0].summary : x.tools!.map((t) => t.name).join(', ')}</span>
                      </summary>
                      {x.tools!.map((t, j) => (
                        <div key={j} className="ss-tool-one">
                          <div>
                            <b>{t.name}</b> <span className="ss-tool-sum">{t.summary}</span>
                          </div>
                          {t.result && <pre className={`ss-pre ${t.error ? 'err' : ''}`}>{t.result}</pre>}
                        </div>
                      ))}
                    </details>
                  )}
                </div>
              )
            )}
            {!read.messages.length && <div className="muted">No messages in this session.</div>}
          </>
        )}
        {read && tab === 'files' && (
          <div className="ss-filelist">
            {!files.length && <div className="muted">This session didn’t change any files.</div>}
            {files.map((f) => (
              <button key={f.path} className="ss-file row" onClick={() => openChanged(s.folder, f.path)} title={`Open in Kea: ${f.path}`}>
                <FileText size={14} />
                <span className="ss-ellipsis">{f.path}</span>
                <span className="muted ss-small">{f.edits > 1 ? `${f.edits} edits` : ''}</span>
              </button>
            ))}
            {files.length > 0 && (
              <button className="link-btn ss-small" onClick={() => api.openPath(s.folder)}>
                <FolderOpen size={13} /> Open the folder
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
