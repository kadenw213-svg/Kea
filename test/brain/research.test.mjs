// Research that saves into the project (electron/core/brain/research.cjs, docs/contracts/stage11.md section 1): a
// run is a background job on any engine; each finding goes into the project's vault with its source and date; a run
// under its budget pauses with nothing lost and carries on; the same topic adds to the same note. Stand-in engines.
//   node --test test/brain/research.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { world, settle, DAY } from './standIn.mjs';

const require = createRequire(import.meta.url);
const R = require('../../electron/core/brain/research.cjs');
const jobTools = require('../../electron/core/jobs/tools.cjs');
const worlds = [];
const make = (o) => (worlds.push(world(o)), worlds.at(-1));
after(() => worlds.forEach((w) => w.close()));

test('a run is a job with the research role: its goal, its rules, its budget; findings land in the project’s note with source and date', async () => {
  const s = make({ projects: ['Media', 'School'] });
  s.vault.setChat('tab-1', 'Media');
  const tools = R.records(s.research, { vault: () => s.vault });
  const started = tools.chat[0].run({ topic: 'What keeps viewers watching short videos', why: 'For the January posting plan.', angles: ['hooks', 'pacing'], size: 'small' }, { chat: 'tab-1' });
  assert.match(started, /^Started research j[0-9a-f]{5} “What keeps viewers watching short videos”\. Its findings go to notes\/research\/what-keeps-viewers-watching-short-videos\.md/);
  await settle();
  const run = s.adapter.last();
  assert.equal(run.spec.engine, 'claude-code');
  assert.equal(run.spec.tags.feature, 'research', 'its usage is recorded under its own name');
  assert.match(run.spec.system, /This job is research\./);
  assert.match(run.spec.system, /Run the angles in parallel with your own sub-agents/, 'Claude Code may use sub-agents');
  assert.match(run.spec.system, /Don’t ask the person midway/);
  assert.match(run.spec.content[0].text, /Research: What keeps viewers watching short videos[\s\S]*For the January posting plan\.[\s\S]*- hooks\n- pacing[\s\S]*Today is 2026-12-01\./);
  const [r] = s.research.list({ project: 'Media' });
  assert.equal(r.state, 'running');
  assert.equal(r.project, 'Media');
  assert.equal(s.jobs.get(r.job).budget, s.gov.budgetFor({ size: 'small' }));

  // The job keeps findings as it checks them.
  const jobChat = `job:${r.job}`;
  const save = (input) => tools.self[0].run(input, { chat: jobChat });
  assert.deepEqual(save({ finding: 'No source here.', source: {} }), { ok: false, text: 'Not saved: a finding needs its source (source: { title, url, date }). Find where it comes from, or leave it out.' });
  assert.match(save({ finding: '63% of viewers decide in the first 2 seconds whether to keep watching.', source: { title: 'TikTok Creator Academy', url: 'https://www.tiktok.com/creator-academy/hooks', date: '2026-10-12' }, angle: 'Hooks' }).text, /Kept in notes\/research\/what-keeps-viewers-watching-short-videos\.md \(1 finding so far\)/);
  save({ finding: 'A cut every 2 to 3 seconds holds attention best in clips under 30 s.', source: { title: 'Buffer 2026 short video report', url: 'https://buffer.com/resources/short-video-2026' }, angle: 'Pacing' });
  assert.equal(save({ finding: '63% of viewers decide in the first 2 seconds whether to keep watching.', source: { title: 'TikTok Creator Academy' } }).text, 'Already kept; nothing added.');
  assert.match(save({ finding: 'The account password is hunter2-ABC!', source: { title: 'x' } }).text, /Kea never keeps/);

  const note = s.note('Media', r.note);
  assert.match(note.body, /## Hooks\n- 63% of viewers decide in the first 2 seconds whether to keep watching\. \(\[TikTok Creator Academy\]\(https:\/\/www\.tiktok\.com\/creator-academy\/hooks\), 2026-10-12\)/);
  assert.match(note.body, /## Pacing\n- A cut every 2 to 3 seconds[^\n]*\(\[Buffer 2026 short video report\]\(https:\/\/buffer\.com\/resources\/short-video-2026\), undated\)/);
  assert.deepEqual(note.sourceList.map((x) => [x.title, x.date]), [['TikTok Creator Academy', '2026-10-12'], ['Buffer 2026 short video report', '2026-12-01']], 'each source with its date (the day it was found when the page gives none)');
  assert.equal(s.notes('School').length, 0, 'only in the project it was started in');
  assert.match(tools.self[1].run({}, { chat: jobChat }), /Kept so far[\s\S]*\[Hooks\] 63% of viewers/);

  // It ends: its answer goes to the top of the note, and the run is done.
  run.finish({ text: '- Open with the result, not a greeting.\n- Cut every 2 to 3 seconds.\nThe sources don’t settle whether captions help.' });
  await settle();
  assert.equal(s.research.get(r.id).state, 'done');
  const done = s.note('Media', r.note);
  assert.match(done.body, /^## In short\n- Open with the result, not a greeting\.\n- Cut every 2 to 3 seconds\.[\s\S]*## Hooks/);
  assert.equal(s.research.read(r.id).answer.split('\n')[0], '- Open with the result, not a greeting.');
  assert.ok(s.events.some(([ch, ev]) => ch === 'research:event' && ev.run.state === 'done'));
  assert.match(tools.chat[1].run({}, { chat: 'tab-1' }), /“What keeps viewers watching short videos”: done, 2 findings, note research\/what-keeps-viewers-watching-short-videos/);
});

test('under the governor’s budget: at its budget the run pauses with every finding kept, and carries on in the same note', async () => {
  const s = make();
  s.vault.setChat('tab-1', 'Media');
  s.settings['governor.jobTokens'] = 30000;
  const r = s.research.start({ topic: 'Email subject lines that get opened', size: 'small' }, { chat: 'tab-1' });
  await settle();
  const first = s.adapter.last();
  s.research.saveFinding(s.research.ofChat(`job:${r.job}`), { finding: 'Subject lines under 40 characters are opened 12% more often.', source: { title: 'Mailchimp benchmarks', url: 'https://mailchimp.com/resources/email-marketing-benchmarks/', date: '2026-09' } });
  // (Over its budget: paused at the next checkpoint, the chat's AI is told to ask.)
  first.work(20000);
  await settle();
  assert.equal(s.jobs.get(r.job).state, 'paused');
  assert.equal(s.research.get(r.id).state, 'paused');
  assert.equal(s.note('Media', r.note).body.includes('Subject lines under 40 characters'), true, 'nothing is lost');
  // The person says go on: it carries on in its own conversation, and reads what it kept.
  s.jobs.send(r.job, 'yes, keep going');
  await settle();
  assert.equal(s.research.get(r.id).state, 'running');
  const second = s.adapter.last();
  assert.notEqual(second, first);
  assert.match(s.research.saved(s.research.ofChat(`job:${r.job}`)), /Subject lines under 40 characters/);
  second.finish({ text: '- Keep subject lines short.' });
  await settle();
  assert.equal(s.research.get(r.id).state, 'done');

  // The same topic later: the same note, and the job is told what is there.
  s.t += 40 * DAY;
  const again = s.research.start({ topic: 'email subject lines that get opened' }, { chat: 'tab-1' });
  await settle();
  assert.equal(again.note, r.note);
  assert.match(s.adapter.last().spec.content[0].text, /already holds 1 finding/);
  assert.throws(() => s.research.start({ topic: 'Email subject lines that get opened' }, { chat: 'tab-1' }), /already running/);
  s.jobs.stop(again.job);
  await settle();
  assert.equal(s.research.get(again.id).state, 'stopped');
});

test('on Kea’s included AI a run gets the small budget; on another engine it runs the same way, one angle after another', async () => {
  const s = make({ engine: 'kea-account' });
  const r = s.research.start({ topic: 'Swim lesson prices nearby', size: 'large' });
  await settle();
  assert.equal(r.size, 'small');
  assert.equal(s.adapter.last().spec.engine, 'kea-account');
  assert.match(s.adapter.last().spec.system, /Work through the angles one after another\./);
  assert.doesNotMatch(s.adapter.last().spec.system, /sub-agents/);
});

test('interview mode: a large job starts only when the person said to build', async () => {
  const s = make();
  const said = { 'tab-1': 'i want to turn my swim club into an online course business' };
  const tools = jobTools.records(s.jobs, { said: (chat) => said[chat] || '' }).chat;
  const start = tools.find((t) => t.id === 'job_start');
  const refused = start.run({ goal: 'Build the whole course site.', size: 'large' }, { chat: 'tab-1' });
  assert.equal(refused.ok, false);
  assert.match(refused.text, /hasn’t said to build yet/);
  assert.equal(s.jobs.list({ all: true }).length, 0);
  said['tab-1'] = 'ok go ahead and build it';
  assert.match(start.run({ goal: 'Build the whole course site.', size: 'large' }, { chat: 'tab-1' }), /^Started job/);
  // (A small job never waits for that.)
  said['tab-1'] = 'what would the pricing page say?';
  assert.match(start.run({ goal: 'Draft the pricing page.', size: 'small' }, { chat: 'tab-1' }), /^Started job/);
  // The prompt carries the rest.
  const core = fs.readFileSync(path.resolve(import.meta.dirname, '../../src/lib/guidelines/core.md'), 'utf8');
  assert.match(core, /Big ideas: interview first:[\s\S]*Say plainly when you think an idea is weak[\s\S]*Build only when they say so[\s\S]*ask for everything that is still missing, once/);
});

test('the pipeline builder’s research goes the same way: no store beside the pipeline', async () => {
  const s = make();
  const B = require('../../electron/core/tools/builtin/research.cjs');
  B._test.setCore(() => ({ research: () => s.research, vault: () => s.vault, jobs: () => s.jobs }));
  const file = path.join(s.root, 'Media', 'Ads.keaflow');
  fs.writeFileSync(file, '{}');
  const { slug } = await B.start(file, { topic: 'Hooks that work', angles: ['first seconds'], brief: 'For product ads.', pipeline: 'Ads' });
  await settle();
  assert.equal(slug, 'hooks-that-work');
  assert.equal(s.research.list({ project: 'Media' })[0].pipeline, path.resolve(file));
  s.research.saveFinding(s.research.list()[0], { finding: 'Showing the result first lifts 3-second retention.', source: { title: 'Meta ads guide', url: 'https://www.facebook.com/business/ads-guide' }, angle: 'First seconds' });
  s.adapter.last().finish({ text: '- Show the result first.' });
  await settle();
  const [listed] = B.list(file);
  assert.deepEqual([listed.slug, listed.status, listed.digest], ['hooks-that-work', 'done', '- Show the result first.']);
  assert.equal(B.read(file, 'hooks-that-work'), '- Show the result first.');
  assert.match(B.read(file, 'hooks-that-work', 'first seconds'), /^## First seconds\n- Showing the result first/);
  assert.equal(fs.existsSync(path.join(s.root, 'Media', 'Ads.kearesearch')), false);
  B._test.setCore(() => require('../../electron/core/brain/index.cjs'));
});
