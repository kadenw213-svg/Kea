// Pipelines: the Code step (Kea 0.133). JavaScript the person (or the AI) writes, run in a locked-down worker with a time
// limit (core/connect/sandbox.ts explains the mechanism). Once with all items (return the items to pass on) or once for each item
// (return that item's new values; nothing returned keeps it). Pure apart from the sandbox host, so tests run it.
import { registerSpec } from '../specs';
import { registerRun } from '../engine';
import { runSandboxed } from '../../../../src/core/packs/api/sandbox';

export const CODE_EXAMPLE = `// items: every item coming in ({ json, text, files }). Return the items to pass on.
// For example, add a total to each one:
return items.map((item) => ({ ...item.json, total: (item.json.price || 0) * (item.json.qty || 1) }));`;

registerSpec({
  type: 'code',
  title: 'Run code (JavaScript)',
  what: 'Runs JavaScript on the items, for anything the other steps can’t do. It runs in a sealed-off sandbox: no files, no internet, no access to Kea, and a time limit. With all items: `items` is the list; return the items to pass on. For each item: `item` / `$json` is the one item; return its new values (or nothing to keep it). console.log shows in the run log.',
  icon: 'Code',
  category: 'data',
  inputs: [{ id: 'in', label: 'In' }],
  outputs: [{ id: 'out', label: 'Out' }],
  fields: [
    { key: 'code', type: 'code', label: 'JavaScript', default: CODE_EXAMPLE, required: true },
    { key: 'each', type: 'toggle', label: 'Run it once for each item', default: false, help: 'Off: once, with every item in `items`.' }
  ],
  each: { key: 'each' },
  timeout: 10,
  summary: (c) => {
    const first = String(c.code || '').split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('//'));
    return `${c.each ? 'For each item: ' : ''}${first ? first.slice(0, 60) : 'No code yet'}`;
  }
});

registerRun(
  'code',
  async (ctx) => {
    const secs = Number(ctx.node.config.timeout) > 0 ? Number(ctx.node.config.timeout) : 10;
    // (The engine's own time limit is the same; the sandbox's ends the worker itself, a moment sooner.)
    const r = await runSandboxed(String(ctx.config.code || ''), ctx.items, { each: !!ctx.config.each, ms: secs * 1000 - 50, node: { id: ctx.node.id, title: ctx.node.title }, onStop: ctx.onStop }).catch((e) => {
      for (const l of e?.logs || []) ctx.step(`log: ${l}`);
      throw e;
    });
    for (const l of r.logs) ctx.step(`log: ${l}`);
    return r.items;
  },
  { dry: 'self' }
);
