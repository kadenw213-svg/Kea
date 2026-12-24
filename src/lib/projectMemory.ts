// What Kea remembers about a context folder (Kea 0.104; notes that fill in by themselves since 0.161). Each folder keeps
// its notes in `.kea-memory.md`, beside `.kea-project.json`: the folder's own notes (the people and their availability,
// decisions, design specifics, preferences, standing facts) and the notes about each of its files (`doc`). The format,
// merging and picking are in notesCore.ts; the sidebar fills them in from its answers and gives the AI only the notes a
// question needs (contextNotes.ts). The person sees, edits, pins and moves every note in the folder's window
// (FolderNotes.tsx) and the sidebar's Notes (DocNotesDialog.tsx).
//
// It's plain Markdown, one note per line, so it can be read or fixed by hand and a change syncs as a one-line diff. It
// never leaves this person's copy: shared folders skip `.kea-` files (electron/core/account/teamFoldersCore.cjs), so each person
// sharing a folder has their own notes.
import { api } from './api';
import type { Project } from './projects';
import { mergeFact, normText, parseNotes, privateReason, trim, writeNotes, NOTES_MAX, type Fact, type NotesFile } from './notesCore';

export const MEMORY_FILE = '.kea-memory.md';

const sepOf = (p: string) => (p.includes('\\') ? '\\' : '/');
export const memoryPath = (dir: string) => `${dir.replace(/[\\/]+$/, '')}${sepOf(dir)}${MEMORY_FILE}`;
/** Folder notes at all (Settings → Projects). */

/** (Kea 0.104-0.160 names, kept for older callers.) */
export const parseMemory = (md: string): Fact[] => parseNotes(md).facts;
export const writeMemoryText = (name: string, facts: Fact[]) => writeNotes(name, { facts });

export async function readMemory(dir: string): Promise<string> {
  try {
    return new TextDecoder().decode((await api.readFile(memoryPath(dir))).data);
  } catch {
    return '';
  }
}
export async function readNotes(dir: string): Promise<NotesFile> {
  return parseNotes(await readMemory(dir));
}
/** Write the folder's notes, only when the file would change (an unchanged file is never touched, so never synced). */
export async function saveNotes(p: Pick<Project, 'dir' | 'name'>, nf: NotesFile) {
  const text = writeNotes(p.name, trim(nf, p.name));
  if (text.length > NOTES_MAX) throw new Error('The notes are full. Delete or merge some first.');
  if ((await readMemory(p.dir)) === text) return;
  await api.writeFile(memoryPath(p.dir), new TextEncoder().encode(text));
}
