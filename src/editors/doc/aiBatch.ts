// The AI's batch tools for a document: every edit it has ready in one call and one undo step. Paragraphs are named by
// the ¶ numbers read_document shows (or a heading's text for its whole section), so a rewrite, an insert, a delete or
// a restyle needs no quoted passage and no second read; find and replace works through the whole document at once.
// (Owner, 2026-12-22: common edits take one or two tool calls; results stay short; no read-back after a write.)
//
// The edits are worked out on the editor's state alone (ProseMirror), so the tests run them without a window. A
// paragraph that is rewritten keeps its own node, with its formatting and where it came from in the Word file
// (docxPatch.ts saves it back into the original).
import type { EditorState, Transaction } from '@tiptap/pm/state';
import { Transform } from '@tiptap/pm/transform';
import type { Fragment, Mark, Node as PMNode, Schema, Slice } from '@tiptap/pm/model';
import type { AssistantTool } from '../../store';

/** What the edits need from the editor. */
export interface DocBatchCtx {
  state(): EditorState;
  /** Apply one transaction: one undo step. */
  dispatch(tr: Transaction): void;
  /** Text the AI wrote (Markdown when it has several lines or block marks) as document content. */
  parse(text: string): Slice | Fragment;
  /** A quoted passage's place in the document, or null. */
  findQuote(quote: string, exact?: boolean): { from: number; to: number } | null;
}

export interface Block {
  /** Its ¶ number in read_document. */
  n: number;
  /** Where the node starts, and the node. */
  pos: number;
  node: PMNode;
  /** The top-level block it is in (itself, or its list or quote), for inserting beside it or deleting it whole. */
  top: { pos: number; node: PMNode };
  /** The list item it is the text of, when it is one. */
  item?: { pos: number; node: PMNode };
}

