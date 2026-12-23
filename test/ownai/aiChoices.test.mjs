// "Which AI does what" follows the person to other PCs (Kea 0.155): electron/core/engine/aiRef.cjs, electron/core/engine/aiChoices.cjs, and
// the window's side in src/lib/brains.ts and packs/pipelines/lib/needsHere.ts. Two stand-in PCs share one pipelines
// folder (as Kea cloud › Pipelines does), each with its own settings and its own AI connections. No key, no network.
//   node --test test/ownai/aiChoices.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { bundleWith, src } from '../../packs/pipelines/test/stubBundle.mjs';
import { needsHere, needText } from '../../packs/pipelines/lib/needsHere.ts';

const require = createRequire(import.meta.url);
const ref = require('../../electron/core/engine/aiRef.cjs');
const C = require('../../electron/core/engine/aiChoices.cjs');
const O = require('../../electron/core/engine/ownAi.cjs');
const { syncIn, migrate, readFiles, merge, AT_KEY } = C._test;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-which-ai-'));
const shared = path.join(dir, 'Kea cloud', 'Pipelines');
after(() => fs.rmSync(dir, { recursive: true, force: true }));

/** A PC's settings (settings.cjs's shape: all, get, set with null removing). */
function pcSettings(initial = {}) {
  let v = { ...initial };
  return {
    all: () => v,
    get: (k, d) => (v[k] === undefined ? d : v[k]),
    set(patch) {
      const next = { ...v };
      for (const [k, x] of Object.entries(patch)) x === null || x === undefined ? delete next[k] : (next[k] = x);
      v = next;
      return v;
    }
  };
}
const KEY = 'sk-test-STANDIN-0123456789abcdefXYZ';
const safe = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(`enc:${Buffer.from(s).toString('base64')}`), decryptString: (b) => Buffer.from(String(b).slice(4), 'base64').toString() };
const storeOf = (name) => O._test.makeStore({ file: () => path.join(dir, `${name}.bin`), safe });
const providerLabel = (p) => require('../../electron/core/engine/ownAiProviders.cjs').PROVIDERS[p]?.label || '';
const portableOn = (store) => (v) => ref.portableBrain(v, store.list(), providerLabel);

let B;
before(async () => {
  B = await bundleWith(`export * from '${src('src/lib/brains.ts')}';`);
});

test('references: the provider, plus the connection’s name when it has its own; found again by provider, name and model', () => {
  assert.equal(ref.portableRef({ provider: 'openai', name: 'OpenAI' }, 'OpenAI'), 'openai');
  assert.equal(ref.portableRef({ provider: 'openai', name: 'Work key: team' }, 'OpenAI'), 'openai@Work%20key%3A%20team');
  assert.deepEqual(ref.splitRef('openai@Work%20key%3A%20team'), { provider: 'openai', label: 'Work key: team' });
  const list = [
    { id: 'a1', provider: 'openai', name: 'OpenAI', model: 'gpt-5' },
    { id: 'a2', provider: 'openai', name: 'Work key', customModels: ['gpt-6.2-sol'] },
    { id: 'g1', provider: 'gemini', name: 'Google Gemini' }
  ];
  assert.equal(ref.findConn(list, 'openai@Work%20key', 'gpt-5').id, 'a2', 'the same name first');
  assert.equal(ref.findConn(list, 'openai', 'gpt-6.2-sol').id, 'a2', 'then the one that lists the model');
  assert.equal(ref.findConn(list, 'openai', 'gpt-x').id, 'a1');
  assert.equal(ref.findConn(list, 'openai@Home', 'gpt-x').id, 'a1', 'a name not here: any of that provider');
  assert.equal(ref.findConn(list, 'xai', 'grok-4'), null, 'never another provider');
  assert.equal(ref.findConn(list, 'a2', 'm').id, 'a2', 'ids still work on their own PC');
  // (The window's copy of the rules says the same.)
  assert.equal(B.findConnIn(list, 'openai@Work%20key', 'gpt-5').id, 'a2');
  assert.equal(B.findConnIn(list, 'openai', 'gpt-6.2-sol').id, 'a2');
  assert.equal(B.findConnIn(list, 'xai', 'grok-4'), null);
  assert.equal(B.portableBrain('own:a2:gpt-6.2-sol', list.map((c) => ({ ...c, providerLabel: providerLabel(c.provider) }))), 'own:openai@Work%20key:gpt-6.2-sol');
  assert.equal(B.portableBrain('claude-opus-5-5', list), 'claude-opus-5-5');
});

