// Notes that fill in by themselves (Kea 0.161): the notes block an answer ends with is taken out and kept (no extra AI
// request), the privacy filter, duplicates merging, a newer note replacing an older one (kept as history), notes with
// an end date dropping out, picking the few notes a question needs within a token cap, the "Used N notes" line, old
// .kea-memory.md files still loading, and the real sidebar loop against a stand-in AI. No AI, no network.
//   node --test test/assistant/contextNotes.test.mjs
import { test } from 'node:test';
import { engineStandIn } from '../engineStandIn.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { bundleWith } from '../../packs/pipelines/test/stubBundle.mjs';

const N = await bundleWith("export * from '../../../src/lib/notesCore';");
const DAY = '2026-12-11';

// ---------- The notes block ----------
test('the notes block is taken out of the answer and read; bad lines are skipped', () => {
  const answer = `Here's the schedule for next week.\n\n<kea-notes>\n{"text":"Ana Ruiz is off from Dec 20, 2026 to Jan 3, 2027.","cat":"people","scope":"folder","until":"2027-01-03"}\nnot json\n{"cat":"facts"}\n{"text":"Headings use Georgia, body Inter.","cat":"design","scope":"file","pin":true}\n</kea-notes>`;
  const r = N.splitTail(answer);
  assert.equal(r.clean, "Here's the schedule for next week.");
  assert.equal(r.items.length, 2);
  assert.deepEqual(r.items[0], { text: 'Ana Ruiz is off from Dec 20, 2026 to Jan 3, 2027.', cat: 'people', scope: 'folder', until: '2027-01-03', replaces: undefined, pin: false, asked: false });
  assert.equal(r.items[1].pin, true);
  // A JSON array, a code fence around it, a block cut off at the end: all handled.
  assert.equal(N.splitTail('Done.\n```json\n<kea-notes>\n[{"text":"Uses the blue palette."}]\n</kea-notes>\n```').clean, 'Done.');
  assert.equal(N.splitTail('Done.\n```json\n<kea-notes>\n[{"text":"Uses the blue palette."}]\n</kea-notes>\n```').items.length, 1);
  assert.equal(N.splitTail('Done.\n<kea-notes>\n{"text":"Half').clean, 'Done.');
  assert.deepEqual(N.splitTail('No notes here.'), { clean: 'No notes here.', items: [] });
  // An unknown scope or category lands safely.
  assert.equal(N.scopeOf('folder'), 'project');
  assert.equal(N.scopeOf('me'), 'me');
  assert.equal(N.scopeOf('whatever'), 'doc');
  assert.equal(N.catOf('people'), 'People and availability');
  assert.equal(N.catOf('nonsense'), 'Facts');
});

test('while it streams, not even the start of the block shows', () => {
  const full = 'All set.\n\n<kea-notes>\n{"text":"x"}\n</kea-notes>';
  for (let i = 0; i <= full.length; i++) {
    const shown = N.visibleText(full.slice(0, i));
    assert.ok(!/<|kea-/.test(shown), `at ${i}: ${JSON.stringify(shown)}`);
    assert.ok('All set.'.startsWith(shown.trimEnd()), `at ${i}: ${JSON.stringify(shown)}`);
  }
  assert.equal(N.visibleText('Use a < b here'), 'Use a < b here');
  assert.equal(N.visibleText('Plain answer'), 'Plain answer');
});

// ---------- Privacy ----------
test('the privacy filter: secrets never; IDs and health only when the person asked', () => {
  const never = ['The front desk password is hunter2', 'Her API key is sk-ant-api03-abcdefghijklmnop', 'Card 4111 1111 1111 1111 for supplies', 'Routing number for payroll is on file', 'The Wi-Fi passcode is on the fridge', 'Token ghp_abcdefghijklmnopqrstuvwxyz0123'];
  for (const t of never) {
    assert.ok(N.privateReason(t), t);
    assert.ok(N.privateReason(t, true), `even when asked: ${t}`);
  }
  for (const t of ['Ana is out for surgery until Jan 3', 'Ben takes medication at noon', 'Her SSN is 123-45-6789', 'Passport number ends 4471', 'Kim has ADHD and needs breaks']) {
    assert.ok(N.privateReason(t), t);
    assert.equal(N.privateReason(t, true), '', `asked: ${t}`);
  }
  for (const t of ['Ana Ruiz is off from Dec 20 to Jan 3.', 'Sign reminders as Kaden.', 'Headings use Georgia 28 pt.', 'Shifts are 6-2 and 2-10.', 'Order 1234 5678 ships Friday', 'Files live in Reports/2026/December/Holiday-schedule-final-v2_Version3.docx']) assert.equal(N.privateReason(t), '', t);
  // "asked" counts only when the person's own words asked for it.
  assert.ok(N.askedToRemember('Please remember that I have a doctor’s appointment Friday'));
  assert.ok(N.askedToRemember('note that for later'));
  assert.ok(!N.askedToRemember('Make the schedule for next week'));
});