/** Every ¶ of the document, numbered exactly as read_document numbers them (aiReview.ts annotatedText). */
export function blocksOf(doc: PMNode): Block[] {
  const out: Block[] = [];
  let k = 0;
  const list = (n: PMNode, pos: number, top: Block['top']) => {
    n.forEach((item, off) => {
      const itemPos = pos + 1 + off;
      item.forEach((child, coff) => {
        const cpos = itemPos + 1 + coff;
        if (['bulletList', 'orderedList', 'taskList'].includes(child.type.name)) list(child, cpos, top);
        else out.push({ n: ++k, pos: cpos, node: child, top, item: { pos: itemPos, node: item } });
      });
    });
  };
  doc.forEach((n, pos) => {
    const top = { pos, node: n };
    const name = n.type.name;
    if (['bulletList', 'orderedList', 'taskList'].includes(name)) list(n, pos, top);
    else if (name === 'blockquote') n.forEach((c, off) => out.push({ n: ++k, pos: pos + 1 + off, node: c, top }));
    else out.push({ n: ++k, pos, node: n, top });
  });
  return out;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const flat = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * The blocks an edit names: `para` (through `to`), a heading's whole `section`, `all` of a kind, or the paragraphs
 * holding a quoted passage (through `through_quote`). `quoted`: where a passage is in this document.
 */
function target(doc: PMNode, e: any, quoted?: (quote: string) => { from: number; to: number }): Block[] {
  const all = blocksOf(doc);
  if (e.para === undefined && e.section === undefined && e.all === undefined && e.quote !== undefined && quoted) {
    const a = quoted(String(e.quote));
    const b = e.through_quote !== undefined ? quoted(String(e.through_quote)) : a;
    const from = Math.min(a.from, b.from);
    const to = Math.max(a.to, b.to);
    return all.filter((x) => x.node.isTextblock && x.pos < to && x.pos + x.node.nodeSize > from);
  }
  if (e.section !== undefined) {
    const want = flat(String(e.section));
    const heads = all.filter((b) => b.node.type.name === 'heading');
    const h = heads.find((b) => flat(b.node.textContent) === want) || heads.find((b) => flat(b.node.textContent).includes(want));
    if (!h) throw new Error(`there is no heading “${e.section}”${heads.length ? ` (headings: ${heads.slice(0, 12).map((b) => `“${b.node.textContent.slice(0, 40)}”`).join(', ')})` : ' (the document has no headings)'}`);
    const next = all.find((b) => b.n > h.n && b.node.type.name === 'heading' && b.node.attrs.level <= h.node.attrs.level);
    return all.filter((b) => b.n >= h.n && (!next || b.n < next.n));
  }
  if (e.all !== undefined) {
    const kind = String(e.all);
    const level = /^heading([1-6])$/.exec(kind)?.[1];
    const got = all.filter((b) =>
      kind === 'everything' ? b.node.isTextblock : kind === 'headings' ? b.node.type.name === 'heading' : level ? b.node.type.name === 'heading' && b.node.attrs.level === Number(level) : kind === 'body' ? b.node.type.name === 'paragraph' && !b.item && !!b.node.textContent.trim() : false
    );
    if (!['everything', 'headings', 'body'].includes(kind) && !level) throw new Error('`all` is one of headings, heading1, heading2, heading3, body, everything');
    return got;
  }
  const from = Number(e.para);
  const to = e.to === undefined ? from : Number(e.to);
  if (!Number.isInteger(from) || !Number.isInteger(to)) throw new Error('give `para` (the ¶ number from read_document), `section` (a heading’s text) or `all`');
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  if (lo < 1 || hi > all.length) throw new Error(`there is no ¶${lo < 1 ? lo : hi}: the document has ¶1–¶${all.length}`);
  return all.filter((b) => b.n >= lo && b.n <= hi);
}

/** The whole nodes a run of blocks covers (a list item for a paragraph in a list; a list whose every item goes, whole). */
function whole(blocks: Block[]): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  const tops = new Map<number, Block[]>();
  for (const b of blocks) tops.set(b.top.pos, [...(tops.get(b.top.pos) || []), b]);
  for (const [pos, bs] of tops) {
    const top = bs[0].top.node;
    const items = bs.filter((b) => b.item);
    let inTop = 0;
    if (top !== bs[0].node) top.descendants((n) => (n.isTextblock ? (inTop++, false) : true));
    if (top === bs[0].node || bs.length >= inTop) out.push({ from: pos, to: pos + top.nodeSize });
    else if (items.length === bs.length) for (const b of items) out.push({ from: b.item!.pos, to: b.item!.pos + b.item!.node.nodeSize });
    else for (const b of bs) out.push({ from: b.pos, to: b.pos + b.node.nodeSize });
  }
  // (Each list item once, though it may hold more than one paragraph.)
  return out.filter((r, i) => out.findIndex((x) => x.from === r.from) === i).sort((a, b) => a.from - b.from);
}

const PARA_KEYS = ['style', 'align', 'line_spacing', 'first_line_indent', 'hanging_indent', 'left_indent'];
const MARK_KEYS = ['bold', 'italic', 'underline', 'strike', 'color', 'highlight', 'font', 'size'];

/** Text formatting over a range: the on/off marks, and colour, font and size merged into what each run already has. */
function styleText(tr: Transform, schema: Schema, from: number, to: number, p: any) {
  const marks = schema.marks;
  for (const [key, name] of [['bold', 'bold'], ['italic', 'italic'], ['underline', 'underline'], ['strike', 'strike']] as const) {
    if (p[key] === undefined || !marks[name]) continue;
    if (p[key]) tr.addMark(from, to, marks[name].create());
    else tr.removeMark(from, to, marks[name]);
  }
  if (p.highlight !== undefined && marks.highlight) {
    if (p.highlight) tr.addMark(from, to, marks.highlight.create({ color: p.highlight }));
    else tr.removeMark(from, to, marks.highlight);
  }
  const ts = marks.textStyle;
  if (ts && (p.color !== undefined || p.font !== undefined || p.size !== undefined)) {
    const runs: { from: number; to: number; had: Mark | undefined }[] = [];
    tr.doc.nodesBetween(from, to, (node, pos) => {
      if (node.isText) runs.push({ from: Math.max(from, pos), to: Math.min(to, pos + node.nodeSize), had: node.marks.find((m) => m.type === ts) });
    });
    for (const r of runs) {
      const attrs: Record<string, any> = { ...(r.had?.attrs || {}) };
      if (p.color !== undefined) attrs.color = p.color || null;
      if (p.font !== undefined) attrs.fontFamily = p.font || null;
      if (p.size !== undefined) attrs.fontSize = p.size ? `${p.size}pt` : null;
      if (Object.values(attrs).some((v) => v !== null && v !== undefined)) tr.addMark(r.from, r.to, ts.create(attrs));
      else tr.removeMark(r.from, r.to, ts);
    }
  }
}

