// "Take me to …" (Stage 18, docs/contracts/stage18.md): what the person said is matched against everything Kea can
// open with no AI, in well under 3 seconds; only when more than one thing fits is the AI asked one small question.
// The sources here are the real ones over stand-in data: a real vault in a temp folder, real files on disk, the
// real dates feed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const R = require('../../electron/core/goto/resolve.cjs');
const G = require('../../electron/core/goto/index.cjs');
const { createVault } = require('../../electron/core/vault/vault.cjs');
const dates = require('../../electron/core/dates/index.cjs');

// Wednesday 2027-01-13, 3 in the afternoon on this PC's clock.
const NOW = new Date(2027, 0, 13, 15, 0, 0).getTime();
const day = (n) => R.dayOf(NOW + n * 864e5);

let dir;
let parts;
before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-goto-'));
  // Files: a workspaces folder and a Documents folder.
  const put = (rel, text = 'x') => {
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, text);
    return p;
  };
  put('spaces/Pool/.kea-space.json', '{}');
  put('spaces/Pool/Guard rota spring.xlsx');
  put('spaces/Pool/Budget 2027.xlsx');
  put('spaces/Pool/reports/Budget notes.docx');
  put('docs/Lease agreement.pdf');
  put('docs/History essay draft.docx');
  put('docs/node_modules/left-pad/readme.md');
  put('docs/.hidden/secret.docx');
  // A vault: notes in Home and in a project, a links note (as Personal keeps them), site memory.
  const vault = createVault({ root: path.join(dir, 'spaces'), now: () => new Date(NOW) });
  vault.notes.write('', { title: 'Links', body: '- [Rec center sign-up](https://rec.example.org/signup)\n- [Library hours](https://library.example.edu/hours)', by: 'you' });
  vault.notes.write('', { title: 'Packing list for the lake', body: 'Sunscreen, towels.', by: 'you' });
  vault.notes.write('Pool', { title: 'Chlorine supplier comparison', body: 'Three suppliers.', by: 'kea' });
  vault.memory.write('site', 'my.frontrange.example.edu', { title: 'Front Range student portal', body: 'Sign in with the student id. Grades and holds are under Student Center.', urls: [{ title: 'Enroll in classes', url: 'https://my.frontrange.example.edu/registration/add' }, { title: 'Pay tuition', url: 'https://my.frontrange.example.edu/billing' }] });
  vault.memory.write('site', 'ymca.example.org', { title: 'YMCA staff site', body: 'Timesheets are approved on Mondays.', urls: [] });
  parts = {
    packs: () => [
      { id: 'school', name: 'School', loaded: true, manifest: { places: [{ id: 'school', label: 'Classes' }], screens: [] } },
      { id: 'work', name: 'Work', loaded: true, manifest: { places: [{ id: 'work', label: 'Schedule' }], screens: [] } },
      { id: 'pipelines', name: 'Pipelines', loaded: true, manifest: { places: [], screens: [{ id: 'studio' }] } }
    ],
    spaces: () => [{ name: 'Pool', dir: path.join(dir, 'spaces', 'Pool') }, { name: 'School', dir: path.join(dir, 'spaces', 'School'), builtin: 'school' }],
    chats: () => [
      { id: 'c1', title: 'Planning the spring swim lessons', project: 'Pool', updatedAt: NOW - 2 * 864e5 },
      { id: 'c2', title: 'Résumé for the aquatics director job', project: '', updatedAt: NOW - 9 * 864e5 }
    ],
    recent: () => [{ path: path.join(dir, 'docs', 'History essay draft.docx'), name: 'History essay draft.docx', openedAt: NOW - 3600e3 }],
    roots: () => [path.join(dir, 'spaces'), path.join(dir, 'docs')],
    dates: (q) => dates.items(q),
    vault: () => vault,
    logins: () => [{ site: 'instagram.com', username: 'never-shown' }]
  };
  dates._test.reset();
  dates._test.packs(() => [
    {
      pack: 'school',
      fn: () => [
        { id: 'ex1', kind: 'exam', title: 'Chapter 4 exam', start: `${day(0)}T23:59:00`, group: 'BIO 111', open: { place: 'calendar', args: { item: 'ex1', day: day(0) } } },
        { id: 'hw1', kind: 'due', title: 'Lab report 3', start: day(0), group: 'CHE 101', open: { place: 'calendar', args: { item: 'hw1', day: day(0) } } },
        { id: 'ex2', kind: 'exam', title: 'Midterm', start: day(9), group: 'HIS 121', open: { place: 'calendar', args: { item: 'ex2', day: day(9) } } },
        { id: 'hw0', kind: 'due', title: 'Discussion 2', start: day(-3), group: 'HIS 121', done: true },
        ...[0, 7, 14, 21].map((n) => ({ id: `lec${n}`, kind: 'class', title: 'Biology lecture', start: `${day(n + 1)}T09:00:00`, group: 'BIO 111' }))
      ]
    },
    { pack: 'work', fn: () => [{ id: 's1', kind: 'shift', title: 'Lifeguard shift', start: `${day(1)}T06:00:00`, end: `${day(1)}T12:00:00`, group: 'YMCA', open: { place: 'work' } }] },
    { pack: 'personal', fn: () => [{ id: 'p1', kind: 'event', title: 'Dentist', start: `${day(2)}T10:00:00`, open: { place: 'event', args: { id: 'p1', day: day(2) } } }] }
  ]);
});
after(() => {
  dates._test.reset();
  fs.rmSync(dir, { recursive: true, force: true });
});

