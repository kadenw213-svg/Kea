// Pipelines from your own guidelines or a Claude skill (Kea 0.143). A person pastes their AI guidelines, or a skill (a
// SKILL.md: a short header with its name and description, then instructions, usually with numbered steps), and Kea
// turns it into a pipeline they can read and change: one step per step of the instructions, each named in plain words
// and of the kind that fits (the AI researching the web, the AI following the guidelines, waiting for you, recording,
// making a picture or a voice-over, saving). The rest of the text (rules, tone, examples) becomes the guidelines every
// AI step follows ("Follow my guidelines", guidelineSpecs.ts).
// This is the quick, no-AI way: Kea reads the structure. "Let the AI build it" hands the same text to the pipeline AI
// (aiTools.ts) for a fuller build. Pure, so the tests read skills straight into flows.
import type { Flow, FlowEdge, FlowNode, StickyNote } from './types';
import { defaultConfig } from './specs';

export interface SkillStep {
  /** Plain words for the step's card ("Research the market"). */
  title: string;
  /** The instruction as written. */
  text: string;
  /** The step type it becomes. */
  type: string;
}
export interface ParsedSkill {
  name: string;
  description: string;
  /** Everything that isn't a step: rules, tone, examples. */
  guidelines: string;
  steps: SkillStep[];
}

const MAX_STEPS = 12;
const clean = (s: string) => s.replace(/\r\n?/g, '\n');
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

