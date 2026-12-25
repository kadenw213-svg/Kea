// Voice's rules about words (src/core/voice/text.ts; Stage 19): what the speech model heard is tidied, the spoken
// commands, "Kea, …" first, and an answer made fit to read aloud.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bundleWith, src } from '../stubBundle.mjs';

const T = await bundleWith("export * from './text';", {}, src('src/core/voice'));

test('what was heard is tidied, and a short noise is nothing', () => {
  assert.equal(T.clean('  Um, open the   budget [music] spreadsheet. ', 3), 'open the budget spreadsheet.');
  assert.equal(T.clean('Um, open it', 3, false), 'Um, open it', 'fillers stay when the person wants them');
  // (What Whisper writes for a cough, a click or silence.)
  for (const noise of ['Thank you.', 'Thanks for watching!', 'you', 'Bye.', '...', '(coughs)', '[BLANK_AUDIO]', ' ']) assert.equal(T.clean(noise, 1.2), '', noise);
  // (The same words said at length are the person's.)
  assert.equal(T.clean('Thank you.', 3), 'Thank you.');
  // (One real word is a real answer: "yes" to a job's question.)
  assert.equal(T.clean('Yes.', 0.8), 'Yes.');
  assert.equal(T.clean('Stop.', 0.8), 'Stop.');
  assert.equal(T.clean('?!', 5), '');
});

test('while Kea types: "new line", "new paragraph" and "stop listening" are commands', () => {
  assert.deepEqual(T.typingParts('Dear Sam, new line thanks for the notes. New paragraph. See you Monday stop listening'), ['Dear Sam,', { cmd: 'line' }, 'thanks for the notes.', { cmd: 'para' }, 'See you Monday', { cmd: 'stop' }]);
  assert.deepEqual(T.typingParts('a new line of code', false), ['a new line of code'], 'switched off: typed as said');
});

test('while talking to Kea: only "stop listening" and "be quiet", when they are all that was said', () => {
  for (const t of ['Stop listening.', 'stop listening', 'Kea, stop listening please', 'Turn voice off.', 'turn off the voice', 'Voice off']) assert.equal(T.talkCommand(t), 'off', t);
  for (const t of ['Stop talking.', 'be quiet', 'Quiet!', 'Kea, stop reading']) assert.equal(T.talkCommand(t), 'quiet', t);
  // (Part of a request is the chat's, never a command.)
  for (const t of ['Stop listening to that podcast and open my notes', 'Stop', 'Stop the job', 'Write a quiet poem', 'Turn the voice-over off in the video']) assert.equal(T.talkCommand(t), null, t);
});

test('"Kea, …": what came after the name, or nothing when it wasn’t said to Kea', () => {
  assert.equal(T.afterName('Kea, open my calendar.'), 'Open my calendar.');
  assert.equal(T.afterName('Hey Kea open the budget'), 'Open the budget');
  // (As the speech model spells it.)
  for (const t of ['Kia, take me to my exam', 'Keya take me to my exam', 'Okay, Kaya, take me to my exam', 'Key-a, take me to my exam']) assert.equal(T.afterName(t), 'Take me to my exam', t);
  assert.equal(T.afterName('What time is the meeting?'), null);
  assert.equal(T.afterName('I told Kea to open it'), null, 'the name in the middle is talk about Kea, not to it');
  assert.equal(T.afterName('Keanu called'), null);
  assert.equal(T.afterName('Kea.'), null, 'the name alone asks for nothing');
});

test('an answer read aloud: no marks, code, tables or links, and short', () => {
  assert.equal(T.forSpeech('**Done.** I moved the *Q3* numbers into `Budget.xlsx`.'), 'Done. I moved the Q3 numbers into Budget.xlsx.');
  assert.equal(T.forSpeech('## Plan\n- First, the outline\n- Then the draft\n\nSee [the guide](https://example.com/guide) or https://example.com/x.'), 'Plan. First, the outline. Then the draft. See the guide or a link');
  assert.equal(T.forSpeech('Here it is:\n```js\nconst a = 1;\n```\nThat sets a.'), 'Here it is: That sets a.');
  assert.equal(T.forSpeech('| Day | Shift |\n|---|---|\n| Mon | 9 to 5 |\nYou work Monday.'), 'You work Monday.');
  assert.equal(T.forSpeech(''), '');
  const long = Array.from({ length: 30 }, (_, i) => `Sentence number ${i + 1} is here.`).join(' ');
  const cut = T.forSpeech(long, 200);
  assert.ok(cut.length <= 200 && cut.length > 120, `${cut.length} characters`);
  assert.match(cut, /is here\.$/, 'cut at the end of a sentence');
  assert.ok(long.startsWith(cut));
  // (One very long sentence is still cut somewhere.)
  assert.ok(T.forSpeech('word '.repeat(400), 200).length <= 400);
});

test('the line sent with a spoken message says it was heard, and to answer briefly when it is read aloud', () => {
  const aloud = T.spokenHint(true);
  assert.match(aloud, /^\[Said out loud:/);
  assert.match(aloud, /misheard/);
  assert.match(aloud, /reads your answer aloud: answer in one to three short plain sentences/);
  assert.match(aloud, /job_send/);
  const silent = T.spokenHint(false);
  assert.ok(!/aloud/.test(silent));
  assert.match(silent, /Keep your answer short/);
});