const open = (o = {}) => G.createGoto({ now: () => NOW + (o.tick ? o.tick() : 0), sources: G.realSources(parts), ...o });
// (What the window adds: its open tabs and the Settings pages.)
const extra = [
  { id: 'setting:voice', type: 'setting', title: 'Settings: Voice', also: 'settings', target: { go: 'settings', section: 'voice' } },
  { id: 'setting:appearance', type: 'setting', title: 'Settings: Appearance', also: 'settings', target: { go: 'settings', section: 'appearance' } }
];

test('what was asked: the words, the kind of thing, and when', () => {
  const a = R.parse('Take me to my exam due tonight', NOW);
  assert.deepEqual([a.go, a.work, a.words, a.kinds.map((k) => k.kind), a.time, a.due], [true, false, [], ['exam'], { from: day(0), to: day(0) }, true]);
  const b = R.parse('bring up the budget document', NOW);
  assert.deepEqual([b.go, b.words, b.kinds.map((k) => k.kind), b.time], [true, ['budget'], ['file'], null]);
  const c = R.parse('open where I enroll in classes', NOW);
  assert.deepEqual([c.go, c.words], [true, ['enroll', 'class']]);
  assert.deepEqual(R.parse('my shift tomorrow', NOW).time, { from: day(1), to: day(1) });
  assert.deepEqual(R.parse('what is due this week', NOW).time, { from: day(0), to: day(4) }, 'through Sunday');
  assert.deepEqual(R.parse('the midterm next friday', NOW).time, { from: day(9), to: day(9) });
  // Asking for work is not asking for a place.
  for (const t of ['open a new document and write a poem about the lake', 'open the budget and fix the totals', 'show me the essay then summarize it']) assert.equal(R.parse(t, NOW).work, true, t);
  for (const t of ['budget', 'what should I eat']) assert.equal(R.parse(t, NOW).go, false, t);
});

test('the owner’s three sentences land on the exact place, with no AI', async () => {
  let asked = 0;
  const g = open({ ai: async () => (asked++, { text: '1' }) });
  const exam = await g.resolve({ text: 'Take me to my exam due tonight', extra });
  assert.deepEqual([exam.how, exam.sure, exam.pick.title], ['local', true, 'Chapter 4 exam']);
  assert.deepEqual(exam.pick.target, { go: 'date', pack: 'school', item: 'ex1', day: day(0), open: { place: 'calendar', args: { item: 'ex1', day: day(0) } } });

  const doc = await g.resolve({ text: 'bring up the lease agreement document', extra });
  assert.deepEqual([doc.how, doc.sure, doc.pick.type, doc.pick.target], ['local', true, 'file', { go: 'file', path: path.join(dir, 'docs', 'Lease agreement.pdf') }]);

  const enroll = await g.resolve({ text: 'open where I enroll in classes', extra });
  assert.deepEqual([enroll.how, enroll.sure, enroll.pick.title, enroll.pick.target], ['local', true, 'Enroll in classes', { go: 'url', url: 'https://my.frontrange.example.edu/registration/add' }]);
  assert.equal(asked, 0, 'the AI was never asked');
});

