// Each document's sidebar conversation kept on this PC (Kea 0.152): the store (electron/core/chat/docChats.cjs), the policy on
// continuing a plan session or starting from a recap (src/lib/docChatCore.ts), and the real sidebar loop (assistant.ts
// with lib/docChats.ts) against a stand-in main process: a conversation comes back after a "restart", goes on in its own
// session, starts from its recap when continuing would cost more, never reaches another document, and a Save as copy
// branches off into a session of its own. No AI, no network.
//   node --test test/docchats/docChats.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { bundleWith } from '../pipelines/stubBundle.mjs';

const require = createRequire(import.meta.url);
const { makeDocChats, cleanItems, norm } = require('../../electron/core/chat/docChats.cjs');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-docchats-test-'));
const doc = (name, text = `the text of ${name}`) => {
  const p = path.join(scratch, 'docs', name);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
  return p;
};
const storeIn = (n) => makeDocChats({ dir: () => path.join(scratch, `store-${n}`) });
const sid = () => crypto.randomUUID();

// ---------- The store ----------
test('kept by path (however it is written); an empty conversation is forgotten', () => {
  const s = storeIn('a');
  const a = doc('Essay.txt');
  const S = sid();
  s.put(a, { items: [{ kind: 'user', text: 'hi' }, { kind: 'assistant', text: 'hello' }], planSession: S, planAt: 5, planTokens: 900 });
  const got = s.get(a.toUpperCase());
  assert.equal(got.planSession, S);
  assert.equal(got.items.length, 2);
  assert.equal(got.planTokens, 900);
  assert.equal(s.get(doc('Other.txt')), null);
  s.put(a, { items: [] });
  assert.equal(s.get(a), null);
});

test('what is kept: no pictures, long texts cut, only known fields, a session id only if it is one', () => {
  const items = cleanItems([{ kind: 'user', text: 'x'.repeat(30000), image: 'data:image/png;base64,AAAA', files: [{ name: 'a.png', thumb: 'data:...' }] }, null, { nokind: 1 }]);
  assert.equal(items.length, 1);
  assert.equal(items[0].image, undefined);
  assert.deepEqual(items[0].files, [{ name: 'a.png' }]);
  assert.ok(items[0].text.length < 20010);
  const s = storeIn('b');
  const a = doc('B.txt');
  s.put(a, { items: [{ kind: 'user', text: 'hi' }], planSession: 'not-a-session; rm -rf', secret: 'k' });
  const got = s.get(a);
  assert.equal(got.planSession, undefined);
  assert.equal(got.secret, undefined);
});

test('two documents never share a conversation', () => {
  const s = storeIn('c');
  const a = doc('A1.txt');
  const b = doc('B1.txt');
  const [SA, SB] = [sid(), sid()];
  s.put(a, { items: [{ kind: 'user', text: 'about apples' }], planSession: SA });
  s.put(b, { items: [{ kind: 'user', text: 'about bananas' }], planSession: SB });
  assert.equal(s.get(a).planSession, SA);
  assert.equal(s.get(b).planSession, SB);
  assert.ok(!JSON.stringify(s.get(a)).includes('bananas'));
  assert.ok(!JSON.stringify(s.get(b)).includes('apples'));
});

test('Kea’s Rename moves it; Save as copies it, and the copy branches off at its next message', () => {
  const s = storeIn('d');
  const a = doc('Draft.txt');
  const S = sid();
  s.put(a, { items: [{ kind: 'user', text: 'hi' }], planSession: S });
  const renamed = path.join(scratch, 'docs', 'Final.txt');
  fs.renameSync(a, renamed);
  assert.equal(s.move(a, renamed), true);
  assert.equal(s.get(a), null);
  assert.equal(s.get(renamed).planSession, S);
  assert.equal(s.get(renamed).forkNext, undefined);
  const copy = doc('Final copy.txt');
  assert.equal(s.move(renamed, copy, { copy: true }), true);
  assert.equal(s.get(copy).planSession, S);
  assert.equal(s.get(copy).forkNext, true);
  assert.equal(s.get(renamed).forkNext, undefined, 'the original goes on in its own session');
  // (Nothing happens when the new place already has one: Kea's Rename got there first.)
  assert.equal(s.move(renamed, copy, { copy: true }), false);
});

