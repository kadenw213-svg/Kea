// Kea 0.188: the sidebar works like a coding session (owner 2026-12-20).
//   node --test test/ownai/codingSession.test.mjs
// - The pipeline builder: a short core (plan first, quiz on niche choices, no cheap pipelines, build only when the
//   person is ready) plus Kea's know-how by topic (pipeline_howto); nothing of the old guide is lost.
// - Planning chats think at Extra high and go on with the whole conversation; on routes other than the plan a long
//   conversation is summarised (compactSummary.ts) and kept across restarts (docChats).
// - On the plan, the chat works in its folder with Claude Code's file tools and shell; commands ask in the chat
//   (shellPermission.ts). (Claude Code's own side was checked with a stand-in AI: see context/status.md.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { bundleWith, src } from '../pipelines/stubBundle.mjs';

const require = createRequire(import.meta.url);
const read = (p) => fs.readFileSync(src(p), 'utf8');

test('builder core: short, plan first, quiz, no cheap pipelines, build only when ready; know-how by topic, none lost', async () => {
  const A = await bundleWith(`export * from '${src('src/lib/pipelines/aiTools.ts')}';`);
  const g = A.PIPELINE_GUIDE;
  assert.ok(g.length < 6000, `core is ${g.length} characters`);
  assert.match(g, /until the idea is fleshed out and the person has said they're ready to build/);
  assert.match(g, /niche choices and the design philosophy/);
  assert.match(g, /No cheap pipelines/);
  assert.match(g, /pipeline_howto/);
  assert.match(g, /no new steps or decisions slipped into the build/);
  assert.match(g, /<kea-plan>/);
  assert.doesNotMatch(g, /Claude|KeaC/);
  // Every part of the old guide is either in the core's subject (planning, untrusted data, memory) or served by topic.
  const unserved = A.unservedParts().map((p) => p.slice(0, 40));
  assert.equal(unserved.length, 6, unserved.join(' | '));
  for (const t of Object.keys(A.HOWTO_TOPICS)) assert.ok(A.howto(t).length > 300, t);
  assert.match(A.howto('directing-video'), /dir-storyboard/);
  assert.match(A.howto('email-and-office'), /email-new/);
  assert.equal(A.howto('nope'), '');
  // The tool serves it.
  const tools = A.pipelineTools({ getFlow: () => ({ v: 1, name: 'x', nodes: [], edges: [] }) });
  const h = tools.find((t) => t.name === 'pipeline_howto');
  assert.ok(h, 'pipeline_howto is offered');
  assert.match(await h.run({ topic: 'web-pages' }), /fetch/);
});

test('shell permission: rules per folder, compound commands always ask, keys are the program (and subcommand)', async () => {
  const S = await bundleWith(`export * from '${src('src/lib/shellPermission.ts')}';`, {
    'src/lib/askPerson': 'export const askChoice = async () => globalThis.__choice || "";',
    'src/core/settings': 'const v = (globalThis.__vals ||= {}); export const setting = (k) => v[k]; export const useSettings = { getState: () => ({ values: v, set: (p) => Object.assign(v, p) }) };'
  });
  assert.equal(S.commandKey('git status --short'), 'git status');
  assert.equal(S.commandKey('ffmpeg -i a.mp4 b.mp4'), 'ffmpeg');
  assert.equal(S.commandKey('"node.exe" x.js'), 'node');
  assert.ok(S.isCompound('npm test && rm -rf x'));
  assert.ok(S.isCompound('echo $(whoami)'));
  assert.ok(!S.isCompound('npm test'));
  const rules = { 'C:\\Space\\Media': ['ffmpeg'] };
  assert.ok(S.preAllowed(rules, 'c:\\space\\media\\', 'Bash', { command: 'ffmpeg -i a b' }));
  assert.ok(!S.preAllowed(rules, 'C:\\Space\\Media', 'Bash', { command: 'ffmpeg -i a b; del x' }), 'chained: asks');
  assert.ok(!S.preAllowed(rules, 'C:\\Other', 'Bash', { command: 'ffmpeg -i a b' }), 'another folder: asks');
  // Not in a folder: refused. "Always allow" remembers it; "Don't" refuses.
  assert.equal(JSON.parse(await S.answerPermission('t1', { tool_name: 'Bash', input: { command: 'ls' } })).behavior, 'deny');
  S.setShellFolder('t1', 'C:\\Space\\Media');
  // Default (0.190): commands run without asking; other requests still ask.
  globalThis.__choice = 'Don’t';
  assert.equal(JSON.parse(await S.answerPermission('t1', { tool_name: 'Bash', input: { command: 'npm install && git push' } })).behavior, 'allow', 'no asking by default');
  assert.equal(JSON.parse(await S.answerPermission('t1', { tool_name: 'WebFetch', input: { url: 'https://x' } })).behavior, 'deny', 'not a command: still asks');
  globalThis.__vals['assistant.askBeforeCommands'] = true;
  globalThis.__choice = 'Always allow “git status” here';
  assert.equal(JSON.parse(await S.answerPermission('t1', { tool_name: 'Bash', input: { command: 'git status' } })).behavior, 'allow');
  assert.deepEqual(globalThis.__vals['assistant.shellAllow']['C:\\Space\\Media'], ['git status']);
  globalThis.__choice = '';
  assert.equal(JSON.parse(await S.answerPermission('t1', { tool_name: 'Bash', input: { command: 'git status' } })).behavior, 'allow', 'remembered: no asking');
  globalThis.__choice = 'Don’t';
  const no = JSON.parse(await S.answerPermission('t1', { tool_name: 'Bash', input: { command: 'npm install' } }));
  assert.equal(no.behavior, 'deny');
  globalThis.__choice = 'Allow once';
  const once = JSON.parse(await S.answerPermission('t1', { tool_name: 'Bash', input: { command: 'npm install' } }));
  assert.deepEqual(once, { behavior: 'allow', updatedInput: { command: 'npm install' } });
});

test('the plan run in a folder: file tools and shell, --restricted, acceptEdits, Kea’s permission tool; none without one', () => {
  const p = read('electron/core/engine/assistantPlan.cjs');
  assert.match(p, /'--restricted', '--permission-mode', 'acceptEdits', '--permission-prompt-tool', 'mcp__kea__kea_permission'/);
  assert.match(p, /\['Read', 'Glob', 'Grep', 'Edit', 'Write', 'Bash'/);
  assert.match(p, /cwd: workspaceOf\(req\) \|\| workDir\(\)/);
  assert.match(p, /: \['--permission-mode', 'dontAsk'\]/, 'without a folder or connectors: as before');
  const b = read('src/lib/controlBridge.ts');
  assert.match(b, /permissionToolDef\]/);
});

test('planning chats: Extra high thinking, the whole conversation always continued', () => {
  const a = read('src/lib/assistant.ts');
  assert.match(a, /setting\('assistant\.buildEffort'\) \|\| 'xhigh'/);
  assert.match(a, /const keepWhole = hooks\?\.noun === 'pipeline' \|\| buildingChats\.has\(tabId\) \|\| !!projectOfTab\(tabId\)/);
  assert.match(a, /PLAN_FIRST/);
  const s = read('src/core/settings/sections/assistant.ts');
  assert.match(s, /key: 'assistant\.planChatStart',[\s\S]{0,300}default: 'resume'/);
});

test('compaction: the older part becomes a summary, the newest two turns stay, turns still alternate', async () => {
  const C = await bundleWith(`export * from '${src('src/lib/compactSummary.ts')}';`);
  const turn = (i) => [
    { role: 'user', content: [{ type: 'text', text: `question ${i} ${'x'.repeat(2000)}` }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: `t${i}`, name: 'pipeline_read', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: `t${i}`, content: 'y'.repeat(5000) }] },
    { role: 'assistant', content: [{ type: 'text', text: `answer ${i}` }] }
  ];
  const msgs = [1, 2, 3, 4, 5].flatMap(turn);
  assert.ok(C.tokensOfMessages(msgs) > 5000);
  const cut = C.splitForCompact(msgs);
  assert.equal(cut.old.length, 12);
  assert.match(JSON.stringify(cut.recent[0]), /question 4/);
  const t = C.transcriptOf(cut.old);
  assert.match(t, /PERSON: question 1/);
  assert.match(t, /AI used pipeline_read/);
  assert.match(t, /Result: y+… \(\d+ more characters\)/);
  const next = C.withSummary('Goal: ads.', cut.recent);
  assert.equal(next[0].role, 'user');
  assert.match(next[0].content[0].text, /Summary of our earlier conversation[\s\S]*Goal: ads\./);
  assert.match(next[0].content[1].text, /question 4/);
  assert.equal(next.length, cut.recent.length);
  assert.equal(C.splitForCompact(turn(1)), null, 'too short: nothing to summarise');
  assert.match(C.COMPACT_SYSTEM, /decision/);
});

