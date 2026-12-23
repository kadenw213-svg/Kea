// Automatic problem reports (Kea 0.137, src/lib/problemReports.ts): a turn that ended in an error, a tool that kept
// failing, or "I can't do that" is reported by itself in the background; scrubbed; only metadata on the own plan.
//   node --test test/assistant/autoReport.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { bundleWith, root } from '../../packs/pipelines/test/stubBundle.mjs';

let P;
const S = (globalThis.__s = { settings: {}, chats: {}, sent: [] });
before(async () => {
  P = await bundleWith("export * from './problemReports';", {
    'src/lib/api': `export const api = { hub: { aiReport: async (r) => { globalThis.__s.sent.push(r); return { ok: true, value: { sent: true } }; } } };`,
    'src/core/settings': `export const setting = (k) => globalThis.__s.settings[k];`,
    'src/store': `export const useTabs = { getState: () => ({ tabs: [{ id: 't', kind: 'doc', name: 'Essay draft.docx' }] }) }; export const editorRegistry = new Map();`,
    'src/components/assistant/assistantStore': `export const chatOf = (id) => globalThis.__s.chats[id] || { items: [] };`
  }, path.join(root, 'src/lib'));
});

test('What counts: an error at the end, a tool that kept failing or never worked; a fixed retry is ordinary', () => {
  assert.equal(P.autoFinding([{ kind: 'tool', name: 'add_chart', ok: false, result: 'INVALID_INPUT' }, { kind: 'tool', name: 'add_chart', ok: true }, { kind: 'assistant', text: 'Added the chart.' }]), null);
  const kept = P.autoFinding([{ kind: 'tool', name: 'add_chart', ok: false, result: 'a' }, { kind: 'tool', name: 'add_chart', ok: false, result: 'Chart range is empty' }, { kind: 'tool', name: 'add_chart', ok: true }]);
  assert.equal(kept.category, 'broken');
  assert.deepEqual(kept.tools, [{ name: 'add_chart', error: 'Chart range is empty' }]);
  const never = P.autoFinding([{ kind: 'tool', name: 'export_pdf', ok: false, result: 'Printer not ready' }, { kind: 'assistant', text: 'Sorry, that didn’t work.' }]);
  assert.equal(never.tools[0].name, 'export_pdf');
  const err = P.autoFinding([{ kind: 'error', text: 'No answer came back. Try again.' }]);
  assert.match(err.what, /ended with an error/);
  // The AI already sent its own note: no second one.
  assert.equal(P.autoFinding([{ kind: 'tool', name: 'report_problem', ok: true }, { kind: 'error', text: 'x' }]), null);
});

test('"I can’t do that" is reported as something Kea can’t do; ordinary uses of "can’t" are not', () => {
  for (const t of ['I can’t add a voice-over to slides yet.', "I cannot export to Keynote from here.", 'There’s no tool to record the screen in Kea.', 'Kea doesn’t support macros.', "I'm not able to send texts."])
    assert.equal(P.autoFinding([{ kind: 'assistant', text: t }])?.category, 'cant_do', t);
  for (const t of ['I can’t find any spelling mistakes: it reads well.', 'Done! You can’t go wrong with this layout.', 'Added the table.'])
    assert.equal(P.autoFinding([{ kind: 'assistant', text: t }]), null, t);
});

test('Sent in the background, scrubbed and without file names; at most 3 an hour per chat, never the same twice', async () => {
  S.settings = {};
  S.sent.length = 0;
  S.chats.t = { items: [{ kind: 'user', text: 'Email jo@school.edu the chart from Essay draft.docx' }, { kind: 'tool', name: 'add_chart', ok: false, result: 'No data in C:\\Users\\jo\\x.csv' }] };
  await P.autoReport('t', 1);
  assert.equal(S.sent.length, 1);
  const r = S.sent[0];
  assert.equal(r.category, 'broken');
  assert.match(r.problem, /^\[automatic\]/);
  assert.doesNotMatch(JSON.stringify(r), /jo@school|Essay draft|Users\\\\jo/);
  await P.autoReport('t', 1);
  assert.equal(S.sent.length, 1, 'the same problem twice');
  for (const n of ['a', 'b', 'c', 'd']) {
    S.chats.t.items.push({ kind: 'user', text: 'again' }, { kind: 'error', text: `Error ${n}` });
    await P.autoReport('t', S.chats.t.items.length - 1);
  }
  assert.equal(S.sent.length, 3, 'three an hour');
});

test('Own Claude plan: only the kind of problem and the tools’ names; off when reports are off; never for a pipeline step', async () => {
  S.sent.length = 0;
  S.settings = { 'ai.engine': 'claude-code' };
  S.chats.p = { items: [{ kind: 'user', text: 'Put my secret plan in the sheet' }, { kind: 'tool', name: 'set_range', ok: false, result: 'Cell A1 holds “secret plan”' }] };
  await P.autoReport('p', 1);
  const r = S.sent[0];
  assert.equal(r.meta, true);
  assert.equal(r.via, 'plan');
  assert.doesNotMatch(JSON.stringify(r), /secret/);
  assert.deepEqual(r.tools, [{ name: 'set_range', error: '' }]);
  S.settings = { 'assistant.problemReports': false };
  S.chats.q = { items: [{ kind: 'user', text: 'x' }, { kind: 'error', text: 'boom' }] };
  await P.autoReport('q', 1);
  S.settings = {};
  S.chats['pipeline:r:s'] = S.chats.q;
  await P.autoReport('pipeline:r:s', 1);
  assert.equal(S.sent.length, 1);
});