test('every kind of thing is found: places, settings, workspaces, chats, notes, saved links, sites, dated items', async () => {
  const g = open();
  const to = async (text) => {
    const r = await g.resolve({ text, extra, ai: false });
    return r.sure ? [r.pick.type, r.pick.title, r.pick.target.go] : ['not sure', r.list.map((c) => c.title)];
  };
  assert.deepEqual(await to('go to the calendar'), ['place', 'Calendar', 'place']);
  assert.deepEqual(await to('open pipelines'), ['place', 'Pipelines', 'place']);
  assert.deepEqual(await to('take me to my alerts'), ['place', 'Alerts', 'place']);
  assert.deepEqual(await to('open voice settings'), ['setting', 'Settings: Voice', 'settings']);
  assert.deepEqual(await to('go to the Pool workspace'), ['workspace', 'Pool', 'workspace']);
  assert.deepEqual(await to('bring up the swim lessons chat'), ['chat', 'Planning the spring swim lessons', 'chat']);
  assert.deepEqual(await to('pull up my resume chat'), ['chat', 'Résumé for the aquatics director job', 'chat'], 'accents don’t matter');
  assert.deepEqual(await to('show me the chlorine supplier note'), ['note', 'Chlorine supplier comparison', 'note']);
  assert.deepEqual(await to('open the rec center sign-up'), ['link', 'Rec center sign-up', 'url'], 'a link kept in a note');
  assert.deepEqual(await to('take me to instagram'), ['site', 'instagram.com', 'url'], 'a site with a saved sign-in');
  assert.deepEqual(await to('open the ymca staff site'), ['site', 'YMCA staff site', 'url']);
  assert.deepEqual(await to('take me to my shift tomorrow'), ['date', 'Lifeguard shift', 'date']);
  assert.deepEqual(await to('show me the dentist appointment'), ['date', 'Dentist', 'date']);
  assert.deepEqual(await to('open the guard rota spreadsheet'), ['file', 'Guard rota spring.xlsx', 'file']);
  assert.deepEqual(await to('open my history essay'), ['file', 'History essay draft.docx', 'file'], 'a recent file');
  // Something that repeats under one name is one choice: the next one.
  const lec = await g.resolve({ text: 'take me to the biology lecture', extra, ai: false });
  assert.deepEqual([lec.sure, lec.pick.target.day], [true, day(1)]);
  // A saved sign-in's user name is never part of what is found or shown.
  assert.doesNotMatch(JSON.stringify(await g.resolve({ text: 'never-shown', extra, ai: false })), /never-shown/);
  // Folders that aren't the person's documents are not looked in.
  assert.equal((await g.resolve({ text: 'open the secret document', extra, ai: false })).how, 'none');
  assert.equal((await g.resolve({ text: 'take me to the moon landing footage', extra, ai: false })).how, 'none');
});

test('more than one thing fits: one small AI call with what was said and the few names, nothing else', async () => {
  const calls = [];
  const g = open({ ai: async (q) => (calls.push(q), { text: 'It is 2.' }) });
  const local = await g.resolve({ text: 'bring up the budget', extra, ai: false });
  assert.deepEqual([local.how, local.sure], ['local', false]);
  assert.deepEqual(local.list.map((c) => c.title).sort(), ['Budget 2027.xlsx', 'Budget notes.docx']);
  assert.equal(calls.length, 0, 'ai: false never asks');

  const r = await g.resolve({ text: 'bring up the budget', extra });
  assert.equal(calls.length, 1);
  assert.deepEqual([r.how, r.sure, r.pick.title], ['ai', true, r.list[1].title]);
  const { system, prompt } = calls[0];
  assert.match(prompt, /^They said: "bring up the budget"\n\n1\. /);
  assert.equal(prompt.split('\n').filter((l) => /^\d+\. /.test(l)).length, r.list.length);
  assert.ok(system.length + prompt.length < 700, `a tiny prompt (${system.length + prompt.length} characters)`);
  assert.doesNotMatch(prompt, /Lease|swim lessons|Chlorine|Sunscreen|frontrange/, 'nothing but the candidates');

  // The choice already made (the person in the bar's list, the chat's AI from the list): no AI call.
  const chosen = await g.resolve({ text: 'bring up the budget', extra, choose: local.list[1].id });
  assert.deepEqual([chosen.how, chosen.sure, chosen.pick.id, calls.length], ['local', true, local.list[1].id, 1]);

  // "None of these" or nonsense from the AI: the list is the answer.
  const none = await open({ ai: async () => ({ text: '0' }) }).resolve({ text: 'bring up the budget', extra });
  assert.deepEqual([none.how, none.sure, none.list.length], ['local', false, 2]);
  // The person switched the AI pick off (Settings → AI → Advanced).
  let n = 0;
  const off = await open({ ai: async () => (n++, { text: '1' }), setting: (k, d) => (k === 'goto.ai' ? false : d) }).resolve({ text: 'bring up the budget', extra });
  assert.deepEqual([off.sure, n], [false, 0]);
});

