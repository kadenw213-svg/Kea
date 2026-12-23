// The notebook beside a quiz: Markdown files the student names and picks, saved about a second after typing stops and
// when the panel closes. Since Kea 0.127 it's a small rich editor: bold, italic, underline, text colour, highlight and
// lists, saved as Markdown (colour as <span style="color:#hex">, editors/doc/markdown.ts). The files are in the Notebooks folder of the study folder (notebooks.cjs), so they
// open in Kea's Markdown editor too. Which notebook was last used is remembered per class. A class with none
// remembered opens its own (the notebook named after the class code), or offers to start one: never another class's
// (ux review 2026-12-13: it fell back to whichever notebook was newest).
//
// They sync to the other computers and the phone (notebookSync.cjs). A change that arrives while one is open shows
// here when nothing typed is waiting to be saved; a save never writes over a change that came in meanwhile (that text
// is kept as "<name> (changed elsewhere)"). On the phone the same panel only shows them (`readOnly`).
import { useEffect, useRef, useState } from 'react';
import { Baseline, Bold, Check, ExternalLink, Highlighter, Italic, List, NotebookPen, Pencil, Plus, RemoveFormatting, Underline as UnderlineIcon, X } from 'lucide-react';
import { useEditor, EditorContent, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import TextStyle from '@tiptap/extension-text-style';
import Color from '@tiptap/extension-color';
import Placeholder from '@tiptap/extension-placeholder';
import { DocHighlight, defaultHighlight } from '../../../src/editors/doc/highlight';
import { markdownToHtml, jsonToMarkdown } from '../../../src/editors/doc/markdown';
import { ColorPicker } from '../../../src/components/ColorPicker';
import { api } from '../../../src/core/packs/api/app';
import { useSettings } from '../../../src/core/packs/api/settings';
import { openPaths } from '../../../src/lib/open';
import { toast } from '../../../src/core/packs/api/store';
import { notebookNameFor, pickNotebook } from './notebookPick';
import { ReviewNotesButton } from './notes/NoteReview';

type Entry = { name: string; file: string; modified: string };

const LAST_KEY = 'study.notebook.last';

/**
 * A notebook's Markdown as the editor's HTML. Notebooks written before Kea 0.127 were plain text, where one line break
 * was a new line: kept as one (a hard break), never run together into one paragraph.
 */
const toHtml = (md: string) => markdownToHtml(md.replace(/([^\n|])\n(?=[^\n])/g, '$1  \n'));

/** The rich editor (with its toolbar when it can be edited). `text` is the notebook's Markdown. */
function NotebookEditor({ text, readOnly, placeholder, onChange, onBlur, onFocus }: { text: string; readOnly: boolean; placeholder: string; onChange(md: string): void; onBlur?(): void; onFocus?(): void }) {
  // The Markdown the editor holds now: a change from outside (another notebook, a synced change) is loaded, its own
  // typing isn't loaded back.
  const held = useRef(text);
  const cbs = useRef({ onChange, onBlur, onFocus });
  cbs.current = { onChange, onBlur, onFocus };
  const editor = useEditor({
    extensions: [StarterKit.configure({ heading: { levels: [1, 2, 3] }, codeBlock: false }), Underline, TextStyle, Color, DocHighlight, Placeholder.configure({ placeholder })],
    content: toHtml(text),
    editable: !readOnly,
    editorProps: { attributes: { class: 'st-nb-rich', spellcheck: 'true' } },
    onUpdate: ({ editor }) => {
      const md = editor.isEmpty ? '' : jsonToMarkdown(editor.getJSON() as any);
      held.current = md;
      cbs.current.onChange(md);
    },
    onBlur: () => cbs.current.onBlur?.(),
    onFocus: () => cbs.current.onFocus?.()
  });
  useEffect(() => {
    if (!editor || text === held.current) return;
    held.current = text;
    editor.commands.setContent(toHtml(text), false);
  }, [text, editor]);
  // (Never as an edit: an "update" here would save the empty editor over the notebook.)
  useEffect(() => {
    if (editor && editor.isEditable !== !readOnly) editor.setEditable(!readOnly, false);
  }, [readOnly, editor]);
  if (!editor) return null;
  return (
    <>
      {!readOnly && <NotebookTools editor={editor} />}
      <EditorContent
        editor={editor}
        className="st-nb-text"
        // (Esc while writing leaves the notebook instead of closing the quiz.)
        onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), editor.commands.blur())}
      />
    </>
  );
}

