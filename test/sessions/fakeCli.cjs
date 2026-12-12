// A stand-in for Claude Code and Codex (tests and screenshots of the sessions feature): it speaks their headless
// formats without any AI. Claude Code: stream-json in and out, with a permission prompt over the control channel.
// Codex: `exec --json`. Started as ["node", "fakeCli.cjs"] (Claude Code) or ["node", "fakeCli.cjs", "--as-codex"].
// What it does depends on the message:
//   "permission" / "ask"  : wants to run Bash(npm test) and asks first; "allow" → runs it, "deny" → doesn't
//   "edit"                : edits notes.txt in the folder (as a tool call only; nothing is written)
//   "slow"                : starts a tool and waits a minute (to be stopped)
//   "fail"                : answers with an error result;  "turns": runs out of turns
//   anything else         : "Echo: <message>"
// FAKE_CLI_LOG=<file> records each start's arguments and folder; FAKE_SIGNED_OUT=1 says it isn't signed in.
const fs = require('fs');
const crypto = require('crypto');

let args = process.argv.slice(2);
const codex = args[0] === '--as-codex';
if (codex) args = args.slice(1);
if (process.env.FAKE_CLI_LOG) fs.appendFileSync(process.env.FAKE_CLI_LOG, `${JSON.stringify({ codex, args, cwd: process.cwd() })}\n`);
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const signedOut = process.env.FAKE_SIGNED_OUT === '1';

if (args[0] === '--version') {
  console.log(codex ? 'codex-cli 0.99.0' : '2.1.0 (Claude Code)');
  process.exit(0);
}
if (!codex && args[0] === 'auth') {
  console.log(JSON.stringify(signedOut ? { loggedIn: false } : { loggedIn: true, email: 'test@example.com', subscriptionType: 'max', authMethod: 'claude.ai' }));
  process.exit(0);
}
if (codex && args[0] === 'login') {
  console.log(signedOut ? 'Not logged in' : 'Logged in using ChatGPT');
  process.exit(signedOut ? 1 : 0);
}

const resumeAt = args.indexOf(codex ? 'resume' : '--resume');
const session = resumeAt >= 0 ? args[resumeAt + 1] : crypto.randomUUID();

if (codex) {
  let input = '';
  process.stdin.on('data', (d) => (input += d));
  process.stdin.on('end', () => {
    const text = input.trim();
    out({ type: 'thread.started', thread_id: session });
    out({ type: 'turn.started' });
    if (/fail/i.test(text)) {
      out({ type: 'turn.failed', error: { message: 'Something went wrong in the stand-in.' } });
      return process.exit(1);
    }
    out({ type: 'item.started', item: { id: 'item_1', type: 'command_execution', command: 'bash -lc ls', status: 'in_progress' } });
    out({ type: 'item.completed', item: { id: 'item_1', type: 'command_execution', command: 'bash -lc ls', aggregated_output: 'README.md\nsrc\n', exit_code: 0, status: 'completed' } });
    out({ type: 'item.completed', item: { id: 'item_2', type: 'file_change', changes: [{ path: 'src/app.ts', kind: 'update' }], status: 'completed' } });
    out({ type: 'item.completed', item: { id: 'item_3', type: 'agent_message', text: `Codex echo: ${text}` } });
    out({ type: 'turn.completed', usage: { input_tokens: 1200, cached_input_tokens: 1000, output_tokens: 40, reasoning_output_tokens: 10 } });
    process.exit(0);
  });
  return;
}

// ---------- Claude Code, stream-json ----------
let cost = 0;
let pending = null; // a permission prompt waiting for its answer
let buf = '';
let n = 0;
let inited = false;
const queue = [];
let busy = false;

