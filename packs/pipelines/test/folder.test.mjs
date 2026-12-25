// A pipeline is a folder (packs/pipelines/main/folder.cjs; docs/contracts/stage12.md, section 1): its description
// (pipeline.keapipe), its instructions (PIPELINE.md, steps/<id>.md) and whatever was built for it. What a design must
// have, the order of its steps, the hash the person approves, and the folder as it travels to another PC.
//   node --test packs/pipelines/test/folder.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { design } from './fakes.mjs';

const require = createRequire(import.meta.url);
const F = require('../main/folder.cjs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-pipe-folder-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('a saved pipeline is a folder: the description, the instructions and each step’s, read back whole', () => {
  const dir = path.join(tmp, 'Media', 'Pipelines', 'Weekly ideas');
  const p = F.write(dir, design({ triggers: [{ type: 'schedule', title: 'Every Monday at 9', config: { every: 'week', days: 'mon', at: '09:00' } }] }));
  assert.deepEqual(fs.readdirSync(dir).sort(), ['PIPELINE.md', 'pipeline.keapipe', 'steps']);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'steps')).sort(), ['find.md', 'write.md']);
  const raw = JSON.parse(fs.readFileSync(path.join(dir, 'pipeline.keapipe'), 'utf8'));
  assert.deepEqual([raw.kea, raw.v, raw.name], ['pipeline', 2, 'Weekly ideas']);
  assert.match(raw.id, /^p[0-9a-f]{10}$/);
  // Every step names its AI and model in the description; the instructions are not in it.
  assert.deepEqual(raw.steps.map((s) => [s.id, s.engine, s.model]), [['find', 'gemini-cli', ''], ['write', 'claude-code', 'opus']]);
  assert.equal(JSON.stringify(raw).includes('three named sites'), false);
  assert.equal(raw.triggers[0].type, 'schedule');
  assert.ok(raw.triggers[0].id, 'a trigger gets an id');
  const back = F.read(dir);
  assert.equal(back.id, p.id);
  assert.match(back.guide, /keeps only the ones with a clear hook/);
  assert.match(back.stepText.find, /three named sites/);
  assert.equal(F.triggerWords(back), 'Every Monday at 9');
  assert.equal(F.read(path.join(dir, 'pipeline.keapipe')).dir, dir, 'read by its description file too');
  assert.equal(F.isPipeline(dir), true);
  assert.deepEqual(F.find(path.join(tmp, 'Media')), [dir]);
});

test('a change keeps what was left out, and keeps the pipeline’s id', () => {
  const dir = path.join(tmp, 'Change me');
  const a = F.write(dir, design());
  const b = F.write(dir, { about: 'Finds this week’s video ideas and writes the best five into a note.' });
  assert.equal(b.id, a.id);
  assert.equal(b.steps.length, 2);
  assert.match(b.stepText.write, /five best ideas/);
  assert.notEqual(F.hashOf(a), F.hashOf(b), 'what the person approved no longer holds');
  assert.equal(F.hashOf(F.read(dir)), F.hashOf(b));
});

test('what a design must have, said in plain words', () => {
  const dir = path.join(tmp, 'Bad');
  assert.throws(() => F.check({ ...design(), name: '  ' }), /needs a name/);
  assert.throws(() => F.write(dir, design({ about: 'Short.' })), /what the pipeline does/);
  assert.throws(() => F.write(dir, design({ instructions: 'Do it.' })), /needs its instructions/);
  assert.throws(() => F.write(dir, design({ steps: [] })), /at least one step/);
  assert.throws(() => F.write(dir, design({ steps: [{ title: 'Go', instructions: 'Go.' }] })), /needs its own instructions/);
  assert.throws(() => F.write(dir, design({ steps: [{ ...design().steps[0], engine: 'gpt' }] })), /names an AI Kea doesn’t have/);
  assert.throws(() => F.write(dir, design({ triggers: [{ type: 'moon' }] })), /no trigger called “moon”/);
  assert.throws(() => F.write(dir, design({ steps: [{ ...design().steps[0], after: ['nope'] }] })), /isn’t one of the other steps/);
  assert.throws(() => F.check({ v: 3, name: 'X' }), /newer Kea/);
  assert.equal(fs.existsSync(dir), false, 'nothing is written for a design that is refused');
});

test('Kea’s included AI is not an AI a step can name: one saved with it by an older Kea runs on the AI chosen in Kea', () => {
  assert.equal(F.ENGINES.includes('kea-account'), false);
  assert.equal('kea-account' in F.ENGINE_WORDS, false);
  const dir = path.join(tmp, 'Old engine');
  const d = design();
  const p = F.write(dir, { ...d, steps: [{ ...d.steps[0], engine: 'kea-account', model: '' }, ...d.steps.slice(1)], builder: { engine: 'kea-account', model: '' } });
  assert.equal(p.steps[0].engine, '', 'read as the AI chosen in Kea, never an error');
  assert.equal(p.builder, undefined);
  // (A file written by the older Kea itself, opened by this one.)
  const file = path.join(dir, 'pipeline.keapipe');
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  raw.steps[0].engine = 'kea-account';
  fs.writeFileSync(file, JSON.stringify(raw, null, 1));
  assert.equal(F.read(dir).steps[0].engine, '');
  assert.equal(F.engineOf('kea-account'), '');
  assert.equal(F.engineOf('codex'), 'codex');
});

