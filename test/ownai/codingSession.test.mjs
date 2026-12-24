// Kea 0.188: the sidebar works like a coding session (owner 2026-12-20).
//   node --test test/ownai/codingSession.test.mjs
// - The pipeline builder: a short core (plan first, quiz on niche choices, no cheap pipelines, build only when the
//   person is ready) plus Kea's know-how by topic (pipeline_howto); nothing of the old guide is lost.
// - Planning chats think at Extra high and go on with the whole conversation; on routes other than the plan a long
//   conversation is summarised (electron/core/engine/history.cjs) and kept across restarts (core/chats).
// - On the plan, the chat works in its folder with Claude Code's file tools and shell; what they may do is the one
//   gate's to say (electron/core/tools/gate.cjs; test/tools/registry.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { bundleWith, src } from '../stubBundle.mjs';

const require = createRequire(import.meta.url);
const read = (p) => fs.readFileSync(src(p), 'utf8');

test('the plan run in a folder: file tools and shell, --restricted, acceptEdits, Kea’s permission tool; none without one', () => {
  require('../worker/electronStub.cjs');
  const E = require('../../electron/core/engine/claudeCodeEngine.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-coding-'));
  const flag = (a, n) => a[a.indexOf(n) + 1];
  try {
    const inFolder = E.planArgs({ system: 's', cwd: dir, web: true }, '{}', false);
    assert.equal(flag(inFolder, '--tools'), 'ToolSearch,Read,Glob,Grep,Edit,Write,Bash,WebSearch,WebFetch');
    assert.equal(flag(inFolder, '--allowedTools'), 'mcp__kea,WebSearch,WebFetch,Read,Glob,Grep');
    assert.ok(inFolder.includes('--restricted'));
    assert.equal(flag(inFolder, '--permission-mode'), 'acceptEdits');
    assert.equal(flag(inFolder, '--permission-prompt-tool'), 'mcp__kea__kea_permission');
    assert.equal(E.workspaceOf({ cwd: dir }), dir);
    // Not a drive's top, Windows' own folder, or a folder that isn't there.
    assert.equal(E.workspaceOf({ cwd: path.parse(dir).root }), '');
    assert.equal(E.workspaceOf({ cwd: path.join(dir, 'missing') }), '');
    // Without a folder or connectors: nothing but Kea's tools (and the web) may run, and nothing asks.
    const plain = E.planArgs({ system: 's', web: 'search' }, '{}', false);
    assert.equal(flag(plain, '--tools'), 'ToolSearch,WebSearch');
    assert.equal(flag(plain, '--allowedTools'), 'mcp__kea,WebSearch');
    assert.equal(flag(plain, '--permission-mode'), 'dontAsk');
    assert.ok(plain.includes('--strict-mcp-config') && !plain.includes('--restricted') && !plain.includes('--permission-prompt-tool'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('planning chats: Extra high thinking, the whole conversation always continued', () => {
  const a = read('src/lib/assistant.ts');
  assert.match(a, /setting\('assistant\.buildEffort'\) \|\| 'xhigh'/);
  assert.match(a, /const keepWhole = hooks\?\.noun === 'pipeline' \|\| buildingChats\.has\(tabId\) \|\| !!projectOfTab\(tabId\)/);
  // (Stage 11: planning first is in the core prompt for every chat, not a line added to building chats.)
  assert.match(read('src/lib/guidelines/core.md'), /Big ideas: interview first:[\s\S]*Build only when they say so/);
  const s = read('src/core/settings/sections/assistant.ts');
  assert.match(s, /key: 'assistant\.planChatStart',[\s\S]{0,300}default: 'resume'/);
});

test('compaction: the older part becomes a summary, the newest two turns stay, turns still alternate', async () => {
  const C = createRequire(import.meta.url)('../../electron/core/engine/history.cjs');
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
  const C = require(src('electron/core/chats/chats.cjs'));
  const chats = C.createChats({ dir: () => dir });
  const messages = [
    { role: 'user', content: [{ type: 'text', text: 'hi' }, { type: 'image', source: { type: 'base64', data: 'AAAA' } }] },
    { role: 'assistant', content: [{ type: 'text', text: 'hello' }] }
  ];
  const a = chats.put('', { items: [{ kind: 'user', text: 'hi' }], via: 'api', messages }, {});
  const back = chats.get(a.id);
  assert.equal(back.messages.length, 2);
  assert.doesNotMatch(JSON.stringify(back.messages), /AAAA/);
  assert.match(JSON.stringify(back.messages), /A picture was here/);
  const b = chats.put('', { items: [{ kind: 'user', text: 'hi' }], via: 'plan', messages }, {});
  assert.equal(chats.get(b.id).messages, undefined, 'the plan keeps its own (Claude Code)');
  fs.rmSync(dir, { recursive: true, force: true });
});
