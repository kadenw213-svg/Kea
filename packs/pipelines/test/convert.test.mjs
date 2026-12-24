// The older pipelines become folders (packs/pipelines/main/convert.cjs, old.cjs, moves/0001-pipeline-folders.cjs;
// docs/contracts/stage12.md, section 6): each "<name>.keaflow" of steps on a canvas becomes a pipeline folder with
// instructions that say what its steps did, with the settings they were saved with. Its triggers come along, its
// research reports become notes, and the older file with what was kept beside it goes to the backups.
// Run on hand-written older pipelines and on the stored Kea 0.195 profile (test/profileFixture.mjs).
//   node --test packs/pipelines/test/convert.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { missing, openProfile } from '../../../test/profileFixture.mjs';

const require = createRequire(import.meta.url);
const F = require('../main/folder.cjs');
const { convert, aiOf, inOrder } = require('../main/convert.cjs');
const old = require('../main/old.cjs');
const M = require('../../../electron/core/dataMoves.cjs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-pipe-convert-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const node = (id, type, title, config = {}) => ({ id, type, title, x: 0, y: 0, config: { retries: 0, onError: 'stop', timeout: 0, notes: '', ...config } });
const ADS = {
  v: 1,
  name: 'Weekly ad ideas',
  settings: { dailySpend: 5, folder: 'C:\\Ads\\Out' },
  nodes: [
    node('t1', 'schedule', 'Every Monday at 9', { every: 'week', days: 'mon', at: '09:00' }),
    node('search1', 'search', 'Find what is trending', { query: 'trending pool safety videos this week', model: 'default' }),
    node('ai1', 'ai', 'Write three hooks', { prompt: 'Write three hooks for {{ $json.title }}.\nKeep each under 12 words.', model: 'claude-opus-5-5' }),
    node('gem1', 'ai', 'Check the facts', { prompt: 'Check each hook against the source.', model: 'gemini-2.5-pro' }),
    node('chk1', 'checkpoint', 'Pick one', { message: 'Which hook?' }),
    node('http1', 'http', 'Tell the shop', { url: 'https://shop.example/api', apiKey: 'sk-live-do-not-copy', credential: 'Shop key' }),
    node('mail1', 'email', 'Email the team', { to: 'team@example.org', subject: 'This week’s hook' }),
    node('zz1', 'teleport', 'Beam it up', { where: 'orbit' })
  ],
  edges: [
    { from: 't1', to: 'search1' },
    { from: 'search1', to: 'ai1' },
    { from: 'ai1', to: 'gem1' },
    { from: 'gem1', to: 'chk1' },
    { from: 'chk1', to: 'http1' },
    { from: 'http1', to: 'mail1' },
    { from: 'mail1', to: 'zz1' }
  ]
};

test('an older pipeline as a design: its trigger as it was, its steps grouped by the AI they ran on, every setting in the instructions', () => {
  const { description: d, notes } = convert(JSON.stringify(ADS), { file: 'C:\\x\\Weekly ad ideas.keaflow' });
  assert.equal(d.name, 'Weekly ad ideas');
  assert.deepEqual(d.triggers, [{ id: 't1', type: 'schedule', title: 'Every Monday at 9', config: ADS.nodes[0].config }], 'the trigger keeps its id and settings, so its state follows it');
  // One step for each run of older steps on the same AI: the search (the AI chosen in Kea), the Claude step, then the
  // Gemini one with what follows it.
  assert.deepEqual(d.steps.map((s) => [s.engine, s.model]), [['', ''], ['claude-code', 'claude-opus-5-5'], ['gemini-cli', 'gemini-2.5-pro']]);
  const [first, a, b] = d.steps;
  assert.match(first.instructions, /\*\*Find what is trending\*\*/);
  assert.match(first.instructions, /- query: trending pool safety videos this week/);
  assert.match(a.instructions, /Write three hooks for \{\{ \$json\.title \}\}\./, 'the prompt as it was written');
  assert.match(b.instructions, /\*\*Pick one\*\*/);
  assert.match(b.instructions, /ask them with job_ask and wait/, 'where it stopped for the person, the job asks');
  assert.match(b.instructions, /- url: https:\/\/shop\.example\/api/);
  assert.match(b.instructions, /- credential: Shop key/, 'a connection is named');
  const all = JSON.stringify(d);
  assert.equal(all.includes('sk-live-do-not-copy'), false, 'a key that was typed into a step never reaches the instructions');
  assert.equal(/retries|onError|timeout/.test(a.instructions + b.instructions), false, 'settings that say nothing are left out');
  assert.match(d.instructions, /spending limit of \$5 a day/);
  assert.match(d.instructions, /New files go into C:\\Ads\\Out/);
  assert.match(d.about, /Converted from the older form/);
  assert.equal(d.from.file, 'Weekly ad ideas.keaflow');
  assert.ok(notes.some((n) => /didn’t know the step type “teleport”/.test(n)), 'an unknown step type is said, and still described');
  assert.ok(notes.some((n) => /sends or posts for you \(Email the team\)/.test(n)));
  // What it gives is a design Kea takes as it is.
  const p = F.write(path.join(tmp, 'Weekly ad ideas'), d);
  assert.equal(p.steps.length, 3);
  assert.equal(F.read(p.dir).from.file, 'Weekly ad ideas.keaflow');
});

test('which AI an older step’s model means; steps follow their links, not the file’s order', () => {
  const m = (type, model) => aiOf({ type, config: { model } });
  assert.deepEqual(m('ai', 'default'), { engine: '', model: '' });
  assert.deepEqual(m('ai', 'sonnet'), { engine: 'claude-code', model: 'sonnet' });
  assert.deepEqual(m('ai', 'gemini-2.5-flash'), { engine: 'gemini-cli', model: 'gemini-2.5-flash' });
  assert.deepEqual(m('ai', 'gpt-5.1'), { engine: 'codex', model: 'gpt-5.1' });
  assert.deepEqual(m('ai', 'own:c1:mistral-large'), { engine: 'api', model: 'c1:mistral-large' });
  assert.deepEqual(m('save', 'opus'), { engine: '', model: '' }, 'a step that never used AI names none');
  const nodes = [{ id: 'c' }, { id: 'a' }, { id: 'b' }, { id: 'lost' }];
  assert.deepEqual(inOrder(nodes, [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }]).map((n) => n.id), ['a', 'b', 'c', 'lost']);
});

