// The Context panel (docs/contracts/stage6.md): beside a chat, what Kea has in every chat of this project. The brief
// (always loaded), what is attached (each with where it comes from and when it was last checked), and the notes Kea
// keeps. Under it, what this chat did: its runs, each with Undo (docs/contracts/stage10.md, section 6).
import { useEffect, useState } from 'react';
import { ArrowLeft, ChevronRight, FileText, Folder, Globe, Mail, MessageSquare, NotebookText, Plus, Undo2, Workflow, X, GraduationCap, Cloud } from 'lucide-react';
import { toast } from '../../store';
import { vault, type AttachedItem, type VaultContext } from '../../lib/api/vault';
import { runs, type Run, type RunHeader } from '../../lib/api/jobs';
import { openPaths } from '../../lib/open';
import { timeAgo } from '../../lib/util';
import { useAssistant } from '../chat/store';
import { projectName, projectOf } from '../chat/keep';
import { openNotes } from '../shell/nav';
import { openBar } from './bar';
import './vault.css';

const said = (e: any) => toast(String(e?.message || e).replace(/^Error: /, ''), 'error');
const ICON: Record<string, typeof FileText> = { file: FileText, folder: Folder, cloud: Cloud, url: Globe, email: Mail, 'class-item': GraduationCap, chat: MessageSquare, note: NotebookText, pipeline: Workflow };
const ago = (iso: string) => (iso ? timeAgo(new Date(iso).getTime()) : '');

function whereOf(i: AttachedItem) {
  const parts = [i.where || (i.kind === 'url' ? 'Linked page' : i.kind === 'file' || i.kind === 'folder' ? 'This PC' : '')];
  if (i.gone) parts.push('not found at the last check');
  else if (i.linked && i.checkedAt) parts.push(`linked · checked ${ago(i.checkedAt)}`);
  else if (!i.linked) parts.push(`a copy from ${new Date(i.addedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`);
  return parts.filter(Boolean).join(' · ');
}

/** What this chat did, newest first: each run with Undo, and its steps (Undo on each one that can be). */
function RunLog({ chat }: { chat: string }) {
  const [list, setList] = useState<RunHeader[]>([]);
  const [open, setOpen] = useState<Run | null>(null);
  const read = () =>
    window.api.runs &&
    runs
      .list({ chat, limit: 12 })
      .then(setList)
      .catch(() => setList([]));
  useEffect(() => {
    setOpen(null);
    void read();
    if (!window.api.runs) return;
    return runs.onEvent((ev) => ev.run.chat === chat && void read());
  }, [chat]);
  if (!list.length) return null;
  const undo = async (id: string, step?: string) => {
    try {
      const r = await runs.undo(id, step ? { step } : undefined);
      toast(r.text || (r.ok ? 'Undone.' : 'Nothing could be undone.'), r.ok ? 'success' : 'error');
      void read();
      if (open?.id === id) setOpen(await runs.get(id));
    } catch (e) {
      said(e);
    }
  };
  return (
    <section data-testid="run-log">
      <h3>What this chat did</h3>
      {list.map((r) => (
        <div key={r.id} className="ctx-run">
          <div className="ctx-row">
            <button className="ctx-main" onClick={async () => setOpen(open?.id === r.id ? null : await runs.get(r.id).catch(() => null))}>
              <ChevronRight size={13} className={`chev ${open?.id === r.id ? 'open' : ''}`} />
              <span className="ctx-text">
                <span className="ctx-title">{r.title || 'A run'}</span>
                <span className="ctx-sub">
                  {timeAgo(r.startedAt)} · {r.steps} {r.steps === 1 ? 'step' : 'steps'}
                  {r.changed ? ` · ${r.changed} ${r.changed === 1 ? 'file' : 'files'} changed` : ''}
                  {r.state === 'failed' ? ' · failed' : r.state === 'stopped' ? ' · stopped' : r.state === 'interrupted' ? ' · interrupted' : ''}
                </span>
              </span>
            </button>
            {r.changed > 0 && (
              <button className="ctx-act" title="Put back every file this run changed" onClick={() => void undo(r.id)}>
                <Undo2 size={13} /> Undo
              </button>
            )}
          </div>
          {open?.id === r.id && (
            <div className="ctx-steps">
              {open.steps.map((s) => (
                <div key={s.id} className={`ctx-step ${s.ok ? '' : 'bad'}`} title={s.undoable ? '' : s.how}>
                  <span className="ctx-text">
                    <span className="ctx-title">{s.title || s.tool}</span>
                    {!s.undoable && s.effect !== 'read' && s.how && <span className="ctx-sub">{s.how}</span>}
                  </span>
                  {s.undoable && (
                    <button className="ctx-act" onClick={() => void undo(r.id, s.id)}>
                      <Undo2 size={12} /> Undo
                    </button>
                  )}
                </div>
              ))}
              {!open.steps.length && <div className="ctx-sub">No steps were recorded.</div>}
            </div>
          )}
        </div>
      ))}
    </section>
  );
}

