// A tiny MCP server (stdio) for the scout check: Claude Code calls these tools the way it calls Kea's own tools on the
// person's plan. One server per run, started by Claude Code from scout.mjs's --mcp-config:
//   node simMcp.mjs <spec.json>
// spec: { bundle, mode: 'main' | 'scout', doc, name, selection?, cards?, state }
// - main: the sidebar's real document tools on a simulated document (simDoc.mjs), plus open_card and save_card when
//   `cards` (the scout side). After every call the document, comments and calls are written to `state` (JSON).
// - scout: the scout's three tools (search, read_card, read_part) over the document's map cards.
import fs from 'node:fs';
import readline from 'node:readline';
import { createRequire } from 'node:module';
import { createDoc } from './simDoc.mjs';

const require = createRequire(import.meta.url);
const spec = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const E = require(spec.bundle);
const C = E.Cards;
const sim = createDoc(spec.doc, { name: spec.name, selection: spec.selection || null });
const calls = [];
const saved = [];
const d0 = await sim.hooks.getDocument();
const world = () => sim.hooks.getDocument().then((d) => {
  const parts = C.docParts(d.sections);
  return { parts, cards: [...C.markStale(saved, parts, 'doc'), ...C.partCards(parts)] };
});

/** name -> { description, input_schema, run(input) } */
const tools = new Map();
if (spec.mode === 'scout') {
  const parts = C.docParts(d0.sections);
  const w = { parts, cards: C.partCards(parts) };
  for (const t of C.SCOUT_TOOLS) tools.set(t.name, { ...t, run: (i) => C.scoutTool(w, t.name, i || {}) });
} else {
  // (As scripts/ai-eval/sidebar.mjs runs them: the editor's own simulated tools, the generic ones for real, the rest
  // recorded only.)
  for (const t of E.docToolList(sim.hooks)) {
    const own = sim.own[t.name];
    const generic = ['read_document', 'replace_text', 'insert_text', 'replace_selection', 'show_in_document'].includes(t.name);
    const run = own
      ? (i) => own(i || {})
      : generic
        ? (i) => t.run(i || {})
        : (i) => {
            if (/^(window_|class_|find_|verify_|look$|design_guide|find_assignment)/.test(t.name)) throw new Error('Not available here.');
            sim.log.push({ op: t.name, ok: true, input: i });
            return 'Done.';
          };
    tools.set(t.name, { name: t.name, description: t.description, input_schema: t.input_schema, run });
  }
  tools.set('apply_edits', {
    ...tools.get('apply_edits'),
    async run({ edits } = {}) {
      const lines = [];
      for (const [i, e] of (edits || []).entries()) {
        const f = tools.get(e?.tool);
        try {
          lines.push(`${i + 1}. ${e.tool}: ${await f.run(e.input || {})}`);
        } catch (err) {
          lines.push(`${i + 1}. ${e?.tool} FAILED: ${err.message}`);
        }
      }
      return lines.join('\n');
    }
  });
  if (spec.cards) {
    // (The same descriptions and behaviour as src/lib/contextCards.ts, over the simulated document.)
    tools.set('open_card', { ...C.OPEN_CARD, run: async ({ ids } = {}) => C.openCards((await world()).cards, ids) });
    tools.set('save_card', {
      ...C.SAVE_CARD,
      async run(input = {}) {
        const w = await world();
        const card = C.knowledgeCard(input, w.parts, saved, '2026-12-03', 'doc');
        const at = saved.findIndex((c) => c.id === card.id);
        if (at >= 0) saved[at] = card;
        else saved.push(card);
        return `Saved as ${card.id}. It’s in the directory from now on.`;
      }
    });
  }
}

const writeState = () => {
  if (spec.state) fs.writeFileSync(spec.state, JSON.stringify({ text: sim.text(), comments: sim.comments, log: sim.log, calls, saved }));
};
writeState();

const out = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', async (line) => {
  let m;
  try {
    m = JSON.parse(line);
  } catch {
    return;
  }
  if (m.id === undefined) return; // (notifications)
  const reply = (result) => out({ jsonrpc: '2.0', id: m.id, result });
  if (m.method === 'initialize') return reply({ protocolVersion: m.params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'kea', version: '1.0.0' } });
  if (m.method === 'ping') return reply({});
  if (m.method === 'tools/list') return reply({ tools: [...tools.values()].map((t) => ({ name: t.name, description: t.description, inputSchema: t.input_schema })) });
  if (m.method === 'tools/call') {
    const t = tools.get(m.params?.name);
    const input = m.params?.arguments || {};
    let text;
    let isError = false;
    try {
      if (!t) throw new Error(`No tool named ${m.params?.name}.`);
      const bad = E.invalid ? E.invalid(t, input) : null;
      if (bad) throw new Error(`INVALID_INPUT: ${bad}`);
      text = String((await t.run(input)) ?? 'Done.');
    } catch (err) {
      text = String(err?.message || err);
      isError = true;
    }
    calls.push({ name: m.params?.name, input, ok: !isError, chars: text.length });
    writeState();
    return reply({ content: [{ type: 'text', text }], ...(isError ? { isError: true } : {}) });
  }
  out({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `Unknown method ${m.method}` } });
});
