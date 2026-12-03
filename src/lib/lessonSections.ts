// A Teach lesson's Markdown split into its parts, for the lesson stage (desktop) and the lesson sheet (phone). Pure: no
// React, no Electron, so the phone and the tests use it as it is.
//
// Lessons are written by the prompt in teach.cjs (and its phone copy). Two formats are read, by their headings, without
// being told which one a lesson uses:
//   today's:     ## Concept + big idea, ### Where it went wrong, ### Step N: ..., ### Remember
//   the proposed (research/2026-12-03-teach-lessons.md section 4):
//                ## Concept + big idea, ### Where it went wrong, ### Why it matters, ### How it works,
//                ### This question, ### Remember, and optionally ### Background, ### Example, ### Go deeper
// Any other ### heading is kept as a plain section ('other'), so a lesson written some other way still reads in order.
//
// It is safe to call on a lesson still being written: the last section is marked `partial`, a heading line that hasn't
// finished arriving is held back (never shown as "### Wher"), and settle() splits a body into finished paragraphs (drawn
// once and left alone) and the paragraph still being written, with any unclosed $ math or ** held back until it closes.

export type SectionKind = 'background' | 'why' | 'wrong' | 'how' | 'step' | 'question' | 'example' | 'remember' | 'deeper' | 'other';

export interface LessonSection {
  kind: SectionKind;
  /** The heading as written ("Step 2: Balance the charges"). */
  heading: string;
  /** A step's number (Step N), else null. */
  n: number | null;
  /** A step's own title, after "Step N:" ('' when it has none). Other kinds: the heading. */
  title: string;
  body: string;
  /** Still being written (the last section of a lesson that isn't finished). */
  partial: boolean;
}

export interface ParsedLesson {
  /** The ## heading: the concept's name (null until it has arrived, or when there is none). */
  title: string | null;
  /** The big idea: what comes after the ## heading and before the first ### (or anything before the first heading). */
  lead: string;
  /** The lead is still being written. */
  leadPartial: boolean;
  sections: LessonSection[];
  /** Which way it is written, judged from its headings: 'named' (Why it matters / How it works / This question), 'steps' (Step N), or null while it can't be told yet. */
  format: 'named' | 'steps' | null;
}

const STEP = /^step\s*(\d+)\s*[:.\-–—]?\s*(.*)$/i;

/** What kind of section a ### heading starts. */
export function kindOf(heading: string): SectionKind {
  const h = heading.trim().replace(/[*_`]/g, '').toLowerCase();
  if (STEP.test(h)) return 'step';
  if (/^where (it|your answer|you|this|the answer|things) went wrong|^your (answer|mistake)|^the mistake|^what went wrong/.test(h)) return 'wrong';
  if (/^remember/.test(h)) return 'remember';
  if (/^why it matters|^why this matters|^why it'?s important/.test(h)) return 'why';
  if (/^background/.test(h)) return 'background';
  if (/^how it works|^how this works/.test(h)) return 'how';
  if (/^this question|^the question|^solving (it|this)|^working it out/.test(h)) return 'question';
  if (/^(an? )?(another |worked |contrasting )?example/.test(h)) return 'example';
  if (/^go(ing)? deeper|^deeper|^beyond/.test(h)) return 'deeper';
  return 'other';
}

/** Plain words for a section in the outline and its heading. */
export function labelOf(s: Pick<LessonSection, 'kind' | 'n' | 'heading'>): string {
  if (s.kind === 'step') return `Step ${s.n}`;
  return s.heading.replace(/[*_`]/g, '').trim();
}

/** Split a lesson's Markdown (its check, figure and draw blocks already taken out) into its title, lead and sections. */
export function parseLesson(text: string, done = true): ParsedLesson {
  let src = String(text || '').replace(/\r\n?/g, '\n');
  // (A heading line still arriving: held back until its line ends, so "### Wher" never shows.)
  if (!done) {
    const last = src.lastIndexOf('\n');
    const tail = src.slice(last + 1);
    if (/^\s{0,3}#/.test(tail)) src = src.slice(0, last + 1);
  }
  const lines = src.split('\n');
  let title: string | null = null;
  const lead: string[] = [];
  const sections: { heading: string; lines: string[] }[] = [];
  let fence = false;
  for (const line of lines) {
    if (/^\s{0,3}(```|~~~)/.test(line)) fence = !fence;
    const h2 = !fence && /^\s{0,3}##\s+(.+?)\s*#*\s*$/.exec(line);
    const h3 = !fence && /^\s{0,3}#{3,6}\s+(.+?)\s*#*\s*$/.exec(line);
    // (A # heading, rare, counts as the title too.)
    const h1 = !fence && /^\s{0,3}#\s+(.+?)\s*#*\s*$/.exec(line);
    if (h3) sections.push({ heading: h3[1].trim(), lines: [] });
    else if ((h2 || h1) && title == null && !sections.length) title = (h2 || h1)![1].trim();
    else if (h2 && sections.length) sections.push({ heading: h2[1].trim(), lines: [] });
    else if (sections.length) sections[sections.length - 1].lines.push(line);
    else lead.push(line);
  }
  const out: LessonSection[] = sections.map((s, i) => {
    const kind = kindOf(s.heading);
    const m = kind === 'step' ? STEP.exec(s.heading.replace(/[*_`]/g, '').trim()) : null;
    return { kind, heading: s.heading, n: m ? Number(m[1]) : null, title: m ? m[2].trim() : s.heading, body: s.lines.join('\n').trim(), partial: !done && i === sections.length - 1 };
  });
  const kinds = new Set(out.map((s) => s.kind));
  const format = kinds.has('why') || kinds.has('how') || kinds.has('question') ? 'named' : kinds.has('step') ? 'steps' : null;
  return { title, lead: lead.join('\n').trim(), leadPartial: !done && !out.length, sections: out, format };
}