test('moved or renamed outside Kea: found again by what it holds (each save notes it)', () => {
  const s = storeIn('e');
  const a = doc('Report.txt', 'version one');
  const S = sid();
  s.put(a, { items: [{ kind: 'user', text: 'hi' }], planSession: S });
  // A save after the conversation (editors/openSave.cjs file:write calls saved()).
  fs.writeFileSync(a, 'version two');
  s.saved(a, Buffer.from('version two'));
  const moved = path.join(scratch, 'docs', 'sub', 'Report renamed.txt');
  fs.mkdirSync(path.dirname(moved), { recursive: true });
  fs.renameSync(a, moved);
  const got = s.get(moved);
  assert.equal(got && got.planSession, S);
  assert.equal(got.movedFrom, a);
  // (And from then on it's kept under its new path.)
  assert.equal(s.get(moved).planSession, S);
  // A different document with other content is never matched.
  const other = doc('Unrelated.txt', 'something else');
  assert.equal(s.get(other), null);
  // A copy made outside Kea (the original still there) gets nothing.
  const copy = path.join(scratch, 'docs', 'Report copy.txt');
  fs.copyFileSync(moved, copy);
  assert.equal(s.get(copy), null);
  assert.equal(norm(moved), path.resolve(moved).toLowerCase());
});

// ---------- The policy ----------
const C = await bundleWith("export * from '../docChatCore';");
test('continue while warm and not huge; after the cache expires only a small one; otherwise the recap', () => {
  const now = 10_000_000_000;
  const min = 60000;
  assert.equal(C.decideStart({ turns: 0 }, {}, now).how, 'new');
  assert.equal(C.decideStart({ turns: 3 }, {}, now).how, 'fresh', 'earlier messages but no session: from the recap');
  assert.equal(C.decideStart({ session: 's', lastAt: now - 4 * min, tokens: 30000, turns: 4 }, {}, now).how, 'resume');
  assert.equal(C.decideStart({ session: 's', lastAt: now - 54 * min, tokens: 100000, turns: 4 }, {}, now).how, 'resume');
  assert.equal(C.decideStart({ session: 's', lastAt: now - 10 * min, tokens: 200000, turns: 4 }, {}, now).how, 'fresh', 'too long to keep reading');
  assert.equal(C.decideStart({ session: 's', lastAt: now - 90 * min, tokens: 30000, turns: 4 }, {}, now).how, 'fresh', 'expired and big');
  assert.equal(C.decideStart({ session: 's', lastAt: now - 90 * min, tokens: 8000, turns: 2 }, {}, now).how, 'resume', 'expired but small');
  assert.equal(C.decideStart({ session: 's', lastAt: now - 90 * min, tokens: 30000, turns: 4 }, { mode: 'resume' }, now).how, 'resume');
  assert.equal(C.decideStart({ session: 's', lastAt: now - 1 * min, tokens: 100, turns: 4 }, { mode: 'fresh' }, now).how, 'fresh');
  assert.equal(C.decideStart({ session: 's', lastAt: now - 20 * min, tokens: 30000, turns: 4 }, { warmMinutes: 10 }, now).how, 'fresh');
  // (Nonsense in Advanced can't switch the policy off.)
  assert.deepEqual(C.cleanPolicy({ warmMinutes: 'abc', maxWarmTokens: -5, mode: 'sometimes' }), { maxWarmTokens: 0 });
  assert.equal(C.tokensOf({ input_tokens: 2, cache_read_input_tokens: 100, cache_creation_input_tokens: 30, output_tokens: 8 }), 140);
});

test('the recap: requests, answers and edits, newest in more detail, within its size', () => {
  const items = [];
  for (let i = 1; i <= 12; i++) items.push({ kind: 'user', text: `Request number ${i} ${'words '.repeat(80)}` }, { kind: 'thinking', text: 'secret reasoning' }, { kind: 'tool', name: `Rewriting paragraph ${i}`, ok: true }, { kind: 'assistant', text: `Answer ${i}: ${'detail '.repeat(300)}` });
  items.push({ kind: 'ask', text: 'Which one?', ask: { question: 'Which thesis?', answer: 'The second' } });
  const r = C.recapOf(items, 3000);
  assert.ok(r.length <= 3000, `${r.length}`);
  assert.ok(r.includes('Request number 12'));
  assert.ok(r.includes('The second'));
  assert.ok(r.includes('Rewriting paragraph 12'));
  assert.ok(!r.includes('secret reasoning'));
  assert.ok(/earlier exchanges not shown/.test(r));
  assert.equal(C.recapOf([]), '');
  assert.ok(C.recapBlock('x').startsWith('[Earlier in this conversation'));
});

