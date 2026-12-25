// Talking to Kea (src/core/voice/talk.ts; Stage 19): what is said goes into the same one chat a typed message goes
// into; "take me to …" goes through the list with no chat and no AI; what is said while the chat or a job works goes
// to the chat that is working; and the answer is read aloud. The chat, the list, the speech and the tabs are
// stand-ins here; the words' rules (text.ts) are the real ones.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { bundleWith, src } from '../stubBundle.mjs';

const world = {};
globalThis.__voiceWorld = world;
const W = 'globalThis.__voiceWorld';
const M = await bundleWith(
  "export * from './talk';",
  {
    'src/lib/api': `export const api = { tts: { speak: async (text, voice, rate) => (${W}.spoken.push([text, voice, rate]), true), stop: async () => (${W}.did.push('tts-stop'), true) } };`,
    'src/lib/api/jobs': `export const jobs = { onEvent: (cb) => ((${W}.jobEvent = cb), () => {}) };`,
    'src/lib/assistant': `export const ask = async (tab, text, opts) => { ${W}.asked.push([tab, text, opts]); };`,
    'src/lib/spaces': `export const activeSpaceName = () => ${W}.space;`,
    'src/store': `export const toast = (m) => void ${W}.toasts.push(m); export const useTabs = { getState: () => ({ tabs: ${W}.tabs, activeId: ${W}.active, split: ${W}.split }) };`,
    'src/core/chat/store': `export const NOT_A_FILE = new Set(['chat', 'files', 'calendar', 'alerts', 'notes', 'about-me', 'scholar', 'work', 'studio']); export const chatOf = (id) => ${W}.chats[id] || { items: [], busy: false }; export const useAssistant = { subscribe: (fn) => void ${W}.subs.push(fn) };`,
    'src/core/chat/keep': `export const newChatTab = (project) => { const id = 'new' + (${W}.tabs.length + 1); ${W}.tabs.push({ id, kind: 'chat', project }); ${W}.active = id; return id; }; export const whenReady = (id, fn) => fn();`,
    'src/core/goto/go': `export const goBySaying = async (text) => (${W}.goAsked.push(text), ${W}.go);`,
    'src/core/settings': `export const setting = (k) => ${W}.settings[k];`,
    'src/core/voice/engine': `export const setMuted = (on) => void ${W}.muted.push(on);`,
    'src/core/voice/store': `export const voice = () => ${W}.voice;`
  },
  src('src/core/voice')
);
M.onStopListening(() => world.did.push('voice-off'));

beforeEach(() => {
  M._test.reset();
  Object.assign(world, {
    spoken: [],
    did: [],
    asked: [],
    toasts: [],
    goAsked: [],
    muted: [],
    go: null,
    space: 'Pool',
    settings: {},
    split: null,
    chats: {},
    voice: { on: true, mode: 'talk', status: 'listening' },
    tabs: [
      { id: 'home', kind: 'chat' },
      { id: 'doc1', kind: 'doc' },
      { id: 'cal', kind: 'calendar' },
      { id: 'school', kind: 'scholar' }
    ],
    active: 'home'
  });
});
world.subs = [];
/** The chat changed: what the window's store tells its listeners. */
const changed = () => world.subs.forEach((fn) => fn({ chats: world.chats }));
const tick = () => new Promise((r) => setTimeout(r, 5));

test('what is said goes to the chat in front, as the person’s own message, marked as spoken', async () => {
  assert.equal(await M.sayToKea('Um, let’s work on our plan for the summer schedule.', 4), 'chat');
  assert.deepEqual(world.asked, [['home', 'let’s work on our plan for the summer schedule.', { spoken: true }]]);
  // (A file in front: that file's own chat, so the AI works on the file.)
  world.active = 'doc1';
  assert.equal(await M.sayToKea('Make the title bigger', 3), 'chat');
  assert.deepEqual(world.asked[1], ['doc1', 'Make the title bigger', { spoken: true }]);
  // (A chat showing the file it works on beside it: the chat, whichever side was clicked last.)
  world.split = { left: 'home', right: 'doc1' };
  assert.equal(M.chatInFront(), 'home');
  world.split = null;
  // (A noise is nothing.)
  assert.equal(await M.sayToKea('Thank you.', 1), 'nothing');
  assert.equal(world.asked.length, 2);
});

