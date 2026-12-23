// What an AI request is made of (Kea 0.126): sizes and counts by part, never the text. The same measurement as KeaC's
// server/lib/aiShape.mjs (the relay measures its own calls; Kea measures calls on the person's own key): keep them alike.
// test/assistant/aiShape.test.mjs checks both.
'use strict';

const len = (v) => (typeof v === 'string' ? v.length : v == null ? 0 : JSON.stringify(v).length);
const textOf = (c) => (typeof c === 'string' ? c.length : Array.isArray(c) ? c.reduce((n, b) => n + (b?.type === 'text' ? len(b.text) : 0), 0) : 0);

/** The shape of a Messages API request body: sizes (characters) and counts by part. */
function shapeOf(body) {
  const s = {
    system: 0, tools: 0, toolCount: 0, messages: 0, turns: 0,
    userText: 0, lastUserText: 0, assistantText: 0, thinking: 0, toolUse: 0, toolResults: 0,
    images: 0, imageBytes: 0, documents: 0, documentBytes: 0, cacheMarks: 0,
    byTool: {}, // tool name → { results, chars, biggest }
    biggestTools: [], // the 8 largest tool definitions: [name, chars]
  };
  const sys = body?.system;
  s.system = typeof sys === 'string' ? sys.length : Array.isArray(sys) ? sys.reduce((n, b) => n + len(b?.text), 0) : 0;
  if (Array.isArray(sys)) s.cacheMarks += sys.filter((b) => b?.cache_control).length;
  if (body?.cache_control) s.cacheMarks++; // top-level (automatic) caching, counted as KeaC does
  if (Array.isArray(body?.tools)) {
    s.toolCount = body.tools.length;
    const sizes = body.tools.map((t) => [String(t?.name || '?').slice(0, 60), len(t)]);
    s.tools = sizes.reduce((n, [, c]) => n + c, 0);
    s.biggestTools = sizes.sort((a, b) => b[1] - a[1]).slice(0, 8);
    s.cacheMarks += body.tools.filter((t) => t?.cache_control).length;
  }
  const msgs = Array.isArray(body?.messages) ? body.messages : [];
  s.messages = msgs.length;
  // Tool results name their call by id: which tool each id was.
  const nameOf = new Map();
  let lastUser = -1;
  msgs.forEach((m, i) => {
    if (m?.role === 'user' && (typeof m.content === 'string' || (Array.isArray(m.content) && m.content.some((b) => b?.type === 'text')))) lastUser = i;
  });
  msgs.forEach((m, i) => {
    const blocks = typeof m?.content === 'string' ? [{ type: 'text', text: m.content }] : Array.isArray(m?.content) ? m.content : [];
    if (m?.role === 'user' && blocks.some((b) => b?.type === 'text')) s.turns++;
    for (const b of blocks) {
      if (!b || typeof b !== 'object') continue;
      if (b.cache_control) s.cacheMarks++;
      switch (b.type) {
        case 'text':
          if (m.role === 'assistant') s.assistantText += len(b.text);
          else {
            s.userText += len(b.text);
            if (i === lastUser) s.lastUserText += len(b.text);
          }
          break;
        case 'thinking':
          s.thinking += len(b.thinking);
          break;
        case 'redacted_thinking':
          s.thinking += len(b.data);
          break;
        case 'tool_use':
          nameOf.set(b.id, String(b.name || '?').slice(0, 60));
          s.toolUse += len(b.input);
          break;
        case 'tool_result': {
          const c = typeof b.content === 'string' ? b.content.length : textOf(b.content);
          if (Array.isArray(b.content)) for (const x of b.content) if (x?.type === 'image') (s.images++, (s.imageBytes += len(x.source?.data)));
          s.toolResults += c;
          const t = (s.byTool[nameOf.get(b.tool_use_id) || '?'] ??= { results: 0, chars: 0, biggest: 0 });
          t.results++;
          t.chars += c;
          t.biggest = Math.max(t.biggest, c);
          break;
        }
        case 'image':
          s.images++;
          s.imageBytes += len(b.source?.data);
          break;
        case 'document':
          s.documents++;
          s.documentBytes += len(b.source?.data) || len(b.source?.content);
          break;
      }
    }
  });
  return s;
}

/** The shape, small enough to keep with every call: zero parts left out, the tool table capped at 20 tools. */
function compactShape(s) {
  const out = {};
  for (const [k, v] of Object.entries(s)) {
    if (k === 'byTool') {
      const top = Object.entries(v).sort((a, b) => b[1].chars - a[1].chars).slice(0, 20);
      if (top.length) out.byTool = Object.fromEntries(top);
    } else if (Array.isArray(v) ? v.length : v) out[k] = v;
  }
  return out;
}

module.exports = { shapeOf, compactShape };