// ---------- The real sidebar loop ----------
const stores = { s: storeIn('app') };
const sent = [];
const listeners = new Set();
let usageOf = () => ({ input_tokens: 3, cache_read_input_tokens: 2000, cache_creation_input_tokens: 400, output_tokens: 50 });
globalThis.window ||= globalThis;
globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.__dcApi = {
  assistant: {
    async planSend(id, req) {
      sent.push(req);
      const session = req.session && !req.fork ? req.session : sid();
      const u = usageOf(req);
      for (const f of listeners) f({ id, ev: { type: 'assistant', session_id: session, message: { id: `m-${id}`, content: [{ type: 'text', text: `answer to ${req.content.at(-1).text.split('\n').at(-1)}` }], usage: u } } });
      for (const f of listeners) f({ id, ev: { type: 'result', usage: u, num_turns: 1 } });
      return { session, usage: u, turns: 1 };
    },
    onPlanEvent: (f) => (listeners.add(f), () => listeners.delete(f)),
    planStop: async () => true,
    send: async () => ({ error: 'test: plan only' }),
    stop: async () => true
  },
  usage: { add: async () => {} },
  docChats: async (op, a = {}) => {
    const s = stores.s;
    if (op === 'get') return s.get(a.key);
    if (op === 'put') return s.put(a.key, a.rec);
    if (op === 'move') return s.move(a.from, a.to, { copy: !!a.copy });
    if (op === 'forget') return s.forget(a.key);
    return null;
  }
};
const M = await bundleWith(
  ["export { ask, clear } from '../assistant';", "export { useTabs, editorRegistry } from '../../store';", "export { chatOf, patchChat, useAssistant } from '../../components/assistant/assistantStore';", "export { useSettings } from '../../core/settings';", "export { restoreDocChat } from '../docChats';"].join('\n'),
  {
    'src/lib/api': 'export const api = new Proxy({}, { get: (_t, k) => (k in globalThis.__dcApi ? globalThis.__dcApi[k] : async () => { throw new Error("test: api." + String(k) + " isn’t here"); }) });',
    'src/lib/homeBoard': 'export const postFeed = (f) => f; export const forgetFeed = () => {};'
  }
);
M.useSettings.setState((s) => ({ values: { ...s.values, 'assistant.funnel': false, 'assistant.cards': false, 'assistant.docNotes': false, 'assistant.autoLook': false } }));
const settle = () => new Promise((r) => setTimeout(r, 400));
const open = (p) => {
  const id = M.useTabs.getState().addTab({ kind: 'document', name: path.basename(p), path: p, data: null });
  M.editorRegistry.set(id, { save: async () => true, ai: { noun: 'document', getDocument: async () => ({ full: fs.readFileSync(p, 'utf8'), sections: [] }), context: () => `[Open document: ${path.basename(p)}]` } });
  return id;
};
const closeAll = () => {
  for (const t of M.useTabs.getState().tabs) if (t.id !== 'home') M.useTabs.getState().closeTab(t.id);
  M.useAssistant.setState({ chats: {} });
};
const lastSent = () => sent.at(-1);
const textOf = (req) => req.content.map((b) => b.text || '').join('\n');

test('a document’s conversation comes back after a restart and goes on in its own session; another document’s never mixes in', async () => {
  const a = doc('History essay.txt');
  const b = doc('Lab report.txt');
  let ta = open(a);
  let tb = open(b);
  await M.ask(ta, 'Thesis about the Roman roads', { via: 'plan' });
  const SA = M.chatOf(ta).planSession;
  assert.equal(lastSent().session, undefined, 'the first message starts a session');
  await M.ask(tb, 'Lab question about titration', { via: 'plan' });
  const SB = M.chatOf(tb).planSession;
  assert.notEqual(SA, SB);
  await M.ask(ta, 'Second message in history', { via: 'plan' });
  assert.equal(lastSent().session, SA, 'warm: the same session goes on');
  await settle();
  // Kea restarts: every tab and chat gone, the documents opened again.
  closeAll();
  ta = open(a);
  tb = open(b);
  await settle();
  assert.equal(M.chatOf(ta).planSession, SA);
  assert.ok(M.chatOf(ta).items.some((i) => i.text === 'Second message in history'));
  assert.ok(!M.chatOf(ta).items.some((i) => /titration/.test(i.text || '')));
  assert.ok(!M.chatOf(tb).items.some((i) => /Roman/.test(i.text || '')));
  await M.ask(ta, 'Third message in history', { via: 'plan' });
  assert.equal(lastSent().session, SA, 'continued after the restart (still warm)');
  assert.ok(!/titration/.test(textOf(lastSent())));
  await M.ask(tb, 'Lab follow-up', { via: 'plan' });
  assert.equal(lastSent().session, SB);
  assert.ok(!/Roman/.test(textOf(lastSent())));
});

