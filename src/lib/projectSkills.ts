// A project folder's own skills (2026-12-11, the owner: "custom blocks" are Claude skills written for the request).
// When the builder (the sidebar, or a Claude Code session in a project) needs a step that isn't plumbing (a trigger,
// sending, an approval, saving), it writes a real skill for that request: a SKILL.md with a header (name, description)
// and a specific body: the sources by name, what counts and how to judge it, the steps, the exact output, and what to
// do when something fails. The skill lives in the project folder, so it travels with it and can be read, changed and
// reused:
//   <folder>\skills\<name>\SKILL.md
//   <folder>\skills\<name>\versions\<YYYY-MM-DD_HHMMSS>.md   (each earlier version, kept when it's revised)
// The pipeline's "Run a skill" step (projectSpecs.ts) reads SKILL.md fresh on every run.
// Pure (no app imports): the tests check the checks, the paths and the versions.
import { splitFrontmatter } from '../../packs/pipelines/lib/skillImport';

export const SKILLS_DIR = 'skills';
export const SKILL_FILE = 'SKILL.md';
export const MAX_SKILL = 40_000;
const sep = (p: string) => (p.includes('\\') ? '\\' : '/');
const join = (...parts: string[]) => parts.reduce((a, b) => (a ? `${a.replace(/[\\/]+$/, '')}${sep(a)}${b.replace(/^[\\/]+/, '')}` : b), '');

/** A skill's folder name from its name: lower case, words joined by "-" ("Daily trend scout" → "daily-trend-scout"). */
export function skillSlug(name: unknown): string {
  return String(name || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
}
// (Always through skillSlug, so a name can never step outside the folder's skills folder.)
export const skillDir = (folder: string, slug: string) => join(folder, SKILLS_DIR, skillSlug(slug) || 'skill');
export const skillPath = (folder: string, slug: string) => join(skillDir(folder, slug), SKILL_FILE);
export const versionsDir = (folder: string, slug: string) => join(skillDir(folder, slug), 'versions');
/** An earlier version's file name, from when it was replaced. */
export const versionName = (d = new Date()) => `${d.toISOString().slice(0, 19).replace('T', '_').replace(/:/g, '')}.md`;

/** The headings a skill's body must have, each with the words it may use. */
const NEEDS: { what: string; re: RegExp }[] = [
  { what: 'the steps or the sources it uses (a "## Sources" or "## Steps" section)', re: /^#{2,3}\s*(sources?|steps?|how to|method|process|what to do|research)\b/im },
  { what: 'what counts and how to judge it (a "## What counts", "## Criteria", "## Rules" or "## How to score" section)', re: /^#{2,3}\s*(what counts|criteria|rules|how to (score|judge|choose|pick)|quality|checks?|leave out|standards?)\b/im },
  { what: 'the exact output (a "## Output" section naming the fields)', re: /^#{2,3}\s*(output|returns?|deliverables?|format)\b/im },
  { what: 'what to do when something fails (a "## When … fails" or "## If …" section)', re: /^#{2,3}\s*(when|if)\b[^\n]*(fail|missing|nothing|too (few|little)|error|unavailable|doesn|can.?t)/im }
];
// (A skill that only says "be helpful" or "find good trends" isn't specific: the owner's rule, specific-not-generic-steps.)
const GENERIC = /^(you are (a|an) (helpful|expert)[^.]*\.\s*)?(find|write|make|create|do|research|analy[sz]e)\s+(some|good|the best|great)?\s*\w+\.?$/i;

/**
 * What's wrong with a skill's text ([] when it's ready): its header (name and description), and a body specific enough
 * to run: steps or sources, criteria, the output, and failures. Each problem says how to fix it.
 */
export function skillProblems(text: string): string[] {
  const t = String(text || '');
  const out: string[] = [];
  if (!t.trim()) return ['The skill is empty.'];
  if (t.length > MAX_SKILL) out.push(`It is ${t.length.toLocaleString('en-US')} characters; keep it under ${MAX_SKILL.toLocaleString('en-US')}.`);
  const { meta, body } = splitFrontmatter(t);
  if (!meta.name) out.push('Start with a header: ---\\nname: <lower-case-name>\\ndescription: <what it does, for whom, and its output>\\n---');
  else if (!/^[a-z0-9][a-z0-9-]{1,63}$/.test(meta.name)) out.push(`The header’s name “${meta.name}” must be lower case letters, digits and "-".`);
  if (meta.name && (!meta.description || meta.description.length < 30)) out.push('The header needs a description of at least a sentence: what it does, for what, and what it gives back.');
  const b = body.trim();
  if (b.length < 400 || GENERIC.test(b.replace(/^#.*\n/, '').trim())) out.push('The body is too generic. Name the exact sources (sites, feeds, APIs, accounts), what counts and how to judge it, the steps, the output fields, and what to do when a source fails.');
  for (const n of NEEDS) if (!n.re.test(b)) out.push(`Add ${n.what}.`);
  return out;
}

export interface SkillInfo {
  slug: string;
  name: string;
  description: string;
  path: string;
  versions: number;
}
/** A skill's header as a list line. */
export function skillInfo(slug: string, path: string, text: string, versions = 0): SkillInfo {
  const { meta } = splitFrontmatter(text);
  return { slug, name: meta.name || slug, description: String(meta.description || '').slice(0, 300), path, versions };
}

/** The body a "Run a skill" step gives the AI: the skill's instructions, then the job for what came in. */
export function skillPrompt(text: string, task: string): string {
  const body = splitFrontmatter(text).body.trim().slice(0, MAX_SKILL);
  const job = String(task || '').trim();
  return `${body}${job ? `\n\n## This run\n${job}` : ''}`;
}
