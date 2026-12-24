// The project brain (electron/core/brain/brain.cjs, heard.cjs; docs/contracts/stage11.md sections 2 and 3): on a
// seeded project it merges what repeats, flags stale research, keeps the brief within its size, files what was said
// in that project's chats (and only there), records each pass in the run log, and Undo puts the notes back. Then 30
// days on a stand-in AI with a fake clock: the brief stays within its size and the notes stop growing with repeats.
//   node --test test/brain/brain.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { world, settle, DAY, HOUR } from './standIn.mjs';

const require = createRequire(import.meta.url);
const B = require('../../electron/core/brain/brain.cjs');
const worlds = [];
const make = (o) => (worlds.push(world(o)), worlds.at(-1));
after(() => worlds.forEach((w) => w.close()));

/** A project as a month of use leaves it: notes that repeat, two notes about one thing, old research. */
function seed(s) {
  const v = s.vault.vault;
  const p = s.project('Media');
  v.brief.write(p, 'Trail Mix Co. social. Three posts a week.\n\n## Always\n- Never post before 9 AM. <!-- {"id":"n1","pin":true} -->');
  v.notes.write(p, { title: 'Posting times', body: 'Reels do best at 6 PM on weekdays. (Instagram insights, 2026-11-02)\n\nSaturday mornings are the weakest slot. (Instagram insights, 2026-11-02)\n\nReels do best at 6 PM on weekdays. (a chat, 2026-11-20)\n', by: 'kea', sources: [{ title: 'Instagram insights', date: '2026-11-02' }] });
  v.notes.write(p, { title: 'Posting times 2', body: 'Saturday mornings are the weakest slot. (a chat, 2026-11-25)\n\nReels do best at 6 PM on weekdays. (a chat, 2026-11-25)\n\nCarousels get saved most on Sundays. (Later.com report, 2026-11-25)\n', by: 'kea', sources: [{ title: 'Later.com report', url: 'https://later.com/blog/best-time-to-post', date: '2026-10-30' }] });
  v.notes.write(p, { note: 'research/hashtags', title: 'Hashtags', body: '## Findings\n- Three to five hashtags do as well as thirty. ([Instagram](https://about.instagram.com/blog), 2026-05-01)\n', by: 'kea', extra: { research: 'r00001', found: '2026-06-01', keep: '90' } });
  v.notes.write(p, { title: 'My own list', body: 'Ideas I like.\n\nIdeas I like.\n', by: 'you' });
  v.notes.write(p, { title: 'Brand voice', body: 'Warm, short sentences, no exclamation marks. (a chat, 2026-11-10)\n', by: 'kea' });
  return p;
}

test('the pieces: what says the same is told apart from what doesn’t', () => {
  assert.equal(B.keyOf('- Reels do best at 6 PM. ([Insights](https://x.y/z), 2026-11-02) <!-- {"id":"a"} -->'), 'reels do best at 6 pm');
  assert.ok(B.same(B.keyOf('Reels do best at 6 PM on weekdays. (a chat, 2026-11-20)'), B.keyOf('Reels do best at 6 PM on weekdays. (Instagram insights, 2026-11-02)')));
  assert.ok(!B.same(B.keyOf('Reels do best at 6 PM on weekdays.'), B.keyOf('Carousels get saved most on Sundays.')));
  assert.ok(!B.same('ok', 'ok'), 'too short to mean anything');
  const body = '## A\n- one thing here\n- another thing here\n\nA paragraph\nof two lines.\n\n## Empty\n';
  assert.equal(B.joined(B.pieces(body)), '## A\n\n- one thing here\n- another thing here\n\nA paragraph\nof two lines.\n');
  const b = B.boundBrief(`Keep.\n\n## Always\n- Pinned line. <!-- {"id":"p","pin":true} -->\n\n${'A long paragraph. '.repeat(40)}\n\nLast one.`, 200);
  assert.ok(b.text.length <= 200);
  assert.match(b.text, /Pinned line/);
  assert.equal(b.over.length, 2);
});