test('what isn’t an older pipeline is refused in plain words', () => {
  assert.throws(() => convert('not json'), /isn’t a pipeline Kea can read/);
  assert.throws(() => convert('{"v":1}'), /isn’t a pipeline Kea can read/);
  assert.throws(() => convert({ v: 2, nodes: [] }), /isn’t in the older form/);
  const empty = convert({ v: 1, name: 'Empty', nodes: [node('m', 'manual', 'Start')], edges: [] });
  assert.equal(empty.description.steps.length, 1);
  assert.ok(empty.notes.some((n) => /no steps after its start/.test(n)));
});

test('one older file: the folder is made first, then the older file and what was beside it go to the backups; its reports become notes', () => {
  const home = path.join(tmp, 'one');
  fs.mkdirSync(home, { recursive: true });
  const file = path.join(home, 'Weekly ad ideas.keaflow');
  fs.writeFileSync(file, JSON.stringify(ADS));
  fs.writeFileSync(path.join(home, 'Weekly ad ideas.kearuns'), '{"runs":[]}');
  fs.writeFileSync(path.join(home, 'Weekly ad ideas.keamemory.md'), 'The team likes short hooks.');
  const rep = path.join(home, 'Weekly ad ideas.kearesearch', 'pool-safety');
  fs.mkdirSync(rep, { recursive: true });
  fs.writeFileSync(path.join(rep, 'report.md'), '# Pool safety videos\n\nThe long report.');
  fs.writeFileSync(path.join(rep, 'digest.md'), 'Short hooks win.');
  const kept = [];
  const backups = path.join(tmp, 'backups-one');
  const d = old.convertFile(file, { backups, research: (r) => kept.push(r), fill: (x) => x.steps.forEach((s) => (s.engine ||= 'codex')) });
  assert.equal(d.dir, path.join(home, 'Weekly ad ideas'));
  assert.equal(F.isPipeline(d.dir), true);
  assert.equal(fs.existsSync(file), false, 'the older file is no longer beside it');
  assert.deepEqual(fs.readdirSync(home), ['Weekly ad ideas'], 'nor what was kept beside it');
  assert.deepEqual(fs.readdirSync(backups).sort(), ['Weekly ad ideas.keaflow', 'Weekly ad ideas.keamemory.md', 'Weekly ad ideas.kearesearch', 'Weekly ad ideas.kearuns']);
  assert.equal(fs.readFileSync(path.join(backups, 'Weekly ad ideas.keaflow'), 'utf8'), JSON.stringify(ADS), 'the older file whole, in the backups');
  assert.match(fs.readFileSync(path.join(d.dir, 'memory.md'), 'utf8'), /short hooks/, 'what it had learned comes along');
  assert.equal(kept.length, 1);
  assert.deepEqual([kept[0].slug, kept[0].title], ['pool-safety', 'Pool safety videos']);
  assert.match(kept[0].text, /Short hooks win\.[\s\S]*The long report\./, 'what it learned first, then the report as written');
  assert.deepEqual(d.research, ['pool-safety']);
  // A file Kea can't read is left exactly where it is.
  const bad = path.join(home, 'Broken.keaflow');
  fs.writeFileSync(bad, '{ not a pipeline');
  const r = old.convertAll({ roots: [home], backups });
  assert.deepEqual([r.done.length, r.failed.length], [0, 1]);
  assert.match(r.failed[0].error, /isn’t a pipeline Kea can read/);
  assert.equal(fs.readFileSync(bad, 'utf8'), '{ not a pipeline');
});