test('an AI that is slow is given up on at the limit: the answer is the list, in under 3 seconds', async () => {
  let aborted = false;
  const g = G.createGoto({ sources: G.realSources(parts), ai: ({ signal }) => new Promise(() => signal.addEventListener('abort', () => (aborted = true))) });
  await g.warm();
  const t0 = Date.now();
  const r = await g.resolve({ text: 'bring up the budget', extra });
  const ms = Date.now() - t0;
  assert.deepEqual([r.how, r.sure, r.aiTimedOut, r.list.length], ['local', false, true, 2]);
  assert.ok(aborted, 'the call was stopped');
  assert.ok(ms >= G.AI_WAIT_MS - 50 && ms < 3000, `${ms} ms`);
});

test('the one AI call is recorded under its own feature name, with no tools, on the easy model', async () => {
  require('../worker/electronStub.cjs');
  const at = (rel) => require.resolve(`../../electron/core/${rel}`);
  const started = [];
  const stand = (file, exports) => (require.cache[at(file)] = { id: at(file), filename: at(file), loaded: true, exports });
  const was = ['governor/index.cjs', 'engine/adapter.cjs', 'engine/engineChoice.cjs'].map((f) => [at(f), require.cache[at(f)]]);
  stand('governor/index.cjs', { get: () => ({ place: (a) => ({ engine: a.engine, model: a.easy ? 'easy-model' : a.model }) }) });
  stand('engine/engineChoice.cjs', { chosen: () => ({ engine: 'codex', model: 'big-model', effort: 'high' }) });
  stand('engine/adapter.cjs', { start: (spec) => (started.push(spec), { stop() {}, done: Promise.resolve({ text: '2', usage: { input: 90, output: 1 } }) }) });
  try {
    const out = await G.askAi(R.pickPrompt('bring up the budget', [{ title: 'Budget 2027.xlsx', type: 'file' }, { title: 'Budget notes.docx', type: 'file' }]));
    assert.equal(out.text, '2');
    const [spec] = started;
    assert.equal(spec.tags.feature, 'take-me-to');
    assert.deepEqual({ feature: spec.tags.call.feature, kind: spec.tags.call.kind, conv: /^goto-/.test(spec.tags.call.conv) }, { feature: 'take-me-to', kind: 'other', conv: true });
    assert.deepEqual([spec.engine, spec.model, spec.tools, spec.effort], ['codex', 'easy-model', 'none', 'low']);
    assert.equal(spec.content.length, 1);
  } finally {
    for (const [file, m] of was) m ? (require.cache[file] = m) : delete require.cache[file];
  }
});

