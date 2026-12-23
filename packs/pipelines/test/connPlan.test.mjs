// Connections a pipeline needs (2026-12-11): src/core/connect/connPlan.ts and connCatalog.ts, the Connections box's
// logic, the AI's pipeline_connection_plan tool, and the doctor checking one connection. No AI and no network.
//   node --test packs/pipelines/test/connPlan.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const ks = require('../../../electron/core/connect/keyServices.cjs');
const oauth = require('../../../electron/core/connect/oauth.cjs');
const { runDoctor } = require('../../../electron/core/connect/doctor.cjs');
let P;
before(async () => {
  const out = path.join(os.tmpdir(), `kea-connplan-${process.pid}.cjs`);
  const abs = (p) => JSON.stringify(path.resolve(here, '../lib', p).replace(/\\/g, '/'));
  fs.writeFileSync(out + '.entry.ts', ['aiTools.ts', '../../../src/core/connect/connPlan.ts', '../../../src/core/connect/connCatalog.ts', 'specs.ts', 'stepSkills.ts', 'skillImport.ts'].map((f) => `export * from ${abs(f)};`).join('\n') + `\nexport { PROVIDERS } from ${abs('genSpecs.ts')};\n`);
  await require('esbuild').build({ entryPoints: [out + '.entry.ts'], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent', define: { 'import.meta.env.DEV': 'false' } });
  P = require(out);
  fs.rmSync(out, { force: true });
  fs.rmSync(out + '.entry.ts', { force: true });
});

const node = (id, type, config = {}, title) => ({ id, type, title: title || id, x: 0, y: 0, config });
/** An "AI influencer" pipeline: every day, trends → pictures → clips → voice → avatar → post through Zapier. */
function influencer(extra = {}) {
  return {
    v: 1,
    name: 'AI influencer',
    nodes: [
      node('t', 'schedule', { every: 'day', at: '09:00' }, 'Every morning'),
      node('trends', 'ideas-trends', { geo: 'US' }, 'Find trends'),
      node('pics', 'gen-image', { provider: 'openai', quality: 'medium', prompt: 'x' }, 'Make pictures'),
      node('clips', 'gen-video', { provider: 'runway', model: 'gen4.5', seconds: 5, prompt: 'x' }, 'Make clips'),
      node('voice', 'gen-voice', { provider: 'elevenlabs', text: 'Hello there, this is a short script.' }, 'Voice-over'),
      node('host', 'gen-avatar', { provider: 'heygen', script: 'x' }, 'Talking host'),
      node('post', 'hookout', { connection: 'Zapier webhook' }, 'Post it')
    ],
    edges: [],
    settings: { connPlan: { goal: 'an automated AI influencer that researches trends and posts a short video every day' }, ...extra }
  };
}

// ---------- Capability detection ----------
test('a goal’s words give the capabilities it needs, in order, and nothing for an empty goal', () => {
  assert.deepEqual(P.capsFromGoal('an automated AI influencer pipeline'), ['image', 'video', 'avatar', 'voice', 'post']);
  assert.deepEqual(P.capsFromGoal('research what is trending, then email me a summary'), ['research']);
  assert.deepEqual(P.capsFromGoal('a podcast with background music'), ['voice', 'music']);
  assert.deepEqual(P.capsFromGoal(''), []);
});

test('the steps give the capabilities exactly: each with its service, steps and connection name', () => {
  const needs = P.planNeeds(influencer());
  assert.deepEqual(
    needs.map((n) => [n.cap, n.service.id, n.steps.map((s) => s.title), n.guessed, n.connName]),
    [
      ['research', 'google-trends', ['Find trends'], false, ''],
      ['image', 'openai', ['Make pictures'], false, 'OpenAI key'],
      ['video', 'runway', ['Make clips'], false, 'Runway key'],
      ['avatar', 'heygen', ['Talking host'], false, 'HeyGen key'],
      ['voice', 'elevenlabs', ['Voice-over'], false, 'ElevenLabs key'],
      ['post', 'zapier', ['Post it'], false, 'Zapier webhook']
    ]
  );
  // (Alternatives: at most two, and ones the steps can switch to come first.)
  const video = needs.find((n) => n.cap === 'video');
  assert.deepEqual(video.alternatives.map((a) => a.id), ['kling', 'higgsfield']);
});

test('a goal with no steps yet proposes the catalog’s first service, marked as a guess; dismissed and turned-off guesses go', () => {
  const f = { v: 1, name: 'x', nodes: [], edges: [], settings: { connPlan: { goal: 'an AI influencer' } } };
  const needs = P.planNeeds(f);
  assert.deepEqual(needs.map((n) => [n.cap, n.service.id, n.guessed]), [
    ['image', 'openai', true],
    ['video', 'runway', true],
    ['avatar', 'heygen', true],
    ['voice', 'elevenlabs', true],
    ['post', 'post-youtube', true]
  ]);
  f.settings.connPlan.dismissed = ['avatar'];
  f.settings.connPlan.needs = ['research'];
  f.settings.connPlan.choose = { research: 'exa' };
  const n2 = P.planNeeds(f);
  assert.ok(!n2.some((n) => n.cap === 'avatar'));
  assert.deepEqual(n2.find((n) => n.cap === 'research').service.id, 'exa');
  assert.equal(n2.find((n) => n.cap === 'research').guessed, false, 'named by the AI: not a guess');
  f.settings.connPlan.goalGuess = false;
  assert.deepEqual(P.planNeeds(f).map((n) => n.cap), ['research']);
});

test('director steps count too (pictures, clips, voice and music), and a step with two services is priced once', () => {
  const f = { v: 1, name: 'd', nodes: [node('k', 'dir-keyframes', { provider: 'gemini' }), node('s', 'dir-shots', { provider: 'kling' }), node('snd', 'dir-sound', { voiceProvider: 'gemini', musicProvider: 'elevenlabs', music: true })], edges: [] };
  const uses = P.stepUses(f);
  assert.deepEqual(uses.map((u) => [u.nodeId, u.cap, u.service, !!u.shared]), [
    ['k', 'image', 'gemini', false],
    ['s', 'video', 'kling', false],
    ['snd', 'voice', 'gemini', false],
    ['snd', 'music', 'elevenlabs', true]
  ]);
});

// ---------- The catalog ----------
test('every catalog entry has a known way to connect, its capabilities priced, and every price a source and a date (or says why not)', () => {
  const services = new Set(ks.SERVICES.map((s) => s.id));
  const providers = new Set(P.PROVIDERS.map((p) => p.id));
  const today = new Date().toISOString().slice(0, 10);
  const ids = new Set();
  for (const s of P.SERVICE_CATALOG) {
    assert.ok(!ids.has(s.id), `${s.id} twice`);
    ids.add(s.id);
    assert.ok(s.name && s.what && s.caps.length, s.id);
    for (const c of s.caps) assert.ok(P.CAPABILITIES.some((x) => x.id === c), `${s.id}: ${c}`);
    if (s.connect.kind === 'key') assert.ok(services.has(s.connect.service), `${s.id}: key service ${s.connect.service}`);
    if (s.connect.kind === 'oauth') assert.ok(oauth.PRESETS[s.connect.preset], `${s.id}: preset`);
    if (s.connect.kind === 'mcp' || s.connect.kind === 'site') assert.match(s.connect.url, /^https:\/\//);
    if (s.provider) assert.ok(providers.has(s.provider), `${s.id}: provider ${s.provider}`);
    if (s.pricing) assert.match(s.pricing, /^https:\/\//);
    if (s.keyPage) assert.match(s.keyPage, /^https:\/\//);
    for (const c of s.caps) {
      const p = s.prices[c];
      assert.ok(p, `${s.id} has no price entry for ${c}`);
      assert.ok(['unit', 'plan'].includes(p.per));
      if (p.amount === null || (p.amount === 0 && !p.source)) {
        assert.ok(p.note, `${s.id}/${c}: no price, so it must say why`);
        continue;
      }
      assert.ok((p.amount > 0 || (p.amount === 0 && p.note)) && p.unit, `${s.id}/${c}: amount and unit (free says so in its note)`);
      assert.match(p.source, /^https:\/\//, `${s.id}/${c}: source`);
      assert.match(p.checked, /^\d{4}-\d{2}-\d{2}$/, `${s.id}/${c}: checked`);
      assert.ok(p.checked <= today, `${s.id}/${c}: checked in the future`);
    }
  }
  // (Every capability has at least one service, and the Generate providers' prices are genPrices.ts's own.)
  for (const c of P.CAPABILITIES) assert.ok(P.servicesFor(c.id).length, c.id);
  assert.equal(P.catalogService('runway').prices.video.amount, 0.12);
  assert.equal(P.catalogService('runway').prices.video.checked, '2026-12-09');
});

// ---------- Status against connections ----------
const have = (over = {}) => ({
  creds: [
    { name: 'Runway key', kind: 'bearer', allowedHosts: ['api.dev.runwayml.com'] },
    { name: 'Zapier webhook', kind: 'address', allowedHosts: [] },
    { name: 'My HeyGen', kind: 'header', allowedHosts: ['api.heygen.com'] },
    { name: 'Hedra key', kind: 'bearer', allowedHosts: ['api.hedra.com'] },
    { name: 'Work Microsoft', kind: 'oauth', oauth: { preset: 'microsoft' } }
  ],
  mcp: ['https://mcp.exa.ai/mcp/'],
  keyServices: ks.publicList().map((k) => ({ id: k.id, checks: k.checks, kind: k.kind, hosts: k.hosts })),
  ...over
});
test('status: connected (by name, or by the service’s sites), not verified, missing, not working, built in', () => {
  const st = (id, name) => P.resolveStatus(P.catalogService(id), name, have());
  assert.deepEqual(st('runway', 'Runway key'), { status: 'connected', via: 'Runway key' });
  assert.deepEqual(st('heygen', 'HeyGen key'), { status: 'connected', via: 'My HeyGen' }, 'found by its site');
  assert.deepEqual(st('zapier', 'Zapier webhook'), { status: 'unverified', via: 'Zapier webhook' }, 'a webhook is never posted to as a check');
  assert.deepEqual(st('hedra', 'Hedra key'), { status: 'unverified', via: 'Hedra key' }, 'Hedra has no free check');
  assert.deepEqual(st('elevenlabs', 'ElevenLabs key'), { status: 'missing' });
  assert.deepEqual(st('exa', ''), { status: 'connected', via: 'Exa search (MCP)' });
  assert.deepEqual(st('google-trends', ''), { status: 'builtin' });
  // (What the doctor said this session wins.)
  assert.deepEqual(P.resolveStatus(P.catalogService('runway'), 'Runway key', have({ checks: { 'runway key': 'problem' } })), { status: 'problem', via: 'Runway key' });
  assert.deepEqual(P.resolveStatus(P.catalogService('hedra'), 'Hedra key', have({ checks: { 'hedra key': 'ok' } })), { status: 'connected', via: 'Hedra key' });
  // (A service Kea hasn't verified a real call with stays "not verified" even with its key saved.)
  assert.equal(P.resolveStatus(P.catalogService('luma'), 'Luma key', have({ creds: [{ name: 'Luma key', kind: 'bearer', allowedHosts: ['agents.lumalabs.ai'] }] })).status, 'unverified');
  // (A sign-in preset; one that must sign in again isn't working.)
  const ms = { id: 'ms', name: 'Microsoft', caps: ['notify'], connect: { kind: 'oauth', preset: 'microsoft' }, prices: {}, pricing: '', verified: true, what: '' };
  assert.deepEqual(P.resolveStatus(ms, '', have()), { status: 'connected', via: 'Work Microsoft' });
  assert.equal(P.resolveStatus(ms, '', have({ creds: [{ name: 'M', kind: 'oauth', oauth: { preset: 'microsoft', signInAgain: true } }] })).status, 'problem');
});

// ---------- Switching a service rewires the steps ----------
test('switching clips from Kling to Runway changes the provider, drops Kling’s own settings and the old default connection, and is remembered', () => {
  const f = { v: 1, name: 's', nodes: [node('c', 'gen-video', { provider: 'kling', klModel: 'kling-3.0', hdr: true, resolution: '1080p', connection: 'Kling key', seconds: 5 }), node('c2', 'gen-video', { provider: 'kling', connection: 'Team Kling' })], edges: [] };
  const need = P.planNeeds(f).find((n) => n.cap === 'video');
  assert.equal(need.steps.length, 2);
  const g = P.switchService(f, need, 'runway');
  const [c, c2] = g.nodes;
  assert.equal(c.config.provider, 'runway');
  assert.equal(c.config.klModel, undefined);
  assert.equal(c.config.hdr, undefined);
  assert.equal(c.config.resolution, '1080p', 'a setting Runway shares stays');
  assert.equal(c.config.connection, undefined, 'the old provider’s default name goes, so “Runway key” applies');
  assert.equal(c2.config.connection, 'Team Kling', 'a connection the person named stays');
  assert.equal(g.settings.connPlan.choose.video, 'runway');
  assert.deepEqual(P.planNeeds(g).find((n) => n.cap === 'video').service.id, 'runway');
  assert.equal(f.nodes[0].config.provider, 'kling', 'the old pipeline is untouched (one undo step)');
});

test('switching posting to Make keeps the webhook step with Make’s name; Slack to Discord changes the step; built-in research can’t switch to an MCP server', () => {
  const f = { v: 1, name: 'p', nodes: [node('h', 'hookout', { connection: 'Zapier webhook' }, 'Send to a Zapier or Make webhook'), node('s', 'slack', { connection: 'Slack channel', message: 'hi' }, 'Post to Slack'), node('r', 'search', { query: 'x' })], edges: [] };
  let need = P.planNeeds(f).find((n) => n.cap === 'post');
  let g = P.switchService(f, need, 'make');
  assert.equal(g.nodes[0].type, 'hookout');
  assert.equal(g.nodes[0].config.connection, 'Make webhook');
  assert.equal(P.planNeeds(g).find((n) => n.cap === 'post').service.id, 'make');
  need = P.planNeeds(g).find((n) => n.cap === 'notify');
  g = P.switchService(g, need, 'discord');
  assert.equal(g.nodes[1].type, 'discord');
  assert.equal(g.nodes[1].title, 'Post to Discord');
  assert.equal(g.nodes[1].config.connection, 'Discord channel');
  assert.equal(g.nodes[1].config.message, 'hi');
  need = P.planNeeds(g).find((n) => n.cap === 'research');
  assert.throws(() => P.switchService(g, need, 'exa'), /ask the AI/);
  assert.throws(() => P.switchService(g, need, 'google-trends'), /ask the AI/, 'a different kind of research step');
  assert.equal(P.planNeeds(g).find((n) => n.cap === 'research').alternatives.some((a) => P.canSwitch(need.service, a, need.steps)), false);
  assert.throws(() => P.switchService(g, need, 'runway'), /doesn’t do/);
});

// ---------- Cost ----------
test('runs a month from the schedule (or the Advanced setting)', () => {
  const f = (c, s) => ({ nodes: [node('t', 'schedule', c)], settings: s ? { connPlan: s } : undefined });
  assert.equal(P.runsPerMonth(f({ every: 'day' })), 30);
  assert.equal(P.runsPerMonth(f({ every: 'hours', hours: 6 })), 120);
  assert.equal(P.runsPerMonth(f({ every: 'minutes', n: 15 })), 2880);
  assert.equal(P.runsPerMonth(f({ every: 'week', days: 'Mon-Fri' })), 21);
  assert.equal(P.runsPerMonth(f({ every: 'week', days: 'Sat-Mon' })), 13);
  assert.equal(P.runsPerMonth(f({ every: 'week', days: 'Mon, Wed, Fri' })), 13);
  assert.equal(P.runsPerMonth(f({ every: 'cron', cron: '0 9 * * *' })), null);
  assert.equal(P.runsPerMonth({ nodes: [node('m', 'manual')] }), null);
  assert.equal(P.runsPerMonth(f({ every: 'day' }, { runsPerMonth: 8 })), 8);
});

test('cost a run comes from each step’s own estimate, a month is runs × that plus a plan’s price, and unknowns stay unknown', () => {
  const f = influencer();
  const needs = P.planNeeds(f);
  const by = (c) => needs.find((n) => n.cap === c);
  const clips = f.nodes.find((n) => n.id === 'clips');
  const want = P.specOf('gen-video').spend(clips.config, 1).dollars;
  assert.ok(want > 0);
  const video = P.needCost(f, by('video'));
  assert.equal(video.perRun, Math.round(want * 100) / 100);
  assert.equal(video.monthly, Math.round(video.perRun * 30 * 100) / 100);
  // (Zapier: a monthly plan, whatever the runs.)
  const post = P.needCost(f, by('post'));
  assert.equal(post.perRun, 0);
  assert.equal(post.monthly, 29.99);
  // (HeyGen with no price per minute set: Kea can't tell, and says so.)
  const host = P.needCost(f, by('avatar'));
  assert.equal(host.perRun, null);
  assert.equal(host.monthly, null);
  assert.match(host.perRunText, /can’t be estimated/);
  // (Free research.)
  assert.equal(P.needCost(f, by('research')).perRun, 0);
  // (No schedule: no monthly figure, except a plan.)
  const manual = { ...f, nodes: f.nodes.filter((n) => n.type !== 'schedule') };
  assert.equal(P.needCost(manual, by('video')).monthly, null);
  assert.equal(P.needCost(manual, by('post')).monthly, 29.99);
  // (The plan line says where it's used and the money.)
  assert.match(P.planLine(f, by('video')), /^Runway for video clips in “Make clips”: about \$[\d.]+ a run, about \$[\d.]+ a month \(30 runs a month\)\.$/);
});

// ---------- Prices from a pricing page ----------
test('a price the AI read keeps its page and date; it needs an https page; a catalog price over the limit is old', () => {
  const f = influencer();
  assert.throws(() => P.applyPlanInput(f, { prices: [{ service: 'heygen', capability: 'avatar', amount: 1, unit: 'minute', url: 'not a page' }] }), /https address/);
  assert.throws(() => P.applyPlanInput(f, { prices: [{ service: 'nope', amount: 1, unit: 'x', url: 'https://x.example' }] }), /No service/);
  const r = P.applyPlanInput(f, { prices: [{ service: 'heygen', capability: 'avatar', amount: 0.5, unit: 'minute of avatar video', url: 'https://www.heygen.com/api-pricing' }] }, '2026-12-11');
  const p = P.priceFor(P.catalogService('heygen'), 'avatar', P.planSettings(r.flow));
  assert.deepEqual([p.amount, p.from, p.checked, p.source], [0.5, 'web', '2026-12-11', 'https://www.heygen.com/api-pricing']);
  assert.match(P.priceSourceText(p), /^looked up on heygen\.com on 11 Dec 2026$/);
  assert.equal(P.priceStale(P.priceFor(P.catalogService('heygen'), 'avatar', {}), {}), 'missing');
  const run = P.catalogService('runway').prices.video;
  assert.equal(P.priceStale(run, {}, Date.parse('2026-12-20')), '');
  assert.equal(P.priceStale(run, {}, Date.parse('2027-02-01')), 'old');
  assert.equal(P.priceStale(run, { maxAgeDays: 90 }, Date.parse('2027-02-01')), '');
  assert.match(P.priceSourceText(run), /^docs\.dev\.runwayml\.com, checked 9 Dec 2026$/);
});

// ---------- The AI's tool ----------
test('pipeline_connection_plan saves the goal and needs in one undo step and lists each service with its status, price and source', async () => {
  const e = { flow: influencer({ connPlan: {} }), commits: [] };
  const acc = {
    get: () => e.flow,
    commit: (f, label) => (e.flow = f, e.commits.push(label)),
    connections: () => ({ connections: [{ name: 'Runway key', kind: 'bearer', hosts: ['api.dev.runwayml.com'] }], apis: [], mcp: [], services: [], keyServices: have().keyServices })
  };
  const tool = P.pipelineTools(acc).find((t) => t.name === 'pipeline_connection_plan');
  assert.ok(tool);
  const text = await tool.run({ goal: 'an AI influencer', needs: ['music'] });
  assert.deepEqual(e.commits, ['Plan the connections']);
  assert.equal(e.flow.settings.connPlan.goal, 'an AI influencer');
  assert.match(text, /- video: Runway \[runway\], Connected \(“Runway key”\)\. Price: \$0\.12 a second of video \(Gen-4\.5\) \(docs\.dev\.runwayml\.com, checked 9 Dec 2026\)/);
  assert.match(text, /- music: ElevenLabs \[elevenlabs\], Missing/);
  assert.match(text, /Prices to refresh .*heygen \(avatar, no price/);
  assert.match(text, /never ask for a key|Never ask for a key/i);
  // (Read-only without arguments.)
  await tool.run({});
  assert.equal(e.commits.length, 1);
  // (Switching through the tool rewires.)
  await tool.run({ use: { video: 'kling' } });
  assert.equal(e.flow.nodes.find((n) => n.id === 'clips').config.provider, 'kling');
  await assert.rejects(async () => tool.run({ needs: ['teleport'] }), /Not a capability/);
});

// ---------- The doctor checks one connection ----------
test('the doctor checks only the connection asked for (by name or MCP address), and nothing else', async () => {
  const saved = [
    { id: 'a', name: 'Runway key', kind: 'bearer', allowedHosts: ['api.dev.runwayml.com'] },
    { id: 'b', name: 'ElevenLabs key', kind: 'header', allowedHosts: ['api.elevenlabs.io'] }
  ];
  const checked = [];
  const deps = (only) => ({
    store: { list: () => saved, secretOf: () => 'secret', mask: (t) => t },
    keyServices: { SERVICES: ks.SERVICES, check: async (id) => (checked.push(id), { ok: true }) },
    mcpServers: [{ url: 'https://mcp.exa.ai/mcp', name: 'Exa', tools: [] }],
    listTools: async () => ({ tools: [{ name: 'web_search_exa' }] }),
    ownAi: async () => ({ connections: [{ id: 'x', name: 'Mine' }] }),
    only
  });
  const one = await runDoctor(deps({ name: 'runway KEY' }));
  assert.deepEqual(one.map((r) => [r.name, r.state]), [['Runway key', 'ok']]);
  assert.deepEqual(checked, ['runway']);
  const mcp = await runDoctor(deps({ url: 'https://mcp.exa.ai/mcp/' }));
  assert.deepEqual(mcp.map((r) => [r.group, r.state]), [['mcp', 'ok']]);
  const all = await runDoctor(deps(undefined));
  assert.equal(all.length, 4, 'without `only`, everything as before (2 keys, the MCP server, the AI connection)');
});

// ---------- A research step's instructions are a real, specific skill ----------
test('a planned "find trends" step holds named sources, criteria, an output schema and failure handling, not a one-line prompt', async () => {
  const e = { flow: { v: 1, name: 't', nodes: [node('find', 'ai', { prompt: 'Find trends' }, 'Find trends')], edges: [] }, commits: [] };
  const acc = { get: () => e.flow, commit: (f, l) => ((e.flow = f), e.commits.push(l)) };
  const tool = P.pipelineTools(acc).find((t) => t.name === 'pipeline_step_skill');
  // (No niche or platforms: nothing is written; the builder is told what to ask.)
  const ask = await tool.run({ kind: 'trends', node: 'find', goal: 'an AI influencer' });
  assert.match(ask, /^Not written: ask the person first/);
  assert.match(ask, /niche/);
  assert.match(ask, /Which platforms/);
  assert.equal(e.commits.length, 0);
  const said = await tool.run({ kind: 'trends', node: 'find', goal: 'an AI influencer about budget home cooking', niche: 'budget home cooking', platforms: ['tiktok', 'instagram'], subreddits: ['EatCheapAndHealthy', 'r/budgetfood'], competitors: ['@budgetbytes'], count: 5 });
  assert.match(said, /Written into “Find trends”/);
  const step = e.flow.nodes[0];
  assert.equal(step.title, 'Find trends', 'the title stays short');
  assert.equal(step.config.web, true);
  const text = step.config.prompt;
  assert.ok(text.length > 2500, `a full instruction set, not a line (${text.length})`);
  // (Named sources, with addresses.)
  for (const want of [/TikTok Creative Center/, /The rows from the “TikTok Creative Center” step/, /YouTube Data API/, /Google Trends/, /trends\.google\.com\/trends\/explore\?date=now%207-d&geo=US&q=budget\+home\+cooking/, /r\/EatCheapAndHealthy/, /r\/budgetfood/, /@budgetbytes/]) assert.match(text, want);
  // (Criteria: a recency window, numeric thresholds, exclusions, scoring.)
  assert.match(text, /last 7 days/);
  assert.match(text, /50,000\+ views/);
  assert.match(text, /200\+ upvotes/);
  assert.match(text, /## Leave out[\s\S]*Commercial Music Library/);
  assert.match(text, /## How to score/);
  // (Output schema the next step can use, and failures.)
  assert.match(text, /## Output[\s\S]*"trends"[\s\S]*"evidence"[\s\S]*"score"/);
  assert.match(text, /with the 5 best trends, highest score first/);
  assert.match(text, /## When a source fails[\s\S]*"gaps"[\s\S]*"too_few": true/);
  // (It's a skill: the skill reader takes its name and description.)
  const sk = P.parseSkill(text);
  assert.match(sk.name || '', /Find trends: budget home cooking/);
  // (Its sources needing a key show in the Connections box: the YouTube key is missing here.)
  const needs = P.planNeeds(e.flow).filter((n) => n.cap === 'research').map((n) => n.service.id);
  assert.deepEqual(needs.sort(), ['google-trends', 'reddit', 'tiktok-cc', 'youtube']);
  const yt = P.planNeeds(e.flow).find((n) => n.service.id === 'youtube');
  assert.equal(P.resolveStatus(yt.service, yt.connName, { creds: [], mcp: [] }).status, 'missing');
  assert.equal(yt.connName, 'YouTube API key');
  // (And it lists the source steps to link in, with their settings.)
  assert.match(said, /"type":"ideas-youtube".*"query":"budget home cooking"/);
  assert.match(said, /"type":"ideas-reddit".*EatCheapAndHealthy\\nbudgetfood/);
  await assert.rejects(async () => tool.run({ kind: 'trends', node: 'nope', niche: 'x', platforms: ['tiktok'] }));
});

test('the instructions follow the brief: platforms pick the sources, the niche and window go everywhere', () => {
  const yt = P.trendSkill({ niche: 'indie games', platforms: ['youtube'], windowDays: 3, count: 8, region: 'gb' });
  assert.doesNotMatch(yt, /TikTok Creative Center/);
  assert.match(yt, /YouTube Data API/);
  assert.match(yt, /last 3 days/);
  assert.match(yt, /the 8 best trends/);
  assert.match(yt, /geo=GB/);
  const x = P.trendSkill({ niche: 'AI tools', platforms: ['x', 'threads'], lookFor: ['new model launches'], exclude: ['crypto giveaways'] });
  // (Prompt audit 2026-12-14 M4: X and Threads need a signed-in account, so the skill says plainly that only a linked
  // step's items count, instead of telling the AI to search them.)
  assert.match(x, /X and Threads can’t be read by searching the web/);
  assert.doesNotMatch(x, /x\.com\/search/);
  assert.match(x, /Also look for: new model launches/);
  assert.match(x, /- crypto giveaways/);
  assert.deepEqual(P.missingForTrends({ niche: 'x', platforms: ['tiktok'] }), []);
});
