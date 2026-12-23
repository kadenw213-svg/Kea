// The AI's batch tool for a presentation: every edit it has ready (new slides, their text, boxes, shapes, pictures,
// moves, restyles, replacements) in one call and one undo step. The slide and element edits that used to be a tool
// each are its kinds of edit now; what is left beside it is what reads or shows (check_design, describe_slide,
// go_to_slide) and the page size. read_document lists every element with its id, so an edit needs no second read.
// (Owner, 2026-12-22: common edits take one or two tool calls; results stay short; no read-back after a write.)
import type { AssistantTool } from '../../store';
import type { Deck, El } from './model';

/** The edits that are kinds of apply_edits (each was a tool of its own before Kea 0.199). */
export const SLIDE_EDITS = ['add_slide', 'set_slide', 'delete_slide', 'move_slide', 'add_text_box', 'add_shape', 'add_image', 'update_element', 'arrange_element', 'delete_element', 'set_background'];

export interface SlidesBatchCtx {
  get(): Deck;
  commit(d: Deck): void;
  /** Between these, every commit is part of one undo step. */
  begin(): void;
  end(): void;
}

const decode = (s: string) => s.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const encode = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** A text box's words, one line per paragraph or bullet. */
export const plainText = (html: string) =>
  decode(html.replace(/<\/(p|li|div)>|<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ''))
    .replace(/\n{2,}/g, '\n')
    .trim();
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The deck as the AI reads it: every slide's elements back to front, with the ids and places an edit names. */
export function deckText(d: Deck): string {
  const r = Math.round;
  const out = [`[Presentation: ${d.slides.length} ${d.slides.length === 1 ? 'slide' : 'slides'}, ${d.w} × ${d.h} pt, font ${d.font}. Each element line starts with its id; text in [brackets] describes it and is not part of the text.]`];
  d.slides.forEach((s, i) => {
    out.push('', `Slide ${i + 1} [background ${s.bg}]:`);
    for (const e of s.els) {
      if (e.locked) continue;
      const what = e.role || (e.type === 'shape' ? e.shape || 'shape' : e.type === 'image' ? 'picture' : 'text');
      const look = e.html !== undefined ? `, ${e.size || 18}pt${e.color ? ` ${e.color}` : ''}${e.font ? ` ${e.font}` : ''}` : '';
      const text = e.html !== undefined ? ` ${plainText(e.html).replace(/\n/g, ' / ')}` : '';
      out.push(`${e.id} [${what}, at ${r(e.x)},${r(e.y)} size ${r(e.w)}×${r(e.h)}${look}${e.fill ? `, fill ${e.fill}` : ''}]${text}`);
    }
    if (s.notes) out.push(`Speaker notes: ${s.notes}`);
  });
  return out.join('\n');
}

/** Replace in the words of a text box, leaving its tags (and so its formatting) alone. */
export function replaceInHtml(html: string, find: string, to: string, o: { match_case?: boolean; whole_word?: boolean } = {}): { html: string; n: number } {
  const esc = find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(o.whole_word ? `(?<!\\w)${esc}(?!\\w)` : esc, o.match_case ? 'g' : 'gi');
  let n = 0;
  const out = html
    .split(/(<[^>]+>)/)
    .map((part, i) => (i % 2 ? part : encode(decode(part).replace(re, () => (n++, to)))))
    .join('');
  return { html: n ? out : html, n };
}

/** A text box's own letter styling taken out where an edit sets it for the whole box (so the new size, colour or font shows). */
function unstyle(html: string, p: { size?: unknown; color?: unknown; font?: unknown }): string {
  return html.replace(/ style="([^"]*)"/g, (_m, st: string) => {
    const kept = st
      .split(';')
      .map((x) => x.trim())
      .filter((x) => x && !(p.size !== undefined && /^font-size\s*:/i.test(x)) && !(p.color !== undefined && /^color\s*:/i.test(x)) && !(p.font !== undefined && /^font-family\s*:/i.test(x)));
    return kept.length ? ` style="${kept.join(';')}"` : '';
  });
}

const field = (name: string, s: any, required: string[]) => `${name}${required.includes(name) ? '' : '?'}${Array.isArray(s?.enum) ? `: ${s.enum.join('|')}` : ''}`;
const summary = (t: AssistantTool) => {
  const props = (t.input_schema as any)?.properties || {};
  const required = ((t.input_schema as any)?.required || []) as string[];
  return `- ${t.name} {${Object.keys(props).map((k) => field(k, props[k], required)).join(', ')}}: ${t.description}`;
};