// ---------- Merging ----------
test('duplicates merge, a newer note about the same thing replaces the older one (kept as history), others are added', () => {
  let facts = [];
  let r = N.mergeFact(facts, { text: 'Ana Ruiz is off Dec 20 to Jan 3.', cat: 'people', until: '2027-01-03' }, { day: DAY });
  assert.equal(r.how, 'added');
  facts = r.facts;
  r = N.mergeFact(facts, { text: 'ana ruiz is off dec 20 to jan 3', cat: 'people' }, { day: DAY });
  assert.equal(r.how, 'same', 'same words');
  assert.equal(r.facts, facts, 'nothing changes, so nothing is written');
  r = N.mergeFact(facts, { text: 'Ben Cole runs Saturday shifts.', cat: 'people' }, { day: DAY });
  assert.equal(r.how, 'added', 'another person');
  facts = r.facts;
  r = N.mergeFact(facts, { text: 'Ana Ruiz is now off Dec 22 to Jan 5.', cat: 'people', until: '2027-01-05' }, { day: '2026-12-12' });
  assert.equal(r.how, 'replaced');
  assert.equal(r.replaced.text, 'Ana Ruiz is off Dec 20 to Jan 3.');
  facts = r.facts;
  const live = facts.filter((f) => !f.old);
  assert.deepEqual(live.map((f) => f.text), ['Ana Ruiz is now off Dec 22 to Jan 5.', 'Ben Cole runs Saturday shifts.'], 'the newer one takes the older one’s place');
  assert.equal(facts.filter((f) => f.old).length, 1, 'the older one is kept as history');
  // Named by the model with "replaces".
  r = N.mergeFact(facts, { text: 'Saturday shifts are now run by Dee Park.', cat: 'people', replaces: 'Ben Cole runs Saturday' }, { day: DAY });
  assert.equal(r.how, 'replaced');
  // Undo brings the older note back in its place.
  const undone = N.undoFact(r.facts, r.fact.id);
  assert.deepEqual(undone.filter((f) => !f.old).map((f) => f.text), ['Ana Ruiz is now off Dec 22 to Jan 5.', 'Ben Cole runs Saturday shifts.']);
  // A file's note only merges with notes about that same file.
  r = N.mergeFact(facts, { text: 'Ben Cole runs Saturday shifts.', cat: 'people', doc: 'Schedule.xlsx' }, { day: DAY });
  assert.equal(r.how, 'added');
  // Same subject, another category: not a replacement.
  r = N.mergeFact(facts, { text: 'Ana Ruiz prefers texts over calls.', cat: 'preferences' }, { day: DAY });
  assert.equal(r.how, 'added');
});

test('a note with an end date is past the day after, and is never picked', () => {
  const f = { id: 'a', cat: 'People and availability', text: 'Ana Ruiz is off Dec 20 to Jan 3.', until: '2027-01-03' };
  assert.equal(N.isPast(f, '2027-01-03'), false, 'the last day still counts');
  assert.equal(N.isPast(f, '2027-01-04'), true);
  const c = [{ fact: f, scope: 'project', where: 'folder' }];
  assert.equal(N.pickNotes(c, 'Who is off over the holidays, Ana?', { day: '2026-12-30' }).length, 1);
  assert.equal(N.pickNotes(c, 'Who is off over the holidays, Ana?', { day: '2027-01-04' }).length, 0);
  // Pinned or not, a past or replaced note never goes.
  assert.equal(N.pickNotes([{ fact: { ...f, pin: true }, scope: 'project', where: 'f' }], 'anything', { day: '2027-02-01' }).length, 0);
  assert.equal(N.pickNotes([{ fact: { ...f, old: 'b' }, scope: 'project', where: 'f' }], 'Ana', { day: DAY }).length, 0);
});