test('a seeded project, with no AI: repeats merged, stale research flagged, the person’s own notes left alone; in the run log; Undo puts it back', async () => {
  const s = make();
  const p = seed(s);
  const before = Object.fromEntries(s.notes('Media').map((n) => [n.id, s.note('Media', n.id).body]));
  assert.equal(s.brain.due('Media'), true);
  const out = await s.brain.tidy('Media', { ai: false });
  assert.ok(out.run, 'a pass that changed something is a run');
  assert.equal(out.asked, false);
  assert.deepEqual(out.changes.map((c) => c.split(':')[0].split(' “')[0]).sort(), ['Flagged', 'Merged', 'Took a repeat out of'].sort());

  // Two notes about the same thing are one; what only the second had is kept, with its source.
  const ids = s.notes('Media').map((n) => n.id).sort();
  assert.deepEqual(ids, ['brand-voice', 'my-own-list', 'posting-times', 'research/hashtags']);
  const merged = s.note('Media', 'posting-times');
  assert.equal((merged.body.match(/Reels do best at 6 PM on weekdays/g) || []).length, 1, 'kept once');
  assert.equal((merged.body.match(/Saturday mornings are the weakest slot/g) || []).length, 1);
  assert.match(merged.body, /Carousels get saved most on Sundays/);
  assert.deepEqual(merged.sourceList.map((x) => x.title), ['Instagram insights', 'Later.com report']);
  // Research from June is past its 90 days.
  assert.match(s.note('Media', 'research/hashtags').stale, /^2026-12-01 Researched on 2026-06-01: check it again before relying on it\.$/);
  // The person's own note, repeats and all, is theirs.
  assert.equal(s.note('Media', 'my-own-list').body, before['my-own-list']);
  assert.equal(s.note('Media', 'brand-voice').stale || '', '');

  // The run log has it, as a brain run with a line a change.
  const run = s.runlog.get(out.run);
  assert.equal(run.kind, 'brain');
  assert.equal(run.title, 'Tidied the notes: Media');
  assert.equal(run.state, 'done');
  assert.deepEqual(run.steps.map((x) => x.tool).sort(), ['brain_drop', 'brain_merge', 'brain_stale']);
  assert.ok(run.changes.some((c) => c.change === 'deleted' && /posting-times-2\.md$/.test(c.path)));
  assert.equal(s.brain.status('Media').last.run, out.run);
  assert.ok(s.events.some(([ch, ev]) => ch === 'brain:event' && ev.run === out.run));

  // Nothing new: the next pass does nothing and is no run.
  s.t += 2 * DAY;
  assert.equal(s.brain.due('Media'), false, 'nothing changed since');
  assert.equal((await s.brain.tidy('Media', { ai: false })).run, '');

  // Undo: every note is back exactly as it was.
  const undone = await s.runlog.undo(out.run);
  assert.equal(undone.ok, true);
  for (const [id, body] of Object.entries(before)) assert.equal(s.note('Media', id).body, body, id);
  assert.equal(s.note('Media', 'research/hashtags').stale || '', '');
  // And what the person took back is not done again.
  s.t += 2 * DAY;
  assert.equal(s.brain.due('Media'), true, 'the notes changed (they were put back)');
  const again = await s.brain.tidy('Media', { ai: false });
  assert.equal(again.run, '', 'the same merge, repeat and flag are left');
  assert.equal(s.notes('Media').length, 5);
  void p;
});

