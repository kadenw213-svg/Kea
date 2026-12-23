// Which assignment a file is for, chosen in the Claude tab: one of the student's assignments from Kea Scholar, or a
// rubric or guidelines they pasted. Kept per file (by its path) so a document remembers its assignment; Claude is
// given the whole assignment once per conversation (assistant.ts), and again when it changes.
import { create } from 'zustand';
import { api } from '../../../src/core/packs/api/app';
import { useTabs } from '../../../src/core/packs/api/store';
import { fileKey, onFileKeyChange } from '../../../src/core/packs/api/files';

/** `title`: the assignment's own title (without the course), for naming a new file after it. */
export type AssignmentRef = { id: string; label: string; title?: string } | { pasted: string; label: string };

const KEY = 'kea.assistant.assignments';
const load = (): Record<string, AssignmentRef> => {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}') || {};
  } catch {
    return {};
  }
};

export const useAssignments = create<{ byFile: Record<string, AssignmentRef> }>(() => ({ byFile: load() }));
// (The screenshot harness, KEA_EVAL, links a test assignment through this: like window.__kea in store.ts.)
(window as any).__keaAssignments = { set: (tabId: string, ref: AssignmentRef | null) => setAssignment(tabId, ref), key: (tabId: string) => fileKey(tabId), sig: (r: AssignmentRef) => assignmentSig(r) };

export const assignmentOf = (tabId: string): AssignmentRef | null => useAssignments.getState().byFile[fileKey(tabId)] || null;

function store(byFile: Record<string, AssignmentRef>) {
  useAssignments.setState({ byFile });
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(Object.entries(byFile).filter(([f]) => !f.startsWith('tab:')))));
  } catch {}
}

export function setAssignment(tabId: string, ref: AssignmentRef | null) {
  const byFile = { ...useAssignments.getState().byFile };
  const k = fileKey(tabId);
  if (ref) byFile[k] = ref;
  else delete byFile[k];
  store(byFile);
}

// A file linked to an assignment keeps the link when it's saved somewhere new (a new file's key goes from the tab
// to its path; Save as keeps the link on the old file too).
onFileKeyChange((from, to) => {
  const byFile = useAssignments.getState().byFile;
  if (!byFile[from] || byFile[to]) return;
  const next = { ...byFile, [to]: byFile[from] };
  if (from.startsWith('tab:')) delete next[from];
  store(next);
});

/** What identifies the assignment as given to Claude (a change means Claude is given the new one). */
export const assignmentSig = (r: AssignmentRef) => ('id' in r ? `id:${r.id}` : `paste:${r.pasted.length}:${r.pasted.slice(0, 80)}`);

/** The assignment as Claude reads it: everything Kea has on it, or the pasted rubric. */
export async function assignmentText(r: AssignmentRef): Promise<string> {
  if ('pasted' in r) return `The rubric and guidelines the student pasted:\n${r.pasted.slice(0, 60000)}`;
  const b = await api.scholar.assignmentBrief(r.id).catch(() => null);
  return b ? b.text : `${r.label} (Kea can't find this assignment on the calendar any more: ask the student to paste its rubric).`;
}