// ---------- Picking ----------
const many = () => {
  const people = ['Ana Ruiz', 'Ben Cole', 'Dee Park', 'Eli Shaw', 'Fay Lim', 'Gus Hart', 'Ivy Dunn', 'Jon Reyes'];
  const out = people.map((p, i) => ({ fact: { id: `p${i}`, cat: 'People and availability', text: `${p} works the ${['morning', 'evening'][i % 2]} desk on weekdays.` }, scope: 'project', where: 'folder' }));
  for (let i = 0; i < 60; i++) out.push({ fact: { id: `f${i}`, cat: 'Facts', text: `Pool rule ${i}: lane ${i % 8} is for laps during block ${i}.` }, scope: 'project', where: 'folder' });
  out.push({ fact: { id: 'v', cat: 'People and availability', text: 'Ana Ruiz is on vacation from Dec 20 to Jan 3.', until: '2027-01-03' }, scope: 'project', where: 'folder' });
  out.push({ fact: { id: 'pin', cat: 'Preferences', text: 'Sign every message as Kaden, front desk lead.', pin: true }, scope: 'me', where: 'about you' });
  out.push({ fact: { id: 'd', cat: 'Design', text: 'Headings use Georgia; the accent is teal #2a9d8f.' }, scope: 'doc', here: true, where: 'this file' });
  out.push({ fact: { id: 'd2', cat: 'Design', text: 'Logo sits top left, never stretched.' }, scope: 'doc', here: false, where: 'Flyer.docx in the folder' });
  return out;
};

test('ranking: the notes a question is about come first, pinned ones always, within the token cap', () => {
  const cands = many();
  const got = N.pickNotes(cands, 'Who can cover for Ana over the holidays?', { cap: 600, day: DAY });
  const ids = got.map((p) => p.fact.id);
  assert.equal(ids[0], 'pin', 'pinned first');
  assert.ok(ids.includes('v'), 'Ana’s vacation');
  assert.ok(ids.indexOf('v') < ids.indexOf('p0'), 'the vacation note outranks her desk note (availability words)');
  assert.ok(!ids.some((id) => id.startsWith('f')), 'no pool rules: nothing in the question matches them');
  assert.ok(!ids.includes('d2'), 'another file’s design note, not asked about');
  assert.ok(ids.includes('d'), 'this file’s own notes fill spare room');
  const total = got.reduce((n, p) => n + p.tokens, 0);
  assert.ok(total <= 600, `${total} tokens`);
  // A small cap keeps only the best (pinned ones still go).
  const small = N.pickNotes(cands, 'Who can cover for Ana over the holidays?', { cap: 50, day: DAY });
  assert.deepEqual(small.map((p) => p.fact.id).slice(0, 2), ['pin', 'v']);
  assert.ok(small.reduce((n, p) => n + p.tokens, 0) <= 50 + small[0].tokens);
  // A question about the pool rules fills the cap with them, never past it.
  const rules = N.pickNotes(cands, 'Which lane is for laps during each block? Pool rule list please', { cap: 300, day: DAY });
  assert.ok(rules.filter((p) => p.fact.id.startsWith('f')).length >= 5);
  assert.ok(rules.reduce((n, p) => n + p.tokens, 0) <= 300);
  // The design question finds the design notes.
  const design = N.pickNotes(cands, 'What colour should the heading be?', { cap: 600, day: DAY }).map((p) => p.fact.id);
  assert.ok(design.includes('d'));
});