test('what was said in a project’s chats is kept in that project only, with one question to the AI a pass', async () => {
  const asked = [];
  const s = make({
    projects: ['School', 'Work'],
    ai: async ({ prompt, project }) => {
      asked.push({ project: project.id, prompt });
      return {
        text: `Here you go:\n${JSON.stringify({
          keep: [
            { text: 'Kaden prefers study sessions after 7 PM on weekdays.', title: 'Study preferences' },
            { text: 'The chemistry midterm is on 2026-12-15.', title: 'Exams' },
            { text: 'The portal password is Winter2026!x', title: 'Logins' },
            { text: 'hi' }
          ],
          merge: [{ into: 'nope', from: ['also-nope'] }],
          drop: [{ note: 'nope', text: 'x', why: 'y' }],
          stale: [],
          brief: null
        })}`,
        usage: { input: 900, output: 120, cached: 0 }
      };
    }
  });
  // Three exchanges in School's chat, one in Work's. (A message with a password is never written down.)
  assert.equal(s.heard.note('School', { chat: 'c1', you: 'can we plan my week? i like studying after 7pm on weekdays', kea: 'Sure. Here is a plan…' }), true);
  assert.equal(s.heard.note('School', { chat: 'c1', you: 'also my chem midterm is dec 15', kea: 'Noted.' }), true);
  assert.equal(s.heard.note('School', { chat: 'c1', you: 'the portal password is Winter2026!x by the way', kea: 'ok' }), false);
  assert.equal(s.heard.note('School', { chat: 'c1', you: 'thanks', kea: 'ok' }), false, 'nothing in it');
  s.heard.note('Work', { chat: 'c2', you: 'the shift swap deadline is every thursday noon', kea: 'Got it.' });
  assert.equal(s.brain.due('School'), true);

  const out = await s.brain.tidy('School');
  assert.equal(out.asked, true);
  assert.equal(asked.length, 1, 'one question for the whole pass');
  assert.match(asked[0].prompt, /i like studying after 7pm on weekdays/);
  assert.doesNotMatch(asked[0].prompt, /shift swap|Winter2026/, 'another project’s chats, and anything private, are never in it');
  assert.deepEqual(s.notes('School').map((n) => n.title).sort(), ['Exams', 'Study preferences']);
  assert.match(s.note('School', 'study-preferences').body, /Kaden prefers study sessions after 7 PM on weekdays\. \(from a chat, 2026-12-01\)/);
  assert.equal(s.notes('Work').length, 0, 'only into the workspace it was said in');
  assert.equal(s.vault.vault.me.read().lines.length, 0, 'and not into what Kea knows about the person everywhere');
  assert.equal(s.heard.count('School'), 0, 'read once, then not kept');
  assert.equal(s.heard.count('Work'), 1);
  assert.equal(s.runlog.get(out.run).usage.input, 900, 'what the pass used is on its run');

  // The same thing said again another day is not kept twice.
  s.t += DAY;
  s.heard.note('School', { chat: 'c1', you: 'remember i study after 7pm on weekdays', kea: 'Yes.' });
  const second = await s.brain.tidy('School');
  assert.equal(second.asked, true);
  assert.equal(second.run, '', 'nothing new to keep');
  assert.equal(s.notes('School').length, 2);
});

test('when the AI may not run (a limit), the pass does what code can, and what was heard waits', async () => {
  const s = make({ ai: async () => null });
  seed(s);
  s.heard.note('Media', { chat: 'c1', you: 'we decided to drop the saturday posts entirely', kea: 'Done.' });
  const out = await s.brain.tidy('Media');
  assert.equal(out.asked, false);
  assert.ok(out.run);
  assert.equal(s.heard.count('Media'), 1, 'still there for the next pass');
});

test('the AI’s answer is checked: a brief over its size or without a pinned line is left; a good one is taken; merges and flags need real notes', async () => {
  let answer = {};
  const s = make({ ai: async () => ({ text: JSON.stringify(answer) }) });
  seed(s);
  s.settings['brain.briefSize'] = 600;
  const pinned = '- Never post before 9 AM. <!-- {"id":"n1","pin":true} -->';
  answer = { brief: `Trail Mix Co. social.\n\n${'Too long. '.repeat(100)}`, merge: [{ into: 'brand-voice', from: ['my-own-list'] }], stale: [{ note: 'brand-voice', why: '' }] };
  await s.brain.tidy('Media');
  assert.match(s.brief('Media'), /Three posts a week/, 'too long: the brief stays');
  assert.ok(s.notes('Media').some((n) => n.id === 'my-own-list'), 'the person’s own note is never merged away');
  s.t += DAY;
  answer = { brief: 'Trail Mix Co. social. Four posts a week from January.' };
  await s.brain.tidy('Media', { force: true });
  assert.match(s.brief('Media'), /Three posts a week/, 'it dropped the pinned line: the brief stays');
  s.t += DAY;
  answer = { brief: `Trail Mix Co. social. Four posts a week from January.\n\n## Always\n${pinned}`, stale: [{ note: 'brand-voice', why: 'The voice changed in the December rebrand.' }], drop: [{ note: 'brand-voice', text: 'Something that is not there.', why: 'dup' }] };
  const out = await s.brain.tidy('Media', { force: true });
  assert.match(s.brief('Media'), /^Trail Mix Co\. social\. Four posts a week from January\./);
  assert.match(s.note('Media', 'brand-voice').stale, /The voice changed in the December rebrand\./);
  assert.match(s.note('Media', 'brand-voice').body, /Warm, short sentences/);
  assert.ok(out.changes.includes('Brought the brief up to date'));
});