/** Text in place of a range, in the formatting of the text it replaces (as typing over it would be). */
function putText(tr: Transform, schema: Schema, from: number, to: number, text: string) {
  const marks = to > from ? tr.doc.resolve(from + 1).marks() : tr.doc.resolve(from).marks();
  if (text) tr.replaceWith(from, to, schema.text(text, marks));
  else tr.delete(from, to);
}

/**
 * One edit, as steps on `tr` (which starts at the document the earlier edits left). `mapPos`: a place in the document
 * as it was read, in this one.
 */
function applyOne(ctx: DocBatchCtx, schema: Schema, tr: Transform, e: any, mapPos: (pos: number) => number): string {
  const doc = tr.doc;
  // (What is said back uses the ¶ numbers that were read, not where earlier edits in the list moved them to.)
  const said = (k: string, now: number) => e?.said?.[k] ?? now;
  const span = (blocks: Block[]) => (e?.section !== undefined || e?.all !== undefined ? `¶${blocks[0].n}${blocks.length > 1 ? `–¶${blocks[blocks.length - 1].n}` : ''}` : `¶${said('para', blocks[0].n)}${blocks.length > 1 ? `–¶${said('to', blocks[blocks.length - 1].n)}` : ''}`);
  const quoted = (quote: string) => {
    const r = ctx.findQuote(quote);
    if (!r) throw new Error(`“${quote.slice(0, 60)}” wasn’t found: copy it exactly from read_document`);
    return { from: mapPos(r.from), to: mapPos(r.to) };
  };
  const contentOf = (text: string) => {
    const got: any = ctx.parse(text);
    return got.content && got.openStart !== undefined ? (got.content as Fragment) : (got as Fragment);
  };
  switch (String(e?.op || '')) {
    case 'rewrite': {
      const blocks = target(doc, e, quoted);
      const text = String(e.text ?? '');
      if (!text.trim()) throw new Error('`text` is empty: use the delete edit to remove a paragraph');
      const lines = text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
      const plain = !/^(#{1,6}\s|[-*+]\s|\d+[.)]\s|>|\|)/m.test(text);
      // The same number of paragraphs: each keeps its own node (its style, indent, and its place in the Word file).
      if (plain && lines.length === blocks.length && blocks.every((b) => b.node.isTextblock)) {
        for (let i = blocks.length - 1; i >= 0; i--) {
          const b = blocks[i];
          putText(tr, schema, b.pos + 1, b.pos + b.node.nodeSize - 1, lines[i]);
        }
        return `Rewrote ${span(blocks)}.`;
      }
      const ranges = whole(blocks);
      const from = ranges[0].from;
      const to = ranges[ranges.length - 1].to;
      tr.replaceWith(from, to, contentOf(text));
      return `Rewrote ${span(blocks)} as ${plural(lines.length, 'paragraph')}.`;
    }
    case 'insert': {
      const text = String(e.text ?? '');
      if (!text.trim()) throw new Error('`text` is empty');
      const all = blocksOf(doc);
      let pos: number;
      let where: string;
      if (e.at === 'start' || e.before === 1 || e.after === 0) (pos = 0), (where = 'at the start');
      else if (e.at === 'end' || (e.after === undefined && e.before === undefined && e.section === undefined)) (pos = doc.content.size), (where = 'at the end');
      else if (e.section !== undefined) {
        const sec = target(doc, { section: e.section });
        const last = sec[sec.length - 1];
        pos = last.top.pos + last.top.node.nodeSize;
        where = `at the end of “${sec[0].node.textContent.slice(0, 40)}”`;
      } else {
        const n = Number(e.after ?? e.before);
        const b = all.find((x) => x.n === n);
        if (!b) throw new Error(`there is no ¶${n}: the document has ¶1–¶${all.length}`);
        pos = e.after !== undefined ? b.top.pos + b.top.node.nodeSize : b.top.pos;
        where = `${e.after !== undefined ? 'after' : 'before'} ¶${said(e.after !== undefined ? 'after' : 'before', n)}`;
      }
      const content = contentOf(text);
      // (An empty document's one empty line is taken by the text, not left above it.)
      if (doc.childCount === 1 && doc.firstChild!.isTextblock && !doc.firstChild!.content.size) tr.replaceWith(0, doc.content.size, content);
      else tr.insert(pos, content);
      return `Inserted ${plural(content.childCount, 'block')} ${where}.`;
    }
    case 'delete': {
      const blocks = target(doc, e, quoted);
      const ranges = whole(blocks);
      for (let i = ranges.length - 1; i >= 0; i--) tr.delete(ranges[i].from, ranges[i].to);
      // (A document is never left with nothing in it.)
      if (!tr.doc.childCount) tr.insert(0, schema.nodes.paragraph.create());
      return `Deleted ${span(blocks)}.`;
    }
    case 'join': {
      const [b] = target(doc, { para: e.para, quote: e.quote }, quoted);
      const end = b.pos + b.node.nodeSize;
      const next = doc.resolve(end).nodeAfter;
      if (!b.node.isTextblock || !next || !next.isTextblock) throw new Error(`there is no paragraph right after ¶${b.n} to join it with`);
      const space = b.node.textContent && next.textContent && !/\s$/.test(b.node.textContent) && !/^\s/.test(next.textContent);
      tr.join(end);
      if (space) tr.insert(end - 1, schema.text(' '));
      return `Joined ¶${said('para', b.n)} with the next one.`;
    }
    case 'style': {
      const hasPara = PARA_KEYS.some((k) => e[k] !== undefined);
      const hasText = MARK_KEYS.some((k) => e[k] !== undefined);
      if (!hasPara && !hasText) throw new Error('say what to change: style, align, line_spacing, an indent, bold, italic, underline, color, highlight, font or size');
      // A quoted phrase: the text's look goes on its letters only, paragraph settings on the paragraph holding it.
      const phrase = e.quote !== undefined && e.through_quote === undefined && e.para === undefined && e.section === undefined && e.all === undefined;
      if (phrase && hasText) {
        const r = quoted(String(e.quote));
        styleText(tr, schema, r.from, r.to, e);
        if (!hasPara) return 'Styled the passage.';
      }
      const blocks = target(doc, e, quoted).filter((b) => b.node.isTextblock);
      if (!blocks.length) return 'No paragraphs matched: nothing changed.';
      const { heading, paragraph } = schema.nodes;
      for (const b of blocks) {
        if (hasPara) {
          const attrs: Record<string, any> = { ...b.node.attrs };
          if (e.hanging_indent !== undefined) attrs.textIndent = e.hanging_indent ? -Math.abs(e.hanging_indent) : null;
          if (e.first_line_indent !== undefined) attrs.textIndent = e.first_line_indent;
          if (e.left_indent !== undefined) attrs.indent = Math.max(0, Math.min(8, Math.round(e.left_indent / 0.5)));
          if (e.line_spacing !== undefined) attrs.lineHeight = e.line_spacing ? String(e.line_spacing) : null;
          if (e.align !== undefined) attrs.textAlign = e.align;
          let type = b.node.type;
          const level = /^heading([1-6])$/.exec(String(e.style || ''))?.[1];
          if (e.style === 'normal') type = paragraph;
          else if (level) (type = heading), (attrs.level = Number(level));
          else if (e.style !== undefined) throw new Error('`style` is normal, heading1, heading2 or heading3');
          if (type !== heading) delete attrs.level;
          tr.setNodeMarkup(b.pos, type, Object.fromEntries(Object.entries(attrs).filter(([k]) => k in (type.spec.attrs || {}))));
        }
        if (hasText && !phrase) styleText(tr, schema, b.pos + 1, b.pos + b.node.nodeSize - 1, e);
      }
      return `Styled ${plural(blocks.length, 'paragraph')}.`;
    }
    case 'replace': {
      const find = String(e.find ?? '');
      if (!find) throw new Error('give `find`: the text to look for');
      const to = String(e.with ?? e.replace ?? '');
      const scope = e.para !== undefined || e.section !== undefined ? new Set(target(doc, e).map((b) => b.pos)) : null;
      const hits: { from: number; to: number }[] = [];
      const needle = e.match_case ? find : find.toLowerCase();
      doc.descendants((node, pos) => {
        if (!node.isTextblock) return true;
        if (scope && !scope.has(pos)) return false;
        // The paragraph's letters, each with its place; anything that isn't text (a citation, a picture) breaks a match.
        let text = '';
        const map: number[] = [];
        node.forEach((child, off) => {
          if (child.isText) for (let i = 0; i < child.text!.length; i++) (text += child.text![i]), map.push(pos + 1 + off + i);
          else (text += '\u0000'), map.push(-1);
        });
        const hay = e.match_case ? text : text.toLowerCase();
        for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + needle.length)) {
          if (e.whole_word && (/\w/.test(hay[i - 1] || '') || /\w/.test(hay[i + needle.length] || ''))) continue;
          hits.push({ from: map[i], to: map[i + needle.length - 1] + 1 });
        }
        return false;
      });
      const use = e.all === false ? hits.slice(0, 1) : hits;
      if (!use.length) throw new Error(`“${find.slice(0, 60)}” wasn’t found${scope ? ' there' : ''}`);
      for (let i = use.length - 1; i >= 0; i--) {
        putText(tr, schema, use[i].from, use[i].to, to);
      }
      return `Replaced ${plural(use.length, 'match', 'matches')}.`;
    }
    default:
      throw new Error(`there is no edit “${e?.op}” (rewrite, insert, delete, join, style, replace)`);
  }
}

