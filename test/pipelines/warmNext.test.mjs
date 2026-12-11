// When a pipeline step's AI call keeps a ready spare of the person's Claude plan (M6, audit 2026-12-11):
// src/lib/pipelines/warmNext.ts. The handler side is in test/ownai/planWarm.test.mjs.
// Run: node --test test/pipelines/warmNext.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { warmNextFor } from '../../src/lib/pipelines/warmNext.ts';

const flow = {
  nodes: [
    { id: 'in', type: 'manualTrigger' },
    { id: 'j1', type: 'judge' },
    { id: 'f', type: 'filter' },
    { id: 'j2', type: 'judge' },
    { id: 'save', type: 'saveFile' },
  ],
  edges: [
    { from: 'in', to: 'j1' },
    { from: 'j1', to: 'f' },
    { from: 'f', to: 'j2' },
    { from: 'j2', to: 'save' },
  ],
};

test('a run the person started: a spare only when a step of the same kind is still ahead', () => {
  assert.equal(warmNextFor({ trigger: 'manual', flow, node: flow.nodes[1] }), true, 'j1: j2 is ahead');
  assert.equal(warmNextFor({ trigger: 'manual', flow, node: flow.nodes[3] }), false, 'j2: the last one');
  assert.equal(warmNextFor({ trigger: 'test', flow, node: flow.nodes[1] }), true, 'a test run counts as the person’s');
  const off = { ...flow, nodes: flow.nodes.map((n) => (n.id === 'j2' ? { ...n, disabled: true } : n)) };
  assert.equal(warmNextFor({ trigger: 'manual', flow: off, node: flow.nodes[1] }), false, 'a turned-off step never runs');
});

test('scheduled and other triggered runs never start a spare, even with more steps ahead', () => {
  for (const trigger of ['schedule', 'email', 'file', 'webhook', 'class-message'])
    assert.equal(warmNextFor({ trigger, flow, node: flow.nodes[1] }, { again: true }), false, trigger);
});

test('a step that asks again (the director’s turns) keeps one ready in a run the person started', () => {
  assert.equal(warmNextFor({ trigger: 'manual', flow, node: flow.nodes[3] }, { again: true }), true);
  assert.equal(warmNextFor({ trigger: 'manual' }), false, 'nothing known about the pipeline: no spare');
});