function result(text, extra = {}) {
  cost += 0.01;
  out({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: session, num_turns: 1, total_cost_usd: Number(cost.toFixed(4)), usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 20 }, ...extra });
}
const say = (text) => out({ type: 'assistant', session_id: session, message: { id: `msg_${++n}`, model: 'claude-fake-1', role: 'assistant', content: [{ type: 'text', text }], usage: { input_tokens: 10, output_tokens: 5 } } });
const use = (id, name, input) => out({ type: 'assistant', session_id: session, message: { id: `msg_${++n}`, model: 'claude-fake-1', role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
const toolResult = (id, content, isError = false) => out({ type: 'user', session_id: session, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] } });

async function handle(text) {
  busy = true;
  if (!inited) {
    out({ type: 'system', subtype: 'init', session_id: session, model: 'claude-fake-1', permissionMode: args.includes('--permission-mode') ? args[args.indexOf('--permission-mode') + 1] : 'default', tools: ['Bash', 'Edit', 'Read'] });
    inited = true;
  }
  if (signedOut) {
    result('Not logged in · Please run /login', { is_error: true, subtype: 'success' });
  } else if (text.startsWith('REQS ')) {
    // (Trusted projects: a list of permission prompts, one after another; it says how each was answered.)
    const reqs = JSON.parse(text.slice(5));
    const got = [];
    for (const [i, q] of reqs.entries()) {
      use(`toolu_r${i}`, q.tool, q.input);
      const answer = await new Promise((resolve) => {
        pending = { id: `req_r${i}_${n}`, resolve };
        out({ type: 'control_request', request_id: pending.id, request: { subtype: 'can_use_tool', tool_name: q.tool, input: q.input, tool_use_id: `toolu_r${i}` } });
      });
      toolResult(`toolu_r${i}`, answer.behavior === 'allow' ? 'ok' : `Permission denied: ${answer.message || ''}`, answer.behavior !== 'allow');
      got.push(answer.behavior);
    }
    say(`ANSWERS ${JSON.stringify(got)}`);
    result(`ANSWERS ${JSON.stringify(got)}`);
  } else if (/permission|\bask\b/i.test(text)) {
    use('toolu_1', 'Bash', { command: 'npm test', description: 'Run the tests' });
    const answer = await new Promise((resolve) => {
      pending = { id: `req_${n}`, resolve };
      out({ type: 'control_request', request_id: pending.id, request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'npm test', description: 'Run the tests' }, permission_suggestions: [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test' }], behavior: 'allow', destination: 'localSettings' }], tool_use_id: 'toolu_1' } });
    });
    if (answer.behavior === 'allow') {
      toolResult('toolu_1', '12 tests passed');
      say(`All 12 tests pass.${answer.updatedPermissions ? ' (Saved as always allowed.)' : ''}`);
      result('All 12 tests pass.');
    } else {
      toolResult('toolu_1', `Permission denied: ${answer.message || ''}`, true);
      say('Okay, I won’t run the tests.');
      result('Okay, I won’t run the tests.');
    }
  } else if (/edit/i.test(text)) {
    use('toolu_e', 'Edit', { file_path: `${process.cwd()}${process.platform === 'win32' ? '\\' : '/'}notes.txt`, old_string: 'a', new_string: 'b' });
    toolResult('toolu_e', 'The file was updated.');
    say('I edited notes.txt.');
    result('I edited notes.txt.');
  } else if (/slow/i.test(text)) {
    use('toolu_s', 'Bash', { command: 'sleep 60' });
    await new Promise((r) => setTimeout(r, 60000));
    result('Slept.');
  } else if (/fail/i.test(text)) {
    out({ type: 'result', subtype: 'success', is_error: true, result: 'API Error: 500 the stand-in failed', session_id: session, num_turns: 1, total_cost_usd: cost, usage: {} });
  } else if (/turns/i.test(text)) {
    out({ type: 'result', subtype: 'error_max_turns', is_error: true, session_id: session, num_turns: 3, total_cost_usd: cost, usage: { input_tokens: 3, output_tokens: 1 } });
  } else {
    say(`Echo: ${text}`);
    result(`Echo: ${text}`);
  }
  busy = false;
  if (queue.length) handle(queue.shift());
  else if (ended) process.exit(0);
}

let ended = false;
process.stdin.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i);
    buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      continue;
    }
    if (m.type === 'control_request' && m.request && m.request.subtype === 'initialize') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } });
    else if (m.type === 'control_response' && pending && m.response && m.response.request_id === pending.id) {
      const p = pending;
      pending = null;
      p.resolve(m.response.response || {});
    } else if (m.type === 'user') {
      const c = m.message && m.message.content;
      const text = typeof c === 'string' ? c : (c || []).map((b) => b.text || '').join('\n');
      if (busy) queue.push(text);
      else handle(text);
    }
  }
});
process.stdin.on('end', () => {
  ended = true;
  if (!busy && !queue.length) process.exit(0);
});