test('on a place, "take me to …" goes straight there through the list: no chat, no AI run', async () => {
  world.active = 'cal';
  world.go = { title: 'Chapter 4 exam' };
  assert.equal(await M.sayToKea('Take me to my exam due tonight.', 3), 'went');
  assert.deepEqual(world.goAsked, ['Take me to my exam due tonight.']);
  assert.deepEqual(world.asked, [], 'no chat message');
  assert.equal(world.tabs.length, 4, 'no new chat');
  assert.deepEqual(world.toasts, ['Opened Chapter 4 exam']);
  await tick();
  assert.deepEqual(world.spoken.map((s) => s[0]), ['Opened Chapter 4 exam.']);
});

test('on a place, anything else starts a chat in the picked workspace, and the next thing said goes to that chat', async () => {
  world.active = 'school';
  assert.equal(await M.sayToKea('Make me a study plan for Friday’s quiz', 4), 'new-chat');
  const id = world.tabs.at(-1).id;
  assert.deepEqual(world.tabs.at(-1), { id, kind: 'chat', project: 'Pool' });
  assert.deepEqual(world.asked, [[id, 'Make me a study plan for Friday’s quiz', { spoken: true }]]);
  // (The person went back to the Calendar while it works: what they say next still guides that work.)
  world.active = 'cal';
  assert.equal(M.chatInFront(), id);
  assert.equal(await M.sayToKea('Actually, make it for Thursday', 3), 'chat');
  assert.deepEqual(world.asked[1], [id, 'Actually, make it for Thursday', { spoken: true }]);
  assert.equal(world.tabs.filter((t) => t.kind === 'chat').length, 2, 'no second new chat');
  // (Long after, with nothing running there: it is a new conversation. Still working: it is the same one.)
  M._test.reset({ lastAt: Date.now() - 11 * 60_000 });
  assert.equal(M.chatInFront(), '');
  world.chats[id] = { busy: true, items: [] };
  assert.equal(M.chatInFront(), id);
  // (That chat closed: a new one.)
  world.tabs = world.tabs.filter((t) => t.id !== id);
  assert.equal(M.chatInFront(), '');
});

test('said while the chat is working: it goes to the same chat (ask() passes it into the run, and on to a job)', async () => {
  world.chats.home = { busy: true, items: [{ id: 'u1', kind: 'user', text: 'Build the response sheet' }, { id: 'j1', kind: 'job', text: 'Response sheet' }] };
  assert.equal(await M.sayToKea('Use the January prices, not December’s', 4), 'chat');
  assert.deepEqual(world.asked, [['home', 'Use the January prices, not December’s', { spoken: true }]]);
  // Nothing is read until the answer ends; then its last words are, and only what came after this was said.
  changed();
  await tick();
  assert.deepEqual(world.spoken, []);
  world.chats.home = { busy: false, items: [...world.chats.home.items, { id: 'u2', kind: 'user', text: 'Use the January prices' }, { id: 'a1', kind: 'assistant', text: 'Let me tell the job.' }, { id: 't1', kind: 'tool', text: '' }, { id: 'a2', kind: 'assistant', text: '**Done.** The job is using January’s prices now.' }] };
  changed();
  await tick();
  assert.deepEqual(world.spoken.map((s) => s[0]), ['Done. The job is using January’s prices now.']);
  assert.deepEqual(world.muted, [true], 'the microphone is not listened to while Kea talks');
  // (Read once.)
  changed();
  await tick();
  assert.equal(world.spoken.length, 1);
});