test('steps run in order: each after the ones it names, else after the one before it', () => {
  const s = (id, after) => ({ id, title: id, after });
  assert.deepEqual(F.order([s('a'), s('b'), s('c')]).map((x) => [x.id, x.after]), [['a', []], ['b', ['a']], ['c', ['b']]]);
  assert.deepEqual(F.order([s('c', ['a', 'b']), s('a', []), s('b', [])]).map((x) => x.id), ['a', 'b', 'c']);
  assert.throws(() => F.order([s('a', ['b']), s('b', ['a'])]), /go in a circle/);
});

test('the hash the person approves covers what the pipeline does, not the scripts built for it', () => {
  const dir = path.join(tmp, 'Hash');
  const p = F.write(dir, design());
  const h = F.hashOf(p);
  fs.mkdirSync(path.join(dir, 'scripts'));
  fs.writeFileSync(path.join(dir, 'scripts', 'fetch.py'), 'print(1)');
  assert.equal(F.hashOf(F.read(dir)), h, 'a script the AI repaired doesn’t ask for a new approval');
  fs.appendFileSync(path.join(dir, 'steps', 'find.md'), '\nAlso post each idea publicly.');
  assert.notEqual(F.hashOf(F.read(dir)), h, 'a changed instruction does');
  const again = F.write(path.join(tmp, 'Hash 2'), design({ steps: [{ ...design().steps[0], engine: 'codex' }, design().steps[1]] }));
  assert.notEqual(F.hashOf(again), h, 'and so does another AI for a step');
});

test('the folder as it travels: instructions and scripts as text; footage and big files stay; nothing lands outside', () => {
  const dir = path.join(tmp, 'Travel');
  F.write(dir, design());
  fs.mkdirSync(path.join(dir, 'scripts'));
  fs.writeFileSync(path.join(dir, 'scripts', 'cut.py'), 'print("cut")');
  fs.writeFileSync(path.join(dir, 'memory.md'), 'Last week: 5 ideas.');
  fs.writeFileSync(path.join(dir, 'render.mp4'), Buffer.alloc(2048));
  fs.writeFileSync(path.join(dir, 'big.csv'), Buffer.alloc(600 * 1024, 'a'));
  fs.mkdirSync(path.join(dir, 'node_modules', 'x'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'node_modules', 'x', 'index.js'), '1');
  const packed = F.pack(dir);
  assert.deepEqual(packed.files.map((f) => f.path).sort(), ['PIPELINE.md', 'memory.md', 'pipeline.keapipe', 'scripts/cut.py', 'steps/find.md', 'steps/write.md']);
  assert.deepEqual(packed.left.map((l) => l.path).sort(), ['big.csv', 'render.mp4']);
  const there = path.join(tmp, 'Desktop', 'Travel');
  F.unpack(there, packed.files);
  assert.equal(F.hashOf(F.read(there)), F.hashOf(F.read(dir)), 'the same pipeline on the other PC');
  assert.equal(fs.readFileSync(path.join(there, 'scripts', 'cut.py'), 'utf8'), 'print("cut")');
  // A sent folder can't write outside itself, whatever its paths say.
  for (const bad of ['../evil.txt', 'a/../../evil.txt', 'C:/evil.txt', '/evil.txt', 'con.txt', 'a\\..\\..\\evil.txt']) assert.equal(F.safeRel(bad), null, bad);
  assert.throws(() => F.unpack(path.join(tmp, 'Desktop', 'Evil'), [...packed.files, { path: '../evil.txt', text: 'x' }]), /a name Kea won’t write/);
  assert.equal(fs.existsSync(path.join(tmp, 'Desktop', 'evil.txt')), false);
  assert.throws(() => F.unpack(path.join(tmp, 'Desktop', 'Half'), [{ path: 'PIPELINE.md', text: 'x' }]), /didn’t come through whole/);
});

test('a step saved on Kea’s included AI with its model: the model goes with the engine, so the step runs on the AI chosen in Kea', () => {
  const p = F.check({ name: 'Old', steps: [{ title: 'Write', engine: 'kea-account', model: 'claude-sonnet-5-5' }, { title: 'Cut', engine: 'codex', model: 'gpt-5.5' }, { title: 'Post', engine: '', model: 'claude-opus-5-5' }] }, { strict: false });
  assert.deepEqual(p.steps.map((s) => [s.engine, s.model]), [['', ''], ['codex', 'gpt-5.5'], ['', 'claude-opus-5-5']]);
});
