// Gap reports (electron/core/tools/gaps.cjs; docs/contracts/stage7.md, section 4): what counts as "couldn't", what
// is kept on this PC, and what goes to Kea's developer: the owner's as written, other people's only when they
// switched it on and then cleaned, nothing to a Kea account server that doesn't take them.
//   node --test test/tools/gaps.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createGaps, records, cantSentence } = require('../../electron/core/tools/gaps.cjs');
const { scrub } = require('../../electron/core/tools/scrub.cjs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-gaps-'));
let clock = 1_800_000_000_000;
const make = (mode, send) => {
  const sent = [];
  const file = path.join(dir, `${mode}-${Math.random().toString(36).slice(2)}.json`);
  const gaps = createGaps({ file, now: () => clock, mode: () => mode, send: send || (async (body) => (sent.push(body), { sent: true })) });
  return { gaps, sent, file };
};
const GAP = { chat: 'tab-1', wanted: 'Order the groceries from Fresh Mart, the login is sam@example.com', missing: 'No tool reaches Fresh Mart (https://freshmart.example/api needs a key I couldn’t get). See C:\\Users\\Sam\\list.txt', need: 'tool', tools: ['browser_open', 'Bad Name', 'connect_service'], engine: 'claude-code', model: 'claude-opus-5-5' };

test('what counts as “couldn’t”: the sentence in the AI’s answer that says so', () => {
  assert.equal(cantSentence('I looked at the sheet. I can’t send email from here, because no mail account is connected. Want me to draft it instead?'), 'I can’t send email from here, because no mail account is connected.');
  assert.equal(cantSentence('Done.\nI couldn’t find a way to reach the shop: there’s no tool for it'), 'I couldn’t find a way to reach the shop: there’s no tool for it');
  assert.equal(cantSentence('I wasn’t able to connect Fresh Mart.'), 'I wasn’t able to connect Fresh Mart.');
  assert.match(cantSentence('Kea doesn’t have a way to record audio yet.'), /Kea doesn’t have/);
  assert.match(cantSentence('There’s no tool in Kea to print labels.'), /no tool in Kea to print/);
  for (const t of ['I can’t add a voice-over to slides yet.', 'I cannot export to Keynote from here.', 'There’s no tool to record the screen in Kea.', 'Kea doesn’t support macros.', "I'm not able to send texts."]) assert.equal(cantSentence(t), t);
  // Ordinary answers, and "can't" that isn't about doing the task.
  for (const fine of ['I can’t find any spelling mistakes: it reads well.', 'Done! You can’t go wrong with this layout.', 'Done: 3 rows added.', 'I can do that. Which month?', 'You can’t divide by zero, so the formula shows an error.', 'She couldn’t attend, so the meeting moved.', 'I can’t wait to see it!', ''])
    assert.equal(cantSentence(fine), '', fine);
});

test('the owner’s gaps go by themselves, as written', async () => {
  const { gaps, sent } = make('owner');
  const g = gaps.note(GAP);
  await gaps.settled();
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0], {
    category: 'gap',
    request: 'Order the groceries from Fresh Mart, the login is sam@example.com',
    problem: 'No tool reaches Fresh Mart (https://freshmart.example/api needs a key I couldn’t get). See C:\\Users\\Sam\\list.txt',
    need: 'tool',
    place: 'chat',
    model: 'claude-opus-5-5',
    // (Only names that are tool names: nothing else a model wrote is sent as one.)
    tools: [{ name: 'browser_open', error: '' }, { name: 'connect_service', error: '' }]
  });
  assert.equal(gaps.list()[0].sent, true);
  assert.equal(g.id, gaps.list()[0].id);
});

test('everyone else: nothing leaves unless they switched it on, and then it is cleaned', async () => {
  const off = make('off');
  off.gaps.note(GAP);
  await off.gaps.settled();
  assert.equal(off.sent.length, 0);
  const kept = off.gaps.list()[0];
  assert.deepEqual([kept.sent, kept.why, kept.wanted], [false, 'Kept on this PC only.', GAP.wanted], 'their own list has it as written');

  const on = make('optin');
  on.gaps.note({ ...GAP, kind: 'job' });
  await on.gaps.settled();
  assert.equal(on.sent.length, 1);
  assert.equal(on.sent[0].request, 'Order the groceries from Fresh Mart, the login is [email]');
  assert.equal(on.sent[0].problem, 'No tool reaches Fresh Mart ([link] needs a key I couldn’t get). See [file]');
  assert.equal(on.sent[0].place, 'job');
  for (const leak of ['sam@example.com', 'freshmart.example', 'C:\\Users']) assert.ok(!JSON.stringify(on.sent[0]).includes(leak), leak);
  assert.equal(on.gaps.list()[0].wanted, GAP.wanted, 'the copy on this PC is still their own words');
});