test('what is read: "Opened …" when Kea just went somewhere, a question as soon as it is asked, a failure plainly', async () => {
  await M.sayToKea('Take me to my calendar', 3);
  world.chats.home = { busy: false, items: [{ id: 'u', kind: 'user', text: 'Take me to my calendar' }, { id: 'o', kind: 'added', text: 'Opened Calendar' }] };
  changed();
  await tick();
  assert.deepEqual(world.spoken.map((s) => s[0]), ['Opened Calendar.']);

  world.spoken = [];
  world.chats.home = { busy: false, items: [] };
  await M.sayToKea('Email Dana the notes', 3);
  const q = { id: 'q', kind: 'ask', text: '', ask: { question: 'Which Dana: Dana Reyes or Dana Cho?', state: 'waiting' } };
  world.chats.home = { busy: true, items: [{ id: 'u', kind: 'user', text: 'Email Dana the notes' }, q] };
  changed();
  changed();
  await tick();
  assert.deepEqual(world.spoken.map((s) => s[0]), ['Which Dana: Dana Reyes or Dana Cho?'], 'asked once');
  world.chats.home = { busy: false, items: [...world.chats.home.items, { id: 'e', kind: 'error', text: 'The mail connection is signed out.' }] };
  changed();
  await tick();
  assert.equal(world.spoken.at(-1)[0], 'That didn’t work. The reason is in the chat.');
  assert.equal(M.replyOf([{ id: 'x', kind: 'tool', text: 'x' }]), '');
});

test('"Kea answers out loud" off: the answer is only in the chat; the voice and its speed come from Settings', async () => {
  world.settings = { 'voice.speak': false };
  await M.speak('Done.');
  assert.deepEqual(world.spoken, []);
  assert.deepEqual(world.muted, []);
  world.settings = { 'voice.speakVoice': 'Microsoft Zira Desktop', 'voice.speakRate': 2 };
  await M.speak('Done.');
  assert.deepEqual(world.spoken, [['Done.', 'Microsoft Zira Desktop', 2]]);
  await M.speak('```\ncode only\n```');
  assert.equal(world.spoken.length, 1, 'nothing fit to read is not read');
});

test('"stop listening" turns voice off and "be quiet" stops the reading: neither goes to the chat', async () => {
  assert.equal(await M.sayToKea('Stop listening.', 2), 'off');
  assert.equal(await M.sayToKea('Be quiet', 2), 'quiet');
  assert.deepEqual(world.did, ['voice-off', 'tts-stop']);
  assert.deepEqual(world.asked, []);
});

test('"Only when I say Kea first": other talk in the room is not Kea’s; holding the key never needs the name', async () => {
  world.settings = { 'voice.wake': true };
  assert.equal(await M.sayToKea('Did you see the game last night?', 4), 'nothing');
  assert.equal(await M.sayToKea('Kea, open the budget and fix the totals.', 4), 'chat');
  assert.deepEqual(world.asked, [['home', 'Open the budget and fix the totals.', { spoken: true }]]);
  assert.equal(await M.sayToKea('Fix the totals in the budget', 4, true), 'chat');
  assert.equal(world.asked[1][1], 'Fix the totals in the budget');
});

test('with voice on, a job’s question and its ending are read out; a pack’s own background work is not', async () => {
  M.watchJobs();
  const job = { id: 'j1', chat: 'home', title: 'Response sheet', question: { id: 'q', text: 'Which month?', options: [] } };
  world.jobEvent({ type: 'question', job, text: 'Which month?' });
  world.jobEvent({ type: 'activity', job, text: 'Reading prices' });
  world.jobEvent({ type: 'done', job });
  world.jobEvent({ type: 'failed', job: { ...job, title: 'Schedule' } });
  world.jobEvent({ type: 'done', job: { ...job, chat: '' } });
  await tick();
  assert.deepEqual(world.spoken.map((s) => s[0]), ['Response sheet asks: Which month?', 'Response sheet is done.', 'Schedule didn’t finish. The reason is in the chat.']);
  // (Voice off, or typing what is said: nothing is read.)
  world.spoken = [];
  world.voice = { on: false, mode: 'talk', status: 'off' };
  world.jobEvent({ type: 'done', job });
  world.voice = { on: true, mode: 'type', status: 'listening' };
  world.jobEvent({ type: 'done', job });
  await tick();
  assert.deepEqual(world.spoken, []);
});
