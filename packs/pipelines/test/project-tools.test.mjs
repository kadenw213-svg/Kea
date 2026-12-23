// Project folders (2026-12-11): Kea's tools for a project's Claude Code session and the sidebar (projectTools.ts), the
// brief a session starts with (projectBrief.ts), the social media template (projectTemplates.ts) and building a project
// (projectBuild.ts). Everything runs against an in-memory folder: no app, no AI, no real accounts.
//   node --test packs/pipelines/test/project-tools.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bundleWith } from './stubBundle.mjs';

const M = await bundleWith(
  "import './orgSpecs'; import './sendSpecs'; export * from '../../../src/lib/projectTools'; export { pipelineTools } from './aiTools'; export * from '../../../src/lib/projectBrief'; export * from '../../../src/lib/projectTemplates'; export * from '../../../src/lib/projectSkills'; export * from '../../../src/lib/projectBuild'; export * from '../../../src/lib/socialClient'; export { parseNotes } from '../../../src/lib/notesCore'; export { parseFlow } from './format'; export { isBuildRequest } from '../../../src/lib/buildIntent'; export { addPhoneFields } from './phoneApproval'; export { registerSpec, specOf } from './specs'; export { nextSlots, nextFreeSlot } from './socialPure'; export { queueCounts } from '../../../src/lib/socialClient';",
  { 'src/lib/api': 'export const api = globalThis.__keaApi || {};' }
);

const ROOT = 'C:\\Scratch\\Cooking';
/** An in-memory folder tree (paths compared case-blind, like Windows). */
function memFs(seed = {}) {
  const files = new Map(Object.entries(seed).map(([k, v]) => [k.toLowerCase(), { path: k, text: v }]));
  const writes = [];
  return {
    files,
    writes,
    async list(dir) {
      const d = dir.replace(/[\\/]+$/, '').toLowerCase() + '\\';
      const seen = new Map();
      for (const { path } of files.values()) {
        if (!path.toLowerCase().startsWith(d)) continue;
        const rest = path.slice(d.length);
        const [first, ...more] = rest.split('\\');
        const p = dir.replace(/[\\/]+$/, '') + '\\' + first;
        if (!seen.has(first.toLowerCase())) seen.set(first.toLowerCase(), { name: first, path: p, dir: more.length > 0, mtime: 1 });
      }
      return [...seen.values()];
    },
    async read(p) {
      return files.get(p.toLowerCase())?.text ?? null;
    },
    async write(p, text) {
      writes.push(p);
      files.set(p.toLowerCase(), { path: p, text });
    }
  };
}
function envOf(fs, extra = {}) {
  const started = [];
  return {
    started,
    env: {
      folder: ROOT,
      name: 'Cooking',
      fs,
      runs: async () => [],
      start: async (p, flow, inputs) => (started.push({ p, flow, inputs }), `Started “${flow.name}”.`),
      schedule: { status: async () => ({ active: false }), set: async (_p, on) => (on ? 'On.' : 'Off.') },
      social: null,
      ...extra
    }
  };
}
const tool = (env, name) => {
  const t = M.projectToolDefs(env).find((x) => x.name === name);
  assert.ok(t, `tool ${name}`);
  return t;
};
const answers = { niche: 'budget home cooking', platforms: ['tiktok', 'instagram', 'youtube'], voice: 'warm, quick, practical; never preachy', cadence: '3 a week: Mon, Wed, Fri 18:00', competitors: ['@budgetbytes'], subreddits: ['EatCheapAndHealthy', 'MealPrepSunday'], terms: ['cheap meals', 'meal prep on a budget'] };

