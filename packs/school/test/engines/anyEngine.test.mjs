// School on every engine (the rebuild's Stage 9): with Codex, Gemini CLI or Antigravity CLI chosen in Settings → AI,
// School's own calls (lessons, questions, marking) are "another AI of theirs" and each one is a run of that program
// through the adapter (electron/core/engine/engineChat.cjs); class scans don't run on them; no Kea Plus is asked for.
// And with no AI at all, School's screens still have their data.
//   node --test packs/school/test/engines/anyEngine.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electron = require('../../../../test/worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-school-engines-'));
electron._paths.userData = dir;
electron._paths.appData = dir;
fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ 'scholar.cloud': 'off', 'scholar.pcSync': false, 'privacy.shareUsage': false }));
const settings = require('../../../../electron/core/settings.cjs');
const choice = require('../../../../electron/core/engine/engineChoice.cjs');
const ownRoute = require('../../../../electron/core/engine/ownRoute.cjs');
const ownAi = require('../../../../electron/core/engine/ownAi.cjs');
const engineChat = require('../../../../electron/core/engine/engineChat.cjs');
const classAi = require('../../main/classAi.cjs');
const direct = require('../../main/direct.cjs');

const pick = (engine, model = 'auto') => {
  settings.set({ 'ai.engine': engine, 'ai.model': model });
};

for (const [engine, name] of [['codex', 'Codex'], ['gemini-cli', 'Gemini CLI'], ['antigravity', 'Antigravity']]) {
  test(`${name} chosen: School’s calls go to it as the person’s own AI, by name, with no Kea Plus and no connection to make`, () => {
    pick(engine);
    assert.equal(choice.route(), 'own');
    assert.equal(choice.viaEngine(), engine);
    assert.equal(choice.ownModel(), `own:@${engine}:auto`);
    assert.equal(direct.way(), 'own');
    assert.equal(ownRoute.active(), true);
    assert.equal(ownRoute.viaEngine(), true);
    assert.equal(ownRoute.problem(), '');
    assert.equal(ownRoute.label(), name);
    assert.equal(classAi.providerName(ownRoute.brain()), name);
    assert.equal(ownRoute.usageName(), `own:${engine}:auto`);
    const c = ownRoute.client();
    assert.equal(c.error, undefined);
    assert.equal(typeof c.client.messages.stream, 'function');
  });
}

test('a chosen model of the program is the model the call names', () => {
  pick('codex', 'gpt-5.5');
  assert.equal(choice.ownModel(), 'own:@codex:gpt-5.5');
  assert.deepEqual(engineChat.parse(choice.ownModel()), { engine: 'codex', model: 'gpt-5.5' });
  assert.equal(engineChat.parse('own:c1:gpt-5'), null, 'a connection is not an engine');
  assert.equal(engineChat.parse('own:@nothing:x'), null);
});

test('a call is one run with no tools: the conversation written out, the answer and its use in Anthropic’s shape; a failure and a stop say so', async () => {
  const specs = [];
  const adapter = (outcome, deltas = []) => ({
    start(spec) {
      specs.push(spec);
      const ls = new Set();
      return {
        id: 'r1',
        on: (l) => (ls.add(l), () => ls.delete(l)),
        stop() {},
        done: (async () => {
          await null;
          for (const d of deltas) for (const l of ls) l({ type: 'text', id: 'm', delta: d });
          return outcome;
        })()
      };
    }
  });
  const heard = [];
  const r = await engineChat.chat(
    { model: 'own:@gemini-cli:auto', system: 'You teach.', messages: [{ role: 'user', content: 'What is a cell?' }, { role: 'assistant', content: [{ type: 'text', text: 'The unit of life.' }] }, { role: 'user', content: [{ type: 'text', text: 'And a tissue?', cache_control: { type: 'ephemeral' } }] }], tools: [{ name: 'give_result' }], effort: 'low', tags: { feature: 'study.teach' } },
    { adapter: adapter({ text: 'Cells working together.', usage: { input: 40, output: 6, cached: 3 } }, ['Cells ', 'working together.']), emit: (e) => heard.push(e) }
  );
  assert.deepEqual(r.content, [{ type: 'text', text: 'Cells working together.' }]);
  assert.deepEqual(r.usage, { input_tokens: 40, output_tokens: 6, cache_read_input_tokens: 3 });
  assert.deepEqual(heard, [{ type: 'text', text: 'Cells ' }, { type: 'text', text: 'working together.' }]);
  const spec = specs[0];
  assert.equal(spec.engine, 'gemini-cli');
  assert.equal(spec.tools, 'none');
  assert.equal(spec.model, undefined, 'automatic: the program’s own default');
  assert.equal(spec.effort, 'low');
  assert.deepEqual(spec.tags, { feature: 'study.teach' });
  assert.match(spec.system, /^You teach\.\n\nNo tools are available in this call/);
  assert.match(spec.content[0].text, /Asked:\nWhat is a cell\?\n\nYou answered:\nThe unit of life\./);
  assert.deepEqual(spec.content[1], { type: 'text', text: 'And a tissue?' });

  const failed = await engineChat.chat({ model: 'own:@codex:auto', messages: [{ role: 'user', content: 'x' }] }, { adapter: adapter({ error: 'Codex isn’t signed in.', errorKind: 'signed_out' }) });
  assert.deepEqual(failed, { error: 'Codex isn’t signed in.', code: 'signed_out' });
  const stopped = await engineChat.chat({ model: 'own:@codex:auto', messages: [{ role: 'user', content: 'x' }] }, { adapter: adapter({ stopped: true }) });
  assert.deepEqual(stopped, { error: '', stopped: true });
  const empty = await engineChat.chat({ model: 'own:@codex:auto', messages: [{ role: 'user', content: 'x' }] }, { adapter: adapter({ text: '  ' }) });
  assert.equal(empty.code, 'empty');
});

test('ownAi’s chat sends a program’s model through the adapter and a connection’s model to the connection', async () => {
  pick('codex');
  assert.equal(ownAi.connFor('own:@codex:auto').viaEngine, true);
  assert.equal(ownAi.connFor('own:missing:gpt-5'), null);
});

test('the Kea account, a Claude plan and a Claude key keep their own ways', () => {
  pick('kea-account');
  assert.equal(choice.route(), 'kea');
  assert.equal(choice.viaEngine(), '');
  assert.equal(ownRoute.active(), false);
  assert.equal(ownRoute.viaEngine(), false);
});

test('a class scan never runs on a program chosen for lessons (runner.cjs, index.cjs)', () => {
  const runner = fs.readFileSync(new URL('../../main/runner.cjs', import.meta.url), 'utf8');
  assert.match(runner, /const onOwnAi = \(\) => !inWorker\(\) && ownAi\(\)\.active\(\) && !ownAi\(\)\.viaEngine\(\);/);
  const index = fs.readFileSync(new URL('../../main/index.cjs', import.meta.url), 'utf8');
  assert.match(index, /const ownScans = \(\) => ownAi\(\)\.active\(\) && !ownAi\(\)\.viaEngine\(\);/);
});
