// Claude Code and Codex sessions: reading both tools' transcripts (fixtures in fixtures/), files changed, search, and
// the metadata store with folder linking. No Electron, no real sessions.
//   node --test test/sessions/transcripts.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const T = require('../../electron/sessions/transcripts.cjs');
const meta = require('../../electron/sessions/meta.cjs');
const FIX = path.join(here, 'fixtures');
const roots = { claude: path.join(FIX, 'claude'), codex: path.join(FIX, 'codex'), pause: async () => {} };
const CLAUDE_ID = '11111111-2222-4333-8444-555555555555';
const CODEX_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

test('Claude Code transcript: summary, tokens once per reply, no sub-agent or meta lines, files changed', async () => {
  const list = await T.refreshIndex(new Map(), roots);
  const s = list.find((x) => x.key === `claude:${CLAUDE_ID}`);
  assert.ok(s);
  assert.equal(s.folder, 'C:/Work/site');
  assert.equal(s.title, 'Checkout button fix');
  assert.equal(s.firstPrompt, 'Fix the checkout button on the landing page');
  assert.equal(s.prompts, 2, 'the prompt and the /review command; not tool results, meta lines or command output');
  assert.equal(s.messages, 4);
  assert.equal(s.model, 'claude-opus-5-5');
  assert.deepEqual(s.tokens, { input: 350, output: 150, cacheRead: 6000, cacheWrite: 50 });
  assert.deepEqual(s.files.sort(), ['C:/Work/site/src/Checkout.tsx', 'C:/Work/site/src/checkout.test.ts'].sort());
  assert.equal(s.start, Date.parse('2026-12-09T10:00:01.000Z'));
  assert.equal(s.last, Date.parse('2026-12-09T11:00:01.000Z'), 'the last line of the conversation, a command output included');
  assert.equal(s.branch, 'main');
});

test('Claude Code read view: user and assistant turns, tool calls folded with their results', () => {
  const r = T.readClaude(path.join(roots.claude, 'C--Work-site', `${CLAUDE_ID}.jsonl`));
  const roles = r.messages.map((m) => m.role);
  assert.deepEqual(roles, ['user', 'assistant', 'assistant', 'assistant', 'user']);
  assert.equal(r.messages[1].text, 'I’ll look at the checkout component first.'.replace('’', "'"));
  assert.equal(r.messages[1].tools[0].name, 'Read');
  assert.match(r.messages[1].tools[0].result, /button disabled/);
  assert.deepEqual(
    r.messages[2].tools.map((t) => t.name),
    ['Edit', 'Write']
  );
  assert.equal(r.messages[4].text, '/review the pricing table');
  assert.ok(!JSON.stringify(r).includes('sub-agent chatter'));
  assert.equal(r.files.length, 2);
});

test('Codex rollouts (new and old format): summary, context messages skipped, apply_patch files, tokens', async () => {
  const list = await T.refreshIndex(new Map(), roots);
  const s = list.find((x) => x.key === `codex:${CODEX_ID}`);
  assert.ok(s, 'found by its session_meta id');
  assert.equal(s.cli, 'codex');
  assert.equal(s.folder, 'C:\\Work\\api');
  assert.equal(s.firstPrompt, 'Add rate limiting to the login endpoint');
  assert.equal(s.messages, 2);
  assert.equal(s.model, 'gpt-5.5-codex');
  assert.deepEqual(s.tokens, { input: 1000, output: 400, cacheRead: 4000, cacheWrite: 0 });
  assert.deepEqual(s.files, ['src/routes/login.ts', 'src/limits.ts']);
  assert.equal(s.branch, 'dev');
  const old = list.find((x) => x.key === 'codex:12345678-90ab-4cde-8f01-234567890abc');
  assert.ok(old, 'an old rollout without the { type, payload } wrapper');
  assert.equal(old.firstPrompt, 'Old format question about pagination');
  assert.deepEqual(old.files, ['lib/page.py']);
  const r = T.readCodex(path.join(roots.codex, 'sessions', '2026', '12', '09', `rollout-2026-12-09T09-00-00-${CODEX_ID}.jsonl`));
  assert.deepEqual(
    r.messages.map((m) => m.role),
    ['user', 'assistant', 'assistant']
  );
  assert.equal(r.messages[1].tools[0].name, 'shell');
  assert.match(r.messages[1].tools[0].summary, /rg login src/);
  assert.match(r.messages[1].tools[0].result, /login\.ts:3/);
  assert.equal(r.messages[1].tools[1].name, 'apply_patch');
  assert.deepEqual(
    r.files.map((f) => f.path),
    ['src/routes/login.ts', 'src/limits.ts']
  );
});

test('apply_patch and file_change parsing', () => {
  assert.deepEqual(T.filesOfPatch('*** Begin Patch\n*** Update File: a.ts\n*** Move to: b.ts\n*** Delete File: c.ts\n*** End Patch'), ['a.ts', 'b.ts', 'c.ts']);
  assert.deepEqual(T.filesOfCodexItem({ type: 'file_change', changes: [{ path: 'x.md', kind: 'add' }] }), ['x.md']);
  assert.deepEqual(T.filesOfCodexItem({ type: 'patch_apply_begin', changes: { 'y.md': {} } }), ['y.md']);
});

