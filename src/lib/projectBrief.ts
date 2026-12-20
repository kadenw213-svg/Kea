// The brief a project's Claude Code session starts with (2026-12-11): when a session in Sessions → Projects starts or
// continues, Kea adds a short brief to its system prompt (--append-system-prompt), so it knows the project without
// reading everything again: the folder's description, the notes that matter (picked as the sidebar picks them, under
// the same 600-token cap), its pipelines with their last run, its skills, the post queue's counts and a line of stats,
// and how to keep what it learns (notes_write, not a growing file). The whole brief stays under BRIEF_CAP tokens.
// Pure: gathered by projectLive.ts, checked by the tests (its size is reported there).
import * as N from './notesCore';

export const BRIEF_CAP = 1200; // tokens, the whole brief
export const NOTES_CAP = 600; // tokens of notes in it (the 0.161 retrieval cap)
const MAX_PIPELINES = 12;
const MAX_SKILLS = 10;

export interface BriefInput {
  name: string;
  folder: string;
  description?: string;
  notes: N.Fact[];
  pipelines: { name: string; trigger?: string; last?: string }[];
  skills?: { slug: string; description?: string }[];
  queue?: Partial<Record<'waiting' | 'approved' | 'posting' | 'posted' | 'failed' | 'rejected', number>> | null;
  stats?: string | null;
  trusted?: boolean;
  /** The space's session log (Kea 0.184): its folder and its newest notes, newest first. */
  log?: { dir: string; notes: { id: string; title: string; day: string }[] } | null;
  /** Words for picking notes (the description, the session's name). */
  query?: string;
  day?: string;
}

const clip = (s: string, n: number) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

export function buildBrief(b: BriefInput): string {
  const day = b.day || N.today();
  const cands: N.Candidate[] = b.notes.map((fact) => ({ fact, scope: 'project', where: 'folder', here: true }));
  const live = cands.filter((c) => N.isActive(c.fact, day));
  const head = [`# Kea project: ${clip(b.name, 80)}`, `Folder: ${b.folder}`, b.description ? `About: ${clip(b.description, 500)}` : ''];
  const rest = [
    `## Pipelines (${b.pipelines.length})`,
    ...(b.pipelines.length ? b.pipelines.slice(0, MAX_PIPELINES).map((p) => `- ${clip(p.name, 60)}${p.trigger ? ` [${p.trigger}]` : ''}: last run ${clip(p.last || 'never', 90)}`) : ['- none yet']),
    b.pipelines.length > MAX_PIPELINES ? `- … ${b.pipelines.length - MAX_PIPELINES} more (pipelines_list)` : '',
    b.skills?.length ? `\n## Skills\n${b.skills.slice(0, MAX_SKILLS).map((s) => `- ${s.slug}${s.description ? `: ${clip(s.description, 90)}` : ''}`).join('\n')}${b.skills.length > MAX_SKILLS ? `\n- … ${b.skills.length - MAX_SKILLS} more (skills_list)` : ''}` : '',
    b.queue ? `\n## Post queue\n${b.queue.waiting || 0} waiting for approval, ${b.queue.approved || 0} approved (to post at their time), ${b.queue.posting || 0} posting, ${b.queue.posted || 0} posted, ${b.queue.failed || 0} failed, ${b.queue.rejected || 0} rejected.` : '',
    b.stats ? `\n## Stats\n${clip(b.stats, 300)}` : '',
    b.log?.notes.length ? `\n## Earlier sessions in this space (newest first)\n${b.log.notes.slice(0, 5).map((n) => `- ${n.day} ${clip(n.title, 80)} (${n.id}.md)`).join('\n')}\nEach has a short note in ${b.log.dir}: what was asked, where it ended, the files changed. When this work continues earlier work, read that note first with Read.` : '',
    '',
    '## Working here',
    '- Kea’s project tools (kea_project) work only inside this folder: pipelines (list, read, create, edit, run, status, schedules), skills, notes, the post queue and stats.',
    '- A step that needs judgment runs a skill written for it (skill_write: sources, criteria, steps, output, failures); revise it with skill_write when asked, and the old version is kept.',
    '- Posts only go into the queue; the person approves each one. Never try to post another way.',
    '- Keep what you learn: notes_write (one sentence each, with a category; `replaces` for an update) when a piece of work ends and before the conversation gets long. Don’t keep notes in a file.',
    b.trusted ? '- This project is trusted for normal work: edits inside the folder, Kea’s tools, web search and running its pipelines don’t ask. Anything else does.' : ''
  ];
  const join = (ls: string[]) => ls.filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n').trim();
  // (The notes get what the rest leaves, up to the 0.161 cap: pinned first, then what the project's words match.)
  const room = BRIEF_CAP - N.tokensOf(join([...head, '', ...rest])) - 30;
  const picked = N.pickNotes(cands, `${b.description || ''} ${b.query || ''} ${b.name}`, { cap: Math.max(60, Math.min(NOTES_CAP, room)), day, pinnedMax: 4 });
  const notes = [`## Notes (${picked.length} of ${live.length}; notes_read with a query for more)`, ...(picked.length ? picked.map((p) => p.line) : ['- none yet'])];
  let text = join([...head, '', ...notes, '', ...rest]);
  while (N.tokensOf(text) > BRIEF_CAP && text.length > 200) text = `${text.slice(0, Math.floor(text.length * 0.9)).replace(/\n[^\n]*$/, '')}\n…`;
  return text;
}
export const briefTokens = (s: string) => N.tokensOf(s);
