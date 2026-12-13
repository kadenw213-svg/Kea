// The pipeline builder (Kea 0.167, owner 2026-12-13): no templates in the app, pipelines handed on as files
// (exchange.ts: steps and research, never connections, keys or memory), the pipeline's hidden memory (memory.ts),
// research runs and reports (electron/pipelines/research.cjs, only on the person's own Claude subscription), the
// conversational planning rules, custom connections, posting without asking (a sealed, clicked permission), and usage
// labels for KeaC. No AI is called.
//   node --test test/pipelines/planner.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../..');
const read = (f) => fs.readFileSync(path.join(repo, f), 'utf8');
let P;
before(async () => {
  const entry = path.join(os.tmpdir(), `kea-planner-entry-${process.pid}.ts`);
  const out = path.join(os.tmpdir(), `kea-planner-${process.pid}.cjs`);
  const src = (f) => path.resolve(repo, 'src/lib/pipelines', f).replace(/\\/g, '/');
  fs.writeFileSync(entry, `export * from '${src('pure.ts')}';\nexport * from '${src('exchange.ts')}';\nexport * from '${src('memory.ts')}';\n`);
  await require('esbuild').build({ entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
  P = require(out);
  fs.rmSync(out, { force: true });
  fs.rmSync(entry, { force: true });
});

test('no template gallery anywhere in the app: Studio offers Start empty and Import, the empty canvas no templates', () => {
  assert.equal(fs.existsSync(path.join(repo, 'src/editors/flow/TemplateGallery.tsx')), false);
  const studio = read('src/components/studio/StudioScreen.tsx');
  assert.doesNotMatch(studio, /TemplateGallery|Start from a template/);
  assert.match(studio, /data-testid="studio-import"/);
  const editor = read('src/editors/flow/FlowEditor.tsx');
  assert.doesNotMatch(editor, /TemplateGallery|applyTemplate|TEMPLATES/);
  assert.match(editor, /data-testid="flow-export"/);
});

const flow = () => ({
  v: 1,
  name: 'TikTok products',
  nodes: [
    { id: 'start', type: 'manual', title: 'Start', x: 0, y: 0, config: {} },
    { id: 'post', type: 'social-post', title: 'Post it', x: 300, y: 0, config: { platform: 'tiktok', account: 'My TikTok', caption: '{{ $json.caption }}', aiGenerated: true } },
    { id: 'mail', type: 'email', title: 'Email me', x: 600, y: 0, config: { to: 'kaden@example.com', subject: 'Done' } },
    { id: 'mail2', type: 'email', title: 'Email the buyer', x: 600, y: 100, config: { to: '{{ $json.Email }}', subject: 'Hi' } },
    { id: 'ai', type: 'ai', title: 'Pick products', x: 900, y: 0, config: { prompt: 'Use [[research:products]] to rank them.' } }
  ],
  edges: [],
  settings: { failAlert: { email: 'me@example.com' }, triggers: [{ type: 'schedule' }] },
  pins: { ai: [{ json: { secret: 1 } }] },
  lastRun: { id: 'x' }
});

test('export: steps, instructions and research go; accounts, addresses, pins, runs and triggers stay home', () => {
  const text = P.packPipeline(flow(), [{ slug: 'products', report: '# Products\n## Top sellers\n…', digest: 'Short.' }], new Date('2026-12-13T00:00:00Z'));
  const pkg = JSON.parse(text);
  assert.equal(pkg.kea, 'pipeline');
  const byId = Object.fromEntries(pkg.flow.nodes.map((n) => [n.id, n.config]));
  assert.equal(byId.post.account, '');
  assert.equal(byId.post.caption, '{{ $json.caption }}');
  assert.equal(byId.post.aiGenerated, true);
  assert.equal(byId.mail.to, '');
  assert.equal(byId.mail2.to, '{{ $json.Email }}', 'an expression is kept');
  assert.equal(byId.ai.prompt, 'Use [[research:products]] to rank them.');
  assert.equal(pkg.flow.pins, undefined);
  assert.equal(pkg.flow.lastRun, undefined);
  assert.equal(pkg.flow.settings.triggers, undefined);
  assert.equal(pkg.flow.settings.failAlert.email, undefined);
  assert.deepEqual(pkg.research, [{ slug: 'products', report: '# Products\n## Top sellers\n…', digest: 'Short.' }]);
  assert.ok(pkg.connect.some((c) => /Post it/.test(c)) && pkg.connect.some((c) => /Email me/.test(c)));
  assert.doesNotMatch(text, /kaden@example\.com|me@example\.com|My TikTok|secret/);
});

test('import: a package or a bare .keaflow round-trips; anything else is a plain error', () => {
  const pkg = P.unpackPipeline(P.packPipeline(flow(), []));
  assert.equal(pkg.name, 'TikTok products');
  assert.equal(pkg.flow.nodes.length, 5);
  const bare = P.unpackPipeline(JSON.stringify(flow()));
  assert.equal(bare.flow.nodes.find((n) => n.id === 'post').config.account, '', 'a bare file is stripped too');
  assert.throws(() => P.unpackPipeline('not json'), /isn’t a Kea pipeline/);
  assert.throws(() => P.unpackPipeline(JSON.stringify({ kea: 'pipeline', v: 2, flow: { nodes: [] } })), /newer Kea/);
});

test('library: an imported pipeline is saved with its reports; memory and research move with a pipeline', () => {
  const L = require('../../electron/pipelines/library.cjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-lib-'));
  try {
    fs.mkdirSync(path.join(root, 'Shop'));
    const file = L.importInto(root, '', 'TikTok: products?', JSON.stringify(flow()), [{ slug: 'products', report: '# R', digest: 'D' }, { slug: '../evil', report: 'x' }]);
    assert.equal(path.basename(file), 'TikTok products.keaflow');
    assert.deepEqual(L.researchOf(file), [{ slug: 'products', report: '# R', digest: 'D' }]);
    fs.writeFileSync(file.replace(/\.keaflow$/, '.keamemory.md'), '# memory');
    const moved = L.movePipeline(root, file, 'Shop');
    assert.ok(fs.existsSync(moved.replace(/\.keaflow$/, '.keamemory.md')));
    assert.equal(L.researchOf(moved).length, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('memory: the answer’s <kea-plan> lines add, replace and remove by id; the goal is one entry; it round-trips its file', () => {
  const now = new Date('2026-12-13T12:00:00Z');
  let r = P.applyLines({ entries: [] }, '+ Goal: Find TikTok Shop products to make AI ads for\n+ Decisions: Clips on Higgsfield, because it is cheapest\n+ Open questions: Which TikTok account posts?\n+ nonsense line\n+ Bogus: x', now);
  assert.equal(r.added, 3);
  const ids = r.memory.entries.map((e) => e.id);
  assert.deepEqual(ids, ['g1', 'd1', 'q1']);
  r = P.applyLines(r.memory, '+ Goal: Find and post AI ads for TikTok Shop products\n= d1: Clips on Arcads instead\n- q1', now);
  assert.deepEqual([r.changed, r.removed], [2, 1]);
  assert.equal(r.memory.entries.filter((e) => e.section === 'Goal').length, 1);
  assert.equal(r.memory.entries.find((e) => e.id === 'd1').text, 'Clips on Arcads instead');
  const md = P.writeMemory('TikTok products', r.memory);
  assert.deepEqual(P.parseMemory(md), r.memory);
  const block = P.memoryBlock(r.memory);
  assert.match(block, /\[d1\] Clips on Arcads instead/);
  assert.match(block, /<kea-plan>/);
});

test('memory: the tail is taken out of the answer, and over the cap the settled detail goes first', () => {
  const got = P.splitPlanTail('Here is my plan.\n\n<kea-plan>\n+ Decisions: x\n</kea-plan>');
  assert.equal(got.clean, 'Here is my plan.');
  assert.equal(got.body, '+ Decisions: x');
  const big = { entries: [{ id: 'g1', section: 'Goal', text: 'goal', at: '' }, ...Array.from({ length: 40 }, (_, i) => ({ id: `r${i + 1}`, section: 'Rejected ideas', text: 'x'.repeat(200), at: '' }))] };
  const t = P.trimMemory(big, 2000);
  assert.ok(t.entries.some((e) => e.section === 'Goal'));
  assert.ok(t.entries.length < big.entries.length);
  // (Streaming: the chat never shows the block.)
  const N = read('src/lib/notesCore.ts');
  assert.match(N, /PLAN_BLOCK/);
});

test('research: only on the person’s own Claude subscription; Claude Code reads and writes only its own folder', () => {
  const R = require('../../electron/pipelines/research.cjs');
  const args = R._test.argsOf('brief', 'skill');
  const allowed = args[args.indexOf('--allowedTools') + 1];
  assert.match(allowed, /WebSearch/);
  assert.match(allowed, /Task/);
  assert.match(allowed, /Write\(\.\/\*\*\)/);
  assert.doesNotMatch(allowed, /Bash/);
  assert.equal(args[args.indexOf('--permission-mode') + 1], 'dontAsk');
  assert.match(R._test.promptOf({ topic: 'Video retention', angles: ['hooks', 'pacing'], brief: 'For TikTok ads' }), /Angles to cover[\s\S]*- hooks/);
  assert.equal(R._test.slugify('Human psychology: video retention!'), 'human-psychology-video-retention');
  const skill = read('electron/pipelines/research-skill.md');
  assert.match(skill, /Task tool/);
  assert.match(skill, /digest\.md/);
  assert.match(read('electron/pipelines/research.cjs'), /provider !== 'plan'/);
  assert.match(read('electron/pipelines/research.cjs'), /recordResult\('pipeline:research'/);
});

test('research: reports are listed with their digest, and read one section at a time', () => {
  const R = require('../../electron/pipelines/research.cjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-res-'));
  try {
    const file = path.join(root, 'Shop.keaflow');
    fs.writeFileSync(file, '{}');
    const dir = path.join(root, 'Shop.kearesearch', 'video-retention');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'report.md'), '# Video retention\n\n## Hooks\nFirst 2 seconds.\n\n## Pacing\nCut every 2 s.\n');
    fs.writeFileSync(path.join(dir, 'digest.md'), '- Hook in 2 s');
    fs.writeFileSync(path.join(dir, 'status.json'), JSON.stringify({ topic: 'Video retention', status: 'done', startedAt: '2026-12-13T01:00:00Z' }));
    const list = R.list(file);
    assert.equal(list.length, 1);
    assert.equal(list[0].status, 'done');
    assert.equal(list[0].digest, '- Hook in 2 s');
    assert.equal(R.read(file, 'video-retention'), '- Hook in 2 s');
    assert.match(R.read(file, 'video-retention', 'pacing'), /^## Pacing\nCut every 2 s\./);
    assert.doesNotMatch(R.read(file, 'video-retention', 'pacing'), /Hooks/);
    assert.match(R.read(file, 'video-retention', 'nothing'), /Sections: .*Hooks · Pacing/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the builder: plans in conversation, never builds before it is told to, suggests or pushes back every turn; its rules are in the cached system prompt', () => {
  const tools = read('src/lib/pipelines/aiTools.ts');
  assert.match(tools, /Interrogate first/);
  assert.match(tools, /Build nothing \(no pipeline_apply_changes\) until you can state the whole plan with no open questions AND the person says to build it/);
  assert.match(tools, /Every turn, after answering/);
  assert.match(tools, /plain pushback/);
  assert.doesNotMatch(tools, /at most 3 short questions \(its questions list\)/);
  const editor = read('src/editors/flow/FlowEditor.tsx');
  assert.match(editor, /guide: PIPELINE_GUIDE/);
  assert.doesNotMatch(editor, /steps\. Use the pipeline_\* tools\.\]\\n\$\{PIPELINE_GUIDE\}/);
  assert.match(read('src/lib/assistant.ts'), /hooks\?\.guide \? `\$\{SYSTEM\}\\n\\n\$\{hooks\.guide\}`/);
});

test('usage for KeaC: the builder chat and research runs have their own names and the pipeline as the conversation', () => {
  const editor = read('src/editors/flow/FlowEditor.tsx');
  assert.match(editor, /feature: 'pipeline:builder-chat'/);
  assert.match(editor, /conv: \(\) => `pipe-/);
  const a = read('src/lib/assistant.ts');
  assert.match(a, /opts\.feature \|\| hooks\?\.feature/);
  assert.match(a, /const own = editorRegistry\.get\(tabId\)\?\.ai\?\.feature;/);
});

test('posting without asking: a permission sealed by this PC’s key, only for its pipeline, platform and account, within its daily cap', () => {
  const Q = require('../../electron/social/queueCore.cjs');
  const key = Buffer.alloc(32, 7);
  let t = Date.parse('2026-12-13T10:00:00Z');
  const now = () => t;
  const g = Q.makeGrant(key, { pipeline: 'TikTok products', platform: 'tiktok', account: 'My TikTok', perDay: 2 }, { now });
  assert.ok(Q.grantHolds(key, g));
  assert.equal(Q.grantHolds(key, { ...g, perDay: 50 }), false, 'a file edit breaks the seal');
  assert.equal(Q.grantHolds(Buffer.alloc(32, 8), g), false, 'another PC’s key');
  const item = (over = {}) => ({ platform: 'tiktok', account: 'My TikTok', madeBy: { kind: 'pipeline', name: 'TikTok products' }, ...over });
  assert.ok(Q.grantFor(key, [g], item(), [], { now }));
  assert.equal(Q.grantFor(key, [g], item({ platform: 'youtube' }), [], { now }), null);
  assert.equal(Q.grantFor(key, [g], item({ madeBy: { kind: 'pipeline', name: 'Other' } }), [], { now }), null);
  assert.equal(Q.grantFor(key, [g], item({ madeBy: { kind: 'person', name: 'TikTok products' } }), [], { now }), null);
  const posted = [1, 2].map(() => ({ ...item(), approval: { by: 'auto', at: new Date(t).toISOString() } }));
  assert.equal(Q.grantFor(key, [g], item(), posted, { now }), null, 'the daily cap');
  t += 864e5;
  assert.ok(Q.grantFor(key, [g], item(), posted, { now }), 'a new day');
  const s = read('electron/social/index.cjs');
  assert.match(s, /allowAuto\(input\) \{\s*user\.require\('Post without asking'\);/);
});

test('custom connections: a key for one researched site, never in chat', () => {
  const a = read('src/lib/askPerson.ts');
  assert.match(a, /site: \{ host, keyPage: url\(site\.keyPage\), docs: url\(site\.docs\), kind/);
  assert.match(read('src/components/assistant/ConnectCard.tsx'), /credentials\.addForSite\(/);
});