test('a transcript that grows is read only from where the last read stopped', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-sessions-grow-'));
  const dir = path.join(tmp, 'claude', 'C--x');
  fs.mkdirSync(dir, { recursive: true });
  const id = '99999999-2222-4333-8444-555555555555';
  const f = path.join(dir, `${id}.jsonl`);
  const line = (o) => `${JSON.stringify(o)}\n`;
  fs.writeFileSync(f, line({ type: 'user', message: { role: 'user', content: 'first question' }, timestamp: '2026-12-01T00:00:00Z', cwd: 'C:\\x' }));
  const cache = new Map();
  let list = await T.refreshIndex(cache, { claude: path.join(tmp, 'claude'), codex: path.join(tmp, 'none'), pause: async () => {} });
  assert.equal(list[0].messages, 1);
  const offset = cache.get(f).offset;
  fs.appendFileSync(f, line({ type: 'assistant', message: { id: 'm1', model: 'claude-x', content: [{ type: 'text', text: 'an answer with zebra' }], usage: { input_tokens: 1, output_tokens: 2 } }, timestamp: '2026-12-01T00:01:00Z' }));
  list = await T.refreshIndex(cache, { claude: path.join(tmp, 'claude'), codex: path.join(tmp, 'none'), pause: async () => {} });
  assert.ok(cache.get(f).offset > offset);
  assert.equal(list[0].messages, 2);
  assert.equal(list[0].tokens.output, 2);
  assert.equal(T.search(list, {}, cache, 'zebra')[0].where, 'content');
  fs.rmSync(f);
  list = await T.refreshIndex(cache, { claude: path.join(tmp, 'claude'), codex: path.join(tmp, 'none'), pause: async () => {} });
  assert.equal(list.length, 0);
  assert.equal(cache.size, 0, 'a deleted transcript is forgotten');
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('search: names, descriptions, tags and content; every word must match; best first', async () => {
  const cache = new Map();
  const list = await T.refreshIndex(cache, roots);
  const m = { [`codex:${CODEX_ID}`]: { name: 'API hardening', description: 'Security work for the spring launch', tags: ['security'] } };
  assert.deepEqual(
    T.search(list, m, cache, 'hardening').map((h) => h.key),
    [`codex:${CODEX_ID}`]
  );
  assert.equal(T.search(list, m, cache, 'spring launch')[0].where, 'details');
  assert.equal(T.search(list, m, cache, 'security')[0].key, `codex:${CODEX_ID}`);
  const c = T.search(list, m, cache, 'leftover flag');
  assert.equal(c[0].key, `claude:${CLAUDE_ID}`);
  assert.equal(c[0].where, 'content');
  assert.match(c[0].snippet, /leftover flag/);
  assert.equal(T.search(list, m, cache, 'checkout zebra').length, 0);
  assert.equal(T.search(list, m, cache, 'Checkout')[0].where, 'name');
  assert.equal(T.search(list, m, cache, '').length, list.length);
});

test("Kea's own runs are recognised (hidden by default)", () => {
  assert.equal(T.isKeaRun({ folder: 'C:\\Users\\a\\AppData\\Roaming\\Kea\\claude-tab' }), true);
  assert.equal(T.isKeaRun({ folder: 'C:\\Users\\a\\AppData\\Local\\Temp\\kea-pipe-eval-1' }), true);
  assert.equal(T.isKeaRun({ folder: 'D:\\Profiles\\x', entrypoint: 'kea' }), true);
  assert.equal(T.isKeaRun({ folder: 'D:\\PROJECTS\\Site', entrypoint: 'cli' }), false);
  assert.equal(T.folderFromProject('C--Work-site'), 'C:\\Work\\site');
});

test('metadata store: name, description, tags, linked folder; kept in its own folder, cleaned, forgotten when empty', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-sessions-meta-'));
  const key = `claude:${CLAUDE_ID}`;
  const m = meta.update(dir, key, { name: '  Checkout   fix ', description: 'Landing page', tags: 'web, urgent, Web, ', folder: 'C:\\Work\\site' });
  assert.equal(m.name, 'Checkout fix');
  assert.deepEqual(m.tags, ['web', 'urgent']);
  assert.equal(m.folder, 'C:\\Work\\site');
  assert.ok(m.updated);
  meta.update(dir, `codex:${CODEX_ID}`, { tags: ['web'] });
  assert.deepEqual(meta.allTags(meta.load(dir)), ['web', 'urgent']);
  assert.throws(() => meta.update(dir, key, { folder: 'relative\\folder' }), /whole folder path/);
  assert.throws(() => meta.update(dir, '../../etc', { name: 'x' }), /isn’t a session/);
  assert.equal(meta.update(dir, key, { name: '', description: '', tags: [], folder: '' }), null);
  assert.ok(!(key in meta.load(dir)), 'nothing left: forgotten');
  assert.deepEqual(fs.readdirSync(dir), ['meta.json'], 'only Kea’s own file');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the fixtures are never written to', async () => {
  const before = fs.statSync(path.join(roots.claude, 'C--Work-site', `${CLAUDE_ID}.jsonl`)).mtimeMs;
  await T.refreshIndex(new Map(), roots);
  T.readClaude(path.join(roots.claude, 'C--Work-site', `${CLAUDE_ID}.jsonl`));
  assert.equal(fs.statSync(path.join(roots.claude, 'C--Work-site', `${CLAUDE_ID}.jsonl`)).mtimeMs, before);
});