test('PC 1 → PC 2: old choices migrated, carried in the pipelines folder with no key or id, resolved on PC 2', async () => {
  // PC 1 has two OpenAI connections (one named) and a Gemini one; its choices were saved by id (before 0.155).
  const s1 = storeOf('pc1');
  const work = s1.save({ provider: 'openai', name: 'Work key', key: KEY, model: 'gpt-6.2-sol' });
  s1.save({ provider: 'openai', key: KEY });
  const gem = s1.save({ provider: 'gemini', key: KEY, model: 'gemini-3.8-flash' });
  const pc1 = pcSettings({ 'pipelines.ai.writing': `own:${work.id}:gpt-6.2-sol`, 'pipelines.ai.judging': `own:${gem.id}:gemini-3.8-flash`, 'pipelines.ai.sorting': 'claude-haiku-5-5', 'scholar.ownClassModel': `own:${work.id}:gpt-6.2-sol`, 'general.spellcheck': false, 'assistant.apiKey': KEY });
  // Migration: every id choice in the portable form; nothing else touched.
  assert.deepEqual(migrate(pc1, portableOn(s1)).sort(), ['pipelines.ai.judging', 'pipelines.ai.writing', 'scholar.ownClassModel']);
  assert.equal(pc1.get('pipelines.ai.writing'), 'own:openai@Work%20key:gpt-6.2-sol');
  assert.equal(pc1.get('pipelines.ai.judging'), 'own:gemini:gemini-3.8-flash');
  assert.equal(pc1.get('general.spellcheck'), false);
  // (Migrated choices still resolve on PC 1, to the same connections.)
  assert.equal(s1.resolve('openai@Work%20key', 'gpt-6.2-sol').id, work.id);
  assert.equal(s1.resolve('gemini', 'gemini-3.8-flash').id, gem.id);
  const r1 = syncIn(shared, pc1);
  assert.equal(r1.wrote, true);
  const raw = fs.readFileSync(path.join(shared, C.FILE), 'utf8');
  // No key, no connection id, no other setting ever goes in the file.
  assert.ok(!raw.includes(KEY) && !raw.includes('sk-') && !raw.includes(work.id) && !raw.includes(gem.id), raw);
  assert.ok(!raw.includes('spellcheck') && !raw.includes('apiKey'));
  assert.deepEqual(Object.keys(JSON.parse(raw).choices).sort(), ['pipelines.ai.judging', 'pipelines.ai.sorting', 'pipelines.ai.writing', 'scholar.ownClassModel']);

  // PC 2: an OpenAI connection named "Work key" (another id, another key), and no Gemini.
  const s2 = storeOf('pc2');
  const work2 = s2.save({ provider: 'openai', name: 'Work key', key: 'sk-test-OTHER-PC-000000000000000' });
  const pc2 = pcSettings({ 'pipelines.ai.sorting': 'default' });
  const r2 = syncIn(shared, pc2);
  assert.deepEqual(r2.applied.sort(), ['pipelines.ai.judging', 'pipelines.ai.sorting', 'pipelines.ai.writing', 'scholar.ownClassModel']);
  assert.equal(pc2.get('pipelines.ai.writing'), 'own:openai@Work%20key:gpt-6.2-sol');
  assert.equal(pc2.get('pipelines.ai.sorting'), 'claude-haiku-5-5');
  assert.ok(!JSON.stringify(pc2.all()).includes(KEY));
  // With a matching connection: it runs there, on PC 2's own connection.
  assert.equal(s2.resolve('openai@Work%20key', 'gpt-6.2-sol').id, work2.id);
  // Without one (Gemini): nothing here; never another provider.
  assert.equal(s2.resolve('gemini', 'gemini-3.8-flash'), null);

  // The picker on PC 2 (lib/brains.ts): connected for OpenAI; "not connected here" with Connect for Gemini.
  const env = {
    usual: 'kea', signedIn: true, plusAllowed: true, planReady: false, planAllowed: true, claudeKey: false, pipelineDefault: 'default',
    connections: s2.list().map((c) => ({ id: c.id, name: c.name, provider: c.provider, providerLabel: c.providerLabel, type: c.type, local: c.local, models: [{ id: 'gpt-6.2-sol', label: 'gpt-6.2-sol' }] })),
    providers: [{ id: 'openai', label: 'OpenAI', local: false }, { id: 'gemini', label: 'Google Gemini', local: false }],
    locals: [],
    kinds: { writing: pc2.get('pipelines.ai.writing'), judging: pc2.get('pipelines.ai.judging') }
  };
  const w = B.describeBrain(pc2.get('pipelines.ai.writing'), env);
  assert.equal(w.connected, true);
  assert.equal(w.sub, 'Work key');
  const g = B.describeBrain(pc2.get('pipelines.ai.judging'), env);
  assert.equal(g.connected, false);
  assert.match(g.why, /Google Gemini isn’t connected on this PC/);
  assert.deepEqual(g.connect, { kind: 'own', provider: 'gemini', label: 'Connect Google Gemini' });
  // ("Default" for a kind shows the synced choice, and that it's missing.)
  assert.equal(B.describeBrain('default', env, 'judging').connected, false);
  // The picker marks the synced choice as the one chosen: its option has the same id.
  const opts = B.brainGroups(env, 'ai').flatMap((x) => x.options.map((o) => o.id));
  assert.ok(opts.includes('own:openai@Work%20key:gpt-6.2-sol'), opts.join(' '));
  // A choice whose connection name isn't here at all says which one it was.
  const named = B.describeBrain('own:mistral@Lab%20box:mistral-large-latest', { ...env, providers: [...env.providers, { id: 'mistral', label: 'Mistral', local: false }] });
  assert.match(named.why, /“Lab box” \(Mistral\) isn’t connected on this PC/);
});