/** A SKILL.md's header ("---\nname: …\ndescription: …\n---") and the rest. */
export function splitFrontmatter(text: string): { meta: Record<string, string>; body: string } {
  const t = clean(text).replace(/^﻿/, '');
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(t);
  if (!m) return { meta: {}, body: t };
  const meta: Record<string, string> = {};
  let last = '';
  for (const line of m[1].split('\n')) {
    const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (kv) {
      last = kv[1].toLowerCase();
      meta[last] = kv[2].replace(/^["']|["']$/g, '').trim();
    } else if (last && /^\s+\S/.test(line)) meta[last] = `${meta[last]} ${line.trim()}`.trim();
  }
  return { meta, body: t.slice(m[0].length) };
}

/** Which step type an instruction becomes. */
export function stepTypeOf(text: string): string {
  const t = text.toLowerCase();
  if (/\b(ask (the )?(user|person|me)|ask for (their|my|the user's)|wait for (the user|me|approval|confirmation)|confirm with|get (the user's |my )?approval|check with (the user|me)|let (the user|me) (choose|pick|review))\b/.test(t)) return 'checkpoint';
  if (/\b(record (a |the |your )?(video|yourself|take|clip|audio)|film yourself|teleprompter)\b/.test(t)) return 'record';
  if (/\b(voice-?over|narrat\w*|text[- ]to[- ]speech|read (it |the script )?(out loud|aloud))\b/.test(t)) return 'gen-voice';
  if (/\b(generate|make|create|draw|design)\b[^.]{0,40}\b(image|picture|thumbnail|illustration|photo|b-?roll)s?\b/.test(t)) return 'gen-image';
  // (Research only when the step is about it: "Research the market…", "search the web for…"; not "from the research".)
  if (/\b(search the web|web search|search online|browse the web)\b/.test(t) || /^(research|look up|browse|search|investigate|find (out|information|sources|examples|competitors|trends))\b/.test(t.trim())) return 'ai';
  if (/^(save|export|write (it|the result|them)? ?(to|into) (a )?(file|folder|document))\b/.test(t)) return 'save';
  return 'ai-guidelines';
}

/** A short plain title for a step: its heading, else its first clause, at most about 40 characters. */
export function stepTitle(text: string, heading = ''): string {
  let t = oneLine(heading || text)
    .replace(/^(step\s*\d+\s*[:.)-]\s*)/i, '')
    .replace(/[*_`#>]/g, '')
    .trim();
  if (!heading) t = t.split(/(?<=[a-z0-9)])[.:;!?](\s|$)| - | — /i)[0].trim();
  // (A long first clause stops at its first comma: "Write three short posts from the research".)
  if (!heading && t.length > 40 && /^[^,]{12,},/.test(t)) t = t.split(',')[0].trim();
  if (t.length > 48) t = `${t.slice(0, 46).replace(/\s+\S*$/, '')}…`;
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : 'Step';
}

interface Block {
  heading: string;
  level: number;
  lines: string[];
}
function blocksOf(body: string): Block[] {
  const out: Block[] = [{ heading: '', level: 0, lines: [] }];
  let fence = false;
  for (const line of body.split('\n')) {
    if (/^\s*```/.test(line)) fence = !fence;
    const h = !fence && /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (h) out.push({ heading: h[2].trim(), level: h[1].length, lines: [] });
    else out[out.length - 1].lines.push(line);
  }
  return out;
}
/** Top-level numbered items in some lines, each with the lines that continue it. */
function numberedItems(lines: string[]): { text: string; start: number; end: number }[] {
  const items: { text: string; start: number; end: number }[] = [];
  let cur: { parts: string[]; start: number; end: number } | null = null;
  let fence = false;
  lines.forEach((line, i) => {
    if (/^\s*```/.test(line)) fence = !fence;
    const m = !fence && /^\s{0,3}(\d+)[.)]\s+(.*)$/.exec(line);
    if (m) {
      if (cur) items.push({ text: cur.parts.join('\n').trim(), start: cur.start, end: cur.end });
      cur = { parts: [m[2]], start: i, end: i };
    } else if (cur && (line.trim() === '' || /^\s{2,}\S/.test(line) || /^\s*[-*•]\s/.test(line))) {
      cur.parts.push(line.trim());
      if (line.trim()) cur.end = i;
    } else if (cur && line.trim()) {
      items.push({ text: cur.parts.join('\n').trim(), start: cur.start, end: cur.end });
      cur = null;
    }
  });
  if (cur) items.push({ text: (cur as any).parts.join('\n').trim(), start: (cur as any).start, end: (cur as any).end });
  return items.filter((x) => x.text);
}

const STEPS_HEADING = /\b(steps?|workflow|process|procedure|how to|instructions|what to do|pipeline|method)\b/i;

/** Read guidelines or a skill into its name, description, guidelines and steps. */
export function parseSkill(text: string, fallbackName = 'From my guidelines'): ParsedSkill {
  const { meta, body } = splitFrontmatter(text);
  const blocks = blocksOf(body);
  const title = blocks.find((b) => b.level === 1)?.heading || '';
  // (The document's own title reads best; else the skill's name, "launch-post-writer" → "Launch post writer".)
  const raw = oneLine(title || (meta.name ? meta.name.replace(/[-_]+/g, ' ') : '') || fallbackName);
  const name = raw.charAt(0).toUpperCase() + raw.slice(1);
  const description = oneLine(meta.description || '');
  let steps: SkillStep[] = [];
  const used = new Set<Block>();
  const usedLines = new Map<Block, Set<number>>();

  // 1. A section called Steps / Workflow / Process: its numbered items, else its sub-headings.
  const si = blocks.findIndex((b) => b.level > 0 && STEPS_HEADING.test(b.heading));
  if (si >= 0) {
    const sec = blocks[si];
    const items = numberedItems(sec.lines);
    if (items.length >= 2) {
      steps = items.map((it) => ({ title: stepTitle(it.text), text: it.text, type: stepTypeOf(it.text) }));
      usedLines.set(sec, new Set(items.flatMap((it) => Array.from({ length: it.end - it.start + 1 }, (_, k) => it.start + k))));
    } else {
      const subs: Block[] = [];
      for (let k = si + 1; k < blocks.length && blocks[k].level > sec.level; k++) if (blocks[k].level === sec.level + 1) subs.push(blocks[k]);
      if (subs.length >= 2) {
        steps = subs.map((b) => {
          const t = `${b.heading}\n${b.lines.join('\n')}`.trim();
          used.add(b);
          return { title: stepTitle(t, b.heading), text: t, type: stepTypeOf(t) };
        });
        used.add(sec);
      }
    }
  }
  // 2. Headings named "Step 1 …", "Step 2 …".
  if (!steps.length) {
    const sb = blocks.filter((b) => /^step\s*\d+/i.test(b.heading));
    if (sb.length >= 2)
      steps = sb.map((b) => {
        used.add(b);
        const t = `${b.heading}\n${b.lines.join('\n')}`.trim();
        return { title: stepTitle(t, b.heading.replace(/^step\s*\d+\s*[:.)-]?\s*/i, '')), text: t, type: stepTypeOf(t) };
      });
  }
  // 3. The first numbered list anywhere.
  if (!steps.length)
    for (const b of blocks) {
      const items = numberedItems(b.lines);
      if (items.length >= 2) {
        steps = items.map((it) => ({ title: stepTitle(it.text), text: it.text, type: stepTypeOf(it.text) }));
        usedLines.set(b, new Set(items.flatMap((it) => Array.from({ length: it.end - it.start + 1 }, (_, k) => it.start + k))));
        break;
      }
    }
  // The guidelines: everything that isn't a step.
  const rest = blocks
    .filter((b) => !used.has(b))
    .map((b) => {
      const skip = usedLines.get(b);
      const lines = b.lines.filter((_, i) => !skip?.has(i));
      const head = b.level > 1 || (b.level === 1 && b.heading !== title) ? `${'#'.repeat(b.level)} ${b.heading}\n` : '';
      const txt = lines.join('\n').trim();
      return txt || (head && !STEPS_HEADING.test(b.heading)) ? `${head}${txt}`.trim() : '';
    })
    .filter(Boolean)
    .join('\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  // 4. No steps at all: the whole text is one "follow my guidelines" step.
  if (!steps.length) steps = [{ title: description ? stepTitle(description) : 'Follow my guidelines', text: description || 'Do the job these guidelines describe, with what comes in.', type: 'ai-guidelines' }];
  return { name, description, guidelines: rest || body.trim(), steps: steps.slice(0, MAX_STEPS) };
}

const node = (id: string, type: string, title: string, x: number, y: number, config: Record<string, any>): FlowNode => ({ id, type, title, x, y, config: { ...defaultConfig(type), ...config } });

/**
 * The pipeline: "What to start from" (text you type when it runs) → one step per instruction → Save. Steps are laid out
 * in rows of four so a long skill stays readable. A note at the top says where it came from.
 */
export function skillToFlow(text: string, fallbackName?: string): Flow {
  const p = parseSkill(text, fallbackName);
  const nodes: FlowNode[] = [];
  const edges: FlowEdge[] = [];
  const pos = (i: number) => ({ x: 80 + (i % 4) * 300, y: 200 + Math.floor(i / 4) * 200 });
  let i = 0;
  const add = (type: string, title: string, config: Record<string, any>) => {
    const id = `n${nodes.length + 1}`;
    const at = pos(i++);
    nodes.push(node(id, type, title, at.x, at.y, config));
    if (nodes.length > 1) edges.push({ from: nodes[nodes.length - 2].id, to: id });
    return id;
  };
  add('input', 'What to start from', { mode: 'text', text: '' });
  const guide = p.guidelines.slice(0, 20000);
  p.steps.forEach((s, k) => {
    const instr = s.text.slice(0, 4000);
    switch (s.type) {
      case 'checkpoint':
        add('checkpoint', s.title, { message: oneLine(instr), attach: true });
        break;
      case 'record':
        add('record', s.title, { message: oneLine(instr) });
        break;
      case 'gen-voice':
        add('gen-voice', s.title, { text: '{{ $text }}' });
        break;
      case 'gen-image':
        add('gen-image', s.title, { prompt: '{{ $text }}', split: 'notes' });
        break;
      case 'save':
        if (k === p.steps.length - 1) break;
        add('save', s.title, {});
        break;
      case 'ai':
        // (Prompt audit 2026-12-14 H4: no "Work from this: {{ $text }}". The AI step already gets what came in, marked as
        // outside data; here it was pasted into the instructions a second time, as if the person had written it.)
        add('ai', s.title, { prompt: `${instr}${guide ? `\n\nFollow these guidelines:\n${guide}` : ''}`, web: true });
        break;
      default:
        add('ai-guidelines', s.title, { task: instr, from: 'text', guidelines: guide });
    }
  });
  add('save', 'Save the result', {});
  const note: StickyNote = { id: 'note1', x: 80, y: 20, w: 560, h: 130, text: `${p.name}${p.description ? `: ${p.description}` : ''}\n\nMade from your guidelines. Each card is one step in plain words: open a card to read or change exactly what it does. Run a test first (nothing is sent).` };
  return { v: 1, name: p.name.slice(0, 80), nodes, edges, notes: [note] } as Flow;
}

/** What the pipeline AI is asked when the person picks "Let the AI build it". */
export function skillBuildPrompt(text: string): string {
  return [
    'Turn these guidelines (or this Claude skill) into a pipeline on this canvas.',
    'Make one step per real step of the work, each with a short plain title a non-technical person understands. Use “Follow my guidelines” (ai-guidelines) steps that carry the rules and tone below, web research steps where it researches, Checkpoint steps where it needs the person, and Generate or Record steps where it makes media. End with Save.',
    'Build it with pipeline_apply_changes, check it with pipeline_validate and a test run (pipeline_dry_run), then tell me in two or three sentences what each part does.',
    '',
    '«',
    String(text || '').slice(0, 30000),
    '»'
  ].join('\n');
}