test('every tool is scoped to the folder: .., absolute paths elsewhere, ~ and other drives are refused', async () => {
  assert.equal(M.insideFolder(ROOT, 'C:\\Scratch\\Cooking\\pipelines\\a.keaflow'), true);
  assert.equal(M.insideFolder(ROOT, 'c:/scratch/cooking/x.md'), true, 'either slash, any case');
  assert.equal(M.insideFolder(ROOT, 'C:\\Scratch\\Cooking\\..\\Other\\a.keaflow'), false);
  assert.equal(M.insideFolder(ROOT, 'C:\\Scratch\\CookingEvil\\a.keaflow'), false, 'a sibling with the same start');
  assert.equal(M.insideFolder(ROOT, 'D:\\Scratch\\Cooking\\a'), false);
  assert.throws(() => M.resolveIn(ROOT, '..\\..\\Windows\\win.ini'), /outside|project folder/i);
  assert.throws(() => M.resolveIn(ROOT, 'C:\\Users\\someone\\AppData\\Roaming\\Kea\\settings.json'), /outside|project folder/i);
  assert.throws(() => M.resolveIn(ROOT, '~\\secrets.txt'), /outside|project folder|whole path/i);
  assert.equal(M.resolveIn(ROOT, 'pipelines\\a.keaflow').toLowerCase(), 'c:\\scratch\\cooking\\pipelines\\a.keaflow');
  const fs = memFs({ 'C:\\Scratch\\Other\\x.keaflow': JSON.stringify({ v: 1, name: 'x', nodes: [], edges: [] }) });
  const { env, started } = envOf(fs);
  for (const [name, input] of [
    ['pipeline_read', { pipeline: '..\\Other\\x.keaflow' }],
    ['pipeline_run', { pipeline: 'C:\\Scratch\\Other\\x.keaflow' }],
    ['pipeline_apply_changes', { pipeline: '..\\Other\\x.keaflow', changes: [] }],
    ['pipeline_schedule', { pipeline: '..\\Other\\x.keaflow', on: true }],
    ['pipeline_create', { name: 'x', folder: '..\\Other', changes: [] }],
    ['skill_write', { skill: '../../evil', text: 'x' }]
  ]) {
    await assert.rejects(() => Promise.resolve(tool(env, name).run(input)), /outside|project folder|isn’t a|name|not a|no pipeline|lower-case|letters/i, name);
  }
  // (A skill's name becomes a plain slug, so "..\\..\\Other" can only ever mean skills\\other inside the folder.)
  await assert.rejects(() => Promise.resolve(tool(env, 'skill_read').run({ skill: '..\\..\\Other' })), /No skill “other”/);
  assert.equal(M.skillPath(ROOT, '..\\..\\Other').toLowerCase(), 'c:\\scratch\\cooking\\skills\\other\\skill.md');
  assert.equal(started.length, 0, 'nothing ran');
  assert.ok(!fs.writes.some((p) => !M.insideFolder(ROOT, p)), 'nothing written outside');
});

test('the queue tools can’t approve: no approve tool, and a post’s status or approval never reaches the queue', async () => {
  const names = M.projectToolDefs(envOf(memFs()).env).map((t) => t.name);
  assert.ok(!names.some((n) => /approve|publish_post|post_now/i.test(n)), names.join(','));
  assert.deepEqual(
    names.filter((n) => n.startsWith('social_')),
    ['social_queue_add', 'social_queue_list', 'social_queue_status', 'social_stats', 'social_platforms']
  );
  assert.deepEqual(M.cleanPost({ folder: ROOT, platform: 'tiktok', caption: 'hi', status: 'approved', approval: { by: 'me' }, approved: true, id: 'x' }), { folder: ROOT, platform: 'tiktok', caption: 'hi' });
  const sent = [];
  const social = { queueAdd: async (p) => (sent.push(p), { id: 'q1', status: 'waiting', platform: p.platform }), queueList: async () => [], queueStatus: async () => null, stats: async () => ({}), platforms: async () => [] };
  const fs = memFs({ [`${ROOT}\\Ready\\a.mp4`]: 'x' });
  const { env } = envOf(fs, { social });
  const out = await tool(env, 'social_queue_add').run({ platform: 'tiktok', caption: 'Three dinners for $10', media: ['Ready\\a.mp4'], status: 'approved', approved: true });
  assert.match(String(out), /waiting|approv/i);
  assert.equal(sent.length, 1);
  assert.ok(!('status' in sent[0]) && !('approved' in sent[0]) && !('approval' in sent[0]), JSON.stringify(sent[0]));
  await assert.rejects(() => Promise.resolve(tool(env, 'social_queue_add').run({ platform: 'tiktok', caption: 'x', media: ['C:\\Users\\me\\Desktop\\private.mp4'] })), /outside|project folder/i);
  // (The real main-process API also has approve; the adapter never calls it.)
  const calls = [];
  const fake = { add: async (f, i) => (calls.push(['add', i]), { ok: true, value: { id: 'q2', status: 'waiting', platform: i.platform, caption: i.caption } }), list: async () => ({ ok: true, value: [] }), stats: async () => ({ ok: true, value: { posts: {} } }), platforms: async () => ({ ok: true, value: [] }), approve: async () => (calls.push(['approve']), { ok: true, value: {} }) };
  globalThis.__keaApi = { social: fake };
  const G = await bundleWith("export { socialApi } from '../../../src/lib/socialClient';", { 'src/lib/api': 'export const api = globalThis.__keaApi;' });
  const s = G.socialApi();
  await s.queueAdd({ folder: ROOT, platform: 'youtube', caption: 'x', status: 'approved' });
  await s.queueList({ folder: ROOT });
  assert.deepEqual(calls.map((c) => c[0]), ['add']);
  assert.ok(!('status' in calls[0][1]));
});

