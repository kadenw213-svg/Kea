// Notes that fill in by themselves (Kea 0.161): the sidebar's answer ends with a small notes block (no extra request),
// Kea takes it out of the answer, filters it, and keeps each note where it belongs; before each question it gives the
// AI only the few notes that question needs. The format, merging and ranking are in notesCore.ts.
//
// Where a note goes (the AI says which; the person can move it):
//   - this file: a file in a context folder keeps its notes in the folder's .kea-memory.md (with `doc`), so they travel
//     with the folder; a file outside any folder keeps them in this PC's profile (`kea.docFacts`);
//   - the folder: its .kea-memory.md (projectMemory.ts);
//   - about the person: their own notes in this PC's profile (`kea.personalNotes`), never in a folder, never shared.
// Nothing here makes a request of its own, and a store is written only when a note actually changes.
import { create } from 'zustand';
import { setting } from '../core/settings';
import { editorRegistry, useTabs } from '../store';
import { fileKey, onFileKeyChange } from './assignmentContext';
import { projectOfTab, useProjects } from './projects';
import { memoryOn, readNotes, saveNotes } from './projectMemory';
import * as N from './notesCore';
import { chatOf, patchChat } from '../components/assistant/assistantStore';

/** Which store a note is in. A file in a folder: `dir` + `rel`; a file elsewhere: `key`. */
export interface StoreRef {
  scope: N.Scope;
  dir?: string;
  name?: string;
  rel?: string;
  key?: string;
}
/** A note as a chat line shows it (kept with the conversation, so plain data). */
export interface NoteRef {
  id: string;
  text: string;
  cat: N.Cat;
  where: string;
  store: StoreRef;
  /** Undone from the chat. */
  undone?: boolean;
  /** The older note it replaced. */
  replaced?: string;
}

// ---------- The stores ----------

const ME_KEY = 'kea.personalNotes';
const DOCS_KEY = 'kea.docFacts';
const readLocal = <T,>(k: string, d: T): T => {
  try {
    return JSON.parse(localStorage.getItem(k) || 'null') ?? d;
  } catch {
    return d;
  }
};
/** This PC's notes (the person's own, and files outside folders), and a counter bumped on every write anywhere. */
export const useNotes = create<{ me: string; docs: Record<string, string>; version: number }>(() => ({ me: readLocal(ME_KEY, ''), docs: readLocal(DOCS_KEY, {}), version: 0 }));
const bump = () => useNotes.setState((s) => ({ version: s.version + 1 }));
function writeLocal() {
  const s = useNotes.getState();
  try {
    localStorage.setItem(ME_KEY, JSON.stringify(s.me));
    // (Unsaved files have no lasting key: their notes last as long as the tab, like their working notes.)
    localStorage.setItem(DOCS_KEY, JSON.stringify(Object.fromEntries(Object.entries(s.docs).filter(([k, v]) => v && !k.startsWith('tab:')))));
  } catch {}
}

const inFolder = (s: StoreRef) => !!s.dir;
export const sameStore = (a: StoreRef, b: StoreRef) => a.scope === b.scope && (a.dir || '') === (b.dir || '') && (a.rel || '') === (b.rel || '') && (a.key || '') === (b.key || '');

/** A store's whole file (a folder's holds the folder's notes and its files' notes). */
export async function loadStore(s: StoreRef): Promise<N.NotesFile> {
  if (inFolder(s)) return readNotes(s.dir!);
  if (s.scope === 'me') return N.parseNotes(useNotes.getState().me);
  return N.parseNotes(useNotes.getState().docs[s.key || ''] || '');
}
async function saveStore(s: StoreRef, nf: N.NotesFile) {
  if (inFolder(s)) await saveNotes({ dir: s.dir!, name: s.name || '' }, nf);
  else {
    const label = s.scope === 'me' ? 'you' : '';
    const text = nf.facts.length || nf.capture === false ? N.writeNotes(label, N.trim(nf, label)) : '';
    if (text.length > N.NOTES_MAX) throw new Error('These notes are full. Delete some first.');
    if (s.scope === 'me') useNotes.setState({ me: text });
    else useNotes.setState((st) => ({ docs: { ...st.docs, [s.key || '']: text } }));
    writeLocal();
  }
  bump();
}
/** The notes a store shows: a folder's file only its own notes about `rel`, the folder all of them. */
export const notesOf = (s: StoreRef, nf: N.NotesFile) => (s.scope === 'doc' && s.dir ? nf.facts.filter((f) => f.doc === s.rel) : nf.facts);
export async function listStore(s: StoreRef): Promise<N.Fact[]> {
  return notesOf(s, await loadStore(s));
}