/** Bold, italic, underline, text colour, highlight, bullets, clear: the formatting a notebook needs. */
function NotebookTools({ editor }: { editor: Editor }) {
  // (Redrawn as the selection moves, so the buttons show what's on.)
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    editor.on('selectionUpdate', f).on('transaction', f);
    return () => void editor.off('selectionUpdate', f).off('transaction', f);
  }, [editor]);
  const btn = (title: string, icon: React.ReactNode, on: boolean, run: () => void) => (
    <button className={`icon-btn sm ${on ? 'active' : ''}`} title={title} aria-pressed={on} onMouseDown={(e) => e.preventDefault()} onClick={run}>
      {icon}
    </button>
  );
  const c = () => editor.chain().focus();
  return (
    <div className="st-nb-tools" role="toolbar" aria-label="Formatting">
      {btn('Bold (Ctrl+B)', <Bold size={14} />, editor.isActive('bold'), () => c().toggleBold().run())}
      {btn('Italic (Ctrl+I)', <Italic size={14} />, editor.isActive('italic'), () => c().toggleItalic().run())}
      {btn('Underline (Ctrl+U)', <UnderlineIcon size={14} />, editor.isActive('underline'), () => c().toggleUnderline().run())}
      <ColorPicker title="Text colour" icon={<Baseline size={15} />} value={editor.getAttributes('textStyle').color || null} allowNone noneLabel="Automatic" onChange={(col) => (col ? c().setColor(col).run() : c().unsetColor().run())} />
      <ColorPicker
        title="Highlight"
        icon={<Highlighter size={15} />}
        value={editor.getAttributes('highlight').color || null}
        allowNone
        onChange={(col) => (col ? c().setHighlight({ color: col }).run() : c().unsetHighlight().run())}
        preset={{ color: defaultHighlight(), label: 'Default' }}
      />
      {btn('Bulleted list', <List size={14} />, editor.isActive('bulletList'), () => c().toggleBulletList().run())}
      {btn('Clear formatting', <RemoveFormatting size={14} />, false, () => c().unsetAllMarks().run())}
    </div>
  );
}
const lastFor = (course: string): string => (useSettings.getState().values[LAST_KEY] || {})[course || 'all'] || '';
const rememberLast = (course: string, name: string) => useSettings.getState().set({ [LAST_KEY]: { ...(useSettings.getState().values[LAST_KEY] || {}), [course || 'all']: name } });
const errText = (e: any) => String(e?.message || e || 'It didn’t work.').replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

/** The Notebook button for the player's header. */
export function NotebookButton({ open, onClick }: { open: boolean; onClick(): void }) {
  return (
    <button className={`btn sm st-nb-btn ${open ? 'on' : ''}`} onClick={onClick} title={open ? 'Close the notebook' : 'Take notes beside the questions'} aria-pressed={open}>
      <NotebookPen size={13} /> Notebook
    </button>
  );
}