test('notes: written through the tool into the folder’s notes (categories, replace, private things refused)', async () => {
  const fs = memFs();
  const { env } = envOf(fs);
  const w = tool(env, 'notes_write');
  let out = String(await w.run({ notes: [{ text: 'Hooks under 2 seconds keep viewers on TikTok.', category: 'facts' }, { text: 'The person prefers captions in sentence case.', category: 'preferences' }] }));
  assert.match(out, /Noted \[Facts\]/);
  const file = fs.files.get(M.notesPath(ROOT).toLowerCase());
  assert.ok(file, 'written to .kea-memory.md in the folder');
  let nf = M.parseNotes(file.text);
  assert.equal(nf.facts.length, 2);
  const old = nf.facts.find((f) => /Hooks/.test(f.text));
  out = String(await w.run({ notes: [{ text: 'Hooks under 1.5 seconds keep viewers on TikTok (week 3 stats).', category: 'facts', replaces: old.id }] }));
  nf = M.parseNotes(fs.files.get(M.notesPath(ROOT).toLowerCase()).text);
  assert.ok(nf.facts.some((f) => /1\.5 seconds/.test(f.text)));
  assert.match(out, /Replaced/);
  assert.ok(nf.facts.some((f) => f.text === old.text && f.old), 'the old note is kept as history');
  assert.ok(!nf.facts.some((f) => f.text === old.text && !f.old), 'and no longer current');
  out = String(await w.run({ notes: [{ text: 'The account password is hunter2', category: 'facts' }] }));
  assert.match(out, /private|password|not saved|skipped/i);
  assert.ok(!fs.files.get(M.notesPath(ROOT).toLowerCase()).text.includes('hunter2'));
  const read = String(await tool(env, 'notes_read').run({ query: 'tiktok hooks' }));
  assert.match(read, /1\.5 seconds/);
});

test('skills: a generic skill is refused with what to add; a revision keeps the earlier version', async () => {
  const fs = memFs();
  const { env } = envOf(fs);
  const w = tool(env, 'skill_write');
  await assert.rejects(() => Promise.resolve(w.run({ skill: 'helper', text: '---\nname: helper\ndescription: Helps.\n---\nDo a good job.' })), /description|section|Output|specific|longer/i);
  const plan = M.socialPlan({ ...answers, name: 'Cooking' }, ROOT);
  const scout = plan.skills.find((s) => s.slug === 'daily-trend-scout');
  await w.run({ skill: 'daily-trend-scout', text: scout.text });
  const p = M.skillPath(ROOT, 'daily-trend-scout');
  assert.ok(fs.files.has(p.toLowerCase()));
  await w.run({ skill: 'daily-trend-scout', text: scout.text.replace('## Output', '## Output\nAlso give each idea a one-line hook.\n'), why: 'hooks were weak in week 2' });
  const versions = String(await tool(env, 'skill_versions').run({ skill: 'daily-trend-scout' }));
  assert.match(versions, /\d{4}-\d{2}-\d{2}/, versions);
  const vfiles = [...fs.files.values()].filter((f) => f.path.toLowerCase().startsWith(M.versionsDir(ROOT, 'daily-trend-scout').toLowerCase()));
  assert.equal(vfiles.length, 1, 'the first version kept');
  assert.equal(vfiles[0].text, scout.text);
  assert.match(fs.files.get(p.toLowerCase()).text, /one-line hook/);
});