/** A list of edits as one change. Each is tried; a failed one is named and leaves the others in. */
export function applyDocEdits(ctx: DocBatchCtx, edits: any[]): string {
  if (!Array.isArray(edits) || !edits.length) throw new Error('Give a list of edits: [{op: "rewrite", para: 4, text: "…"}, …].');
  const state = ctx.state();
  const tr = state.tr;
  // Paragraph numbers are the ones read_document gave, whatever the edits before them in this list did: an edit by
  // number is placed through the earlier ones (so "delete ¶3, rewrite ¶7" means the ¶7 that was read).
  const first = blocksOf(state.doc);
  const done: string[] = [];
  const failed: string[] = [];
  edits.forEach((e, i) => {
    try {
      // (Worked out apart and added only when the whole edit went through: an edit is made whole or not at all.)
      const one = new Transform(tr.doc);
      const text = applyOne(ctx, state.schema, one, renumber(first, tr, e), (pos) => tr.mapping.map(pos));
      for (const step of one.steps) tr.step(step);
      done.push(text);
    } catch (err: any) {
      failed.push(`Edit ${i + 1} (${e?.op}) FAILED: ${String(err?.message || err).replace(/\.+$/, '')}.`);
    }
  });
  if (failed.length === edits.length) throw new Error(`Nothing was changed.\n${failed.join('\n')}`);
  if (tr.docChanged) ctx.dispatch(tr);
  const said = done.length > 6 ? `${done.slice(0, 5).join(' ')} …and ${done.length - 5} more.` : done.join(' ');
  return failed.length ? `${done.length} of ${edits.length} edits made, ${failed.length} failed (redo only those):\n${failed.join('\n')}\nMade: ${said}` : `${plural(edits.length, 'edit')} made. ${said}`;
}