export function ContextPanel({ chat, onClose, back }: { chat: string; onClose: () => void; back?: boolean }) {
  // (The chat's project: pinned when the chat was first kept; a file's follows where the file is.)
  const pinned = useAssistant((s) => s.chats[chat]?.project);
  const project = pinned ?? projectOf(chat);
  const [ctx, setCtx] = useState<VaultContext | null>(null);
  const read = () =>
    vault
      .context({ project })
      .then(setCtx)
      .catch(() => setCtx(null));
  useEffect(() => {
    setCtx(null);
    void read();
    return vault.on((ev) => ev.type === 'changed' && void read());
  }, [project]);
  const detach = async (i: AttachedItem) => {
    await vault.detach({ project, id: i.id }).catch(said);
    void read();
  };
  const openItem = (i: AttachedItem) => {
    if (i.path) void openPaths([i.path]);
    else if (i.kind === 'url' && typeof i.ref.url === 'string') window.open(i.ref.url);
    else if (i.kind === 'note') openNotes(String(i.ref.project || ''), String(i.ref.note || ''));
  };
  const brief = ctx?.brief.text.trim() || '';
  return (
    <aside className="beside ctx" aria-label="Context" data-testid="context-panel">
      <div className="beside-head">
        {back && (
          <button className="back-btn" onClick={onClose}>
            <ArrowLeft size={15} /> Back to chat
          </button>
        )}
        {!back && (
          <span className="beside-title">
            <b>Context</b>
            <span className="muted">what Kea has in every chat in {project ? projectName(project) : 'Home'}</span>
          </span>
        )}
        <span className="head-fill" />
        {!back && (
          <button className="head-btn" title="Close" aria-label="Close Context" onClick={onClose}>
            <X size={16} />
          </button>
        )}
      </div>
      <div className="beside-body">
        <section>
          <h3>Always loaded</h3>
          <button className="ctx-row ctx-main" onClick={() => openNotes(project, 'brief')} data-testid="ctx-brief">
            <span className="ctx-icon">
              <NotebookText size={15} />
            </span>
            <span className="ctx-text">
              <span className="ctx-title">Brief</span>
              <span className="ctx-sub">{brief ? brief.replace(/^#.*$/m, '').replace(/\s+/g, ' ').trim().slice(0, 110) || 'Kea keeps this short' : 'Nothing yet. Kea writes it as you work here, or write it yourself.'}</span>
            </span>
          </button>
        </section>
        <section>
          <h3>
            Attached
            <button className="ctx-act" title="Add files, links, emails, class items, chats or notes (Ctrl+K)" onClick={() => openBar({ mode: 'add', chat })} data-testid="ctx-add">
              <Plus size={13} /> Add
            </button>
          </h3>
          {ctx?.attached.map((i) => {
            const Icon = ICON[i.kind] || FileText;
            return (
              <div key={i.id} className={`ctx-row ${i.gone ? 'gone' : ''}`} data-testid="ctx-attached">
                <button className="ctx-main" onClick={() => openItem(i)}>
                  <span className="ctx-icon">
                    <Icon size={15} />
                  </span>
                  <span className="ctx-text">
                    <span className="ctx-title">{i.title}</span>
                    <span className="ctx-sub">{whereOf(i)}</span>
                  </span>
                </button>
                <button className="ctx-x" title="Take out of this project (the file itself stays)" aria-label={`Remove ${i.title}`} onClick={() => void detach(i)}>
                  <X size={13} />
                </button>
              </div>
            );
          })}
          {ctx && !ctx.attached.length && <div className="ctx-none">Nothing attached. Add files, links or emails and every chat here can use them.</div>}
        </section>
        <section>
          <h3>Notes Kea keeps</h3>
          {ctx?.notes.slice(0, 6).map((n) => (
            <button key={n.id} className="ctx-row ctx-main" onClick={() => openNotes(project, n.id)} data-testid="ctx-note">
              <span className="ctx-icon">
                <NotebookText size={15} />
              </span>
              <span className="ctx-text">
                <span className="ctx-title">{n.title}</span>
                <span className="ctx-sub">
                  Updated {ago(n.updated)}
                  {n.sources ? ` · ${n.sources} ${n.sources === 1 ? 'source' : 'sources'}` : ''}
                  {n.stale ? ' · may be out of date' : ''}
                </span>
              </span>
            </button>
          ))}
          {ctx && !ctx.notes.length && <div className="ctx-none">No notes yet. Kea saves what will matter later as you talk.</div>}
          {ctx && ctx.noteCount > 0 && (
            <button className="ctx-all" onClick={() => openNotes(project)} data-testid="ctx-all-notes">
              All {ctx.noteCount} {ctx.noteCount === 1 ? 'note' : 'notes'}
            </button>
          )}
        </section>
        <RunLog chat={chat} />
      </div>
    </aside>
  );
}
