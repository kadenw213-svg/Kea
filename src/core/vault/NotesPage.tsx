// A project's notes (docs/contracts/stage6.md): the brief, the notes Kea keeps and the ones the person writes, and
// how Kea gets around the sites it has used here. A note opens beside the list: who wrote it, when, from how many
// sources; its text, which the person can edit; its sources; the notes it links to and the ones that link to it.
// Everything is a plain Markdown file in the project's folder (shown at the bottom), so nothing is locked in Kea.
// The project's playbooks have their own part of the list, and the list ends with what Kea last tidied (Playbooks.tsx).
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Globe, NotebookText, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import MarkdownIt from 'markdown-it';
import { confirmDanger, prompt, toast, useTabs, type Tab } from '../../store';
import { vault, type Memory, type Note, type VaultContext, type VaultHit } from '../../lib/api/vault';
import { projectName } from '../chat/keep';
import { showHome } from '../shell/nav';
import { AllPlaybooks, BrainLine, PlaybookView, playbookState, usePlaybooks } from './Playbooks';
import { ago } from './ago';
import './vault.css';

const md = new MarkdownIt({ html: false, linkify: true, breaks: true });
const said = (e: any) => toast(String(e?.message || e).replace(/^Error: /, ''), 'error');
/** [[Another note]] as a link the page follows. */
const withLinks = (html: string) => html.replace(/\[\[([^\]\n]+)\]\]/g, (_m, t) => `<a href="#" data-note="${md.utils.escapeHtml(t)}">${md.utils.escapeHtml(t)}</a>`);

type Sel = { kind: 'brief' } | { kind: 'note'; id: string } | { kind: 'site'; key: string } | { kind: 'playbook'; id: string } | null;

/** Text that is read as rendered Markdown and edited as plain Markdown: click Edit (or the text) to change it. */
function Editable({ text, onSave, empty, testid }: { text: string; onSave: (t: string) => Promise<void> | void; empty: string; testid?: string }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(text);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    setDraft(text);
    setEditing(false);
  }, [text]);
  useEffect(() => {
    if (!editing || !ref.current) return;
    ref.current.style.height = 'auto';
    ref.current.style.height = `${ref.current.scrollHeight + 4}px`;
  }, [editing, draft]);
  const html = useMemo(() => withLinks(md.render(text)), [text]);
  const save = async () => {
    setEditing(false);
    if (draft !== text) await onSave(draft);
  };
  if (editing)
    return (
      <div className="note-edit">
        <textarea ref={ref} autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && (setDraft(text), setEditing(false))} data-testid={testid ? `${testid}-box` : undefined} aria-label="The note’s text, in Markdown" />
        <div className="note-edit-acts">
          <button className="btn primary sm" onClick={() => void save()} data-testid={testid ? `${testid}-save` : undefined}>
            Save
          </button>
          <button className="btn sm text" onClick={() => (setDraft(text), setEditing(false))}>
            Cancel
          </button>
        </div>
      </div>
    );
  return (
    <div className="note-view">
      {text.trim() ? <div className="ai-md note-md" dangerouslySetInnerHTML={{ __html: html }} /> : <p className="muted">{empty}</p>}
      <button className="btn sm text note-edit-btn" onClick={() => setEditing(true)} data-testid={testid ? `${testid}-edit` : undefined}>
        <Pencil size={13} /> Edit
      </button>
    </div>
  );
}