/**
 * A body split into finished paragraphs and the one still being written (`tail`). Finished paragraphs never change
 * again, so they can be drawn once (and their math typeset once); the tail has any unclosed `$` / `$$` math or `**`
 * held back, so half-written math and bold don't flicker as plain symbols.
 */
export function settle(body: string, done: boolean): { paragraphs: string[]; tail: string } {
  const parts = splitParagraphs(body);
  if (done || !parts.length) return { paragraphs: parts, tail: '' };
  const tail = parts.pop()!;
  return { paragraphs: parts, tail: holdBack(tail) };
}

/** Paragraphs (blocks between blank lines), keeping a $$ ... $$ block with blank lines inside it together. */
export function splitParagraphs(body: string): string[] {
  const out: string[] = [];
  let cur: string[] = [];
  let inMath = false;
  for (const line of String(body || '').split('\n')) {
    const dollars = (line.match(/\$\$/g) || []).length;
    if (!line.trim() && !inMath) {
      if (cur.length) out.push(cur.join('\n')), (cur = []);
      continue;
    }
    cur.push(line);
    if (dollars % 2) inMath = !inMath;
  }
  if (cur.length) out.push(cur.join('\n'));
  return out.map((p) => p.trim()).filter(Boolean);
}

/** The text up to any math or bold that hasn't closed yet. */
export function holdBack(text: string): string {
  let t = text;
  // An unclosed $$ display: everything from it waits.
  const dd = t.split('$$').length - 1;
  if (dd % 2) t = t.slice(0, t.lastIndexOf('$$'));
  // An unclosed inline $ (not "\$", not part of $$): from it, waits. (A price like "$8" with no closing $ waits too,
  // until the paragraph ends, when the whole paragraph is shown as written.)
  const singles = [...t.matchAll(/(?<![\\$])\$(?!\$)/g)].map((m) => m.index!);
  if (singles.length % 2) t = t.slice(0, singles[singles.length - 1]);
  // An unclosed ** loses only its marker.
  const stars = [...t.matchAll(/\*\*/g)].map((m) => m.index!);
  if (stars.length % 2) {
    const at = stars[stars.length - 1];
    t = t.slice(0, at) + t.slice(at + 2);
  }
  return t.trimEnd();
}

export interface OutlineItem {
  /** The section's index in `sections`, or -1 for the lead (the idea), or null for a part still to come. */
  at: number | null;
  /** 'try' for Try one, else the section kind ('idea' for the lead). */
  kind: SectionKind | 'idea' | 'steps' | 'try';
  label: string;
  state: 'done' | 'writing' | 'todo';
}

/**
 * The lesson's outline: the parts written so far, then (greyed) the ones still to come. What's still to come is the
 * usual shape of a lesson in its format (today's prompt until the headings say otherwise), so it is an honest map,
 * not a promise: a part the lesson leaves out simply never lights up and drops off once it's finished.
 */
export function outlineOf(p: ParsedLesson, o: { done: boolean; dunno: boolean; tryOne: boolean }): OutlineItem[] {
  const items: OutlineItem[] = [];
  const writing = (i: number) => !o.done && i === p.sections.length - 1;
  if (p.title != null || p.lead) items.push({ at: -1, kind: 'idea', label: p.title || 'The idea', state: !o.done && p.leadPartial ? 'writing' : 'done' });
  p.sections.forEach((s, i) => items.push({ at: i, kind: s.kind, label: labelOf(s), state: writing(i) ? 'writing' : 'done' }));
  if (o.done) {
    if (o.tryOne) items.push({ at: null, kind: 'try', label: 'Try one', state: 'todo' });
    return items;
  }
  // What's usually still to come.
  const plan: { kind: OutlineItem['kind']; label: string }[] =
    p.format === 'named'
      ? [
          { kind: 'idea', label: 'The idea' },
          ...(o.dunno ? [] : [{ kind: 'wrong' as const, label: 'Where it went wrong' }]),
          { kind: 'why', label: 'Why it matters' },
          { kind: 'how', label: 'How it works' },
          { kind: 'question', label: 'This question' },
          { kind: 'remember', label: 'Remember' }
        ]
      : [{ kind: 'idea', label: 'The idea' }, ...(o.dunno ? [] : [{ kind: 'wrong' as const, label: 'Where it went wrong' }]), { kind: 'steps', label: 'Steps' }, { kind: 'remember', label: 'Remember' }];
  const seen = new Set<string>(items.map((x) => (x.kind === 'step' ? 'steps' : x.kind)));
  // (Only parts after the last one written: an optional part the lesson skipped stays skipped.)
  let last = -1;
  plan.forEach((x, i) => seen.has(x.kind) && (last = i));
  for (let i = last + 1; i < plan.length; i++) if (!seen.has(plan[i].kind)) items.push({ at: null, kind: plan[i].kind, label: plan[i].label, state: 'todo' });
  if (o.tryOne) items.push({ at: null, kind: 'try', label: 'Try one', state: 'todo' });
  return items;
}

/** The line under a lesson being written: what it's on now. */
export function writingLine(p: ParsedLesson, hasText: boolean): string {
  if (!hasText) return 'Preparing your lesson…';
  const s = p.sections[p.sections.length - 1];
  if (!s) return 'Writing the idea…';
  if (s.kind === 'step') return `Writing step ${s.n}…`;
  return `Writing “${labelOf(s)}”…`;
}