/**
 * The presentation's tools: apply_edits in front, with the slide and element edits folded into it, then the tools
 * that read, show or set up.
 */
export function slidesBatchTools(tools: AssistantTool[], ctx: SlidesBatchCtx): AssistantTool[] {
  const edits = tools.filter((t) => SLIDE_EDITS.includes(t.name));
  const rest = tools.filter((t) => !SLIDE_EDITS.includes(t.name));
  const tags = ['presentation', 'slides', 'editor', 'batch'];

  const slideOf = (n: unknown) => {
    const d = ctx.get();
    if (!Number.isInteger(n) || (n as number) < 1 || (n as number) > d.slides.length) throw new Error(`there's no slide ${n}; the deck has ${d.slides.length}`);
    return (n as number) - 1;
  };
  const replace = (p: any): string => {
    const find = String(p.find ?? '');
    if (!find) throw new Error('give `find`: the text to look for');
    const to = String(p.with ?? p.replace ?? '');
    const only = p.slide === undefined ? -1 : slideOf(p.slide);
    const d = ctx.get();
    let n = 0;
    const where = new Set<number>();
    const slides = d.slides.map((s, i) => {
      if (only >= 0 && i !== only) return s;
      const els = s.els.map((e) => {
        if (e.html === undefined || e.locked) return e;
        const r = replaceInHtml(e.html, find, to, p);
        if (!r.n) return e;
        n += r.n;
        where.add(i);
        return { ...e, html: r.html };
      });
      const notes = replaceInHtml(encode(s.notes || ''), find, to, p);
      if (notes.n) (n += notes.n), where.add(i);
      return where.has(i) ? { ...s, els, notes: notes.n ? decode(notes.html) : s.notes } : s;
    });
    if (!n) throw new Error(`“${find.slice(0, 60)}” wasn’t found${only >= 0 ? ` on slide ${only + 1}` : ''}`);
    ctx.commit({ ...d, slides });
    return `Replaced ${plural(n, 'match', 'matches')} on ${plural(where.size, 'slide')}.`;
  };
  const style = (p: any): string => {
    const role = String(p.role || '');
    if (!['title', 'body', 'subtitle', 'text', 'all'].includes(role)) throw new Error('`role` is title, body, subtitle, text (boxes that are none of those) or all');
    const keys = ['size', 'color', 'font', 'bold', 'italic', 'align', 'valign', 'fill'];
    if (!keys.some((k) => p[k] !== undefined)) throw new Error('say what to change: size, color, font, bold, italic, align, valign or fill');
    const only = p.slide === undefined ? -1 : slideOf(p.slide);
    const d = ctx.get();
    let n = 0;
    const para = (html: string) => {
      let h = unstyle(html, p);
      if (p.bold !== undefined) h = h.replace(/<\/?(b|strong)>/gi, '');
      if (p.italic !== undefined) h = h.replace(/<\/?(i|em)>/gi, '');
      if (p.bold) h = h.replace(/<(p|li)([^>]*)>/g, '<$1$2><b>').replace(/<\/(p|li)>/g, '</b></$1>');
      if (p.italic) h = h.replace(/<(p|li)([^>]*)>/g, '<$1$2><i>').replace(/<\/(p|li)>/g, '</i></$1>');
      if (p.align !== undefined) {
        h = h.replace(/<(p|li)( style="([^"]*)")?>/g, (_m, tag, _s, st = '') => {
          const kept = String(st).split(';').map((x) => x.trim()).filter((x) => x && !/^text-align\s*:/i.test(x));
          if (p.align !== 'left') kept.push(`text-align:${p.align}`);
          return kept.length ? `<${tag} style="${kept.join(';')}">` : `<${tag}>`;
        });
      }
      return h;
    };
    const slides = d.slides.map((s, i) => {
      if (only >= 0 && i !== only) return s;
      let hit = false;
      const els = s.els.map((e): El => {
        if (e.html === undefined || e.locked || !(role === 'all' || (role === 'text' ? !e.role : e.role === role))) return e;
        hit = true;
        n++;
        return {
          ...e,
          html: para(e.html),
          ...(p.size !== undefined ? { size: Number(p.size) } : {}),
          ...(p.color !== undefined ? { color: String(p.color) } : {}),
          ...(p.font !== undefined ? { font: String(p.font) } : {}),
          ...(p.valign !== undefined ? { valign: p.valign } : {}),
          ...(p.fill !== undefined ? { fill: p.fill || null, ...(p.fill && (!e.shape || e.shape === 'none') ? { shape: 'rect' as const } : {}) } : {})
        };
      });
      return hit ? { ...s, els } : s;
    });
    if (!n) return `No ${role === 'all' ? 'text boxes' : `${role} boxes`} matched: nothing changed.`;
    ctx.commit({ ...d, slides });
    return `Restyled ${plural(n, 'text box', 'text boxes')}.`;
  };

  const batch: AssistantTool = {
    name: 'apply_edits',
    title: 'Edit the presentation',
    pinned: true,
    tags,
    description:
      'Change the presentation: every edit you have ready, in one call and one undo step (a whole layout, several slides and their text, a restyle of every title). Work the change out first and send it once; never one element at a time. Each edit is {op, …its fields}, run in order:\n' +
      `${edits.map(summary).join('\n')}\n` +
      '- style {role: title|body|subtitle|text|all, slide?, size?, color?, font?, bold?, italic?, align?, valign?, fill?}: restyle every box of that kind in the deck (or on one slide) at once, e.g. every title.\n' +
      '- replace {find, with, slide?, match_case?, whole_word?}: replace a word or phrase in every slide’s text and speaker notes (or on one slide); formatting stays.\n' +
      'Shared fields: slide is a slide number from 1 (default: the slide you last worked on); x, y, w, h are in points from the slide’s top-left; ids are the ones read_document and describe_slide show. An edit that adds an element can carry `as: "name"`, and later edits in the same list use that name as the id. The result says what each edit did (with new ids) and names any that failed, while the rest are still made: don’t read the deck back to check; look once at the end of a design pass.',
    input_schema: { type: 'object', properties: { edits: { type: 'array', items: { type: 'object', properties: { op: { type: 'string' } }, required: ['op'] } } }, required: ['edits'] },
    async run({ edits: list }) {
      if (!Array.isArray(list) || !list.length) throw new Error('Give a list of edits: [{op: "set_slide", slide: 2, title: "…"}, …].');
      const done: string[] = [];
      const failed: string[] = [];
      const named = new Map<string, string>();
      ctx.begin();
      try {
        for (let i = 0; i < list.length; i++) {
          const { op, as, ...input } = (list[i] || {}) as Record<string, any>;
          try {
            if (typeof input.id === 'string' && named.has(input.id)) input.id = named.get(input.id);
            const before = new Set(ctx.get().slides.flatMap((s) => s.els.map((e) => e.id)));
            const tool = edits.find((t) => t.name === op);
            if (op === 'replace') done.push(replace(input));
            else if (op === 'style') done.push(style(input));
            else if (tool) done.push(String((await tool.run(input)) ?? 'Done.'));
            else throw new Error(`there is no edit “${op}” (${[...edits.map((t) => t.name), 'style', 'replace'].join(', ')})`);
            if (typeof as === 'string' && as) {
              const made = ctx.get().slides.flatMap((s) => s.els).find((e) => !before.has(e.id));
              if (made) named.set(as, made.id);
            }
          } catch (err: any) {
            failed.push(`Edit ${i + 1} (${op}) FAILED: ${String(err?.message || err).replace(/\.+$/, '')}.`);
          }
        }
      } finally {
        ctx.end();
      }
      if (failed.length === list.length) throw new Error(`Nothing was changed.\n${failed.join('\n')}`);
      return failed.length ? `${done.length} of ${list.length} edits made, ${failed.length} failed (redo only those):\n${failed.join('\n')}\nMade: ${done.join(' ')}` : `${plural(list.length, 'edit')} made. ${done.join(' ')}`;
    }
  };
  const findReplace: AssistantTool = {
    name: 'find_replace',
    title: 'Find and replace',
    tags,
    description: 'Replace a word or phrase in every slide’s text and speaker notes in one call (or only on `slide`). Formatting stays. Returns how many were replaced.',
    input_schema: { type: 'object', properties: { find: { type: 'string' }, replace: { type: 'string' }, slide: { type: 'integer' }, match_case: { type: 'boolean' }, whole_word: { type: 'boolean' } }, required: ['find', 'replace'] },
    run: (p) => replace({ ...p, with: p.replace })
  };
  return [batch, findReplace, ...rest.map((t) => ({ ...t, tags: t.tags || ['presentation', 'slides', 'editor'] }))];
}