test('pipelines: create through the builder’s checks, list, edit, run with inputs, status; schedule', async () => {
  const fs = memFs();
  const { env, started } = envOf(fs);
  const made = String(await tool(env, 'pipeline_create').run({ name: 'Echo', changes: [{ op: 'add', id: 'start', type: 'manual', title: 'Start' }, { op: 'add', id: 'keep', type: 'save', title: 'Keep it', after: 'start', config: { folder: `${ROOT}\\Out` } }] }));
  assert.match(made, /Echo/);
  const list = String(await tool(env, 'pipelines_list').run({}));
  assert.match(list, /Echo/);
  const edited = String(await tool(env, 'pipeline_apply_changes').run({ pipeline: 'Echo', changes: [{ op: 'update', node: 'keep', title: 'Keep the text' }] }));
  assert.match(edited, /Keep the text|changed|saved/i);
  const flow = M.parseFlow(fs.files.get(`${ROOT}\\pipelines\\Echo.keaflow`.toLowerCase()).text);
  assert.ok(flow.nodes.some((n) => n.title === 'Keep the text'));
  await tool(env, 'pipeline_run').run({ pipeline: 'Echo', inputs: { text: 'hello' } });
  assert.equal(started.length, 1);
  assert.deepEqual(started[0].inputs, { text: 'hello' });
  assert.match(String(await tool(env, 'pipeline_run_status').run({ pipeline: 'Echo' })), /no run|hasn’t run|not run|never/i);
  assert.match(String(await tool(env, 'pipeline_schedule').run({ pipeline: 'Echo', on: true })), /On/);
});

test('one pipeline_* family: a project gets the builder’s own tools on a pipeline of the folder, not a second set', async () => {
  const fs = memFs();
  const live = { status: 'running', startedAt: 1, nodes: { start: { status: 'done', items: [{ json: { text: 'hello' } }] } } };
  const { env } = envOf(fs, { live: () => live });
  const names = M.projectToolDefs(env).map((t) => t.name);
  assert.ok(!names.includes('pipeline_edit'), 'the duplicate of pipeline_apply_changes is gone');
  assert.equal(new Set(names).size, names.length, 'no tool twice');
  assert.deepEqual([...names].sort(), [...M.PROJECT_TOOL_NAMES].sort());
  // The same tool in both scopes: the builder's description, with `pipeline` to say which one.
  const acc = { get: () => ({ v: 1, name: 'x', nodes: [], edges: [] }), commit() {}, run: async () => '', dryRun: async () => ({}), lastRun: () => null };
  const builder = M.pipelineTools(acc);
  for (const n of ['pipeline_read', 'pipeline_apply_changes', 'pipeline_validate', 'pipeline_estimate', 'pipeline_run_status', 'pipeline_run_data']) {
    const mine = tool(env, n);
    const theirs = builder.find((t) => t.name === n);
    assert.ok(mine.description.startsWith(theirs.description), n);
    assert.deepEqual(mine.input_schema.required[0], 'pipeline', n);
  }
  // A real run starts the scope's own way: the person's click on a card in the pipeline's chat, the folder's limits here.
  assert.match(builder.find((t) => t.name === 'pipeline_run').description, /^Asks the person to start a real run/);
  assert.match(tool(env, 'pipeline_run').description, /^Run one of the folder’s pipelines for real/);
  assert.ok(tool(env, 'pipeline_run').input_schema.properties.inputs);
  assert.equal(builder.find((t) => t.name === 'pipeline_run').input_schema.properties.inputs, undefined);
  // The run going now, and a step's items, through the builder's tools.
  await tool(env, 'pipeline_create').run({ name: 'Echo', changes: [{ op: 'add', id: 'start', type: 'manual', title: 'Start' }] });
  assert.match(String(await tool(env, 'pipeline_run_status').run({ pipeline: 'Echo' })), /running/);
  assert.match(String(await tool(env, 'pipeline_run_data').run({ pipeline: 'Echo', node: 'start' })), /gave 1 item[\s\S]*hello/);
  // A problem only the folder can see (a skill file that isn't there) comes back with the builder's own checks.
  const out = String(await tool(env, 'pipeline_apply_changes').run({ pipeline: 'Echo', changes: [{ op: 'add', id: 'think', type: 'skill', title: 'Research', after: 'start', config: { file: 'skills\\nope\\SKILL.md' } }] }));
  assert.match(out, /Problems left:[\s\S]*nope/);
});

