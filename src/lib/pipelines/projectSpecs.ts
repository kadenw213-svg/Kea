// Steps for project folders (2026-12-11): "Run a skill" (a skill written for this project, kept in its folder), the
// post queue ("Add to the post queue": posts wait there for the person's approval), the folder's stats, and "Update the
// folder's notes" (what a review learned goes into the folder's notes, not a growing file). Declared here (pure);
// what they do is in nodes/project.ts.
import { registerSpec, specOf } from './specs';
import type { FieldSpec } from './types';

const IN = [{ id: 'in', label: 'In' }];
const OUT = [{ id: 'out', label: 'Out' }];
const clip = (s: any, n = 50) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};
const fileName = (p: string) => String(p || '').split(/[\\/]/).pop() || '';
const skillName = (p: string) => String(p || '').split(/[\\/]/).slice(-2, -1)[0] || fileName(p);

// "Run a skill": the AI step's settings, with the instructions read from the skill's file on every run.
const AI_FIELDS: FieldSpec[] = (specOf('ai')?.fields || []).filter((f) => f.key !== 'prompt');
registerSpec({
  type: 'skill',
  title: 'Run a skill',
  what: 'The AI follows a skill written for this project (its SKILL.md in the project folder’s skills, read fresh each run): its sources, rules, steps, output and what to do when something fails. Like the AI step, it can search the web, use Kea’s editors and the outside tools you allow.',
  icon: 'ScrollText',
  category: 'ai',
  inputs: IN,
  outputs: OUT,
  fields: [
    { key: 'file', type: 'text', label: 'Skill file', default: '', required: true, placeholder: 'skills\\daily-trend-scout\\SKILL.md', help: 'A SKILL.md in the project folder (a path inside the pipeline’s folder, or a whole path). Change the file to change how the step works.' },
    { key: 'task', type: 'longtext', label: 'What to do this run', default: '', expressions: true, placeholder: 'e.g. Use {{ $text }}', help: 'Added after the skill’s instructions: what came in and anything for this run only.' },
    ...AI_FIELDS
  ],
  cost: 'ai',
  timeout: 1800,
  check: (c) => (String(c.file || '').trim() ? (/\.md$/i.test(String(c.file)) ? [] : [{ level: 'error' as const, text: 'needs a skill file ending in .md (a SKILL.md).' }]) : [{ level: 'error' as const, text: 'needs its skill file (a SKILL.md in the project’s skills folder).' }]),
  summary: (c) => (c.file ? `Skill: ${skillName(c.file)}` : 'No skill chosen yet')
});

registerSpec({
  type: 'social-queue-add',
  title: 'Add to the post queue',
  what: 'Puts each post that comes in (a caption and its video or pictures) into the project’s post queue for the platforms you choose, at the next free time on the schedule. Nothing is posted until you approve it, in Kea or on your phone.',
  icon: 'CalendarClock',
  category: 'output',
  inputs: IN,
  outputs: OUT,
  fields: [
    { key: 'platforms', type: 'text', label: 'Platforms', default: '', required: true, placeholder: 'tiktok, instagram, youtube', help: 'One post per platform for each item.' },
    { key: 'caption', type: 'longtext', label: 'Caption', default: '{{ $json.caption }}', expressions: true, required: true },
    { key: 'slots', type: 'text', label: 'Post at', default: 'Mon, Wed, Fri 18:00', placeholder: 'Mon, Wed, Fri 18:00', help: 'Days and a time (this PC’s time zone). Each post takes the next free time.' },
    { key: 'folder', type: 'folder', label: 'Project folder', default: '', advanced: true, help: 'Empty: the folder the pipeline is in.' }
  ],
  cost: 'outside',
  check: (c) => (String(c.platforms || '').trim() ? [] : [{ level: 'error' as const, text: 'needs the platforms to post to.' }]),
  summary: (c) => `Queue for ${clip(c.platforms, 30) || 'no platform yet'} · ${clip(c.slots, 24)}`
});

registerSpec({
  type: 'social-stats',
  title: 'Post stats',
  what: 'The project’s numbers from the platforms it posts to: followers, and each post’s views, likes, comments and shares for the period. One item per post, plus totals.',
  icon: 'BarChart3',
  category: 'data',
  inputs: IN,
  outputs: OUT,
  fields: [
    { key: 'days', type: 'number', label: 'The last (days)', default: 7, min: 1, max: 90 },
    { key: 'folder', type: 'folder', label: 'Project folder', default: '', advanced: true, help: 'Empty: the folder the pipeline is in.' }
  ],
  cost: 'outside',
  summary: (c) => `The last ${c.days || 7} days`
});

registerSpec({
  type: 'notes-update',
  title: 'Update the folder’s notes',
  what: 'Keeps what a step learned in the project folder’s notes (the same notes Kea and Claude read): a newer note on the same subject replaces the older one, which is kept as history. Each item gives notes as { "notes": [{ "text", "category", "until"?, "replaces"? }] } (an AI step’s JSON answer).',
  icon: 'NotebookPen',
  category: 'output',
  inputs: IN,
  outputs: OUT,
  fields: [
    { key: 'field', type: 'text', label: 'Where the notes are', default: 'notes', help: 'The field of the item that holds the list of notes (its JSON, or JSON in its text).' },
    { key: 'folder', type: 'folder', label: 'Project folder', default: '', advanced: true, help: 'Empty: the folder the pipeline is in.' },
    { key: 'max', type: 'number', label: 'At most this many notes a run', default: 8, min: 1, max: 30, advanced: true }
  ],
  summary: () => 'Into the folder’s notes'
});

/** Where a post queue's slots fall: "Mon, Wed, Fri 18:00" → the next `n` times after `from` (local time). */
export function nextSlots(spec: string, n: number, from = new Date()): Date[] {
  const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const s = String(spec || '').toLowerCase();
  const tm = /(\d{1,2}):(\d{2})/.exec(s);
  const h = tm ? Math.min(23, Number(tm[1])) : 18;
  const m = tm ? Math.min(59, Number(tm[2])) : 0;
  let days = DAYS.map((d, i) => (new RegExp(`\\b${d}`).test(s) ? i : -1)).filter((i) => i >= 0);
  if (/\b(daily|every ?day)\b/.test(s) || !days.length) days = [0, 1, 2, 3, 4, 5, 6];
  const out: Date[] = [];
  const d = new Date(from.getTime());
  for (let i = 0; i < 400 && out.length < n; i++) {
    const c = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i, h, m, 0, 0);
    if (c > from && days.includes(c.getDay())) out.push(c);
  }
  return out;
}

/** The notes a step's item carries ({ notes: [...] } in its JSON, or that JSON in its text). */
export function notesIn(it: { json?: any; text?: string }, field = 'notes'): { text: string; category?: string; until?: string; replaces?: string }[] {
  let v = it.json?.[field];
  if (!Array.isArray(v) && typeof it.text === 'string') {
    const m = /\{[\s\S]*\}/.exec(it.text);
    try {
      v = m ? JSON.parse(m[0])[field] : undefined;
    } catch {}
  }
  return (Array.isArray(v) ? v : []).filter((n: any) => n && typeof n.text === 'string' && n.text.trim()).map((n: any) => ({ text: String(n.text), category: n.category ? String(n.category) : undefined, until: /^\d{4}-\d{2}-\d{2}$/.test(String(n.until || '')) ? String(n.until) : undefined, replaces: n.replaces ? String(n.replaces) : undefined }));
}
