// The pipeline builder (Kea 0.167, owner 2026-12-13): no templates in the app, pipelines handed on as files
// (exchange.ts: steps and research, never connections, keys or memory), the pipeline's hidden memory (memory.ts),
// research runs and reports (electron/core/tools/builtin/research.cjs, only on the person's own Claude subscription), the
// conversational planning rules, custom connections, posting without asking (a sealed, clicked permission), and usage
// labels for KeaC. No AI is called.
//   node --test packs/pipelines/test/planner.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
const read = (f) => fs.readFileSync(path.join(repo, f), 'utf8');
let P;
before(async () => {
  const entry = path.join(os.tmpdir(), `kea-planner-entry-${process.pid}.ts`);
  const out = path.join(os.tmpdir(), `kea-planner-${process.pid}.cjs`);
  const src = (f) => path.resolve(repo, 'packs/pipelines/lib', f).replace(/\\/g, '/');
  fs.writeFileSync(entry, `export * from '${src('pure.ts')}';\nexport * from '${src('exchange.ts')}';\nexport * from '${src('memory.ts')}';\n`);
  await require('esbuild').build({ entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
  P = require(out);
  fs.rmSync(out, { force: true });
  fs.rmSync(entry, { force: true });
});

test('no template gallery anywhere in the app: Studio offers Start empty and Import, the empty canvas no templates', () => {
  assert.equal(fs.existsSync(path.join(repo, 'packs/pipelines/ui/flow/TemplateGallery.tsx')), false);
  const studio = read('packs/pipelines/ui/studio/StudioScreen.tsx');
  assert.doesNotMatch(studio, /TemplateGallery|Start from a template/);
  assert.match(studio, /data-testid="studio-import"/);
  const editor = read('packs/pipelines/ui/flow/FlowEditor.tsx');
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
  const L = require('../../../electron/pipelines/library.cjs');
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
  // (Prompt audit 2026-12-14 M1: how to keep the memory is fixed text, so it is in the cached planning rules now.)
  assert.doesNotMatch(block, /<kea-plan>/);
  assert.match(P.MEMORY_HOWTO, /<kea-plan>/);
  assert.ok(read('packs/pipelines/lib/aiTools.ts').includes('- ${MEMORY_HOWTO}'));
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
  assert.match(N, /splitPlanTail\(t\.replace\(BLOCK, ''\)\)\.clean/);
});

test('research: only on the person’s own Claude subscription; Claude Code reads and writes only its own folder', () => {
  const R = require('../../../electron/core/tools/builtin/research.cjs');
  const args = R._test.argsOf('brief', 'skill');
  const allowed = args[args.indexOf('--allowedTools') + 1];
  assert.match(allowed, /WebSearch/);
  assert.match(allowed, /Task/);
  assert.match(allowed, /Edit\(\.\/\*\*\)/);
  assert.equal(args[args.indexOf('--model') + 1], 'opus', 'Opus: the owner’s choice');
  assert.doesNotMatch(allowed, /Bash/);
  assert.equal(args[args.indexOf('--permission-mode') + 1], 'dontAsk');
  assert.match(R._test.promptOf({ topic: 'Video retention', angles: ['hooks', 'pacing'], brief: 'For TikTok ads' }), /Angles to cover[\s\S]*- hooks/);
  assert.equal(R._test.slugify('Human psychology: video retention!'), 'human-psychology-video-retention');
  const skill = read('electron/core/tools/builtin/research-skill.md');
  assert.match(skill, /Task tool/);
  assert.match(skill, /digest\.md/);
  assert.match(read('electron/core/tools/builtin/research.cjs'), /engine !== 'claude-code'/);
  assert.match(read('electron/core/tools/builtin/research.cjs'), /recordResult\('pipeline:research'/);
});

test('research: reports are listed with their digest, and read one section at a time', () => {
  const R = require('../../../electron/core/tools/builtin/research.cjs');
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
  const tools = read('packs/pipelines/lib/aiTools.ts');
  assert.match(tools, /Interrogate first/);
  assert.match(tools, /Build nothing \(no pipeline_apply_changes\) until you can state the whole plan with no open questions and the person says to build it/);
  // (The owner, 2026-12-14: no forced suggestion every turn; always consider that the person might be wrong.)
  assert.doesNotMatch(tools, /Every turn, after answering/);
  assert.match(tools, /On every turn, consider whether the person might be wrong or whether something they said is ambiguous\. If so, ask about it, or suggest the better alternative and say why/);
  assert.match(tools, /If there's nothing worth raising, don't add anything\./);
  assert.doesNotMatch(tools, /at most 3 short questions \(its questions list\)/);
  const editor = read('packs/pipelines/ui/flow/FlowEditor.tsx');
  assert.match(editor, /guide: PIPELINE_GUIDE/);
  assert.doesNotMatch(editor, /steps\. Use the pipeline_\* tools\.\]\\n\$\{PIPELINE_GUIDE\}/);
  assert.match(read('src/lib/assistant.ts'), /hooks\?\.guide \? `\$\{SYSTEM\}\\n\\n\$\{hooks\.guide\}`/);
});

test('usage for KeaC: the builder chat and research runs have their own names and the pipeline as the conversation', () => {
  const editor = read('packs/pipelines/ui/flow/FlowEditor.tsx');
  assert.match(editor, /feature: 'pipeline:builder-chat'/);
  assert.match(editor, /conv: \(\) => `pipe-/);
  const a = read('src/lib/assistant.ts');
  assert.match(a, /opts\.feature \|\| hooks\?\.feature/);
  assert.match(a, /const own = editorRegistry\.get\(tabId\)\?\.ai\?\.feature;/);
});

test('posting without asking: sealed by this PC’s key, for one pipeline FILE and one account, within its daily cap', () => {
  const Q = require('../../../electron/core/tools/outbox/queueCore.cjs');
  const key = Buffer.alloc(32, 7);
  let t = Date.parse('2026-12-13T10:00:00Z');
  const now = () => t;
  const file = 'C:\\Pipelines\\TikTok products.keaflow';
  assert.throws(() => Q.makeGrant(key, { pipeline: 'TikTok products', platform: 'tiktok', account: 'My TikTok' }, { now }), /Save the pipeline first/);
  assert.throws(() => Q.makeGrant(key, { pipeline: 'TikTok products', file, platform: 'tiktok' }, { now }), /account/);
  const g = Q.makeGrant(key, { pipeline: 'TikTok products', file, platform: 'tiktok', account: 'My TikTok', perDay: 2 }, { now });
  assert.ok(Q.grantHolds(key, g));
  assert.equal(Q.grantHolds(key, { ...g, perDay: 50 }), false, 'a file edit breaks the seal');
  assert.equal(Q.grantHolds(key, { ...g, file: 'C:\\Other.keaflow' }), false, 'so does pointing it at another pipeline');
  assert.equal(Q.grantHolds(Buffer.alloc(32, 8), g), false, 'another PC’s key');
  const item = (over = {}) => ({ platform: 'tiktok', account: 'my tiktok', madeBy: { kind: 'pipeline', name: 'TikTok products', file: 'c:/pipelines/tiktok products.keaflow' }, ...over });
  const none = () => 0;
  assert.ok(Q.grantFor(key, [g], item(), none, { now }), 'same file (any case or slash), same account (any case)');
  assert.equal(Q.grantFor(key, [g], item({ madeBy: { kind: 'pipeline', name: 'TikTok products', file: 'C:\\Copy\\TikTok products.keaflow' } }), none, { now }), null, 'a copy with the same name doesn’t get it');
  assert.equal(Q.grantFor(key, [g], item({ madeBy: { kind: 'pipeline', name: 'TikTok products' } }), none, { now }), null, 'no file: no permission');
  assert.equal(Q.grantFor(key, [g], item({ platform: 'youtube' }), none, { now }), null);
  assert.equal(Q.grantFor(key, [g], item({ account: 'Other account' }), none, { now }), null);
  assert.equal(Q.grantFor(key, [g], item({ madeBy: { kind: 'person', name: 'TikTok products', file } }), none, { now }), null);
  assert.equal(Q.grantFor(key, [g], item(), () => 2, { now }), null, 'the daily cap');
  const s = read('electron/core/tools/builtin/social/index.cjs');
  assert.match(s, /allowAuto\(folder0, id, perDay\) \{\s*user\.require\('Post without asking'\);/);
  assert.match(s, /const it = read\(cleanFolder\(folder0\)\)\.find\(\(x\) => x\.id === id\);/, 'what it covers comes from the stored post');
  assert.match(read('src/components/studio/SocialQueue.tsx'), /\{ id: 'no', label: 'Cancel', primary: true \}/, 'Enter cancels');
  assert.match(read('packs/pipelines/lib/socialPure.ts'), /madeBy: \{ kind: 'pipeline', name: made\.pipeline, \.\.\.\(made\.file \? \{ file: made\.file \} : \{\}\) \}/);
});

test('custom connections: a key for one researched site, never in chat', () => {
  const a = read('src/lib/askPerson.ts');
  assert.match(a, /site: \{ host, keyPage: url\(site\.keyPage\), docs: url\(site\.docs\), kind/);
  // (Kea gets the key itself; typing one in is the fallback, saved for that one site.)
  assert.match(read('src/components/assistant/ConnectCard.tsx'), /<ConnectRun input=\{input\}/);
  assert.match(read('src/components/connections/ConnectInPlace.tsx'), /credentials\.addForSite\(/);
});

// ---------- Kea 0.167.1: the audit's fixes ----------
test('the builder’s guide, memory tail, memory and usage names get through the editor registry (proxyAi)', async () => {
  const out = path.join(os.tmpdir(), `kea-proxy-${process.pid}.cjs`);
  const entry = path.join(os.tmpdir(), `kea-proxy-entry-${process.pid}.ts`);
  fs.writeFileSync(entry, `export { proxyAi } from '${path.resolve(repo, 'src/store.ts').replace(/\\/g, '/')}';`);
  await require('esbuild').build({ entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'empty', '.png': 'empty' }, define: { 'import.meta.env': '{}' } }).catch(() => null);
  let mod = null;
  try {
    mod = fs.existsSync(out) ? require(out) : null;
  } catch {}
  if (!mod) {
    // (store.ts pulls in the app; the source is checked instead.)
    const st = read('src/store.ts');
    for (const k of ['get guide()', 'memoryTail: { tag: c.memoryTail.tag', 'get feature()', 'conv: () => ref.current.conv', 'memory: () => ref.current.memory']) assert.ok(st.includes(k), k);
    fs.rmSync(entry, { force: true });
    fs.rmSync(out, { force: true });
    return;
  }
  let took = '';
  const ref = { current: { noun: 'pipeline', getDocument: async () => ({}), tools: [], guide: 'G1', feature: 'pipeline:builder-chat', conv: () => 'pipe-1', memory: () => 'M1', memoryTail: { tag: 'kea-plan', take: async (b) => void (took = b) } } };
  const h = mod.proxyAi(ref);
  ref.current = { ...ref.current, guide: 'G2', memory: () => 'M2' };
  assert.equal(h.guide, 'G2');
  assert.equal(h.feature, 'pipeline:builder-chat');
  assert.equal(h.conv(), 'pipe-1');
  assert.equal(h.memory(), 'M2');
  await h.memoryTail.take('+ Goal: x');
  assert.equal(took, '+ Goal: x');
  fs.rmSync(out, { force: true });
  fs.rmSync(entry, { force: true });
});

test('plan route: a long system prompt goes in a file (Windows caps a command line at 32,767 characters)', () => {
  const src = read('electron/core/engine/claudeCodeEngine.cjs');
  assert.match(src, /if \(text\.length < 8000\) return \['--system-prompt', text\];/);
  assert.match(src, /return \['--system-prompt-file', file\];/);
  assert.match(src, /\.\.\.systemArgs\(spec\.system\)/);
});

test('memory block: only at the start of a line; one left open takes only memory lines, never the answer or the notes', () => {
  const prose = 'I keep notes in a <kea-plan> block at the end. Anything else?';
  assert.equal(P.splitPlanTail(prose).clean, prose);
  const open = 'Part one.\n<kea-plan>\n+ Decisions: use Arcads\n\nPart two the person must see.';
  const o = P.splitPlanTail(open);
  assert.match(o.clean, /Part two the person must see\./);
  assert.equal(o.body, '+ Decisions: use Arcads');
  const both = 'Answer.\n<kea-plan>\n+ Goal: g\n<kea-notes>\n+ doc: n\n</kea-notes>';
  assert.match(P.splitPlanTail(both).clean, /<kea-notes>/, 'the notes block is left for the notes');
  const closed = 'Answer.\n\n```\n<kea-plan>\n+ Goal: g\n</kea-plan>\n```';
  assert.deepEqual(P.splitPlanTail(closed), { clean: 'Answer.', body: '+ Goal: g' });
});

test('memory never keeps a key, token or card number', () => {
  const r = P.applyLines({ entries: [] }, '+ Services: ElevenLabs, key sk_live_abcdefghijklmnop1234\n+ Services: ElevenLabs for the voice-over\n+ Research: [research:human-psychology-video-retention-2] hooks in 2 s');
  assert.deepEqual(r.memory.entries.map((e) => e.text), ['ElevenLabs for the voice-over', '[research:human-psychology-video-retention-2] hooks in 2 s']);
});

test('export: header and query secrets, keys in addresses, MCP addresses, any *Connection, from-addresses and the files folder stay home', () => {
  const flow = {
    v: 1,
    name: 'P',
    nodes: [
      { id: 'h', type: 'http', title: 'Call API', x: 0, y: 0, config: { url: 'https://api.x.com/v1?api_key=sk-live-123&q=cats', headers: [{ name: 'Authorization', value: 'Bearer sk-ant-xyz' }, { name: 'Accept', value: 'json' }] } },
      { id: 'm', type: 'mcp', title: 'Zapier', x: 0, y: 0, config: { url: 'https://mcp.zapier.com/api/mcp/s/SECRETKEY/sse', tool: 'send' } },
      { id: 'd', type: 'dir-polish', title: 'Polish', x: 0, y: 0, config: { falConnection: 'My fal key' } },
      { id: 'e', type: 'email-new', title: 'Mail', x: 0, y: 0, config: { from: 'boss@acme.com', subject: 'Hi' } },
      { id: 'c', type: 'code', title: 'Code', x: 0, y: 0, config: { code: 'const k = "sk-proj-abcdefghijklmnopqrst";' } }
    ],
    edges: [],
    settings: { folder: 'C:\\Users\\swals\\Private' }
  };
  const { flow: f, connect } = P.stripPersonal(flow);
  const by = Object.fromEntries(f.nodes.map((n) => [n.id, n.config]));
  assert.equal(by.h.url, 'https://api.x.com/v1?api_key=&q=cats');
  assert.deepEqual(by.h.headers, [{ name: 'Authorization', value: '' }, { name: 'Accept', value: 'json' }]);
  assert.equal(by.m.url, '');
  assert.equal(by.d.falConnection, '');
  assert.equal(by.e.from, '');
  assert.equal(f.settings.folder, undefined);
  assert.ok(connect.some((c) => /Check Code/.test(c)), 'a key in code is pointed out');
  const pkg = P.unpackPipeline(JSON.stringify({ ...flow, nodes: [{ id: 'w', type: 'webagent', title: 'W', x: 0, y: 0, config: { allowLocal: true } }] }));
  assert.equal(pkg.flow.nodes[0].config.allowLocal, false, 'someone else’s file: safety switches back on');
  assert.throws(() => P.unpackPipeline('x'.repeat(20e6 + 1)), /too big/);
});

test('library: report folders are never library folders; deleting a folder moves its pipelines with their reports', () => {
  const L = require('../../../electron/pipelines/library.cjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-lib2-'));
  try {
    fs.mkdirSync(path.join(root, 'Shop'));
    const file = L.importInto(root, 'Shop', 'Ads', JSON.stringify({ v: 1, name: 'Ads', nodes: [], edges: [] }), [{ slug: 'hooks', report: '# R', digest: '- d' }]);
    const t = L.tree(root);
    assert.ok(!JSON.stringify(t).includes('kearesearch'), 'no report folder in the library tree');
    assert.throws(() => L.importInto(root, '', 'Bad', 'not json', []), /isn’t a Kea pipeline/);
    L.removeFolder(root, 'Shop');
    const moved = path.join(root, 'Ads.keaflow');
    assert.ok(fs.existsSync(moved));
    assert.equal(L.researchOf(moved).length, 1);
    assert.match(fs.readFileSync(path.join(root, 'Ads.kearesearch', 'hooks', 'status.json'), 'utf8'), /"imported":true/);
    void file;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('research runs against a stand-in Claude Code: done, failed with the real reason, didn’t start, usage counted', async () => {
  const R = require('../../../electron/core/tools/builtin/research.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-res2-'));
  const resolve = (rel) => require.resolve(path.join(repo, 'electron', rel));
  const recorded = [];
  let claude = null;
  const stub = (rel, exports) => (require.cache[resolve(rel)] = { id: resolve(rel), filename: resolve(rel), loaded: true, exports });
  stub('core/settings.cjs', { get: (k) => (k === 'ai.engine' ? 'claude-code' : 'plan') });
  stub('core/engine/claudeCodeEngine.cjs', { findClaude: async () => claude, planEnv: () => ({ ...process.env }), explain: (t) => String(t).trim().slice(0, 400) });
  stub('core/governor/usageTally.cjs', { recordResult: (...a) => recorded.push(a) });
  const fake = path.join(dir, 'fake.cjs');
  fs.writeFileSync(
    fake,
    `const fs=require('fs');const mode=process.env.FAKE_MODE||'ok';const out=(o)=>process.stdout.write(JSON.stringify(o)+'\\n');
out({type:'system',subtype:'init',model:'claude-opus-5-5'});
out({type:'assistant',message:{content:[{type:'tool_use',name:'WebSearch'}],usage:{input_tokens:100,output_tokens:50}}});
if(mode==='ok'){fs.writeFileSync('report.md','# R\\n## Hooks\\nx');fs.writeFileSync('digest.md','- Hook in 2 s\\n- Cut every 2 s\\nSections: Hooks');out({type:'result',usage:{input_tokens:100,output_tokens:50},modelUsage:{}});process.exit(0)}
process.stderr.write('Warning: no stdin data received in 3s, proceeding without it\\n');out({type:'result',is_error:true,result:'API Error: usage limit reached'});process.exit(1);`
  );
  const pipe = path.join(dir, 'Ads.keaflow');
  fs.writeFileSync(pipe, '{}');
  const until = async (fn) => {
    for (let i = 0; i < 200 && !fn(); i++) await new Promise((r) => setTimeout(r, 50));
  };
  try {
    claude = null;
    await assert.rejects(R.start(pipe, { topic: 'Hooks' }), /isn’t installed/);
    assert.equal(fs.existsSync(path.join(dir, 'Ads.kearesearch', 'hooks')), false, 'no empty folder left');
    claude = [process.execPath, fake];
    process.env.FAKE_MODE = 'ok';
    const a = await R.start(pipe, { topic: 'Hooks' });
    await until(() => R.list(pipe).find((r) => r.slug === a.slug)?.status === 'done');
    assert.equal(R.list(pipe).find((r) => r.slug === a.slug).status, 'done');
    process.env.FAKE_MODE = 'fail';
    const b = await R.start(pipe, { topic: 'Pacing' });
    await until(() => R.list(pipe).find((r) => r.slug === b.slug)?.status === 'failed');
    const failed = R.list(pipe).find((r) => r.slug === b.slug);
    assert.equal(failed.status, 'failed');
    assert.match(failed.error, /usage limit/, 'the real reason, not the stdin warning');
    claude = [path.join(dir, 'nope', 'claude.exe')];
    const c = await R.start(pipe, { topic: 'Missing' }).catch((e) => e);
    await until(() => R.list(pipe).find((r) => r.slug === 'missing')?.status !== 'running');
    assert.equal(R.list(pipe).find((r) => r.slug === 'missing')?.status, 'failed', 'a program that can’t start is a failed run, not one running forever');
    void c;
    assert.ok(recorded.length >= 2 && recorded.every((r) => r[0] === 'pipeline:research'));
  } finally {
    for (const rel of ['core/settings.cjs', 'core/engine/claudeCodeEngine.cjs', 'core/governor/usageTally.cjs']) delete require.cache[resolve(rel)];
    delete process.env.FAKE_MODE;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('research findings go into the pipeline’s memory, marked so later work can go back to the report', async () => {
  const out = path.join(os.tmpdir(), `kea-pt-${process.pid}.cjs`);
  const entry = path.join(os.tmpdir(), `kea-pt-entry-${process.pid}.ts`);
  fs.writeFileSync(entry, `export { researchLines } from '${path.resolve(repo, 'packs/pipelines/lib/plannerTools.ts').replace(/\\/g, '/')}';`);
  await require('esbuild').build({ entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent', plugins: [{ name: 'stub', setup(b) { b.onResolve({ filter: /\/places$/ }, () => ({ path: 'places', namespace: 'stub' })); b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const biz = async () => null;', loader: 'js' })); } }] });
  const { researchLines } = require(out);
  const lines = researchLines({ slug: 'hooks', topic: 'Video hooks', endedAt: '2026-12-13T12:00:00Z', digest: '- **Hook in 2 s**: 63% of viewers leave by then\n- Cut every 2-3 s\n\nSections: Hooks · Pacing' });
  assert.deepEqual(lines, ['+ Research: [research:hooks] “Video hooks”, finished 2026-12-13', '+ Research: [research:hooks] Hook in 2 s: 63% of viewers leave by then', '+ Research: [research:hooks] Cut every 2-3 s']);
  const mem = P.applyLines({ entries: [] }, lines.join('\n')).memory;
  assert.equal(mem.entries.filter((e) => e.section === 'Research').length, 3);
  assert.match(read('packs/pipelines/ui/flow/FlowEditor.tsx'), /!r\.imported && !memRef\.current\.entries\.some\(\(e\) => e\.text\.includes\(mark\)\)/, 'also when it finished while the pipeline was closed; never someone else’s report');
  fs.rmSync(out, { force: true });
  fs.rmSync(entry, { force: true });
});

test('AI in pipelines needs the person’s own Claude plan; paid steps need a daily limit they typed', async () => {
  const out = path.join(os.tmpdir(), `kea-gate-${process.pid}.cjs`);
  const entry = path.join(os.tmpdir(), `kea-gate-entry-${process.pid}.ts`);
  const src = (f) => path.resolve(repo, 'packs/pipelines/lib', f).replace(/\\/g, '/');
  fs.writeFileSync(entry, `export * from '${src('pure.ts')}';\nexport * from '${src('planGate.ts')}';\n`);
  await require('esbuild').build({ entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
  const G = require(out);
  const flow = { v: 1, name: 'T', nodes: [{ id: 'a', type: 'manual', title: 'Start', x: 0, y: 0, config: {} }, { id: 'b', type: 'ai', title: 'Write the script', x: 0, y: 0, config: {} }, { id: 'c', type: 'gen-video', title: 'Make the clip', x: 0, y: 0, config: {} }], edges: [], settings: {} };
  assert.match(G.planProblem(flow, false), /needs your own AI: your Claude plan, your own AI key, or any other AI you’ve connected[\s\S]*cost me far more[\s\S]*worse[\s\S]*“Write the script”/);
  assert.equal(G.planProblem(flow, true), '');
  assert.equal(G.planProblem(flow, false, { dry: true }), '', 'a test run with the AI stubbed');
  assert.notEqual(G.planProblem(flow, false, { dry: true, dryAi: 'real' }), '');
  assert.equal(G.planProblem({ nodes: [flow.nodes[0]] }, false), '', 'no AI steps: runs as always');
  assert.match(G.spendProblem(flow), /daily spending limit/);
  assert.equal(G.spendProblem({ ...flow, settings: { dailySpend: 0 } }), '', '0 is a choice: no limit');
  assert.equal(G.spendProblem({ ...flow, settings: { dailySpend: 25 } }), '');
  assert.ok(G.validate(flow).some((p) => p.level === 'warning' && /daily spending limit/.test(p.text)));
  assert.match(read('packs/pipelines/lib/runner.ts'), /onPlan: \(\) => aiProvider\(\) !== 'kea'/, 'their own key counts too');
  assert.match(read('packs/pipelines/lib/runner.ts'), /planProblem\(flow, gates\.onPlan\(\)/);
  assert.match(read('src/lib/assistant.ts'), /hooks\?\.feature === 'pipeline:builder-chat' && !opts\.system && aiProvider\(\) === 'kea'/);
  fs.rmSync(out, { force: true });
  fs.rmSync(entry, { force: true });
});

test('export bundles the pipelines it runs and their skill files; import puts them back and every step points at its copy', () => {
  const L = require('../../../electron/pipelines/library.cjs');
  const main = { v: 1, name: 'Ads', nodes: [{ id: 'run', type: 'subflow', title: 'Write the hook', x: 0, y: 0, config: { file: 'Hook.keaflow' } }, { id: 'lost', type: 'skill', title: 'Missing skill', x: 0, y: 0, config: { file: 'skills/gone/SKILL.md' } }], edges: [] };
  const hook = { v: 1, name: 'Hook', nodes: [{ id: 'sk', type: 'skill', title: 'Follow the hook skill', x: 0, y: 0, config: { file: 'skills/hooks/SKILL.md', apiConnection: 'mine' } }], edges: [] };
  assert.deepEqual(P.refsOf(main).map((r) => r.kind), ['pipeline', 'skill']);
  const text = P.packPipeline(main, [], new Date('2026-12-13'), { links: { run: 'p1' }, parts: [{ key: 'p1', kind: 'pipeline', name: 'Hook.keaflow', flow: hook, links: { sk: 's2' } }, { key: 's2', kind: 'skill', name: 'hooks/SKILL.md', text: '# Hooks\nOpen in 2 s.' }] });
  const pkg = P.unpackPipeline(text);
  assert.equal(pkg.flow.nodes[0].config.file, 'kea-part:p1');
  assert.ok(pkg.connect.some((c) => /Missing skill/.test(c) && /wasn’t found/.test(c)), 'a file it couldn’t read is still pointed out');
  assert.ok(pkg.connect.some((c) => /^Hook: /.test(c)), 'what a bundled pipeline needs set up is listed too');
  assert.ok(!text.includes('"mine"'), 'bundled pipelines are stripped like the main one');
  assert.equal(P.unpackPipeline(JSON.stringify({ ...JSON.parse(text), parts: [{ key: 'x9', kind: 'pipeline', name: '../../evil', text: '{}' }, { key: 's1', kind: 'skill', name: '..\\..\\Windows\\SKILL.md', text: 'x' }] })).parts.map((p) => p.name).join(), 'Windows/SKILL.md', 'unknown keys dropped, no way out of the folder');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-bundle-'));
  try {
    const file = L.importInto(root, '', pkg.name, JSON.stringify(pkg.flow), [], pkg.parts);
    const back = JSON.parse(fs.readFileSync(file, 'utf8'));
    const hookFile = back.nodes[0].config.file;
    assert.ok(path.isAbsolute(hookFile) && fs.existsSync(hookFile), hookFile);
    assert.match(hookFile, /Ads parts[\\/]Hook\.keaflow$/);
    const skillFile = JSON.parse(fs.readFileSync(hookFile, 'utf8')).nodes[0].config.file;
    assert.equal(fs.readFileSync(skillFile, 'utf8'), '# Hooks\nOpen in 2 s.');
    assert.match(skillFile, /Ads parts[\\/]skills[\\/]hooks[\\/]SKILL\.md$/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