test('the newer choice wins on every PC; a conflict copy is merged and removed; bad values never travel', () => {
  const d = path.join(dir, 'conflict');
  fs.mkdirSync(d, { recursive: true });
  const a = pcSettings({ 'pipelines.ai.writing': 'claude-sonnet-5-5', [AT_KEY]: { 'pipelines.ai.writing': '2026-12-10T10:00:00.000Z' } });
  syncIn(d, a);
  // Another PC changed it later and its copy arrived beside it (hubsync keeps both).
  fs.writeFileSync(path.join(d, '.kea-which-ai (from another device).json'), JSON.stringify({ choices: { 'pipelines.ai.writing': { value: 'own:openai:gpt-6.2-sol', at: '2026-12-10T11:00:00.000Z' }, 'pipelines.ai.sorting': { value: `own:openai:${KEY}`, at: '2026-12-10T12:00:00.000Z' }, 'assistant.apiKey': { value: 'x', at: '2026-12-10T12:00:00.000Z' }, 'pipelines.ai.web': { value: 'own:3f9a0c1d22aa:gpt-5', at: '2026-12-10T12:00:00.000Z' } } }));
  const r = syncIn(d, a);
  assert.deepEqual(r.applied, ['pipelines.ai.writing']);
  assert.equal(a.get('pipelines.ai.writing'), 'own:openai:gpt-6.2-sol');
  assert.equal(a.get('pipelines.ai.sorting'), undefined, 'a value shaped like a key is never taken');
  assert.equal(a.get('pipelines.ai.web'), undefined, 'a connection id from another PC is never taken');
  assert.equal(a.get('assistant.apiKey'), undefined);
  assert.deepEqual(fs.readdirSync(d), [C.FILE]);
  assert.ok(!fs.readFileSync(path.join(d, C.FILE), 'utf8').includes(KEY));
  // An older change elsewhere doesn't undo a newer one here.
  const m = merge({ 'pipelines.ai.writing': { value: 'kea', at: '2026-12-10T13:00:00.000Z' } }, readFiles(d).choices);
  assert.equal(m.file['pipelines.ai.writing'].value, 'kea');
  assert.deepEqual(m.settings, {});
  // Back to Default: the setting is removed, and that travels too.
  const later = merge({}, { 'pipelines.ai.writing': { value: 'default', at: '2026-12-10T14:00:00.000Z' } });
  assert.deepEqual(later.settings, { 'pipelines.ai.writing': { value: 'default', at: '2026-12-10T14:00:00.000Z' } });
  assert.equal(C.travels('own:openai@Work%20key:gpt-5'), true);
  assert.equal(C.travels('own:3f9a0c1d22aa:gpt-5'), false);
  assert.equal(C.travels(`claude-opus-5-5 ${KEY}`), false);
});