/** Change a store: `fn` gets its notes and returns the new ones. */
async function change(s: StoreRef, fn: (facts: N.Fact[]) => N.Fact[]) {
  const nf = await loadStore(s);
  const next = fn(nf.facts);
  if (next !== nf.facts) await saveStore(s, { ...nf, facts: next });
}
export const deleteNote = (s: StoreRef, id: string) => change(s, (fs) => fs.filter((f) => f.id !== id));
export const undoNote = (s: StoreRef, id: string) => change(s, (fs) => N.undoFact(fs, id));
export const updateNote = (s: StoreRef, id: string, patch: Partial<Pick<N.Fact, 'text' | 'cat' | 'pin' | 'until'>>) =>
  change(s, (fs) => fs.map((f) => (f.id === id ? { ...f, ...patch, ...(patch.text !== undefined ? { text: N.cleanText(patch.text) } : {}), ...(patch.pin === false ? { pin: undefined } : {}) } : f)));
/** A note the person adds themselves. */
export async function addNote(s: StoreRef, text: string, cat: N.Cat): Promise<N.Fact | null> {
  const t = N.cleanText(text);
  if (!t) return null;
  const why = N.privateReason(t, true);
  if (why) throw new Error(`Notes never keep ${why}.`);
  let fact: N.Fact | null = null;
  await change(s, (fs) => {
    const r = N.mergeFact(fs, { text: t, cat, doc: s.scope === 'doc' && s.dir ? s.rel : undefined, by: 'you' });
    fact = r.fact;
    return r.facts;
  });
  return fact;
}
/** Move a note to another store (it keeps its words, category, dates and pin). Returns its new id. */
export async function moveNote(from: StoreRef, id: string, to: StoreRef): Promise<string | null> {
  if (sameStore(from, to)) return id;
  const fact = (await loadStore(from)).facts.find((f) => f.id === id);
  if (!fact) return null;
  let moved = id;
  await change(to, (fs) => {
    const r = N.mergeFact(fs, { text: fact.text, cat: fact.cat, until: fact.until, pin: fact.pin, src: fact.src, by: fact.by, doc: to.scope === 'doc' && to.dir ? to.rel : undefined });
    moved = r.fact.id;
    return r.facts;
  });
  await deleteNote(from, id);
  return moved;
}
/** A folder's own switch for automatic notes (kept in its notes file, so it travels with the folder). */
export async function setFolderCapture(dir: string, name: string, on: boolean) {
  const nf = await readNotes(dir);
  await saveNotes({ dir, name }, { ...nf, capture: on ? undefined : false });
  bump();
}

// ---------- Which stores a tab has ----------

const sepRe = /[\\/]+/g;
const relIn = (dir: string, path: string) => {
  const d = dir.replace(/[\\/]+$/, '');
  return path.toLowerCase().startsWith(`${d.toLowerCase()}`) && /[\\/]/.test(path[d.length] || '') ? path.slice(d.length + 1).replace(sepRe, '/') : null;
};
const fileName = (rel: string) => rel.split('/').pop() || rel;

/** The stores a tab's sidebar can use: this file's, its folder's (when folder notes are on) and the person's. */
export function storesOf(tabId: string): { doc: StoreRef | null; project: StoreRef | null; me: StoreRef } {
  const me: StoreRef = { scope: 'me' };
  const hooks = editorRegistry.get(tabId)?.ai;
  const p = projectOfTab(tabId);
  const folder = p && memoryOn() && p.shared?.access !== 'view' ? p : null;
  const project: StoreRef | null = folder ? { scope: 'project', dir: folder.dir, name: folder.name } : null;
  if (hooks?.workspace) return { doc: null, project, me };
  const t = useTabs.getState().tabs.find((x) => x.id === tabId);
  const rel = folder && t?.path ? relIn(folder.dir, t.path) : null;
  const doc: StoreRef = rel ? { scope: 'doc', dir: folder!.dir, name: folder!.name, rel } : { scope: 'doc', key: fileKey(tabId) };
  return { doc, project, me };
}
export const whereOf = (s: StoreRef, here?: StoreRef | null) =>
  s.scope === 'me' ? 'about you' : s.scope === 'project' ? `folder “${s.name || 'this folder'}”` : here && sameStore(s, here) ? 'this file' : s.rel ? fileName(s.rel) : 'this file';

