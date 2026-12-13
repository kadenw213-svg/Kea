// A pipeline's own memory (Kea 0.167, owner 2026-12-13): what the sidebar learned while planning it with the person:
// the goal, the plan, decisions and why, ideas rejected and why, open questions, services chosen, research reports,
// and facts about the person. Hidden: no panel. The person sees or changes it only by asking the sidebar ("what do you
// remember?", "forget X"). It lives beside the pipeline as <name>.keamemory.md, so it moves, syncs and survives closing.
//
// The sidebar keeps it current without an extra AI call: its answer may end with a <kea-plan> block of short lines,
// which Kea strips from the answer and applies:
//   + Decisions: Clips on Higgsfield, because it's the cheapest realistic UGC at about $2 a clip
//   = d3: Clips on Arcads instead (Higgsfield caps clips at 15 s)
//   - q2
// Every entry has a short id ([d3]) that the next turns see, so changes name what they change.
// Pure, tested in test/pipelines/planner.test.mjs.

export const SECTIONS = ['Goal', 'Plan', 'Decisions', 'Rejected ideas', 'Open questions', 'Services', 'Research', 'About the person'] as const;
export type Section = (typeof SECTIONS)[number];
const PREFIX: Record<Section, string> = { Goal: 'g', Plan: 'p', Decisions: 'd', 'Rejected ideas': 'r', 'Open questions': 'q', Services: 's', Research: 'k', 'About the person': 'a' };
const ALIAS: Record<string, Section> = {
  goal: 'Goal',
  goals: 'Goal',
  plan: 'Plan',
  step: 'Plan',
  steps: 'Plan',
  decision: 'Decisions',
  decisions: 'Decisions',
  rejected: 'Rejected ideas',
  'rejected idea': 'Rejected ideas',
  'rejected ideas': 'Rejected ideas',
  question: 'Open questions',
  questions: 'Open questions',
  'open question': 'Open questions',
  'open questions': 'Open questions',
  service: 'Services',
  services: 'Services',
  tools: 'Services',
  research: 'Research',
  report: 'Research',
  person: 'About the person',
  'about the person': 'About the person',
  'about me': 'About the person'
};
export const sectionOf = (s: unknown): Section | null => ALIAS[String(s || '').trim().toLowerCase()] || (SECTIONS.find((x) => x.toLowerCase() === String(s || '').trim().toLowerCase()) ?? null);

export interface Entry {
  id: string;
  section: Section;
  text: string;
  at: string;
}
export interface Memory {
  entries: Entry[];
}

/** Characters the memory may hold: about 1.5k tokens, sent with every message on the pipeline. */
export const MEMORY_MAX = 12000;
/** One entry. */
export const ENTRY_MAX = 400;
export const TAG = 'kea-plan';
export const fileOf = (pipelinePath: string) => String(pipelinePath).replace(/\.keaflow$/i, '') + '.keamemory.md';

const day = (d = new Date()) => d.toISOString().slice(0, 10);
const clean = (s: unknown) => String(s || '').replace(/\s+/g, ' ').replace(/<!--|-->/g, '').trim().slice(0, ENTRY_MAX);