test('the stored Kea 0.195 profile: the data move leaves the order, and every pipeline in its workspaces converts', { skip: missing('work') }, () => {
  const p = openProfile('work');
  try {
    // (The stored trigger file names the folder the profile was made in: here they are where this copy is, as on a real PC.)
    const trig = path.join(p.profile, 'pipeline-triggers.json');
    const t = JSON.parse(fs.readFileSync(trig, 'utf8'));
    const here = (s) => String(s).replace(/^.*?[\\/]spaces[\\/]/i, `${p.spaces}${path.sep}`);
    t.pipelines = Object.fromEntries(Object.values(t.pipelines).map((x) => [here(x.path).toLowerCase(), { ...x, path: here(x.path) }]));
    fs.writeFileSync(trig, JSON.stringify(t));
    const before = fs.readFileSync(trig, 'utf8');

    const r = M.run({ profile: p.profile, app: 'test' });
    assert.equal(r.failed, null);
    assert.ok(r.ran.includes('pipelines-0001-pipeline-folders'), `the Pipelines pack’s move 1 ran (${r.ran})`);
    const order = JSON.parse(fs.readFileSync(path.join(p.profile, 'packs', 'pipelines', 'convert.json'), 'utf8'));
    assert.equal(order.state, 'pending');
    assert.deepEqual(order.on.map((f) => path.basename(f)), ['Weekly script.keaflow'], 'the pipeline whose trigger was on');
    assert.equal(fs.readFileSync(trig, 'utf8'), before, 'the trigger service’s file is only read');
    assert.deepEqual(M.run({ profile: p.profile, app: 'test' }).ran, [], 'and it doesn’t run twice');

    const backups = path.join(p.profile, 'backups', 'test', 'pipelines-0001-pipeline-folders');
    const roots = [...fs.readdirSync(p.spaces).map((n) => path.join(p.spaces, n))];
    const out = old.convertAll({ roots, files: order.files, backups, fill: (d) => d.steps.forEach((s) => (s.engine ||= 'claude-code')) });
    assert.deepEqual(out.failed, []);
    assert.deepEqual(out.done.map((d) => d.name).sort(), ['Loose notes', 'Roster check', 'Weekly script']);
    const weekly = F.read(path.join(p.spaces, 'Media', 'Pipelines', 'Weekly script'));
    assert.deepEqual(weekly.triggers.map((x) => [x.id, x.type, x.title]), [['start', 'schedule', 'Every Monday']]);
    assert.deepEqual(weekly.steps.map((s) => [s.title, s.engine]), [['Save the week’s note', 'claude-code']]);
    assert.equal(F.isPipeline(path.join(p.spaces, 'YMCA', 'Pipelines', 'Roster check')), true);
    assert.equal(F.isPipeline(path.join(p.spaces, 'Pipelines', 'Loose notes')), true);
    assert.deepEqual(old.findOld(p.spaces), [], 'no older file is left in the workspaces');
    assert.deepEqual(fs.readdirSync(backups).sort(), ['Loose notes.keaflow', 'Roster check.keaflow', 'Weekly script.keaflow', 'Weekly script.kearuns']);
    assert.deepEqual(old.convertAll({ roots, files: order.files, backups }).done, [], 'done once');
  } finally {
    p.close();
  }
});