/** An edit's ¶ numbers, from the document as it was read to the document as the earlier edits left it. */
function renumber(first: Block[], tr: Transaction, e: any): any {
  if (!tr.steps.length || !e || typeof e !== 'object') return e;
  const now = blocksOf(tr.doc);
  const conv = (n: unknown, what: string) => {
    if (n === undefined || n === 0 || !Number.isInteger(n)) return n;
    const b = first.find((x) => x.n === n);
    if (!b) return n;
    // Step by step: a paragraph whose style changed is put back around its text (its start counts as replaced, the
    // place just inside it doesn't); one that was deleted or written over whole is gone either way.
    let pos = b.pos;
    let gone = false;
    for (const map of tr.mapping.maps) {
      const at = map.mapResult(pos, 1);
      const inside = map.mapResult(pos + 1, 1);
      if (!at.deleted) pos = at.pos;
      else if (!inside.deleted) pos = inside.pos - 1;
      else gone = true;
      if (gone) break;
    }
    const hit = gone ? undefined : now.find((x) => x.pos === pos);
    if (!hit) throw new Error(`¶${n} (${what}) was removed by an earlier edit in this list`);
    return hit.n;
  };
  const out = { ...e, said: { para: e.para, to: e.to, after: e.after, before: e.before } };
  for (const k of ['para', 'to', 'after', 'before']) if (out[k] !== undefined) out[k] = conv(out[k], k);
  return out;
}