test('a run over the folder’s daily limit asks the person first', async () => {
  const fs = memFs();
  let asked = 0;
  const { env, started } = envOf(fs, { dailyLimit: 1, spentToday: () => 5, confirm: async () => (asked++, false) });
  await tool(env, 'pipeline_create').run({ name: 'Echo', changes: [{ op: 'add', id: 'start', type: 'manual', title: 'Start' }] });
  const out = String(await tool(env, 'pipeline_run').run({ pipeline: 'Echo' }));
  assert.equal(asked, 1);
  assert.equal(started.length, 0);
  assert.match(out, /limit|didn’t|not/i);
});

test('the brief stays under its cap, with the notes that matter (size logged)', () => {
  const notes = [];
  for (let i = 0; i < 200; i++) notes.push({ id: `n${i}`, text: `Fact number ${i}: viewers in the budget cooking niche respond to recipe ${i} with a long explanation that goes on and on about ingredients and prices.`, cat: 'facts', at: '2026-12-01', src: 'test' });
  notes.push({ id: 'pin', text: 'Voice: warm, quick, practical; never preachy.', cat: 'preferences', at: '2026-12-01', src: 'test', pin: true });
  const pipelines = Array.from({ length: 30 }, (_, i) => ({ name: `Pipeline ${i}`, trigger: i % 2 ? 'on' : 'off', last: 'Finished 2 hours ago, 3 items' }));
  const b = M.buildBrief({ name: 'Cooking', folder: ROOT, description: 'Short videos about budget home cooking for TikTok, Reels and Shorts, 3 a week.', notes, pipelines, skills: [{ slug: 'daily-trend-scout', description: 'Finds trends' }], queue: { waiting: 3, approved: 1, posted: 9, failed: 0 }, stats: 'tiktok: 1200 followers', trusted: true, query: 'voice' });
  const t = M.briefTokens(b);
  console.log(`  brief: ${t} tokens (cap ${M.BRIEF_CAP}), ${b.length} characters`);
  assert.ok(t <= M.BRIEF_CAP, `${t} > ${M.BRIEF_CAP}`);
  assert.match(b, /Voice: warm/, 'the pinned note is in');
  assert.match(b, /notes_write/, 'it says how to keep learnings');
  assert.match(b, /Pipeline 0/);
  const small = M.buildBrief({ name: 'Cooking', folder: ROOT, description: 'x', notes: [], pipelines: [] });
  console.log(`  brief for an empty project: ${M.briefTokens(small)} tokens`);
  assert.ok(M.briefTokens(small) < 400);
});

