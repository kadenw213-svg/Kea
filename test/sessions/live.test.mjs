// Claude Code and Codex sessions: running ones, against a stand-in program that speaks Claude Code's stream-json and
// Codex's exec --json (fakeCli.cjs). Resume and chat, permission cards (allow, always, deny), stop, the background
// queue with its limit, reports and usage, the command lines. Never a real session.
//   node --test test/sessions/live.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const { Sessions } = require('../../electron/sessions/live.cjs');
const cli = require('../../electron/core/engine/cli.cjs');
const FAKE = path.join(here, 'fakeCli.cjs');
const scratch = fs.mkdtempSync(path.join(process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'KeaBuild') : os.tmpdir(), 'kea-sessions-live-'));
const folder = path.join(scratch, 'project');
fs.mkdirSync(folder, { recursive: true });
const LOG = path.join(scratch, 'args.log');
process.env.FAKE_CLI_LOG = LOG;
const RESUME = '11111111-2222-4333-8444-555555555555';

const make = (o = {}) => new Sessions({ findCli: async (c) => (c === 'codex' ? [process.execPath, FAKE, '--as-codex'] : [process.execPath, FAKE]), dir: o.dir || '', concurrency: o.concurrency || (() => 2) });
/** Resolves with the first run snapshot that passes `fn`. */
const until = (s, id, fn, ms = 10000) =>
  new Promise((resolve, reject) => {
    const cur = s.get(id);
    if (cur && fn(cur)) return resolve(cur);
    const t = setTimeout(() => (s.off('run', h), reject(new Error(`timed out; last: ${JSON.stringify(s.get(id)?.status)}`))), ms);
    const h = (r) => {
      if (r.id === id && fn(r)) {
        clearTimeout(t);
        s.off('run', h);
        resolve(r);
      }
    };
    s.on('run', h);
  });
const lastLog = () => fs.readFileSync(LOG, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).pop();

