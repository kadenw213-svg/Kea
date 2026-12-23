// "What Kea remembers" in a context folder's window (Kea 0.104; by category, with each file's notes, pin, edit and move
// since 0.161): the notes kept in the folder's .kea-memory.md (src/lib/projectMemory.ts, notesCore.ts), a box to add
// one yourself, and the folder's own switch for notes from chats (contextNotes.ts).
import { useEffect, useState } from 'react';
import { Brain, ChevronDown, ChevronUp, FileText, Plus } from 'lucide-react';
import { toast } from '../../store';
import { setting, useSetting } from '../../core/settings';
import { readNotes, memoryPath, saveNotes } from '../../lib/projectMemory';
import { CATS, isActive, type Cat, type Fact, type NotesFile } from '../../lib/notesCore';
import { addNote, setFolderCapture, useNotes, type StoreRef } from '../../lib/contextNotes';
import { NotesList } from '../assistant/NotesList';
import type { Project } from '../../lib/projects';

export function FolderNotes({ p, startOpen = false }: { p: Project; startOpen?: boolean }) {
  const on = useSetting<boolean>('projects.memory') !== false;
  const version = useNotes((s) => s.version);
  const [nf, setNf] = useState<NotesFile | null>(null);
  const [open, setOpen] = useState(startOpen);
  const [text, setText] = useState('');
  const [cat, setCat] = useState<Cat>('Preferences');
  const load = () => readNotes(p.dir).then(setNf).catch(() => setNf({ facts: [] }));
  useEffect(() => {
    load();
    // (The AI may note something while the window is open.)
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [p.dir, version]);
  const readOnly = p.shared?.access === 'view';
  const folder: StoreRef = { scope: 'project', dir: p.dir, name: p.name };
  const storeFor = (f: Fact): StoreRef => (f.doc ? { scope: 'doc', dir: p.dir, name: p.name, rel: f.doc } : folder);
  const add = () => {
    const t = text.replace(/\s+/g, ' ').trim();
    if (!t) return;
    setText('');
    addNote(folder, t, cat).then(load, (err) => toast(String(err?.message || err), 'error'));
  };
  const n = nf?.facts.filter((f) => isActive(f)).length || 0;
  const auto = setting('notes.autoCapture') !== false;
  return (
    <div className="cf-notes">
      <button className="cf-notes-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <Brain size={14} />
        <b>What Kea remembers</b>
        <span className="muted">{!on ? 'off in Settings' : nf === null ? '' : n ? `${n} note${n === 1 ? '' : 's'}` : 'nothing yet'}</span>
        <span className="cf-grow" />
        {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </button>
      {open && nf && (
        <div className="cf-notes-body">
          <NotesList
            facts={nf.facts}
            storeFor={storeFor}
            // (A file's note can become the whole folder's, and either can become one about the person.)
            targets={(f) => [...(f.doc ? [{ label: 'the whole folder', store: folder }] : []), { label: 'notes about you', store: { scope: 'me' } }]}
            fileLabel={(f) => (f.doc ? f.doc.split('/').pop() || f.doc : '')}
            readOnly={readOnly}
            onChanged={load}
            empty="As you work in this folder, Kea notes what it should know next time: the people and when they’re away, decisions, design details, how you like things done. It gives its AI only the notes a question needs."
          />
          {!readOnly && (
            <div className="cf-notes-add">
              <select className="select sm" value={cat} onChange={(e) => setCat(e.target.value as Cat)} aria-label="Category">
                {CATS.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
              <input className="input sm" value={text} placeholder="Tell Kea something to remember" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
              <button className="btn sm" disabled={!text.trim()} onClick={add}>
                <Plus size={13} /> Add
              </button>
              <button
                className="icon-btn sm"
                title="Open the notes file"
                onClick={async () => {
                  const { openPaths } = await import('../../lib/open');
                  if (!nf.facts.length) await saveNotes(p, nf);
                  openPaths([memoryPath(p.dir)]);
                }}
              >
                <FileText size={14} />
              </button>
            </div>
          )}
          <div className="muted cf-notes-foot">
            <span>Kept in this folder{p.shared ? ', just for you: people you share it with have their own' : ''}.</span>
            {!readOnly && auto && (
              <label className="cf-notes-auto" title="Notes from chats about this folder and its files. Settings → AI → Advanced turns them off everywhere.">
                <input type="checkbox" checked={nf.capture !== false} onChange={(e) => setFolderCapture(p.dir, p.name, e.target.checked).then(load, (err) => toast(String(err?.message || err), 'error'))} /> Note things from chats here
              </label>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