// ---------- Before a question: the notes it needs ----------

const sentKey = (f: N.Fact) => `${f.id}.${N.normText(f.text).length}`;
const isPipeline = (tabId: string) => tabId.startsWith('pipeline:');
export const captureOn = () => setting('notes.autoCapture') !== false;

/**
 * The notes for this question: the block to put before it (only notes this conversation hasn't been given yet) and
 * every note picked (for the "Used N notes" line).
 */
export async function notesForTurn(tabId: string, question: string): Promise<{ block: string; used: NoteRef[] }> {
  if (isPipeline(tabId)) return { block: '', used: [] };
  const st = storesOf(tabId);
  const cands: (N.Candidate & { store: StoreRef })[] = [];
  if (st.project) {
    const nf = await readNotes(st.project.dir!).catch(() => ({ facts: [] }) as N.NotesFile);
    for (const f of nf.facts) {
      if (f.doc) {
        const store: StoreRef = { scope: 'doc', dir: st.project.dir, name: st.project.name, rel: f.doc };
        const here = !!st.doc && sameStore(store, st.doc);
        cands.push({ fact: f, scope: 'doc', here, where: here ? 'this file' : `${fileName(f.doc)} in the folder`, store });
      } else cands.push({ fact: f, scope: 'project', where: whereOf(st.project), store: st.project });
    }
  }
  if (st.doc && !st.doc.dir) for (const f of await listStore(st.doc)) cands.push({ fact: f, scope: 'doc', here: true, where: 'this file', store: st.doc });
  for (const f of await listStore(st.me)) cands.push({ fact: f, scope: 'me', where: 'about you', store: st.me });
  const day = N.today();
  const cap = Number(setting('notes.contextTokens')) || 600;
  const picked = N.pickNotes(cands, question, { cap, day });
  const sent = new Set((chatOf(tabId).factsSent || '').split(',').filter(Boolean));
  const fresh = picked.filter((p) => !sent.has(sentKey(p.fact)));
  if (fresh.length) patchChat(tabId, { factsSent: [...sent, ...fresh.map((p) => sentKey(p.fact))].slice(-200).join(',') });
  let block = N.notesBlock(fresh, day);
  // (The AI needs today's date, for "next week" and for anything dated; given once a day per conversation, in the
  // person's message, whatever the notes setting.)
  if (!block && chatOf(tabId).dateSent !== day) block = `[Today is ${new Date(`${day}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long' })} ${day}.]`;
  if (block) patchChat(tabId, { dateSent: day });
  const byId = new Map(cands.map((c) => [c.fact.id + c.scope, c.store]));
  return { block, used: picked.map((p) => ({ id: p.fact.id, text: p.fact.text, cat: p.fact.cat, where: p.where, store: byId.get(p.fact.id + p.scope)! })) };
}

/** Mark a note as already given to this conversation (the remember tool just saved it there). */
export const markSent = (tabId: string, f: N.Fact) => patchChat(tabId, (c) => ({ factsSent: [...(c.factsSent || '').split(',').filter(Boolean), sentKey(f)].slice(-200).join(',') }));

// ---------- After an answer: what it noted ----------

// (The same limit memory.md gives the AI: "At most 3 notes per answer".)
const MAX_PER_TURN = 3;

/**
 * Take the notes block out of this turn's answers (always, so it's never shown or kept) and, with automatic notes on,
 * keep its notes. `said`: what the person wrote (an "asked" note must really have been asked for).
 */