const EDIT_OPS =
  '{op:"rewrite", para, to?, text} (replace those paragraphs’ text; the same number of lines keeps each paragraph’s formatting), ' +
  '{op:"insert", after: ¶ | before: ¶ | at: "start"|"end" | section: "heading text", text} (Markdown: paragraphs, # headings, lists, tables), ' +
  '{op:"delete", para, to?}, {op:"join", para} (with the paragraph after it), ' +
  'Any of these takes `quote` (exact text from one paragraph; with `through_quote` for a run of paragraphs) in place of `para`. ' +
  '{op:"style", para, to? | section | all: "headings"|"heading1"|"heading2"|"heading3"|"body"|"everything" | quote (the text’s look goes on just those words), style?: "normal"|"heading1"|"heading2"|"heading3", align?, line_spacing?, first_line_indent?, hanging_indent?, left_indent? (inches), bold?, italic?, underline?, strike?, color?, highlight?, font?, size? (points)}, ' +
  '{op:"replace", find, with, all? (default true), match_case?, whole_word?, para?/to?/section? to stay inside those}';

/** The document's batch tools. `wrap`: how an edit runs in this editor (as the AI's own edit, tracked when that is on). */
export function docBatchTools(ctx: DocBatchCtx, wrap: <T>(fn: () => T) => T = (fn) => fn()): AssistantTool[] {
  const tags = ['document', 'editor', 'batch'];
  return [
    {
      name: 'apply_edits',
      title: 'Edit the document',
      pinned: true,
      tags,
      description:
        'Change the document: every edit you have ready, in one call and one undo step. Paragraphs are named by the ¶ numbers read_document shows (they stay the numbers you read for the whole list, whatever earlier edits in it add or remove), or by a heading’s text for its whole section. Use it for any rewrite, insert, delete, restyle or replacement; never send edits one at a time. Each edit is one of:\n' +
        `${EDIT_OPS}.\n` +
        'A section is its heading and everything under it up to the next heading of the same level. The result says what each edit did and names any that failed (the rest are still made): don’t read the document back to check.',
      input_schema: { type: 'object', properties: { edits: { type: 'array', items: { type: 'object', properties: { op: { type: 'string' } }, required: ['op'] } } }, required: ['edits'] },
      run: ({ edits }) => wrap(() => applyDocEdits(ctx, edits))
    },
    {
      name: 'find_replace',
      title: 'Find and replace',
      tags,
      description: 'Replace a word or phrase everywhere in the document in one call (or only inside `section`, or ¶ `para` through `to`). Formatting around it stays. Returns how many were replaced.',
      input_schema: { type: 'object', properties: { find: { type: 'string' }, replace: { type: 'string' }, match_case: { type: 'boolean' }, whole_word: { type: 'boolean' }, section: { type: 'string' }, para: { type: 'integer' }, to: { type: 'integer' } }, required: ['find', 'replace'] },
      run: (p) => wrap(() => applyDocEdits(ctx, [{ ...p, op: 'replace', with: p.replace }]).replace(/^1 edit made\. /, ''))
    }
  ];
}
