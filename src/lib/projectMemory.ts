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
import { setting } from '../core/settings';
import type { AssistantTool } from '../store';
import type { Project } from './projects';
import { mergeFact, normText, parseNotes, privateReason, trim, writeNotes, NOTES_MAX, type Fact, type NotesFile } from './notesCore';

export const MEMORY_FILE = '.kea-memory.md';

const sepOf = (p: string) => (p.includes('\\') ? '\\' : '/');
export const memoryPath = (dir: string) => `${dir.replace(/[\\/]+$/, '')}${sepOf(dir)}${MEMORY_FILE}`;
/** Folder notes at all (Settings → Projects). */
export const memoryOn = () => setting('projects.memory') !== false;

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

const CAT_WORD: Record<string, string> = { preferences: 'Preferences', people: 'People and availability', facts: 'Facts', how: 'Facts', decisions: 'Decisions', design: 'Design' };

/**
 * Claude's tools for the folder's notes: remember (when the person asks for something to be kept right away) and
 * forget. Everything else is noted with the notes block at the end of an answer (contextNotes.ts), which costs no
 * extra request.
 */
export function memoryTools(p: Project, onSaved?: (f: Fact) => void): AssistantTool[] {
  if (!memoryOn()) return [];
  if (p.shared?.access === 'view') return [];
  return [
    {
      name: 'remember',
      description: `Save a note to this folder's notes ("${p.name}") right away, when the person asks you to remember something for the folder. (Things worth keeping that they didn't ask about go in the <kea-notes> block at the end of your answer instead, which costs nothing extra.) One short self-contained sentence. To change a note, give \`replaces\` (part of the old note). Never save passwords, codes, keys or card, bank or ID numbers.`,
      input_schema: {
        type: 'object',
        properties: {
          note: { type: 'string', description: 'e.g. "Sign reminder emails as Kaden, front desk lead; keep them under 80 words."' },
          topic: { type: 'string', enum: ['people', 'decisions', 'design', 'preferences', 'facts'] },
          replaces: { type: 'string', description: 'Part of an existing note this one updates (it is kept as history)' },
          until: { type: 'string', description: 'The last day it holds (YYYY-MM-DD), for something that ends' }
        },
        required: ['note', 'topic']
      },
      async run({ note, topic, replaces, until }) {
        const text = String(note || '').replace(/\s+/g, ' ').trim();
        if (!text) throw new Error('Give the note to save.');
        const why = privateReason(text, true);
        if (why) throw new Error(`That looks like something private (${why}). Notes never keep those.`);
        const nf = await readNotes(p.dir);
        const r = mergeFact(nf.facts, { text, cat: CAT_WORD[String(topic)] || String(topic), replaces, until: /^\d{4}-\d{2}-\d{2}$/.test(String(until || '')) ? String(until) : undefined, src: 'asked in a chat' });
        if (r.how === 'same') return 'Already in the notes.';
        const next = { ...nf, facts: r.facts };
        if (writeNotes(p.name, trim(next, p.name)).length > NOTES_MAX) throw new Error('The notes are full. Merge or forget old notes first (forget, or remember with replaces).');
        await saveNotes(p, next);
        onSaved?.(r.fact);
        return r.replaced ? `Updated the note “${r.replaced.text}” to “${r.fact.text}”.` : `Saved to ${p.name}’s notes: “${r.fact.text}”.`;
      }
    },
    {
      name: 'forget',
      description: `Remove a note from this folder's notes when it's wrong, out of date, or the person asks you to forget it. \`note\`: part of the note's text.`,
      input_schema: { type: 'object', properties: { note: { type: 'string' } }, required: ['note'] },
      async run({ note }) {
        const r = normText(String(note || ''));
        if (!r) throw new Error('Say which note.');
        const nf = await readNotes(p.dir);
        const hits = nf.facts.filter((n) => !n.old && normText(n.text).includes(r));
        if (!hits.length) return 'No note matches that.';
        if (hits.length > 1) throw new Error(`That matches ${hits.length} notes: ${hits.map((n) => `“${n.text}”`).join(', ')}. Be more specific.`);
        await saveNotes(p, { ...nf, facts: nf.facts.filter((n) => n !== hits[0]) });
        return `Forgot “${hits[0].text}”.`;
      }
    }
  ];
}