test('pipelines saved before: their id choices become portable when opened on the PC that has those connections', async () => {
  const F = await bundleWith(`export { upgradeFlow } from '${src('packs/pipelines/lib/format.ts')}';`);
  const conns = [{ id: 'a2', provider: 'openai', name: 'Work key', providerLabel: 'OpenAI' }];
  const raw = { v: 1, name: 'Mail', nodes: [{ id: 'n1', type: 'ai', title: 'Draft', config: { model: 'own:a2:gpt-6.2-sol' } }, { id: 'n2', type: 'ai', title: 'Other', config: { model: 'own:zz99:gpt-5' } }], edges: [], settings: { ai: { judging: 'own:a2:gpt-5', writing: 'claude-opus-5-5' } } };
  // (Before the connections are known: kept as they are.)
  assert.equal(F.upgradeFlow(raw).nodes[0].config.model, 'own:a2:gpt-6.2-sol');
  globalThis.__keaPortableBrain = (s) => B.portableBrain(s, conns);
  try {
    const f = F.upgradeFlow(raw);
    assert.equal(f.nodes[0].config.model, 'own:openai@Work%20key:gpt-6.2-sol');
    assert.equal(f.nodes[1].config.model, 'own:zz99:gpt-5', 'a connection not on this PC: left for the banner to name');
    assert.deepEqual(f.settings.ai, { judging: 'own:openai@Work%20key:gpt-5', writing: 'claude-opus-5-5' });
  } finally {
    delete globalThis.__keaPortableBrain;
  }
});

test('a pipeline from another PC: a choice of a provider connected here needs nothing; one that isn’t says which', () => {
  const flow = { nodes: [{ id: 'a', type: 'ai', title: 'Draft', config: { model: 'own:openai@Work%20key:gpt-6.2-sol' } }, { id: 'b', type: 'ai-summarize', title: 'Sum up', config: { model: 'own:gemini:gemini-3.8-flash' } }], settings: { ai: { judging: 'own:3f9a0c1d22aa:gpt-5' } } };
  const here = { mcp: [], apis: [], services: [], conns: [{ id: 'z9', provider: 'openai', name: 'OpenAI' }], providers: [{ id: 'openai', label: 'OpenAI' }, { id: 'gemini', label: 'Google Gemini' }] };
  const n = needsHere(flow, here);
  assert.deepEqual(n.map((x) => [x.name, x.steps]), [['gemini', ['Sum up']], ['3f9a0c1d22aa', ['Pipeline settings']]]);
  assert.equal(needText(n[0]), 'Google Gemini, gemini-3.8-flash, isn’t connected here (Sum up)');
  assert.equal(needText(n[1]), 'An AI connection from another computer (Pipeline settings)');
  // (Older banners passing only ids keep working.)
  assert.equal(needsHere(flow, { mcp: [], apis: [], services: [], conns: ['3f9a0c1d22aa'] }).length, 2);
});