test('a Kea account that doesn’t take them, or can’t be reached: the gap stays here and says why', async () => {
  const old = make('owner', async () => ({ sent: false, why: 'The Kea account server doesn’t take these yet.' }));
  old.gaps.note(GAP);
  await old.gaps.settled();
  assert.deepEqual([old.gaps.list()[0].sent, old.gaps.list()[0].why], [false, 'The Kea account server doesn’t take these yet.']);
  const down = make('owner', async () => {
    throw new Error('The Kea account can’t be reached.');
  });
  down.gaps.note(GAP);
  await down.gaps.settled();
  assert.deepEqual([down.gaps.list()[0].sent, down.gaps.list()[0].why], [false, 'The Kea account can’t be reached.']);
});

test('the same gap again within a day is kept once; the list is the newest first, kept across restarts, and one can be removed', async () => {
  const { gaps, sent, file } = make('owner');
  assert.ok(gaps.note(GAP));
  assert.equal(gaps.note(GAP), null);
  clock += 1000;
  gaps.note({ ...GAP, missing: 'Fresh Mart asked for a code only the person has.', need: 'access' });
  clock += 86_400_000;
  assert.ok(gaps.note(GAP), 'a day later it is news again');
  await gaps.settled();
  assert.equal(sent.length, 3);
  const again = createGaps({ file, now: () => clock, mode: () => 'off' });
  assert.deepEqual(again.list().map((g) => g.need), ['tool', 'access', 'tool']);
  assert.equal(again.list({ limit: 1 }).length, 1);
  assert.equal(again.remove(again.list()[1].id), true);
  assert.deepEqual(again.list().map((g) => g.need), ['tool', 'tool']);
  assert.throws(() => again.note({ wanted: 'x', missing: '' }), /what was missing/);
});

test('report_gap: the AI’s own note, for the chat it is in', async () => {
  const { gaps, sent } = make('owner');
  const told = [];
  const [tool] = records(gaps, { about: () => ({ engine: 'codex', model: 'gpt-5.5' }), reported: (chat) => told.push(chat) });
  assert.equal(tool.id, 'report_gap');
  assert.equal(tool.effect, 'read');
  assert.match(tool.run({ wanted: 'Book the dentist', missing: 'The practice has no online booking and no API.', need: 'tool' }, { chat: 'job:j12345', scope: {} }), /Noted/);
  assert.match(tool.run({ wanted: 'Book the dentist', missing: 'The practice has no online booking and no API.' }, { chat: 'job:j12345', scope: {} }), /Already noted/);
  await gaps.settled();
  assert.deepEqual(told, ['job:j12345', 'job:j12345']);
  const g = gaps.list()[0];
  assert.deepEqual([g.kind, g.need, g.engine, g.model, g.auto], ['job', 'tool', 'codex', 'gpt-5.5', false]);
  assert.equal(sent[0].place, 'job');
});

test('the three scrubs clean the same way: this one, the window’s and KeaC’s (when KeaC is beside Kea)', async (t) => {
  const samples = [GAP.wanted, GAP.missing, 'Call +1 (555) 123-4567 or @sam_r about id 9876543\nat /Users/sam/notes.txt'];
  const win = await import('../../src/lib/problemScrub.ts');
  for (const s of samples) assert.equal(scrub(s), win.scrub(s));
  const keac = path.join(process.env.KEAC_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'KeaC'), 'server', 'lib', 'aiReports.mjs');
  if (!fs.existsSync(keac)) return t.diagnostic('KeaC isn’t beside Kea here (or set KEAC_DIR): only the window’s was compared');
  const mod = await import(pathToFileURL(keac).href);
  for (const s of samples) assert.equal(scrub(s), mod.scrub(s));
});