test('30 days on a stand-in AI: the brief stays within its size, and the notes stop growing once only repeats come', async () => {
  const SIZE = 1200;
  const facts = ['Lessons never start before 9 AM.', 'Ana Ruiz covers the Tuesday evening shift.', 'Invoices go out on the first Monday of the month.', 'The spring gala is on 2027-03-14.', 'The club prefers Venmo over cash.', 'New swimmers get a free trial lesson.'];
  let day = 0;
  // A stand-in for a model that is eager and sloppy: every day it wants every fact kept again (written another
  // way on even days: capitals, a bullet, its own source and date), and a brief that only ever grows.
  const s = make({
    projects: ['Swim Club'],
    ai: async ({ prompt }) => {
      const cur = /## The brief\n([\s\S]*?)\n\n## The notes/.exec(prompt)[1].replace('(none yet)', '');
      const keep = facts.slice(0, Math.min(facts.length, 2 + day)).map((text, i) => ({ text: day % 2 ? text : `- ${text.toUpperCase().replace(/\.$/, '')} (the person, in a chat, 2026-12-0${1 + (day % 9)})`, title: i % 2 ? 'Operations' : 'People and rules' }));
      return { text: JSON.stringify({ keep, brief: `${cur}\n\nDay ${day}: the club talked about lessons, shifts and invoices again, at some length, and nothing was decided that is not already above.`.trim() }), usage: { input: 2000, output: 300 } };
    }
  });
  s.settings['brain.briefSize'] = SIZE;
  s.vault.setChat('c1', 'Swim Club');
  const v = s.vault.vault;
  const p = s.project('Swim Club');
  v.brief.write(p, 'A swim club for kids and adults: lessons, staff schedule, invoices.');
  const counts = [];
  const lengths = [];
  for (day = 1; day <= 30; day++) {
    s.t += DAY;
    // The day's use: the person talks, the chat's own AI files a thing or two (often what is already there), and
    // every fifth day a research run adds findings on the same topic.
    s.heard.note('Swim Club', { chat: 'c1', you: `day ${day}: remember ${facts[day % facts.length]} and tell me what is on this week`, kea: 'Here is the week…' });
    s.vault.filing.file({ project: 'Swim Club', chat: 'c1', text: facts[day % facts.length], title: day % 3 ? 'Operations' : `Notes from day ${day}` });
    if (day % 5 === 0) {
      const r = s.research.start({ topic: 'Swim lesson prices nearby' }, { chat: 'c1' });
      await settle();
      s.research.saveFinding(s.research.ofChat(`job:${r.job}`), { finding: `Group lessons nearby cost 18 to 24 dollars a session.`, source: { title: 'YMCA price list', url: 'https://www.ymca.org/prices', date: '2026-11-01' } });
      s.research.saveFinding(s.research.ofChat(`job:${r.job}`), { finding: `Private lessons nearby cost about ${40 + (day % 2)} dollars a half hour.`, source: { title: 'SwimLabs', url: 'https://www.swimlabs.com/pricing' } });
      s.adapter.last().finish({ text: '- Group lessons: 18 to 24 dollars.' });
      await settle();
    }
    assert.equal(s.brain.due('Swim Club'), true, `day ${day}`);
    const passes = await s.brain.tick();
    assert.equal(passes.length, 1);
    lengths.push(s.brief('Swim Club').trim().length);
    counts.push(s.notes('Swim Club').length);
  }
  assert.ok(Math.max(...lengths) <= SIZE, `the brief never passed ${SIZE} characters (most: ${Math.max(...lengths)})`);
  assert.ok(lengths.at(-1) > 100, 'and is still a brief');
  // (The first days add notes; after that only repeats come, and the count holds.)
  assert.equal(counts.at(-1), counts[14], `no growth from day 15 to day 30 (${counts.join(',')})`);
  assert.ok(counts.at(-1) <= 6, `a handful of notes, not one a day (${counts.at(-1)})`);
  const all = s.notes('Swim Club').map((n) => s.note('Swim Club', n.id).body).join('\n');
  for (const f of facts) assert.equal((all.match(new RegExp(f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\.$/, ''), 'gi')) || []).length, 1, `kept once: ${f}`);
  assert.equal((all.match(/Group lessons nearby cost 18 to 24 dollars/g) || []).length, 1);
  // What the brief could not hold is in a note, not gone.
  assert.ok(s.runlog.list({ limit: 500 }).filter((h) => h.kind === 'brain').length >= 5);
  // A pass is at most once a day for a project, however often it is looked at.
  s.heard.note('Swim Club', { chat: 'c1', you: 'one more thing about the gala in march', kea: 'ok' });
  s.t += HOUR;
  assert.equal(s.brain.due('Swim Club'), false);
});