test('timing: a first answer and every later one are far under 3 seconds on a large profile', async () => {
  // 6,000 files, 500 chats, 900 dated items, 1,200 notes, 300 saved links and sites beside the small set above.
  const big = {
    ...G.realSources(parts),
    manyFiles: () => Array.from({ length: 6000 }, (_, i) => ({ id: `file:big${i}`, type: 'file', title: `Report ${i} ${['draft', 'final', 'notes', 'scan'][i % 4]}.${['docx', 'xlsx', 'pdf', 'pptx'][i % 4]}`, also: `Folder ${i % 90}`, target: { go: 'file', path: `C:/big/${i}` } })),
    manyChats: () => Array.from({ length: 500 }, (_, i) => ({ id: `chat:big${i}`, type: 'chat', title: `Conversation about topic ${i}`, at: NOW - i * 3600e3, target: { go: 'chat', chat: `big${i}` } })),
    manyDates: () => Array.from({ length: 900 }, (_, i) => ({ id: `date:big${i}`, type: 'date', title: `Reading ${i}`, kind: 'due', date: day((i % 120) - 30), also: `CLS ${i % 7}`, target: { go: 'date', pack: 'school', item: `big${i}`, day: day((i % 120) - 30) } })),
    manyNotes: () => Array.from({ length: 1200 }, (_, i) => ({ id: `note:big${i}`, type: 'note', title: `Note ${i} on subject ${i % 50}`, target: { go: 'note', project: '', note: `n${i}` } })),
    manySites: () => Array.from({ length: 300 }, (_, i) => ({ id: `site:big${i}`, type: 'site', title: `Service ${i}`, also: `service${i}.example.com`, target: { go: 'url', url: `https://service${i}.example.com` } }))
  };
  const g = G.createGoto({ sources: big, now: () => NOW });
  const asks = ['Take me to my exam due tonight', 'bring up the lease agreement document', 'open where I enroll in classes', 'take me to my shift tomorrow', 'open report 4521 final', 'go to the calendar', 'pull up the chlorine supplier note'];
  const t0 = performance.now();
  const first = await g.resolve({ text: asks[0], extra });
  const cold = performance.now() - t0;
  assert.deepEqual([first.sure, first.pick.title], [true, 'Chapter 4 exam']);
  const times = [];
  for (let round = 0; round < 3; round++) {
    for (const text of asks) {
      const t = performance.now();
      const r = await g.resolve({ text, extra, ai: false });
      times.push(performance.now() - t);
      assert.equal(r.sure, true, text);
    }
  }
  const worst = Math.max(...times);
  const mean = times.reduce((a, b) => a + b, 0) / times.length;
  console.log(`take me to, ${[...g._kept.values()].reduce((n, k) => n + k.list.length, 0)} things to pick from: first answer ${cold.toFixed(0)} ms (building the list), then mean ${mean.toFixed(1)} ms, worst ${worst.toFixed(1)} ms`);
  assert.ok(cold < 3000, `first answer ${cold.toFixed(0)} ms`);
  assert.ok(worst < 300, `worst later answer ${worst.toFixed(0)} ms`);
});

test('a slow folder never holds an answer up: the first answer waits briefly, later ones not at all', async () => {
  let release;
  const slow = { ...G.realSources(parts), slowDrive: () => new Promise((r) => (release = () => r([{ id: 'file:slow', type: 'file', title: 'Thumb drive plan.docx', target: { go: 'file', path: 'E:/plan.docx' } }]))) };
  const g = G.createGoto({ sources: slow });
  let t = Date.now();
  const first = await g.resolve({ text: 'go to the calendar', extra, ai: false });
  const waited = Date.now() - t;
  assert.equal(first.pick.title, 'Calendar');
  assert.ok(waited < 2000, `first ${waited} ms`);
  t = Date.now();
  await g.resolve({ text: 'open pipelines', extra, ai: false });
  assert.ok(Date.now() - t < 300, `still without the slow folder, and not waiting for it again (${Date.now() - t} ms)`);
  release();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal((await g.resolve({ text: 'open the thumb drive plan', extra, ai: false })).pick.title, 'Thumb drive plan.docx');
});

test('walking for file names: only what Kea opens, never hidden or program folders, within its limits', async () => {
  const found = await G.walkFiles([path.join(dir, 'docs'), path.join(dir, 'spaces')]);
  assert.deepEqual(found.map((f) => f.name).sort(), ['Budget 2027.xlsx', 'Budget notes.docx', 'Guard rota spring.xlsx', 'History essay draft.docx', 'Lease agreement.pdf']);
  assert.equal((await G.walkFiles([path.join(dir, 'spaces')], { max: 2 })).length, 2);
  assert.deepEqual(await G.walkFiles([path.join(dir, 'no-such-folder')]), []);
  assert.deepEqual(G.linksIn('- [A](https://a.example/x) and [B](http://b.example) but not [C](file:///c) or [D](javascript:alert(1))').map((l) => l.title), ['A', 'B']);
});