test('the social media template: asks for what’s missing, writes specific skills and steps', () => {
  const q = M.socialQuestions({});
  assert.ok(q.length >= 4 && q.some((x) => /niche/i.test(x.question)) && q.some((x) => /platform/i.test(x.question)) && q.some((x) => /voice|tone/i.test(x.question)));
  const plan = M.socialPlan({ ...answers, name: 'Cooking' }, ROOT);
  assert.deepEqual(M.planProblems(plan), []);
  assert.deepEqual(plan.skills.map((s) => s.slug).sort(), ['caption-writer', 'daily-trend-scout', 'script-writer', 'weekly-stats-review']);
  for (const s of plan.skills) assert.deepEqual(M.skillProblems(s.text), [], s.slug);
  const scout = plan.skills.find((s) => s.slug === 'daily-trend-scout').text;
  assert.match(scout, /EatCheapAndHealthy/, 'named sources');
  assert.match(scout, /## Output/);
  assert.match(plan.skills.find((s) => s.slug === 'weekly-stats-review').text, /"notes"/, 'an output schema');
  const flows = plan.pipelines.map((p) => [p.name, M.buildFlow(p.name, p.changes)]);
  assert.equal(flows.length, 4);
  for (const [name, b] of flows) assert.deepEqual(b.problems, [], name);
  const types = Object.fromEntries(flows.map(([n, b]) => [n, b.flow.nodes.map((x) => x.type)]));
  const scoutFlow = flows.find(([n]) => /trend/i.test(n))[1].flow;
  assert.ok(scoutFlow.nodes.some((n) => n.type === 'ideas-reddit' && /EatCheapAndHealthy/.test(JSON.stringify(n.config))), 'a named subreddit');
  assert.ok(scoutFlow.nodes.some((n) => n.type === 'ideas-youtube' && /cheap meals|budget/i.test(JSON.stringify(n.config))), 'named search terms');
  const sched = flows.find(([n]) => /scheduler/i.test(n))[1].flow;
  const posts = sched.nodes.filter((n) => n.type === 'social-post');
  assert.deepEqual(posts.map((n) => n.config.platform).sort(), ['instagram', 'tiktok', 'youtube'], 'one Post to social media step per platform');
  assert.deepEqual(posts.map((n) => n.config.format).sort(), ['reel', 'short', 'video']);
  assert.ok(posts.every((n) => n.config.when === 'slots' && /Mon.*Wed.*Fri.*18:00/i.test(n.config.slots)), 'at the next posting time of the cadence');
  assert.ok(!Object.values(types).flat().includes('social-queue-add'), 'only the social steps post');
  assert.ok(Object.values(types).flat().includes('social-stats'));
  assert.ok(!Object.values(types).flat().some((t) => /^(ai|ai-write)$/.test(t)), 'no generic AI boxes: judgment runs a skill');
  assert.ok(Object.values(types).flat().filter((t) => t === 'skill').length >= 4);
});

test('building a project writes its description, notes, skills and pipelines, all inside the folder', async () => {
  const fs = memFs();
  const { env } = envOf(fs);
  const plan = M.socialPlan({ ...answers, name: 'Cooking' }, ROOT);
  const b = await M.buildProject(env, plan);
  assert.ok(fs.writes.length > 8);
  assert.ok(fs.writes.every((p) => M.insideFolder(ROOT, p)), fs.writes.join('\n'));
  const proj = JSON.parse(fs.files.get(`${ROOT}\\.kea-project.json`.toLowerCase()).text);
  assert.match(proj.description, /budget home cooking/i);
  assert.equal(b.pipelines.length, 4);
  assert.match(b.outline, /\[skill daily-trend-scout\]/);
  assert.ok(b.connections.length > 0);
  await assert.rejects(() => M.buildProject(env, plan), /already|exists/i, 'never overwrites');
  const bad = { ...plan, skills: [{ slug: 'x', text: 'too short' }] };
  await assert.rejects(() => M.buildProject(envOf(memFs()).env, bad));
});

test('the sidebar builds on the building AI when asked to build', () => {
  for (const t of ['set up my cleaning business: bookings from my site, confirmations, invoices', 'Build a pipeline that posts my videos', 'Set up a social media project for me in Kea.', 'make me an automation for invoices']) assert.ok(M.isBuildRequest(t), t);
  for (const t of ['what is 2+2?', 'summarise this page', 'Explain photosynthesis']) assert.ok(!M.isBuildRequest(t), t);
});

test('a session’s guessed shapes still work (seen in the real check): id/step for node, set for update, one note at the top', async () => {
  const fs = memFs();
  const { env } = envOf(fs);
  await tool(env, 'pipeline_create').run({ name: 'Echo', changes: JSON.stringify([{ op: 'add', id: 'start', type: 'manual', title: 'Start' }, { op: 'add', id: 'keep', type: 'save', title: 'Keep it', after: 'start' }]) });
  for (const [i, ch] of [{ op: 'update', id: 'keep', title: 'A' }, { op: 'set_title', step: 'keep', title: 'B' }, { op: 'set', id: 'keep', title: 'C' }].entries()) {
    await tool(env, 'pipeline_apply_changes').run({ pipeline: 'Echo', ...(i === 1 ? { edits: [ch] } : { changes: [ch] }) });
    const flow = M.parseFlow(fs.files.get(`${ROOT}\\pipelines\\Echo.keaflow`.toLowerCase()).text);
    assert.equal(flow.nodes.find((n) => n.id === 'keep').title, ch.title);
  }
  assert.match(String(await tool(env, 'notes_write').run({ category: 'facts', note: 'The Echo pipeline saves its text into Out.' })), /Noted \[Facts\]/);
  assert.match(String(await tool(env, 'notes_write').run({ category: 'facts', text: 'Hooks under 2 seconds work best.' })), /Noted/);
});

test('a link’s port under any of the names a session tried', () => {
  for (const c of [{ from: 'approve', fromPort: 'approve' }, { from: 'approve.approve' }, { from: 'approve:approve' }, { from: { node: 'approve', port: 'approve' } }, { from: 'approve', output: 'approve' }, { from: 'approve', sourceHandle: 'approve' }, { from: 'approve', from_port: 'approve' }]) {
    const [y] = M.changesOf({ changes: [{ op: 'connect', to: 'send', ...c }] });
    assert.equal(y.from, 'approve', JSON.stringify(c));
    assert.equal(y.from_port, 'approve', JSON.stringify(c));
  }
});

test('approvals in a built project also go to the phone; posting times skip the ones taken', () => {
  // (The Checkpoint's Approve mode is registered by nodes/approve.ts in the app; the same field here.)
  const cp = M.specOf('checkpoint');
  if (!cp.fields.some((f) => f.key === 'mode')) M.registerSpec({ ...cp, fields: [{ key: 'mode', type: 'select', label: 'Mode', default: 'look', options: [{ value: 'look', label: 'Look' }, { value: 'approve', label: 'Approve or reject' }] }, ...cp.fields.filter((f) => !/^(askPhone|phone)/.test(f.key))] });
  M.addPhoneFields();
  const b = M.buildFlow('Invoices', [
    { op: 'add', id: 'start', type: 'manual', title: 'Start' },
    { op: 'add', id: 'ok', type: 'checkpoint', title: 'Approve the invoice', config: { mode: 'approve' }, after: 'start' },
    { op: 'add', id: 'mail', type: 'email', title: 'Send it', after: 'ok' },
    { op: 'add', id: 'mail2', type: 'email', title: 'Send it quietly', config: { askPhone: false }, after: 'ok' }
  ]);
  const by = Object.fromEntries(b.flow.nodes.map((n) => [n.id, n.config]));
  assert.equal(by.ok.askPhone, true, 'the Approve checkpoint');
  assert.equal(by.mail.askPhone, true, 'a step that asks before it sends');
  assert.notEqual(by.mail2.askPhone, true, 'unless the plan turned it off');
  assert.equal(by.start.askPhone, undefined);
  const from = new Date(2026, 11, 14, 9, 0); // a Monday
  const [a1, a2, a3] = M.nextSlots('Mon, Wed, Fri 18:00', 3, from);
  assert.deepEqual([a1.getDay(), a1.getHours(), a2.getDay(), a3.getDay()], [1, 18, 3, 5]);
  assert.equal(M.nextFreeSlot('Mon, Wed, Fri 18:00', [a1.toISOString()], from), a2.toISOString());
  assert.deepEqual(M.queueCounts([{ status: 'waiting' }, { status: 'waiting' }, { status: 'approved' }, { status: 'posting' }, { status: 'posted' }, { status: 'failed' }, { status: 'rejected' }, { status: 'odd' }]), { waiting: 2, approved: 1, posting: 1, posted: 1, failed: 1, rejected: 1 });
  const brief = M.buildBrief({ name: 'x', folder: ROOT, notes: [], pipelines: [], queue: M.queueCounts([{ status: 'posting' }, { status: 'rejected' }]) });
  assert.match(brief, /0 waiting for approval, 0 approved .*1 posting, 0 posted, 0 failed, 1 rejected/);
});