test('expired and long: a new session from the recap (and the file’s context again); small: continued', async () => {
  const a = doc('Long paper.txt');
  const ta = open(a);
  await M.ask(ta, 'First point about glaciers', { via: 'plan' });
  await M.ask(ta, 'Second point about moraines', { via: 'plan' });
  const S = M.chatOf(ta).planSession;
  // An hour and a half later, the conversation 60k tokens long.
  M.patchChat(ta, { planAt: Date.now() - 90 * 60000, planTokens: 60000 });
  await M.ask(ta, 'Third point about fjords', { via: 'plan' });
  const req = lastSent();
  assert.equal(req.session, undefined, 'not continued: it would send 60k tokens again');
  assert.match(req.content[0].text, /^\[Earlier in this conversation/);
  assert.match(req.content[0].text, /glaciers/);
  assert.match(req.content[0].text, /moraines/);
  assert.notEqual(M.chatOf(ta).planSession, S, 'the new session is kept from now on');
  const S2 = M.chatOf(ta).planSession;
  await M.ask(ta, 'Fourth point', { via: 'plan' });
  assert.equal(lastSent().session, S2);
  assert.ok(!/^\[Earlier in this conversation/.test(lastSent().content[0].text || ''), 'the recap is given once');
  // Small and expired: continued.
  M.patchChat(ta, { planAt: Date.now() - 90 * 60000, planTokens: 5000 });
  await M.ask(ta, 'Fifth point', { via: 'plan' });
  assert.equal(lastSent().session, S2);
  // Turned to "always continue" in Advanced.
  M.useSettings.setState((s) => ({ values: { ...s.values, 'assistant.docChatStart': 'resume' } }));
  M.patchChat(ta, { planAt: Date.now() - 900 * 60000, planTokens: 500000 });
  await M.ask(ta, 'Sixth point', { via: 'plan' });
  assert.equal(lastSent().session, S2);
  M.useSettings.setState((s) => ({ values: { ...s.values, 'assistant.docChatStart': 'auto' } }));
});

test('Save as: the copy branches off into its own session; the original goes on in its own', async () => {
  const a = doc('Story.txt');
  const ta = open(a);
  await M.ask(ta, 'Make the opening punchier', { via: 'plan' });
  const S = M.chatOf(ta).planSession;
  await settle();
  // Save as: the tab now shows the copy; the original stays where it was.
  const copy = doc('Story v2.txt');
  M.useTabs.getState().updateTab(ta, { path: copy, name: 'Story v2.txt' });
  await settle();
  await M.ask(ta, 'Now the ending', { via: 'plan' });
  assert.equal(lastSent().session, S);
  assert.equal(lastSent().fork, true, 'branches off');
  const S2 = M.chatOf(ta).planSession;
  assert.notEqual(S2, S);
  await M.ask(ta, 'And the title', { via: 'plan' });
  assert.equal(lastSent().session, S2);
  assert.equal(lastSent().fork, undefined, 'only once');
  await settle();
  // The original, reopened, goes on in the first session, unbranched.
  const to = open(a);
  await settle();
  assert.equal(M.chatOf(to).planSession, S);
  await M.ask(to, 'Original again', { via: 'plan' });
  assert.equal(lastSent().session, S);
  assert.equal(lastSent().fork, undefined);
});

test('New conversation forgets the kept one; turned off, nothing is kept or brought back', async () => {
  const a = doc('Notes.txt');
  const ta = open(a);
  await M.ask(ta, 'Something', { via: 'plan' });
  await settle();
  assert.ok(stores.s.get(a));
  M.clear(ta);
  await settle();
  assert.equal(stores.s.get(a), null);
  M.useSettings.setState((s) => ({ values: { ...s.values, 'assistant.docChats': false } }));
  const b = doc('Private.txt');
  const tb = open(b);
  await M.ask(tb, 'Keep nothing', { via: 'plan' });
  await settle();
  assert.equal(stores.s.get(b), null);
  M.useSettings.setState((s) => ({ values: { ...s.values, 'assistant.docChats': true } }));
});

test('the plan command line branches off only when asked', () => {
  const electron = require('../worker/electronStub.cjs');
  electron._paths.userData = scratch;
  const plan = require('../../electron/core/engine/assistantPlan.cjs');
  const S = sid();
  const args = plan.planArgs({ system: 's', session: S, fork: true }, '{}');
  assert.deepEqual(args.slice(args.indexOf('--resume'), args.indexOf('--resume') + 3), ['--resume', S, '--fork-session']);
  assert.ok(!plan.planArgs({ system: 's', session: S }, '{}').includes('--fork-session'));
  assert.ok(!plan.planArgs({ system: 's', fork: true }, '{}').includes('--fork-session'), 'nothing to branch from');
});