export function NotebookPane({ courseId, code = '', side, onClose }: { courseId: string; /** The class's code, to name its notebook. */ code?: string; side: 'left' | 'right'; onClose(): void }) {
  const [list, setList] = useState<Entry[] | null>(null);
  const [readOnly, setReadOnly] = useState(false);
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  // The notebook whose text has been read: the editor shows only then, so nothing typed or "changed" before it arrives
  // can be saved over it.
  const [ready, setReady] = useState('');
  const [status, setStatus] = useState<'saved' | 'saving' | 'unsaved' | 'error'>('saved');
  // Naming a new notebook, or renaming this one (null: neither).
  const [naming, setNaming] = useState<{ mode: 'new' | 'rename'; value: string; error: string } | null>(null);
  // What's typed and not saved yet, so a switch or close saves it first.
  const pending = useRef<{ name: string; text: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const textRef = useRef(text);
  textRef.current = text;
  const nameRef = useRef(name);
  nameRef.current = name;
  // The notebook's text as last read or saved here, so a save can tell when the file changed meanwhile.
  const baseRef = useRef<{ name: string; text: string } | null>(null);

  const flush = async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const p = pending.current;
    if (!p) return;
    pending.current = null;
    setStatus('saving');
    try {
      const base = baseRef.current?.name === p.name ? baseRef.current.text : undefined;
      const r = await api.scholar.notebookWrite(p.name, p.text, base);
      baseRef.current = { name: p.name, text: p.text };
      if (!pending.current) setStatus('saved');
      if (r?.kept) {
        toast(`“${p.name}” changed on another device or in another program while you were writing. That version is kept as “${r.kept}”.`, 'info');
        refresh(nameRef.current);
      }
    } catch (e) {
      // (Kept to try again with the next change.)
      if (!pending.current) pending.current = p;
      setStatus('error');
      toast(`Couldn’t save the notebook: ${errText(e)}`, 'error');
    }
  };

  // (`chosen`: picked by the student, so remembered as this class's notebook; one opened by itself isn't.)
  const load = async (n: string, chosen = false) => {
    await flush();
    setName(n);
    setText('');
    setReady('');
    baseRef.current = null;
    setStatus('saved');
    if (!n) return;
    if (chosen) rememberLast(courseId, n);
    try {
      const t = await api.scholar.notebookRead(n);
      baseRef.current = { name: n, text: t };
      setText(t);
      setReady(n);
    } catch (e) {
      toast(`Couldn’t open the notebook: ${errText(e)}`, 'error');
    }
  };

  const refresh = async (pick?: string) => {
    const r = await Promise.resolve()
      .then(() => api.scholar.notebookList())
      .catch(() => ({ list: [] as Entry[], readOnly: false }));
    setList(r.list);
    setReadOnly(!!r.readOnly);
    return pick !== undefined ? pick : pickNotebook(r.list, courseId, code, lastFor(courseId));
  };

  // The class's notebook when the panel opens or the class changes.
  useEffect(() => {
    refresh().then(load);
  }, [courseId]);
  // Notebooks synced in from another device: the list, and this one's text when nothing typed is waiting to be saved.
  useEffect(
    () =>
      api.scholar.onChanged(() => {
        refresh(nameRef.current).then(() => reread());
      }),
    []
  );
  // Saved when the panel closes (or the player does).
  useEffect(
    () => () => {
      flush();
    },
    []
  );

  const type = (v: string) => {
    if (!name || ready !== name) return;
    setText(v);
    pending.current = { name, text: v };
    setStatus('unsaved');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, 1000);
  };

  // Back from the editor (or another program): the file as it is now, when nothing here is waiting to be saved.
  const reread = async () => {
    const n = nameRef.current;
    if (!n || pending.current) return;
    const before = textRef.current;
    const now = await Promise.resolve()
      .then(() => api.scholar.notebookRead(n))
      .catch(() => null);
    if (now == null || nameRef.current !== n || textRef.current !== before || pending.current) return;
    baseRef.current = { name: n, text: now };
    if (now !== before) setText(now);
  };

  const submitName = async () => {
    if (!naming) return;
    const value = naming.value.trim();
    try {
      if (naming.mode === 'new') {
        const made = await api.scholar.notebookCreate(value);
        setNaming(null);
        await refresh(made.name);
        await load(made.name, true);
      } else {
        await flush();
        const done = await api.scholar.notebookRename(name, value);
        setNaming(null);
        setName(done.name);
        rememberLast(courseId, done.name);
        await refresh(done.name);
      }
    } catch (e) {
      setNaming({ ...naming, error: errText(e) });
    }
  };

  // The class's own notebook, named after its code, in one click.
  const startOwn = async () => {
    const value = notebookNameFor(code);
    try {
      const made = await api.scholar.notebookCreate(value);
      await refresh(made.name);
      await load(made.name, true);
    } catch (e) {
      setNaming({ mode: 'new', value, error: errText(e) });
    }
  };

  const openInEditor = async () => {
    await flush();
    const f = list?.find((x) => x.name === name)?.file;
    if (f) openPaths([f]);
  };

  const nameKeys = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') submitName();
    if (e.key === 'Escape') {
      // (Esc here only stops naming: it doesn't close the quiz.)
      e.stopPropagation();
      setNaming(null);
    }
  };

  return (
    <aside className={`st-notebook ${side}`} aria-label="Notebook">
      <div className="st-nb-head">
        {naming ? (
          <>
            <input
              className="input sm st-nb-name"
              autoFocus
              maxLength={80}
              value={naming.value}
              placeholder={naming.mode === 'new' ? 'Name the new notebook' : 'New name'}
              onChange={(e) => setNaming({ ...naming, value: e.target.value, error: '' })}
              onKeyDown={nameKeys}
            />
            <button className="icon-btn sm" onClick={submitName} title={naming.mode === 'new' ? 'Make it' : 'Rename'}>
              <Check size={14} />
            </button>
            <button className="icon-btn sm" onClick={() => setNaming(null)} title="Cancel">
              <X size={14} />
            </button>
          </>
        ) : (
          <>
            <select className="input sm st-nb-pick" value={name} onChange={(e) => load(e.target.value, true)} disabled={!list?.length} aria-label="Notebook">
              {!list?.length ? <option value="">No notebooks yet</option> : !name && <option value="">Pick a notebook</option>}
              {list?.map((x) => (
                <option key={x.name} value={x.name}>
                  {x.name}
                </option>
              ))}
            </select>
            {!readOnly && (
              <button className="icon-btn sm" onClick={() => setNaming({ mode: 'new', value: '', error: '' })} title="New notebook">
                <Plus size={14} />
              </button>
            )}
            {name && !readOnly && (
              <button className="icon-btn sm" onClick={() => setNaming({ mode: 'rename', value: name, error: '' })} title="Rename this notebook">
                <Pencil size={13} />
              </button>
            )}
            <button className="icon-btn sm" onClick={onClose} title="Close the notebook">
              <X size={14} />
            </button>
          </>
        )}
      </div>
      {naming?.error && <div className="st-nb-error">{naming.error}</div>}
      {naming && !naming.error && <div className="st-nb-hint">Letters, numbers, spaces and - _ . ( ) only.</div>}
      {name && ready !== name ? (
        <div className="st-nb-text" />
      ) : name && readOnly ? (
        <NotebookEditor key={name} text={text} readOnly placeholder="This notebook is empty." onChange={() => {}} />
      ) : readOnly ? (
        list && (
          <div className="st-nb-empty">
            <p>Notebooks you write while studying in Kea on your PC show here. On the phone you can read them.</p>
          </div>
        )
      ) : name ? (
        <NotebookEditor key={name} text={text} readOnly={false} placeholder="Notes and questions for later…" onChange={type} onBlur={flush} onFocus={reread} />
      ) : (
        list && (
          <div className="st-nb-empty">
            {courseId && notebookNameFor(code) ? (
              <>
                <p>
                  No notebook for {code} yet. Start one for notes and questions while you study{list.length ? ', or pick another notebook above' : ''}.
                </p>
                <button className="btn sm" onClick={startOwn}>
                  <Plus size={13} /> Start a {code} notebook
                </button>
              </>
            ) : (
              <>
                <p>Write notes and questions here while you study. Each notebook is a .md file you name.</p>
                <button className="btn sm" onClick={() => setNaming({ mode: 'new', value: '', error: '' })}>
                  <Plus size={13} /> New notebook
                </button>
              </>
            )}
          </div>
        )
      )}
      {name && readOnly && (
        <div className="st-nb-foot">
          <span className="st-nb-status">Read only on the phone. Edit it in Kea on your PC.</span>
        </div>
      )}
      {name && !readOnly && (
        <div className="st-nb-foot">
          <span className={`st-nb-status ${status}`}>{status === 'saving' ? 'Saving…' : status === 'unsaved' ? 'Not saved yet' : status === 'error' ? 'Not saved' : 'Saved'}</span>
          {/* (The notes written after lessons, any time: cover and recall.) */}
          {code && name.toLowerCase() === notebookNameFor(code).toLowerCase() && <ReviewNotesButton code={code} className="link-btn" />}
          <button className="link-btn" onClick={openInEditor}>
            <ExternalLink size={12} /> Open in editor
          </button>
        </div>
      )}
    </aside>
  );
}
