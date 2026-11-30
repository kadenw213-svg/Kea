// A plain-text stand-in for Kea's document editor, for the AI quality checks: paragraphs and headings, with the
// editor hooks the sidebar's tools call (read, replace an exact quote, insert, replace the selection, comments,
// delete). Quotes are matched the way the real editor does (src/editors/doc/aiHooks.ts findQuote, exact): whitespace
// and quote styles don't matter, case doesn't matter, and a quote must sit inside one paragraph.

const norm = (s) => String(s).replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim().toLowerCase();

/** Find `quote` in one block: { block, start, end } in that block's own characters, or null. */
function locate(blocks, quote) {
  const target = norm(quote).replace(/^["'“”]+|["'“”…]+$/g, '');
  if (target.length < 6) return null;
  for (let b = 0; b < blocks.length; b++) {
    const raw = blocks[b].text;
    let text = '';
    const map = [];
    for (let i = 0; i < raw.length; i++) {
      const n = /\s/.test(raw[i]) ? ' ' : raw[i].replace(/[‘’]/, "'").replace(/[“”]/, '"').toLowerCase();
      if (n === ' ' && text.endsWith(' ')) continue;
      text += n;
      map.push(i);
    }
    const idx = text.indexOf(target);
    if (idx >= 0) return { block: b, start: map[idx], end: map[idx + target.length - 1] + 1 };
  }
  return null;
}

/** Markdown-ish text to blocks ("# x" headings, blank-line paragraphs). */
export function blocksOf(md) {
  return String(md)
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => (/^#{1,6} /.test(p) ? { type: 'heading', level: p.match(/^#+/)[0].length, text: p.replace(/^#{1,6} /, '') } : { type: 'p', text: p }));
}

export function createDoc(md, { name = 'Document', selection = null } = {}) {
  const blocks = blocksOf(md);
  const comments = [];
  const log = [];
  // The selection: a quote inside one paragraph (what the student highlighted).
  let sel = selection ? locate(blocks, selection) : null;
  const text = () => blocks.map((b) => (b.type === 'heading' ? `# ${b.text}` : b.text)).join('\n\n');
  const hooks = {
    noun: 'document',
    context: () => `[Open document: ${name}]`,
    async getDocument() {
      const sections = blocks.map((b, i) => ({ id: `b${i}`, label: b.type === 'heading' ? b.text.slice(0, 60) : `Paragraph ${i + 1}`, text: b.text }));
      // (What the real editor gives (src/editors/doc/aiReview.ts annotatedText): the page line, then one numbered line
      // per paragraph, headings tagged. Without it the outline-style fallback repeats each heading as a label.)
      const open = comments.length;
      const annotated = [
        `[Page: Letter, margins 1 in. Body text: Times New Roman 12 pt, line spacing 2, first-line indent 0.5 in, 0 pt after each paragraph. Citation style APA 7th, 0 sources. ${open} open comment${open === 1 ? '' : 's'}.]`,
        '[Each ¶ line is one paragraph; text in [brackets] describes it and is not part of the text, so quote only what follows.]',
        '',
        ...blocks.map((b, i) => `¶${i + 1} ${b.type === 'heading' ? `[Heading ${b.level || 1}] ` : ''}${b.text}`)
      ].join('\n');
      return { full: sections.map((s) => s.text).join('\n\n'), sections, annotated };
    },
    replaceQuote(quote, replacement) {
      const r = locate(blocks, quote);
      if (!r) return (log.push({ op: 'replace', ok: false, quote }), false);
      const b = blocks[r.block];
      let end = r.end;
      const last = String(replacement).trim().slice(-1);
      if (/[.!?;:,]/.test(last) && b.text[end] === last) end += 1;
      const parts = String(replacement).trim().split(/\n\s*\n/);
      const before = b.text.slice(0, r.start), after = b.text.slice(end);
      if (parts.length === 1) b.text = before + parts[0] + after;
      else blocks.splice(r.block, 1, ...blocksOf([before + parts[0], ...parts.slice(1, -1), parts[parts.length - 1] + after].join('\n\n')));
      log.push({ op: 'replace', ok: true, quote, replacement });
      return true;
    },
    insertText(md) {
      const at = sel ? sel.block + 1 : blocks.length;
      blocks.splice(at, 0, ...blocksOf(md));
      log.push({ op: 'insert', ok: true, text: md });
      return true;
    },
    replaceSelection(t) {
      if (!sel) return (log.push({ op: 'replaceSelection', ok: false }), false);
      const b = blocks[sel.block];
      b.text = b.text.slice(0, sel.start) + String(t).trim() + b.text.slice(sel.end);
      log.push({ op: 'replaceSelection', ok: true, text: t });
      sel = null;
      return true;
    },
    reveal: (quote) => !!locate(blocks, quote)
  };
  /** The document's own tools (comments, delete) run here; the rest of its formatting tools are recorded only. */
  const own = {
    add_comment(c) {
      if (!locate(blocks, c.quote)) throw new Error('That text wasn’t found. Copy the passage exactly.');
      comments.push({ quote: c.quote, comment: c.comment, criterion: c.criterion, kind: c.kind, rewrite: c.rewrite });
      return 'Commented.';
    },
    add_comments({ comments: list }) {
      if (!Array.isArray(list) || !list.length) throw new Error('Give a list of comments.');
      const lines = [];
      let failed = 0;
      list.forEach((c, i) => {
        try {
          own.add_comment(c);
          lines.push(`${i + 1}. Commented.`);
        } catch (e) {
          failed++;
          lines.push(`${i + 1}. FAILED: ${e.message}`);
        }
      });
      const report = `${list.length - failed} of ${list.length} comments added.\n${lines.join('\n')}`;
      if (failed === list.length) throw new Error(report);
      return report;
    },
    list_comments: () => (comments.length ? comments.map((c, i) => `${i + 1}. on “${c.quote}”: ${c.comment}`).join('\n') : 'No comments.'),
    delete_text({ quote, whole_paragraphs }) {
      const r = locate(blocks, quote);
      if (!r) throw new Error('That text wasn’t found.');
      if (whole_paragraphs) blocks.splice(r.block, 1);
      else blocks[r.block].text = (blocks[r.block].text.slice(0, r.start) + blocks[r.block].text.slice(r.end)).replace(/ {2,}/g, ' ');
      log.push({ op: 'delete', ok: true, quote });
      return 'Deleted.';
    },
    update_file_notes: ({ notes }) => (log.push({ op: 'notes', notes }), 'Saved.')
  };
  return { hooks, own, comments, log, text, blocks };
}