export function NotesPage({ tab }: { tab: Tab }) {
  const project = tab.project ?? '';
  const [ctx, setCtx] = useState<VaultContext | null>(null);
  const [sel, setSel] = useState<Sel>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [site, setSite] = useState<Memory | null>(null);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<VaultHit[] | null>(null);
  const books = usePlaybooks(project);
  // (A playbook is a note underneath: it is listed, and opened, as a playbook.)
  const bookOf = (noteId: string) => books.find((b) => b.path.replace(/^notes\//, '').replace(/\.md$/, '') === noteId || b.path === noteId);
  const pick = (id: string): Sel => {
    const b = bookOf(id);
    return b ? { kind: 'playbook', id: b.id } : { kind: 'note', id };
  };
  const read = () =>
    vault
      .context({ project })
      .then(setCtx)
      .catch(() => setCtx(null));
  useEffect(() => {
    void read();
    return vault.on((ev) => ev.type === 'changed' && void read());
  }, [project]);
  // (Opened at a note: from the Context panel, the bar, or a link.)
  useEffect(() => {
    if (!tab.note) return;
    setSel(tab.note === 'brief' ? { kind: 'brief' } : pick(tab.note));
    useTabs.getState().updateTab(tab.id, { note: undefined });
  }, [tab.note, books.length]);
  useEffect(() => {
    setNote(null);
    setSite(null);
    if (sel?.kind === 'note') void vault.note({ project, note: sel.id }).then(setNote).catch(() => setSel(null));
    if (sel?.kind === 'site') void vault.memory({ kind: 'site', key: sel.key }).then(setSite).catch(() => setSel(null));
  }, [sel, project, ctx?.notes.length]);
  useEffect(() => {
    const text = q.trim();
    if (text.length < 2) return setHits(null);
    let live = true;
    const t = setTimeout(() => void vault.search({ project, query: text, limit: 20 }).then((r) => live && setHits(r)).catch(() => {}), 200);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, project]);

  const add = async () => {
    const title = await prompt('New note', 'Title', '');
    if (!title?.trim()) return;
    try {
      const n = await vault.writeNote({ project, title: title.trim(), body: '', by: 'you' });
      await read();
      setSel({ kind: 'note', id: n.id });
    } catch (e) {
      said(e);
    }
  };
  const remove = async () => {
    if (!note || !(await confirmDanger(`Delete the note “${note.title}”?`, 'Kea forgets what is in it. The files and pages it names stay.', 'Delete'))) return;
    await vault.removeNote({ project, note: note.id }).catch(said);
    setSel(null);
    void read();
  };
  const rename = async () => {
    if (!note) return;
    const to = await prompt('Rename note', 'Title', note.title);
    if (!to?.trim() || to.trim() === note.title) return;
    const n = await vault.renameNote({ project, note: note.id, title: to.trim() }).catch((e) => (said(e), null));
    if (n) setSel({ kind: 'note', id: n.id });
    void read();
  };
  const follow = (e: React.MouseEvent) => {
    const a = (e.target as HTMLElement).closest('a[data-note]') as HTMLElement | null;
    if (!a) return;
    e.preventDefault();
    const hit = ctx?.notes.find((n) => n.title.toLowerCase() === (a.dataset.note || '').toLowerCase() || n.id === a.dataset.note);
    if (hit) setSel(pick(hit.id));
  };
  const list = hits ? hits.filter((h) => h.kind === 'note' || h.kind === 'brief') : null;
  return (
    <div className={`notes-page ${sel ? 'has-note' : ''}`} data-testid="notes-page">
      <div className="notes-list">
        <div className="notes-top">
          <button className="back-btn" onClick={showHome}>
            <ArrowLeft size={15} /> Back to chat
          </button>
          <button className="btn sm" onClick={() => void add()} data-testid="note-new">
            <Plus size={14} /> New note
          </button>
        </div>
        <label className="notes-find">
          <Search size={15} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search the notes in ${project ? projectName(project) : 'Home'}`} aria-label="Search these notes" />
        </label>
        <div className="notes-rows">
          {list ? (
            <>
              {list.map((h) => (
                <button key={`${h.kind}-${h.id}`} className="notes-row" onClick={() => setSel(h.kind === 'brief' ? { kind: 'brief' } : pick(h.id))}>
                  <span className="ctx-title">{h.title}</span>
                  <span className="ctx-sub">{h.snippet}</span>
                </button>
              ))}
              {!list.length && <div className="ctx-none">Nothing in these notes matches.</div>}
            </>
          ) : (
            <>
              <button className={`notes-row ${sel?.kind === 'brief' ? 'on' : ''}`} onClick={() => setSel({ kind: 'brief' })} data-testid="note-brief">
                <span className="ctx-title">Brief</span>
                <span className="ctx-sub">Always loaded in every chat here</span>
              </button>
              {ctx?.notes
                .filter((n) => n.kind !== 'playbook')
                .map((n) => (
                <button key={n.id} className={`notes-row ${sel?.kind === 'note' && sel.id === n.id ? 'on' : ''}`} onClick={() => setSel({ kind: 'note', id: n.id })} data-testid="note-row">
                  <span className="ctx-title">{n.title}</span>
                  <span className="ctx-sub">
                    {n.by === 'kea' ? 'Kea' : 'You'} · {ago(n.updated)}
                    {n.kind === 'file' ? ' · about a file' : ''}
                    {n.stale ? ' · may be out of date' : ''}
                  </span>
                </button>
              ))}
              {books.length > 0 && (
                <div className="notes-sec with-act">
                  Playbooks
                  <AllPlaybooks list={books} />
                </div>
              )}
              {books.map((b) => (
                <button key={b.id} className={`notes-row ${sel?.kind === 'playbook' && sel.id === b.id ? 'on' : ''}`} onClick={() => setSel({ kind: 'playbook', id: b.id })} data-testid="playbook-row">
                  <span className="ctx-title">{b.title}</span>
                  <span className="ctx-sub">
                    {playbookState(b)} · {b.counts.day} of {b.perDay} today
                  </span>
                </button>
              ))}
              {!!ctx?.sites.length && <div className="notes-sec">Sites</div>}
              {ctx?.sites.map((s) => (
                <button key={s.key} className={`notes-row ${sel?.kind === 'site' && sel.key === s.key ? 'on' : ''}`} onClick={() => setSel({ kind: 'site', key: s.key })}>
                  <span className="ctx-title">
                    <Globe size={13} /> {s.title}: how Kea gets around
                  </span>
                </button>
              ))}
            </>
          )}
        </div>
        <BrainLine project={project} />
      </div>
      <div className="notes-note" onClick={follow}>
        {sel && (
          <button className="back-btn notes-back" onClick={() => setSel(null)}>
            <ArrowLeft size={15} /> All notes
          </button>
        )}
        {!sel && (
          <div className="notes-none">
            <NotebookText size={28} />
            <p>What Kea learns in {project ? projectName(project) : 'Home'} is kept here as plain notes, with where each thing came from. Pick one to read or change it.</p>
          </div>
        )}
        {sel?.kind === 'brief' && ctx && (
          <article data-testid="note-open">
            <h1>Brief</h1>
            <p className="note-meta">What this project is, in short. It is given to Kea at the start of every chat here, so keep it brief.{ctx.brief.updated ? ` Updated ${ago(ctx.brief.updated)}.` : ''}</p>
            <Editable text={ctx.brief.text} empty="Nothing yet. Kea writes it as you work here, or write it yourself: what this is, the goals, the voice, what never to do." onSave={async (t) => void (await vault.briefWrite({ project, text: t }).catch(said))} testid="brief" />
          </article>
        )}
        {sel?.kind === 'note' && note && (
          <article data-testid="note-open">
            <div className="note-head">
              <h1>{note.title}</h1>
              <button className="head-btn" title="Rename" aria-label="Rename this note" onClick={() => void rename()}>
                <Pencil size={15} />
              </button>
              <button className="head-btn" title="Delete" aria-label="Delete this note" onClick={() => void remove()} data-testid="note-delete">
                <Trash2 size={15} />
              </button>
            </div>
            <p className="note-meta">
              {note.by === 'kea' ? 'Kea wrote this' : 'You wrote this'} · updated {ago(note.updated)}
              {note.sourceList.length ? ` · from ${note.sourceList.length} ${note.sourceList.length === 1 ? 'source' : 'sources'}` : ''} · you can edit anything
            </p>
            {note.stale && <p className="note-stale">This may be out of date: {note.stale}</p>}
            <Editable
              text={note.body}
              empty="Empty. Write here, or ask Kea in a chat to fill it in."
              testid="note"
              onSave={async (t) => {
                await vault.writeNote({ project, note: note.id, title: note.title, body: t, sources: note.sourceList, kind: note.kind, by: 'you', about: note.about }).catch(said);
                setNote(await vault.note({ project, note: note.id }).catch(() => note));
              }}
            />
            {note.sourceList.length > 0 && (
              <div className="note-sources">
                <h3>Sources</h3>
                {note.sourceList.map((s, i) => (
                  <div key={i} className="note-source">
                    {s.url ? (
                      <a href={s.url} target="_blank" rel="noreferrer">
                        {s.title || s.url}
                      </a>
                    ) : (
                      <span>{s.title || s.path}</span>
                    )}
                    {s.date && <span className="muted"> · {s.date}</span>}
                  </div>
                ))}
              </div>
            )}
            {(note.links.length > 0 || note.backlinks.length > 0) && (
              <p className="note-links">
                Linked notes:{' '}
                {[...note.links.filter((l) => !l.missing), ...note.backlinks]
                  .filter((l, i, all) => all.findIndex((x) => x.id === l.id) === i)
                  .map((l) => (
                    <button key={l.id} className="link-btn" onClick={() => setSel({ kind: 'note', id: l.id })}>
                      {l.title}
                    </button>
                  ))}
              </p>
            )}
            <p className="note-file">Stored as a plain file: {note.path}</p>
          </article>
        )}
        {sel?.kind === 'playbook' && books.find((b) => b.id === sel.id) && <PlaybookView p={books.find((b) => b.id === sel.id)!} />}
        {sel?.kind === 'site' && site && (
          <article data-testid="note-open">
            <h1>{site.title}: how Kea gets around</h1>
            <p className="note-meta">What Kea learned about using this site, so it doesn’t have to work it out again. Updated {ago(site.updated)}.</p>
            <Editable text={site.body} empty="Nothing noted yet." onSave={async (t) => void setSite(await vault.writeMemory({ kind: 'site', key: site.key, body: t }).catch((e) => (said(e), site)))} />
            <p className="note-file">Stored as a plain file: {site.file}</p>
          </article>
        )}
      </div>
    </div>
  );
}
