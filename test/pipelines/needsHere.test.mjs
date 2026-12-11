// A pipeline opened on another computer says what isn't set up there (M7, audit 2026-12-11): src/lib/pipelines/needsHere.ts.
// Run: node --test test/pipelines/needsHere.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { needsHere, needText } from '../../src/lib/pipelines/needsHere.ts';

const flow = {
  nodes: [
    { id: 't', type: 'manualTrigger', title: 'Start', config: {} },
    { id: 'm', type: 'mcp', title: 'Notion: search', config: { url: 'https://mcp.notion.com/mcp/', tool: 'search' } },
    { id: 'a', type: 'ai', title: 'Sort mail', config: { model: 'own:conn-desk1:gpt-6-luna', tools: ['api:Weather#*', 'mcp:https://mcp.notion.com/mcp#search'] } },
    { id: 'g', type: 'generate', title: 'Picture', config: { provider: 'custom', service: 'My SDXL' } },
    { id: 'p', type: 'search', title: 'Search the web', config: { model: 'plan:claude-sonnet-5-5' } },
    { id: 'x', type: 'mcp', title: 'From a field', config: { url: '{{ $json.url }}' } },
  ],
  settings: { ai: { writing: 'own:conn-desk2:claude-sonnet-5-5' } },
};
const none = { mcp: [], apis: [], services: [], conns: [] };

test('on a computer with none of them: every MCP server, saved API, service and AI connection is named, once, with its steps', () => {
  const n = needsHere(flow, none);
  assert.deepEqual(
    n.map((x) => [x.kind, x.name, x.steps]),
    [
      ['mcp', 'https://mcp.notion.com/mcp/', ['Notion: search', 'Sort mail']],
      ['api', 'Weather', ['Sort mail']],
      ['ai', 'conn-desk1', ['Sort mail']],
      ['service', 'My SDXL', ['Picture']],
      ['ai', 'conn-desk2', ['Pipeline settings']],
    ]
  );
  assert.equal(needText(n[0]), 'MCP server https://mcp.notion.com/mcp/ (Notion: search, Sort mail)');
  assert.equal(needText(n[2]), 'An AI connection from another computer (Sort mail)');
});

test('on the computer that has them: nothing to say (addresses compared without case or a trailing slash)', () => {
  assert.deepEqual(needsHere(flow, { mcp: ['HTTPS://mcp.notion.com/mcp'], apis: ['weather'], services: ['my sdxl'], conns: ['conn-desk1', 'conn-desk2'] }), []);
});

test('Claude plan, Kea and Default choices need nothing here; an address from a field is checked when it runs', () => {
  const n = needsHere({ nodes: [flow.nodes[4], flow.nodes[5], { id: 'k', type: 'ai', title: 'x', config: { model: 'kea' } }] }, none);
  assert.deepEqual(n, []);
});