export async function captureTurn(tabId: string, turnFrom: number, said: string): Promise<{ saved: NoteRef[]; skipped: string[] }> {
  const items = chatOf(tabId).items.slice(turnFrom);
  const incoming: N.Incoming[] = [];
  for (const it of items) {
    if (it.kind !== 'assistant' || !/<kea-notes>/i.test(it.text)) continue;
    const { clean, items: got } = N.splitTail(it.text);
    incoming.push(...got);
    patchChat(tabId, (c) => ({ items: clean ? c.items.map((i) => (i.id === it.id ? { ...i, text: clean } : i)) : c.items.filter((i) => i.id !== it.id) }));
  }
  const out = { saved: [] as NoteRef[], skipped: [] as string[] };
  if (!incoming.length || isPipeline(tabId) || !captureOn()) return out;
  const st = storesOf(tabId);
  // (A folder whose own switch is off keeps nothing from its chats.)
  if (st.project && (await readNotes(st.project.dir!).catch(() => ({ facts: [] }) as N.NotesFile)).capture === false) return out;
  const hooks = editorRegistry.get(tabId)?.ai;
  const docText = hooks && !hooks.workspace ? N.normText(await hooks.getDocument().then((d) => d.full.slice(0, 2_000_000)).catch(() => '')) : '';
  const explicit = N.askedToRemember(said);
  const tab = useTabs.getState().tabs.find((t) => t.id === tabId);
  const src = tab?.name ? `chat about ${tab.name}` : 'a chat';
  const day = N.today();
  for (const inc of incoming.slice(0, MAX_PER_TURN)) {
    const text = N.cleanText(inc.text);
    const why = N.privateReason(text, !!inc.asked && explicit);
    if (why) {
      out.skipped.push(why);
      continue;
    }
    // (Already in the file itself: nothing to add.)
    if (docText && N.normText(text).length > 12 && docText.includes(N.normText(text))) continue;
    const want = N.scopeOf(inc.scope);
    const store = (want === 'me' ? st.me : want === 'project' ? st.project || st.doc : st.doc || st.project) || st.me;
    let ref: NoteRef | null = null;
    try {
      await change(store, (fs) => {
        const r = N.mergeFact(fs, { ...inc, text, doc: store.scope === 'doc' && store.dir ? store.rel : undefined, src }, { day });
        if (r.how !== 'same') ref = { id: r.fact.id, text: r.fact.text, cat: r.fact.cat, where: whereOf(store, st.doc), store, ...(r.replaced ? { replaced: r.replaced.text } : {}) };
        return r.how === 'same' ? fs : r.facts;
      });
    } catch (err: any) {
      out.skipped.push(String(err?.message || err));
    }
    if (ref) {
      out.saved.push(ref);
      markSent(tabId, { id: (ref as NoteRef).id, text: (ref as NoteRef).text } as N.Fact);
    }
  }
  return out;
}

// ---------- A file's notes follow it ----------

// A new file saved for the first time (or saved as another): its notes go with it, into its folder's file when it's in
// a context folder.
onFileKeyChange((from, to) => {
  const local = useNotes.getState().docs[from];
  if (!local) return;
  const dir = to.replace(/[\\/][^\\/]*$/, '');
  const p = useProjects.getState().byDir[dir];
  const done = () => {
    if (from.startsWith('tab:')) {
      useNotes.setState((s) => {
        const docs = { ...s.docs };
        delete docs[from];
        return { docs };
      });
      writeLocal();
    }
    bump();
  };
  if (p && memoryOn()) {
    const facts = N.parseNotes(local).facts.filter((f) => !f.old);
    void change({ scope: 'doc', dir: p.dir, name: p.name, rel: relIn(p.dir, to) || fileName(to) }, (fs) => facts.reduce((acc, f) => N.mergeFact(acc, { ...f, doc: relIn(p.dir, to) || fileName(to) }).facts, fs))
      .then(done)
      .catch(() => {});
  } else if (!useNotes.getState().docs[to]) {
    useNotes.setState((s) => ({ docs: { ...s.docs, [to]: local } }));
    writeLocal();
    done();
  }
});

// For Kea's screenshot harness (KEA_EVAL), like window.__keaAssistant.
(window as any).__keaNotes = { useNotes, storesOf, addNote, listStore };