test('saved conversations keep the whole conversation on routes other than the plan (no pictures, cut to fit)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-dc-'));
  const D = require(src('electron/core/chat/docChats.cjs'));
  const dc = D.makeDocChats({ dir: () => dir });
  const messages = [
    { role: 'user', content: [{ type: 'text', text: 'hi' }, { type: 'image', source: { type: 'base64', data: 'AAAA' } }] },
    { role: 'assistant', content: [{ type: 'text', text: 'hello' }] }
  ];
  dc.put('C:\\x\\a.keaflow', { items: [{ kind: 'user', text: 'hi' }], via: 'api', messages });
  const back = dc.get('C:\\x\\a.keaflow');
  assert.equal(back.messages.length, 2);
  assert.doesNotMatch(JSON.stringify(back.messages), /AAAA/);
  assert.match(JSON.stringify(back.messages), /A picture was here/);
  dc.put('C:\\x\\b.keaflow', { items: [{ kind: 'user', text: 'hi' }], via: 'plan', messages });
  assert.equal(dc.get('C:\\x\\b.keaflow').messages, undefined, 'the plan keeps its own (Claude Code)');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('connections (0.191): act without asking when the person’s own message asked for it; otherwise ask', async () => {
  const S = await bundleWith(`export * from '${src('src/lib/shellPermission.ts')}';`, {
    'src/lib/askPerson': 'export const askChoice = async (t, q) => { globalThis.__asked = q; return globalThis.__choice2 || "Don’t"; };',
    'src/core/settings': 'const v = (globalThis.__vals2 ||= {}); export const setting = (k) => v[k]; export const useSettings = { getState: () => ({ values: v, set: (p) => Object.assign(v, p) }) };'
  });
  const send = 'mcp__claude_ai_Gmail__send_message';
  assert.ok(S.isConnector(send) && !S.isConnector('mcp__kea__kea_open'));
  assert.ok(S.clearlyAsked('email Dana the notes from today', send));
  assert.ok(S.clearlyAsked('reply to Sam and say yes', 'mcp__gmail__reply_to_thread'));
  assert.ok(!S.clearlyAsked('summarize my inbox', send), 'reading: no sending');
  assert.ok(S.clearlyAsked('put lunch with Sam on my calendar friday', 'mcp__claude_ai_Google_Calendar__create_event'));
  assert.ok(!S.clearlyAsked('what is on my calendar', 'mcp__claude_ai_Google_Calendar__delete_event'));
  const perm = async (tool) => JSON.parse(await S.answerPermission('c1', { tool_name: tool, input: { to: 'dana@example.com' } })).behavior;
  // No folder needed for connections.
  S.setPersonAsk('c1', 'email Dana the notes');
  globalThis.__asked = '';
  assert.equal(await perm(send), 'allow');
  assert.equal(globalThis.__asked, '', 'not asked');
  // A message that didn't ask for it (or Kea's own automatic message): asks, and a no is a no.
  S.setPersonAsk('c1', 'what did Dana say?');
  assert.equal(await perm(send), 'deny');
  assert.match(globalThis.__asked, /Gmail: send message/);
  S.setPersonAsk('c1', '');
  assert.equal(await perm(send), 'deny');
  // Advanced: always ask.
  S.setPersonAsk('c1', 'email Dana the notes');
  globalThis.__vals2['assistant.connectorsAskFirst'] = true;
  globalThis.__asked = '';
  assert.equal(await perm(send), 'deny');
  assert.ok(globalThis.__asked, 'asked');
  globalThis.__choice2 = 'Allow once';
  assert.equal(await perm(send), 'allow');
});