test('the block names where each note is kept and today’s date; "Used N notes"', () => {
  const got = N.pickNotes(many(), 'Is Ana around at Christmas?', { cap: 600, day: DAY });
  const block = N.notesBlock(got, DAY);
  assert.match(block, /^\[Notes Kea keeps that may matter here \(today is Friday 2026-12-11\)/);
  assert.match(block, /- \(folder\) \[People and availability\] Ana Ruiz is on vacation from Dec 20 to Jan 3\. \(until 2027-01-03\)/);
  assert.match(block, /- \(about you\) \[Preferences\] Sign every message as Kaden/);
  assert.equal(N.notesBlock([], DAY), '');
  assert.equal(N.usedLabel(3), 'Used 3 notes');
  assert.equal(N.usedLabel(1), 'Used 1 note');
  assert.equal(N.usedLabel(0), '');
});

// ---------- The file ----------
test('old .kea-memory.md files (Kea 0.104-0.160) still load, and are rewritten in the new format', () => {
  const old = `# What Claude remembers about YMCA front desk\r\n\r\nKea keeps this file for Claude. Edit or delete anything; Claude reads it at the start of each conversation about this folder.\r\n\r\n## Preferences\r\n- Sign reminders as Kaden, front desk lead.\r\n\r\n## People\r\n- Ana Ruiz runs Saturday shifts.\r\n\r\n## Facts\r\n- Shifts are 6-2 and 2-10.\r\n\r\n## How things are done\r\n- Swap requests go through the binder.\r\n`;
  const nf = N.parseNotes(old);
  assert.deepEqual(nf.facts.map((f) => [f.cat, f.text]), [
    ['Preferences', 'Sign reminders as Kaden, front desk lead.'],
    ['People and availability', 'Ana Ruiz runs Saturday shifts.'],
    ['Facts', 'Shifts are 6-2 and 2-10.'],
    ['Facts', 'Swap requests go through the binder.']
  ]);
  assert.equal(new Set(nf.facts.map((f) => f.id)).size, 4, 'every note gets an id');
  assert.deepEqual(N.parseNotes(old).facts.map((f) => f.id), nf.facts.map((f) => f.id), 'the same ids every time it is read');
  const md = N.writeNotes('YMCA front desk', nf);
  const byId = (l) => [...l].sort((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual(byId(N.parseNotes(md).facts), byId(nf.facts), 'round-trips');
  assert.ok(md.indexOf('## People and availability') < md.indexOf('## Preferences'), 'categories in a fixed order');
});

test('the file: one line per note, history and the folder’s switch round-trip; a change is a one-line diff; it stays small', () => {
  let facts = [];
  for (const t of ['Ana Ruiz is off Dec 20 to Jan 3.', 'Ben Cole runs Saturday shifts.', 'Headings use Georgia.']) facts = N.mergeFact(facts, { text: t, cat: t.startsWith('Head') ? 'design' : 'people', until: t.startsWith('Ana') ? '2027-01-03' : undefined, src: 'chat about Schedule.xlsx' }, { day: DAY }).facts;
  facts = N.mergeFact(facts, { text: 'Use teal for headings.', cat: 'design', doc: 'Flyer.docx' }, { day: DAY }).facts;
  facts = N.mergeFact(facts, { text: 'Ana Ruiz is off Dec 22 to Jan 5.', cat: 'people', until: '2027-01-05' }, { day: DAY }).facts;
  const nf = { facts, capture: false };
  const md = N.writeNotes('YMCA', nf);
  assert.match(md, /^- Ana Ruiz is off Dec 22 to Jan 5\. <!-- \{"id":"n[0-9a-z]+","at":"2026-12-11","until":"2027-01-05"\} -->$/m);
  assert.match(md, /## Earlier versions\n- Ana Ruiz is off Dec 20 to Jan 3\./);
  assert.match(md, /"doc":"Flyer.docx"/);
  const back = N.parseNotes(md);
  assert.equal(back.capture, false);
  assert.deepEqual(back.facts.map((f) => f.text).sort(), facts.map((f) => f.text).sort());
  assert.equal(back.facts.find((f) => f.text.includes('Dec 20')).old.length > 0, true);
  // Pinning one note changes one line.
  const pinned = { ...back, facts: back.facts.map((f) => (f.text.startsWith('Ben') ? { ...f, pin: true } : f)) };
  const a = md.split('\n');
  const b = N.writeNotes('YMCA', pinned).split('\n');
  assert.equal(a.length, b.length);
  assert.equal(a.filter((l, i) => l !== b[i]).length, 1);
  // History is capped, and a full store drops its oldest history first.
  let big = [];
  for (let i = 0; i < 60; i++) big = N.mergeFact(big, { text: `Desk phone extension is ${100 + i}.`, cat: 'facts' }, { day: DAY, salt: String(i) }).facts;
  assert.equal(big.filter((f) => !f.old).length, 1, 'each one replaced the last');
  const trimmed = N.trim({ facts: big }, 'x');
  assert.equal(trimmed.facts.filter((f) => f.old).length, N.HISTORY_MAX);
  assert.equal(trimmed.facts.find((f) => !f.old).text, 'Desk phone extension is 159.');
  // A line someone typed by hand (no comment) is a note too; "<!--" inside a note can't break the file.
  const hand = N.parseNotes(`${md}\n## Decisions\n- We print flyers on Fridays.\n- Odd <!-- text --> here\n`);
  assert.ok(hand.facts.some((f) => f.cat === 'Decisions' && f.text === 'We print flyers on Fridays.'));
  assert.ok(N.parseNotes(N.writeNotes('x', hand)).facts.length === hand.facts.length);
});

// ---------- The real sidebar loop ----------
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-ctxnotes-test-'));
const folder = path.join(scratch, 'YMCA');
fs.mkdirSync(folder, { recursive: true });
const sheet = path.join(folder, 'Schedule.txt');
fs.writeFileSync(sheet, 'Week of Dec 15: Ana mornings, Ben evenings.');
const sent = [];
const typedLog = [];
const listeners = new Set();
let reply = () => 'OK.';
globalThis.window ||= globalThis;
const ls = new Map();
globalThis.localStorage = { getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => void ls.set(k, String(v)), removeItem: (k) => void ls.delete(k) };
globalThis.__cnApi = {
  readFile: async (p) => ({ path: p, name: path.basename(p), data: new Uint8Array(fs.readFileSync(p)) }),
  writeFile: async (p, data) => fs.writeFileSync(p, Buffer.from(data)),
  tools: { said: (chat, text) => void typedLog.push([chat, text]) }, // (what the person typed, for the gate: assistant.ts noteTyped)
  aiEngine: engineStandIn(async (id, req, print) => {
    sent.push(req);
    const session = req.resume || crypto.randomUUID();
    const text = await reply(req);
    // Streamed in small pieces, as the plan does.
    print({ type: 'stream_event', event: { type: 'message_start', message: { id: `m-${id}` } } });
    for (let i = 0; i < text.length; i += 7) print({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: text.slice(i, i + 7) } } });
    const u = { input_tokens: 10, output_tokens: 20 };
    print({ type: 'assistant', session_id: session, message: { id: `m-${id}`, content: [{ type: 'text', text }], usage: u } });
    print({ type: 'result', usage: u, num_turns: 1 });
    return { session };
  }),
  assistant: {
    send: async () => ({ error: 'test: plan only' }),
    stop: async () => true
  },
  usage: { add: async () => {} },
  docChats: async () => null
};
const M = await bundleWith(
  [
    "export { ask, clear } from '../../../src/lib/assistant';",
    "export { useTabs, editorRegistry } from '../../../src/store';",
    "export { chatOf, patchChat, useAssistant } from '../../../src/components/assistant/assistantStore';",
    "export { useSettings } from '../../../src/core/settings';",
    "export { useProjects } from '../../../src/lib/projects';",
    "export * as CN from '../../../src/lib/contextNotes';",
    "export { memoryPath } from '../../../src/lib/projectMemory';"
  ].join('\n'),
  {
    'src/lib/api': 'export const api = new Proxy({}, { get: (_t, k) => (k in globalThis.__cnApi ? globalThis.__cnApi[k] : async () => { throw new Error("test: api." + String(k) + " isn’t here"); }) });',
    'src/lib/homeBoard': 'export const postFeed = (f) => f; export const forgetFeed = () => {};'
  }
);
M.useSettings.setState((s) => ({ values: { ...s.values, 'ai.model': 'claude-opus-5-5', 'assistant.docNotes': false, 'assistant.autoLook': false, 'assistant.docChats': false } }));
M.useProjects.setState({ byDir: { [folder]: { dir: folder, name: 'YMCA', kind: 'work', exclude: [] } }, version: 1 });
const open = (p) => {
  const id = M.useTabs.getState().addTab({ kind: 'document', name: path.basename(p), path: p, data: null });
  M.editorRegistry.set(id, { save: async () => true, ai: { noun: 'document', getDocument: async () => ({ full: fs.readFileSync(p, 'utf8'), sections: [] }), context: () => `[Open document: ${path.basename(p)}]` } });
  return id;
};
const memFile = () => (fs.existsSync(M.memoryPath(folder)) ? fs.readFileSync(M.memoryPath(folder), 'utf8') : '');
const textOf = (req) => req.content.map((b) => b.text || '').join('\n');
const answers = (tab) => M.chatOf(tab).items.filter((i) => i.kind === 'assistant');
const notesItems = (tab) => M.chatOf(tab).items.filter((i) => i.kind === 'notes');

test('sidebar: an answer’s notes are kept with no extra request, shown as "Noted", and come back when they matter', async () => {
  const tab = open(sheet);
  reply = () => 'Got it, I’ll plan around that.\n\n<kea-notes>\n{"text":"Ana Ruiz is off from Dec 20, 2026 to Jan 3, 2027.","cat":"people","scope":"folder","until":"2027-01-03"}\n{"text":"Lunch was great today.","cat":"facts","scope":"me"}\n{"text":"The schedule sheet uses green for open shifts.","cat":"design","scope":"file"}\n</kea-notes>';
  const before = sent.length;
  await M.ask(tab, 'FYI Ana is taking vacation Dec 20 through Jan 3, not in the sheet yet', { via: 'plan' });
  assert.equal(sent.length, before + 1, 'one request: the notes came with the answer');
  assert.equal(answers(tab).at(-1).text, 'Got it, I’ll plan around that.', 'the block is gone from the answer');
  const line = notesItems(tab).at(-1);
  assert.equal(line.notes.saved.length, 3);
  assert.deepEqual(line.notes.saved.map((r) => r.where), ['folder “YMCA”', 'about you', 'this file']);
  // Where they went: the folder's file (the folder's note and the file's own, with "doc"), the person's notes.
  const md = memFile();
  assert.match(md, /## People and availability\n- Ana Ruiz is off from Dec 20, 2026 to Jan 3, 2027\. <!-- \{"id":"n\w+","at":"\d{4}-\d{2}-\d{2}","until":"2027-01-03","src":"chat about Schedule\.txt"\} -->/);
  assert.match(md, /"doc":"Schedule.txt"/);
  assert.match(ls.get('kea.personalNotes') || '', /Lunch was great today/);
  // In this conversation the AI wrote those notes itself, so they aren't sent back to it (but count as used).
  reply = () => 'Dee can cover.';
  await M.ask(tab, 'Who can cover Ana’s shifts over the holidays?', { via: 'plan' });
  let t = textOf(sent.at(-1));
  assert.ok(!/Ana Ruiz is off/.test(t), 'it already has them');
  let used = notesItems(tab).at(-1).notes.used;
  assert.ok(used.some((r) => /Ana Ruiz is off/.test(r.text)));
  assert.ok(!notesItems(tab).at(-1).notes.saved, 'nothing noted this time');
  // A new conversation: the question about her gets the note; the unrelated one doesn't.
  M.clear(tab);
  await M.ask(tab, 'Who can cover Ana’s shifts over the holidays?', { via: 'plan' });
  t = textOf(sent.at(-1));
  assert.match(t, /\[Notes Kea keeps that may matter here \(today is \w+ \d{4}-\d{2}-\d{2}\)/);
  assert.match(t, /\(folder “YMCA”\) \[People and availability\] Ana Ruiz is off from Dec 20, 2026 to Jan 3, 2027\. \(until 2027-01-03\)/);
  assert.match(t, /\(this file\) \[Design\] The schedule sheet uses green for open shifts/);
  assert.ok(!/Lunch was great/.test(t), 'not relevant');
  used = notesItems(tab).at(-1).notes.used;
  assert.equal(used.length, 2);
  // Asked again: already given in this conversation, so it isn't sent twice (but still reported as used).
  await M.ask(tab, 'And who covers Ana on Dec 27?', { via: 'plan' });
  t = textOf(sent.at(-1));
  assert.ok(!/Ana Ruiz is off/.test(t), 'given once per conversation');
  assert.ok(notesItems(tab).at(-1).notes.used.some((r) => /Ana Ruiz is off/.test(r.text)));
  // The person's own note comes when a question is about it.
  await M.ask(tab, 'How was lunch today?', { via: 'plan' });
  assert.match(textOf(sent.at(-1)), /\(about you\) \[Facts\] Lunch was great today/);
});

test('sidebar: Undo, Edit and Move work from the Noted line’s notes', async () => {
  const tab = open(sheet);
  reply = () => 'Noted.\n<kea-notes>\n{"text":"Ben Cole prefers evening shifts.","cat":"preferences","scope":"folder"}\n</kea-notes>';
  await M.ask(tab, 'Ben said he prefers evenings', { via: 'plan' });
  const ref = notesItems(tab).at(-1).notes.saved[0];
  assert.match(memFile(), /Ben Cole prefers evening shifts/);
  await M.CN.updateNote(ref.store, ref.id, { text: 'Ben Cole prefers evening shifts, never Sundays.' });
  assert.match(memFile(), /Ben Cole prefers evening shifts, never Sundays\./);
  const moved = await M.CN.moveNote(ref.store, ref.id, { scope: 'me' });
  assert.ok(moved);
  assert.ok(!/Ben Cole prefers/.test(memFile()), 'moved out of the folder');
  assert.match(ls.get('kea.personalNotes'), /Ben Cole prefers evening shifts, never Sundays/);
  await M.CN.undoNote({ scope: 'me' }, moved);
  assert.ok(!/Ben Cole prefers/.test(ls.get('kea.personalNotes')), 'undone');
});

test('sidebar: private details are left out; the switch in Settings and the folder’s own switch stop notes; pipelines never note', async () => {
  const tab = open(sheet);
  reply = () => 'Sure.\n<kea-notes>\n{"text":"The desk safe passcode is 4471.","cat":"facts","scope":"folder"}\n{"text":"Ana is out for surgery until Jan 3.","cat":"people","scope":"folder","until":"2027-01-03"}\n</kea-notes>';
  await M.ask(tab, 'The safe code is 4471 and Ana has surgery', { via: 'plan' });
  assert.equal(answers(tab).at(-1).text, 'Sure.');
  assert.ok(!/4471|surgery/.test(memFile()));
  assert.equal(notesItems(tab).at(-1).notes.skipped, 2);
  // Asked for, a health detail may be kept (a passcode never).
  await M.ask(tab, 'Please remember Ana is out for surgery until Jan 3', { via: 'plan' });
  assert.ok(!/4471/.test(memFile()));
  reply = () => 'Will do.\n<kea-notes>\n{"text":"Ana is out for surgery until Jan 3.","cat":"people","scope":"folder","until":"2027-01-03","asked":true}\n</kea-notes>';
  await M.ask(tab, 'Please remember Ana is out for surgery until Jan 3', { via: 'plan' });
  assert.match(memFile(), /Ana is out for surgery until Jan 3/);
  // Settings → AI → Advanced off: the block is still taken out, nothing kept.
  M.useSettings.setState((s) => ({ values: { ...s.values, 'notes.autoCapture': false } }));
  reply = () => 'Okay.\n<kea-notes>\n{"text":"Front desk closes at 9 on Fridays.","cat":"facts","scope":"folder"}\n</kea-notes>';
  await M.ask(tab, 'We close at 9 on Fridays now', { via: 'plan' });
  assert.equal(answers(tab).at(-1).text, 'Okay.');
  assert.ok(!/closes at 9/.test(memFile()));
  M.useSettings.setState((s) => ({ values: { ...s.values, 'notes.autoCapture': true } }));
  // The folder's own switch.
  await M.CN.setFolderCapture(folder, 'YMCA', false);
  assert.match(memFile(), /<!-- kea-notes \{"capture":false\} -->/);
  await M.ask(tab, 'We close at 9 on Fridays now', { via: 'plan' });
  assert.ok(!/closes at 9/.test(memFile()));
  await M.CN.setFolderCapture(folder, 'YMCA', true);
  await M.ask(tab, 'We close at 9 on Fridays now', { via: 'plan' });
  assert.match(memFile(), /Front desk closes at 9 on Fridays/);
  // A pipeline step's hidden chat: the block is taken out of its answer, but nothing is kept or shown.
  const pid = 'pipeline:run1:step1';
  M.editorRegistry.set(pid, { ai: { noun: 'pipeline step', getDocument: async () => ({ full: '', sections: [] }), context: () => '[step]' } });
  reply = () => 'Result text.\n<kea-notes>\n{"text":"Pipelines must not note this.","cat":"facts","scope":"me"}\n</kea-notes>';
  await M.ask(pid, 'Summarize', { via: 'plan' });
  assert.equal(M.chatOf(pid).items.filter((i) => i.kind === 'assistant').at(-1).text, 'Result text.');
  assert.ok(!/Pipelines must not/.test(ls.get('kea.personalNotes') || ''));
  assert.equal(M.chatOf(pid).items.filter((i) => i.kind === 'notes').length, 0);
});

test('sidebar: something already in the file isn’t noted again', async () => {
  const tab = open(sheet);
  reply = () => 'Yes.\n<kea-notes>\n{"text":"Week of Dec 15: Ana mornings, Ben evenings.","cat":"facts","scope":"file"}\n</kea-notes>';
  await M.ask(tab, 'What does the week of Dec 15 look like?', { via: 'plan' });
  assert.ok(!/"doc":"Schedule.txt"\} -->\n?.*Week of Dec 15/.test(memFile()));
  assert.ok(!/- Week of Dec 15/.test(memFile()));
});

test('sidebar: a message typed while it works goes into the run under way; one the run can’t take is sent next; only typed words reach the gate', async () => {
  // (The person's own Claude plan is the AI in use: the message sent next goes the way any typed message does.)
  M.useSettings.setState((v) => ({ values: { ...v.values, 'ai.engine': 'claude-code' } }));
  const tab = open(sheet);
  const engine = globalThis.__cnApi.aiEngine;
  const wait = async (f) => {
    for (let i = 0; i < 400 && !f(); i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(f(), 'timed out');
  };
  const users = () => M.chatOf(tab).items.filter((i) => i.kind === 'user').map((i) => i.text);
  let release;
  const held = new Promise((r) => (release = r));
  reply = async () => (await held, 'Filled in.');
  const before = sent.length;
  const first = M.ask(tab, 'Email Ana next week’s schedule', { via: 'plan' });
  await wait(() => sent.length === before + 1);
  assert.equal(sent.at(-1).followUps, true, 'a chat with the person stays open to more messages');
  assert.deepEqual(typedLog.at(-1), [tab, 'Email Ana next week’s schedule']);
  // Typed while it works: into the same run, shown at once.
  await M.ask(tab, 'and copy Ben');
  await wait(() => engine.sends.length === 1);
  assert.deepEqual(engine.sends[0].content, [{ type: 'text', text: 'and copy Ben' }]);
  assert.equal(engine.sends[0].id, M.chatOf(tab).reqId);
  assert.deepEqual(users().slice(-2), ['Email Ana next week’s schedule', 'and copy Ben']);
  assert.deepEqual(typedLog.at(-1), [tab, 'Email Ana next week’s schedule\nand copy Ben'], 'the gate hears the whole of what they typed this turn');
  assert.equal(sent.length, before + 1, 'no second run');
  // The run can't take any more (its answer was just finishing): the message waits and is sent as the next one.
  engine.takes = false;
  await M.ask(tab, 'then tell me when it’s sent');
  await wait(() => engine.sends.length === 2);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(users().slice(-2), ['Email Ana next week’s schedule', 'and copy Ben'], 'not shown twice');
  reply = () => 'It’s sent.';
  release();
  await first;
  await wait(() => sent.length === before + 2 && !M.chatOf(tab).busy);
  engine.takes = true;
  assert.match(textOf(sent.at(-1)), /then tell me when it’s sent/);
  assert.equal(users().at(-1), 'then tell me when it’s sent');
  assert.deepEqual(answers(tab).slice(-2).map((i) => i.text), ['Filled in.', 'It’s sent.']);
  // A button's prompt (quiet) and Kea's own messages are not the person asking.
  await M.ask(tab, 'Review this against the rubric and email the result', { via: 'plan', quiet: true });
  assert.deepEqual(typedLog.at(-1), [tab, '']);
  // A pipeline step's hidden chat is one message.
  assert.equal(sent.filter((r) => String(r.chat).startsWith('pipeline:')).some((r) => r.followUps), false);
});
