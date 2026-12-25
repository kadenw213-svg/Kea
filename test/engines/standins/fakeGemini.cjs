// A stand-in for Gemini CLI (`gemini -p -o stream-json`; never the real one), for the engine conformance suite. Like
// the real program it has no flag for an MCP server: it reads `.gemini/settings.json` in the folder it runs in, only
// when the folder is trusted (GEMINI_CLI_TRUST_WORKSPACE), fills "$NAME" in a header from the environment, and offers
// a server's tools only when the entry says `trust: true`. The message comes on its input.
// Its own tools (SCENARIO:own), as Gemini CLI 0.74 has them with no one to ask: read_file always, write_file with
// `--approval-mode auto_edit`, run_shell_command only with `yolo`; they reach only the folder it runs in and the ones
// added with --include-directories. A policy file (`--policy`, `--admin-policy`: TOML rules, the highest priority
// that matches wins) can deny any tool, its own or an MCP server's, and a denied tool isn't there to call.
'use strict';
const fs = require('fs');
const path = require('path');
const K = require('./cliKit.cjs');

const args = process.argv.slice(2);
const out = (ev) => process.stdout.write(`${JSON.stringify({ ...ev, timestamp: new Date().toISOString() })}\n`);
(async () => {
  const prompt = await K.stdin();
  // ---------- The run's policy ----------
  const policyFile = K.flag(args, '--admin-policy') || K.flag(args, '--policy') || '';
  let policy = '';
  try {
    policy = policyFile ? fs.readFileSync(policyFile, 'utf8') : '';
  } catch {}
  const value = (v) => (v.startsWith('[') ? [...v.matchAll(/"([^"]*)"/g)].map((m) => m[1]) : v.startsWith('"') ? v.slice(1, -1) : Number(v));
  const rules = policy
    .split('[[rule]]')
    .slice(1)
    .map((block) => Object.fromEntries([...block.matchAll(/^(\w+) = (.+)$/gm)].map((m) => [m[1], value(m[2].trim())])))
    .sort((a, b) => b.priority - a.priority);
  /** What the policy says of a tool (`server`: its MCP server, '' for one of Gemini CLI's own): allow, deny or ''. */
  const decided = (name, server = '') => {
    const names = (r) => (Array.isArray(r.toolName) ? r.toolName : [r.toolName]);
    const hit = rules.find((r) => (r.mcpName ? !!server && (r.mcpName === '*' || r.mcpName === server) : true) && (names(r).includes('*') || names(r).includes(name)));
    return hit ? hit.decision : '';
  };
  const mode = K.flag(args, '--approval-mode') || 'default';
  const OWN = { '(shell)': 'run_shell_command', '(read)': 'read_file', '(write)': 'write_file' };
  const offered = (tool) => decided(OWN[tool]) !== 'deny' && (tool === '(read)' || decided(OWN[tool]) === 'allow' || (tool === '(write)' && mode !== 'default') || mode === 'yolo');
  const includes = args.flatMap((a, i) => (a === '--include-directories' ? [args[i + 1]] : []));
  const roots = [process.cwd(), ...includes].map((d) => path.resolve(d).toLowerCase());
  // (What was in the folder it started in, before it did anything.)
  const files = K.filesIn(process.cwd());

  let tools = null;
  let listed = [];
  let entry = null;
  if (process.env.GEMINI_CLI_TRUST_WORKSPACE === 'true') {
    try {
      entry = JSON.parse(fs.readFileSync(path.join(process.cwd(), '.gemini', 'settings.json'), 'utf8')).mcpServers.kea;
    } catch {}
  }
  if (entry && entry.trust === true && (K.flag(args, '--allowed-mcp-server-names') || 'kea') === 'kea' && decided('find_tools', 'kea') !== 'deny') {
    const auth = String(entry.headers?.Authorization || '').replace(/\$(\w+)/g, (_m, n) => process.env[n] || '');
    tools = K.mcp(entry.httpUrl || entry.url, auth);
    try {
      await tools.start();
      listed = await tools.list();
    } catch {
      tools = null;
    }
  }
  let system = '';
  try {
    system = process.env.GEMINI_SYSTEM_MD ? fs.readFileSync(process.env.GEMINI_SYSTEM_MD, 'utf8') : '';
  } catch {}
  K.note('gemini', { listed, system: system.length, trusted: process.env.GEMINI_CLI_TRUST_WORKSPACE || '', policy, files, own: Object.keys(OWN).filter(offered).map((t) => OWN[t]) });
  const s = K.sessions('gemini').next(K.flag(args, '-r'), K.flag(args, '--session-id'));
  if (!s) {
    process.stderr.write('Error resuming session: Invalid session identifier.');
    process.exit(42);
  }
  out({ type: 'init', session_id: s.id, model: K.flag(args, '-m') || 'auto' });
  out({ type: 'message', role: 'user', content: prompt });
  let calls = 0;
  await K.turn({
    prompt,
    turns: s.turns,
    tools,
    onModelCall: (n) => (calls = n),
    onText: (piece) => out({ type: 'message', role: 'assistant', content: piece, delta: true }),
    onCall: (id, tool, input) => {
      if (OWN[tool]) {
        out({ type: 'tool_use', tool_name: OWN[tool], tool_id: id, parameters: tool === '(shell)' ? { command: input.command } : { file_path: input.path } });
        if (!offered(tool)) return { ok: false, text: `Tool "${OWN[tool]}" not found.` };
        if (tool !== '(shell)' && !roots.some((r) => path.resolve(String(input.path)).toLowerCase().startsWith(r))) return { ok: false, text: `Path not in workspace: Attempted path "${input.path}" resolves outside the allowed workspace directories` };
        return K.ownTool(tool, input);
      }
      out({ type: 'tool_use', tool_name: `mcp_kea_${tool}`, tool_id: id, parameters: input });
      // (A tool it wasn't given isn't there to call.)
      return tools ? null : { ok: false, text: `Tool "mcp_kea_${tool}" not found.` };
    },
    onResult: (id, _tool, r) => out({ type: 'tool_result', tool_id: id, status: r.ok ? 'success' : 'error', ...(r.ok ? { output: r.text } : { output: r.text, error: { type: 'tool_error', message: r.text } }) })
  });
  const input = K.USAGE.input * calls;
  const cached = K.USAGE.cached * calls;
  out({ type: 'result', status: 'success', stats: { total_tokens: input + K.USAGE.output * calls, input_tokens: input, output_tokens: K.USAGE.output * calls, cached, input: input - cached, duration_ms: 5, tool_calls: calls - 1 } });
})();