export function parseMemory(md: string): Memory {
  const entries: Entry[] = [];
  let section: Section | null = null;
  for (const raw of String(md || '').split(/\r?\n/)) {
    const h = raw.match(/^##\s+(.+?)\s*$/);
    if (h) {
      section = sectionOf(h[1]);
      continue;
    }
    const m = raw.match(/^-\s+\[([a-z]\d{1,4})\]\s+(.*?)(?:\s*<!--\s*(\d{4}-\d{2}-\d{2})\s*-->)?\s*$/);
    if (m && section) entries.push({ id: m[1], section, text: clean(m[2]), at: m[3] || '' });
  }
  return { entries };
}

export function writeMemory(name: string, mem: Memory): string {
  const out = [`# What Kea remembers about the pipeline “${name}”`, '', 'Kept by the sidebar as you plan the pipeline. Ask it to show or change anything here.', ''];
  for (const s of SECTIONS) {
    const list = mem.entries.filter((e) => e.section === s);
    if (!list.length) continue;
    out.push(`## ${s}`, ...list.map((e) => `- [${e.id}] ${e.text}${e.at ? ` <!-- ${e.at} -->` : ''}`), '');
  }
  return out.join('\n');
}

const nextId = (mem: Memory, s: Section) => {
  const p = PREFIX[s];
  let n = 0;
  for (const e of mem.entries) if (e.id[0] === p) n = Math.max(n, Number(e.id.slice(1)) || 0);
  return `${p}${n + 1}`;
};

export interface Applied {
  memory: Memory;
  added: number;
  changed: number;
  removed: number;
}
/** A key, token or card number in a memory line (audit 2026-12-13): such a line is never kept; the file may sync. */
export const SECRET_SHAPE = /\b(sk|pk|rk)[-_][A-Za-z0-9_-]{12,}|\bgh[pousr]_[A-Za-z0-9]{20,}|\bAKIA[0-9A-Z]{16}\b|\beyJ[A-Za-z0-9_-]{10,}\.|\b(?=[A-Za-z0-9]*\d)(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{32,}\b|\b(?:\d[ -]?){13,19}\b/;

/** Applies the lines of a <kea-plan> block (bad lines are skipped). The goal is one entry: a new one replaces it. */
export function applyLines(mem: Memory, body: string, now = new Date()): Applied {
  let entries = mem.entries.map((e) => ({ ...e }));
  let added = 0;
  let changed = 0;
  let removed = 0;
  for (const raw of String(body || '').split(/\r?\n/)) {
    const line = raw.trim().replace(/^[*•]\s*/, '');
    let m = line.match(/^\+\s*([^:]{2,30}):\s*(.+)$/);
    if (m) {
      const s = sectionOf(m[1]);
      const text = clean(m[2]);
      if (!s || !text || SECRET_SHAPE.test(text)) continue;
      if (entries.some((e) => e.section === s && e.text.toLowerCase() === text.toLowerCase())) continue;
      if (s === 'Goal') {
        const had = entries.find((e) => e.section === 'Goal');
        if (had) {
          had.text = text;
          had.at = day(now);
          changed++;
          continue;
        }
      }
      entries.push({ id: nextId({ entries }, s), section: s, text, at: day(now) });
      added++;
      continue;
    }
    m = line.match(/^=\s*\[?([a-z]\d{1,4})\]?\s*:\s*(.+)$/);
    if (m) {
      const e = entries.find((x) => x.id === m![1]);
      const text = clean(m[2]);
      if (e && text && !SECRET_SHAPE.test(text)) {
        e.text = text;
        e.at = day(now);
        changed++;
      }
      continue;
    }
    m = line.match(/^-\s*\[?([a-z]\d{1,4})\]?\s*$/);
    if (m) {
      const before = entries.length;
      entries = entries.filter((x) => x.id !== m![1]);
      removed += before - entries.length;
    }
  }
  return { memory: trimMemory({ entries }), added, changed, removed };
}

/** Over the cap, the oldest answered or settled detail goes first: rejected ideas, then decisions, then the rest (never the goal). */
export function trimMemory(mem: Memory, max = MEMORY_MAX): Memory {
  const entries = [...mem.entries];
  const size = () => entries.reduce((n, e) => n + e.text.length + 12, 0);
  for (const s of ['Rejected ideas', 'Decisions', 'About the person', 'Services', 'Research', 'Plan', 'Open questions'] as Section[]) {
    while (size() > max) {
      const i = entries.findIndex((e) => e.section === s);
      if (i < 0) break;
      entries.splice(i, 1);
    }
  }
  return { entries };
}

/** The tail block in an answer: its lines, and the answer without it. */
// (Audit 2026-12-13: the tag counts only at the start of a line, so a sentence that mentions it stays; a block left
// open takes only the memory lines after it (+, =, -), never the rest of the answer or a <kea-notes> block after it.)
const CLOSED = new RegExp(`(^|\\n)[ \\t]*(?:\`\`\`[a-z]*[ \\t]*\\n?)?<${TAG}>([\\s\\S]*?)</${TAG}>[ \\t]*(?:\\n[ \\t]*\`\`\`)?`, 'gi');
const OPEN = new RegExp(`(^|\\n)[ \\t]*(?:\`\`\`[a-z]*[ \\t]*\\n?)?<${TAG}>[ \\t]*((?:\\n[ \\t]*(?:[+=-][^\\n]*)?)*)(?:\\n[ \\t]*\`\`\`)?(?=\\n|$)`, 'gi');
export function splitPlanTail(text: string): { clean: string; body: string } {
  let body = '';
  const take = (_all: string, lead: string, b: string) => {
    body += `${b}\n`;
    return lead;
  };
  const cleanText = String(text || '')
    .replace(CLOSED, take)
    .replace(OPEN, take)
    .replace(/\s+$/, '');
  return { clean: cleanText, body: body.trim() };
}

/** What the sidebar is given with each message: the memory with ids, and how to keep it. */
export function memoryBlock(mem: Memory): string {
  const lines: string[] = [];
  for (const s of SECTIONS) {
    const list = mem.entries.filter((e) => e.section === s);
    if (list.length) lines.push(`${s}:`, ...list.map((e) => `  [${e.id}] ${e.text}`));
  }
  const size = mem.entries.reduce((n, e) => n + e.text.length + 12, 0);
  return [
    `[This pipeline's memory (hidden from the person; it is yours to keep). ${lines.length ? '' : 'Empty so far.'}`,
    ...lines,
    `To keep it current, end your answer with a <${TAG}> block of lines: "+ Section: text" adds (sections: ${SECTIONS.join(', ')}), "= id: text" replaces, "- id" removes. Note every decision and rejected idea with its why, each open question (remove it once answered), the plan in words as it firms up, services chosen, and lasting facts about the person (Kea adds what research runs find by itself, marked [research:<slug>]). Only what a later conversation needs; never keys or passwords.${size > MEMORY_MAX * 0.8 ? ' It is nearly full: merge or remove settled entries.' : ''}]`
  ].join('\n');
}
