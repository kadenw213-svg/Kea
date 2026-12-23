// Pipelines: Module steps saved before the editors' batch edits (Kea 0.199).

/**
 * A step saved by a Kea before 0.199 names actions that have since become batch edits. It still runs: the same
 * change, as the action that makes it now. `has`: the actions the editor offers.
 */
export function currentAction(tool: string, input: any, has: string[] = []): { tool: string; input: any } {
  const p = input && typeof input === 'object' ? input : {};
  const edit = (e: Record<string, unknown>) => ({ tool: 'apply_edits', input: { edits: [e] } });
  switch (tool) {
    case 'set_cells':
      return { tool: 'set_range', input: { range: p.start, values: p.rows, sheet: p.sheet } };
    case 'format_text': {
      const { heading, ...rest } = p;
      return edit({ ...rest, op: 'style', ...(heading === undefined ? {} : { style: heading ? `heading${heading}` : 'normal' }) });
    }
    case 'format_paragraphs': {
      const { all_body, ...rest } = p;
      return edit({ ...rest, op: 'style', ...(all_body ? { all: 'body', quote: undefined, through_quote: undefined } : {}) });
    }
    case 'delete_text':
      return p.whole_paragraphs || p.through_quote ? edit({ op: 'delete', quote: p.quote, through_quote: p.through_quote }) : edit({ op: 'replace', find: p.quote, with: '', all: false });
    case 'join_paragraphs':
      return edit({ op: 'join', quote: p.quote });
    default:
      // (A presentation's slide and element edits are kinds of its apply_edits now.)
      return !has.includes(tool) && has.includes('apply_edits') ? edit({ ...p, op: tool }) : { tool, input };
  }
}
