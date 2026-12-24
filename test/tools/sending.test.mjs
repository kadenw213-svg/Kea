// Sending as tools (electron/core/tools/builtin/sending.cjs, docs/contracts/stage12.md): what replaced the pipeline
// steps that sent things. Offered only while Gmail's send access (or a secret web address) is connected; a send is
// `public`, so the gate asks or parks it in the outbox (test/playbooks/playbooks.test.mjs); a draft is only a change.
// Nothing real: KEA_FAKE_GMAIL makes the sender write .eml files (outbound.cjs), in a scratch folder.
//   node --test test/tools/sending.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electron = require('../worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-sending-'));
Object.assign(electron._paths, { userData: path.join(dir, 'profile'), appData: path.join(dir, 'profile') });
fs.mkdirSync(path.join(dir, 'profile'), { recursive: true });
electron.app.isPackaged = false;
const S = require('../../electron/core/tools/builtin/sending.cjs');
const { createRegistry } = require('../../electron/core/tools/registry.cjs');
const { createGate } = require('../../electron/core/tools/gate.cjs');
after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('offered only when connected: nothing without Gmail’s send access or a secret web address', () => {
  delete process.env.KEA_FAKE_GMAIL;
  assert.deepEqual(S.records().map((r) => r.id), []);
  assert.ok(require('../../electron/core/tools/builtin/families.cjs').includes(S), 'in the main process’s families');
});

test('send_email and draft_email: the email goes through the person’s Gmail; a reply stays in its conversation', async () => {
  const out = path.join(dir, 'sent');
  process.env.KEA_FAKE_GMAIL = out;
  const records = S.records();
  assert.deepEqual(records.map((r) => [r.id, r.effect]), [['send_email', 'public'], ['draft_email', 'write-external']]);
  const by = Object.fromEntries(records.map((r) => [r.id, r]));
  const note = path.join(dir, 'notes.txt');
  fs.writeFileSync(note, 'the notes');
  assert.equal(await by.send_email.run({ to: ['dana@example.org'], cc: 'lee@example.org', subject: 'Notes', body: 'Here they are.', attachments: [note] }), 'Sent to dana@example.org.');
  let files = fs.readdirSync(out);
  assert.equal(files.length, 1);
  const eml = fs.readFileSync(path.join(out, files[0]), 'utf8');
  assert.match(eml, /^To: dana@example\.org\r\nCc: lee@example\.org\r\n/);
  assert.match(eml, /filename="notes\.txt"/);
  // A reply: in the email's conversation, marked so a "New email" trigger never answers it.
  await by.send_email.run({ to: ['dana@example.org'], subject: 'Re: Refund', body: 'Done.', reply_to: { threadId: 't1', inReplyTo: '<m1@example.org>' } });
  const reply = fs.readdirSync(out).filter((f) => !files.includes(f) && f.endsWith('.eml')).map((f) => fs.readFileSync(path.join(out, f), 'utf8'))[0];
  assert.match(reply, /In-Reply-To: <m1@example\.org>/);
  assert.match(reply, /X-Kea-Sent: pipeline reply/);
  files = fs.readdirSync(out);
  assert.equal(await by.draft_email.run({ to: ['dana@example.org'], subject: 'Draft', body: 'For you to read first.' }), 'Kept in Gmail’s Drafts. Nothing was sent.');
  assert.equal(fs.readdirSync(out).filter((f) => !files.includes(f)).join(), fs.readdirSync(out).find((f) => f.endsWith('.draft.eml')));
  await assert.rejects(by.send_email.run({ to: ['nobody'], subject: 'x', body: 'y' }), /To: “nobody” isn’t an email address/);
  delete process.env.KEA_FAKE_GMAIL;
});

test('the gate: a send with nobody at the chat doesn’t go out; the person’s own words in the chat let it; a draft just runs', async () => {
  const reg = createRegistry({});
  reg.add(S.owner, [...S._test.mail, S._test.post], S.defaults);
  const all = await reg.all({});
  const rec = (id) => all.find((r) => r.id === id);
  const said = { 'tab-1': 'email Dana the notes' };
  const gate = createGate({ ask: async () => null, personSaid: (chat) => said[chat] || '' });
  const input = { to: ['dana@example.org'], subject: 'Notes', body: 'Here.' };
  const alone = await gate.check({ record: rec('send_email'), input, chat: '' });
  assert.equal(alone.allow, false);
  assert.match(alone.text, /^Not done: “Send an email”/);
  assert.equal((await gate.check({ record: rec('send_email'), input, chat: 'tab-1' })).allow, true, 'the person asked for exactly this');
  assert.equal((await gate.check({ record: rec('post_to_address'), input: { connection: 'Team Slack', payload: { text: 'hi' } }, chat: '' })).allow, false);
  assert.deepEqual(await gate.check({ record: rec('draft_email'), input, chat: '' }), { allow: true, asked: false });
});