test('command lines: stream-json both ways, permission prompts to Kea, resume, limits; bad input refused', () => {
  const a = cli.claudeArgs({ resume: RESUME, model: 'sonnet', mode: 'acceptEdits', maxTurns: 30, budget: 2, allowedTools: 'Read, Edit, Bash(npm test:*)' });
  assert.deepEqual(a.slice(0, 9), ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--permission-prompt-tool', 'stdio', '--resume']);
  assert.ok(a.includes(RESUME));
  assert.deepEqual(a.slice(a.indexOf('--allowedTools') + 1), ['Read', 'Edit', 'Bash(npm test:*)']);
  assert.equal(a[a.indexOf('--max-turns') + 1], '30');
  assert.equal(a[a.indexOf('--permission-mode') + 1], 'acceptEdits');
  assert.ok(!cli.claudeArgs({}).includes('--permission-mode'), 'no mode picked: Claude Code’s own settings decide');
  assert.ok(!cli.claudeArgs({}).includes('--setting-sources'), 'the person’s own settings load as usual');
  assert.throws(() => cli.claudeArgs({ resume: 'x; rm -rf /' }), /session id/);
  assert.throws(() => cli.claudeArgs({ allowedTools: 'Bash && evil' }), /isn’t a tool name/);
  assert.throws(() => cli.claudeArgs({ mode: 'yolo' }), /Unknown permission mode/);
  assert.deepEqual(cli.codexArgs({ resume: RESUME, sandbox: 'workspace-write', model: 'gpt-5.5-codex' }), ['exec', '--json', '--skip-git-repo-check', '--model', 'gpt-5.5-codex', '--sandbox', 'workspace-write', 'resume', RESUME, '-']);
  assert.equal(cli.codexArgs({}).pop(), '-', 'the prompt goes on stdin, never on the command line');
  assert.deepEqual(cli.parseClaudeAuth('{"loggedIn":true,"email":"a@b.c","subscriptionType":"pro"}'), { loggedIn: true, account: 'a@b.c', plan: 'pro', method: '' });
  assert.deepEqual(cli.parseCodexAuth(0, 'Logged in using ChatGPT'), { loggedIn: true, method: 'ChatGPT' });
  assert.equal(cli.parseCodexAuth(1, 'Not logged in').loggedIn, false);
});

test('status from the stand-ins: installed and signed in; signed out says Kea signs it in', async () => {
  process.env.KEA_SESSIONS_CLAUDE = JSON.stringify([process.execPath, FAKE]);
  process.env.KEA_SESSIONS_CODEX = JSON.stringify([process.execPath, FAKE, '--as-codex']);
  try {
    let st = await cli.status(false);
    assert.equal(st.claude.installed, true);
    assert.equal(st.claude.loggedIn, true);
    assert.equal(st.claude.account, 'test@example.com');
    assert.equal(st.claude.version, '2.1.0');
    assert.equal(st.codex.loggedIn, true);
    assert.equal(st.codex.method, 'ChatGPT');
    process.env.FAKE_SIGNED_OUT = '1';
    st = await cli.status(false);
    assert.equal(st.claude.loggedIn, false);
    // (Kea signs a program in itself: nothing to type in a terminal.)
    assert.equal(st.claude.help, 'Claude Code isn’t signed in. Open a chat and Kea signs it in for you.');
    assert.equal(st.codex.help, 'Codex isn’t signed in. Open a chat and Kea signs it in for you.');
    // (An installed Kea never uses a stand-in.)
    assert.equal(JSON.stringify(await cli.findClaude(true)).includes('fakeCli'), false);
  } finally {
    delete process.env.FAKE_SIGNED_OUT;
    delete process.env.KEA_SESSIONS_CLAUDE;
    delete process.env.KEA_SESSIONS_CODEX;
  }
});

test('resume a Claude Code session and chat: --resume, folder, streamed replies, the session id, usage', async () => {
  const s = make();
  const r = s.start({ kind: 'chat', cli: 'claude', folder, resume: RESUME });
  assert.equal(r.status, 'idle', 'nothing starts until the first message');
  s.send(r.id, 'hello there');
  let x = await until(s, r.id, (q) => q.status === 'idle' && q.items.some((i) => i.t === 'text'));
  assert.equal(x.sessionId, RESUME);
  assert.ok(x.items.find((i) => i.t === 'text').text.includes('Echo: hello there'));
  const log = lastLog();
  assert.equal(log.cwd.toLowerCase(), folder.toLowerCase());
  assert.equal(log.args[log.args.indexOf('--resume') + 1], RESUME);
  // A second message goes to the same running program (no second start).
  const starts = fs.readFileSync(LOG, 'utf8').trim().split('\n').length;
  s.send(r.id, 'and again');
  x = await until(s, r.id, (q) => q.status === 'idle' && q.items.filter((i) => i.t === 'text').length === 2);
  assert.equal(fs.readFileSync(LOG, 'utf8').trim().split('\n').length, starts);
  assert.equal(x.usage.input, 20);
  assert.equal(x.usage.output, 10);
  assert.ok(Math.abs(x.usage.cost - 0.02) < 1e-9, 'cost counted once per reply');
  await s.close(r.id);
  assert.equal(s.get(r.id), null);
});

test('permission prompt: a card to the person; Allow runs it, Always sends Claude Code’s own rule, Deny refuses', async () => {
  const s = make();
  const prompts = [];
  s.on('prompt', (p) => prompts.push(p));
  const r = s.start({ kind: 'chat', cli: 'claude', folder, prompt: 'please ask before running tests' });
  let x = await until(s, r.id, (q) => q.status === 'asking');
  assert.equal(x.prompts.length, 1);
  assert.equal(x.prompts[0].tool, 'Bash');
  assert.equal(x.prompts[0].summary, 'npm test');
  assert.equal(prompts.length, 1, 'a notification for the window');
  await new Promise((res) => setTimeout(res, 300));
  assert.equal(s.get(r.id).status, 'asking', 'Kea never answers by itself');
  s.answer(r.id, x.prompts[0].requestId, 'allow');
  x = await until(s, r.id, (q) => q.status === 'idle');
  assert.ok(x.items.some((i) => i.t === 'text' && i.text === 'All 12 tests pass.'));
  assert.equal(x.items.find((i) => i.t === 'tool').result, '12 tests passed');
  s.send(r.id, 'ask again');
  x = await until(s, r.id, (q) => q.status === 'asking');
  s.answer(r.id, x.prompts[0].requestId, 'always');
  x = await until(s, r.id, (q) => q.status === 'idle' && q.items.some((i) => i.t === 'text' && /Saved as always allowed/.test(i.text)));
  s.send(r.id, 'ask a third time');
  x = await until(s, r.id, (q) => q.status === 'asking');
  s.answer(r.id, x.prompts[0].requestId, 'deny');
  x = await until(s, r.id, (q) => q.status === 'idle' && q.items.some((i) => i.t === 'text' && /won’t run/.test(i.text)));
  assert.throws(() => s.answer(r.id, 'nope', 'allow'), /already answered/);
  await s.close(r.id);
});

test('stop: a running turn is ended, the chat can carry on (resuming its session)', async () => {
  const s = make();
  const r = s.start({ kind: 'chat', cli: 'claude', folder, prompt: 'slow please' });
  let x = await until(s, r.id, (q) => q.currentTool.startsWith('Bash'));
  const sid = x.sessionId;
  await s.stop(r.id);
  x = await until(s, r.id, (q) => q.status === 'idle' && !q.busy);
  assert.ok(x.items.some((i) => i.t === 'note' && i.text === 'Stopped.'));
  s.send(r.id, 'are you there');
  x = await until(s, r.id, (q) => q.status === 'idle' && q.items.some((i) => i.t === 'text' && /are you there/.test(i.text)));
  const log = lastLog();
  assert.equal(log.args[log.args.indexOf('--resume') + 1], sid, 'continued in the same session');
  await s.close(r.id);
});

test('background queue: a limit on how many at once, reports with files changed and usage, remembered', async () => {
  const dir = path.join(scratch, 'bg');
  let limit = 1;
  const s = make({ dir, concurrency: () => limit });
  const a = s.start({ kind: 'background', cli: 'claude', folder, prompt: 'slow task' });
  const b = s.start({ kind: 'background', cli: 'claude', folder, prompt: 'edit the notes', name: 'Notes' });
  await until(s, a.id, (q) => q.status === 'working');
  assert.equal(s.get(b.id).status, 'queued', 'waits for a free place');
  await s.stop(a.id);
  const rep = await s.wait(b.id);
  assert.equal(rep.status, 'done');
  assert.equal(rep.text, 'I edited notes.txt.');
  assert.deepEqual(rep.files, [path.join(folder, 'notes.txt')]);
  assert.equal(rep.usage.input, 10);
  assert.equal(s.get(a.id).status, 'stopped');
  // A failure and a turn limit say so plainly.
  limit = 3;
  const f = s.start({ kind: 'background', cli: 'claude', folder, prompt: 'fail now' });
  const t = s.start({ kind: 'background', cli: 'claude', folder, prompt: 'too many turns', maxTurns: 3 });
  assert.equal((await s.wait(f.id)).status, 'failed');
  assert.match((await s.wait(t.id)).error, /turn limit \(3 turns\)/);
  // (The two start together, so either may be the last one logged.)
  const logged = fs.readFileSync(LOG, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(logged.some((l) => l.args.includes('--max-turns') && l.args[l.args.indexOf('--max-turns') + 1] === '3'));
  // Queued ones can be taken out.
  limit = 1;
  const slow = s.start({ kind: 'background', cli: 'claude', folder, prompt: 'slow again' });
  const q = s.start({ kind: 'background', cli: 'claude', folder, prompt: 'never runs' });
  await until(s, slow.id, (x) => x.status === 'working');
  await s.stop(q.id);
  assert.equal(s.get(q.id).status, 'stopped');
  await s.stop(slow.id);
  await until(s, slow.id, (x) => x.status === 'stopped');
  s.saveNow();
  // Remembered: a new start of Kea lists them; one Kea closed during says so.
  const again = make({ dir });
  const listed = again.list();
  assert.equal(listed.find((x) => x.id === b.id).text, 'I edited notes.txt.');
  assert.equal(listed.find((x) => x.id === b.id).name, 'Notes');
  assert.ok(again.remove(b.id));
  assert.equal(again.get(b.id), null);
});

test('a background run that needs permission waits for the person', async () => {
  const s = make();
  const r = s.start({ kind: 'background', cli: 'claude', folder, prompt: 'ask permission to test' });
  const x = await until(s, r.id, (q) => q.status === 'asking');
  s.answer(r.id, x.prompts[0].requestId, 'deny', 'Not now');
  const rep = await s.wait(r.id);
  assert.equal(rep.status, 'done');
  assert.equal(rep.text, 'Okay, I won’t run the tests.');
});

test('Codex: exec --json, prompt on stdin, resume for the next message, files changed and usage', async () => {
  const s = make();
  const r = s.start({ kind: 'chat', cli: 'codex', folder, prompt: 'list the files', sandbox: 'read-only' });
  let x = await until(s, r.id, (q) => q.status === 'idle' && q.items.some((i) => i.t === 'text'));
  assert.ok(x.sessionId);
  assert.equal(x.items.find((i) => i.t === 'text').text, 'Codex echo: list the files');
  assert.deepEqual(x.files, ['src/app.ts']);
  assert.deepEqual([x.usage.input, x.usage.cacheRead, x.usage.output], [200, 1000, 50]);
  let log = lastLog();
  assert.equal(log.codex, true);
  assert.ok(!log.args.join(' ').includes('list the files'), 'never on the command line');
  s.send(r.id, 'and more');
  x = await until(s, r.id, (q) => q.status === 'idle' && q.items.filter((i) => i.t === 'text').length === 2);
  log = lastLog();
  assert.equal(log.args[log.args.indexOf('resume') + 1], x.sessionId);
  const bg = s.start({ kind: 'background', cli: 'codex', folder, prompt: 'fail please' });
  assert.equal((await s.wait(bg.id)).status, 'failed');
});

test('refuses what it can’t run: a missing folder, no task, a program that isn’t there', async () => {
  const s = make();
  assert.throws(() => s.start({ kind: 'chat', cli: 'claude', folder: 'relative' }), /Choose the folder/);
  assert.throws(() => s.start({ kind: 'chat', cli: 'claude', folder: path.join(scratch, 'nope') }), /isn’t there/);
  assert.throws(() => s.start({ kind: 'background', cli: 'claude', folder }), /should do/);
  const none = new Sessions({ findCli: async () => null });
  const r = none.start({ kind: 'background', cli: 'claude', folder, prompt: 'x' });
  const rep = await none.wait(r.id);
  assert.equal(rep.status, 'failed');
  assert.match(rep.error, /isn’t installed/);
});

test.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
