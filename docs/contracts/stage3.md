# Stage 3 contract: more engines behind the adapter

What agent A (the Codex, Gemini CLI and Antigravity CLI engines; the conformance suite) hands to agent B (the API
loop in the main process, the engine picker, removing the old routing). Plan: Kea Suite
`plans/kea/rethink/build-plan.md`, section 1.4 and Stage 3. It adds to `stage2.md`; nothing there changed.

If the code and this file disagree, the code is right and this file gets fixed in the same commit.

## 1. The engines

| Engine id | File (`electron/core/engine/`) | The program | How Kea talks to it |
|---|---|---|---|
| `claude-code` | `claudeCodeEngine.cjs` | Claude Code | `claude -p`, stream-json (Stage 2) |
| `codex` | `codexEngine.cjs` | Codex CLI 0.179+ | `codex app-server`: JSON-RPC lines on its input and output, one program per turn |
| `gemini-cli` | `geminiEngine.cjs` | Gemini CLI 0.74+ (paid plans and API keys) | `gemini -p "" -o stream-json`, the message on its input |
| `antigravity` | `antigravityEngine.cjs` | Antigravity CLI 1.6+ (`agy`) | `agy --input-format=stream-json --output-format=stream-json --print=` |

What the three new ones share is in `cliEngine.cjs` (finding a stand-in, the run folder, the runs that can be stopped,
ending a program, recording usage).

### Capabilities (`aiEngine:capabilities`, `adapter.capabilities(id)`)
| | `claude-code` | `codex` | `gemini-cli` | `antigravity` |
|---|---|---|---|---|
| `followUps` (a working run takes more messages: `adapter.send`) | yes | yes | yes | yes |
| `toolSearch` (it searches a full tool list itself) | yes | no | no | no |
| `streamsText` | yes | yes | yes | yes |
| `subAgents` | yes | yes | yes | yes |
| `ownFileTools` | yes | yes | yes | yes |
| `usageWindows` (plan windows it reports) | yes | yes | no | no |
| `perRunMcp` (Kea's server for the run only) | yes | yes | yes | yes |
| `asksThroughKea` (its own tools ask Kea's gate) | yes | yes | no | no |
| `vision` (pictures in the message) | yes | yes | no | no |

- An engine without `toolSearch` gets the **lean** list (`openRun({ mode: 'lean' })`): the pinned tools, `find_tools`
  and `use_tool`. Claude Code gets the full list.
- An engine without `asksThroughKea` has nobody to ask in a headless run: outside a chat's folder its own file and
  shell tools are refused by the program itself; inside one, its edits run (Gemini `--approval-mode auto_edit`,
  Antigravity `--mode=accept-edits`) and the rest is refused. Kea's own tools are gated by Kea on every engine.
- An engine without `vision` is sent the message's text only (the pictures are left out).

### How each one gets Kea's tool server, for the run only
Nothing is written to the person's own settings for any engine, and the token is never on a command line.
- **Codex:** `-c mcp_servers.kea={url=…,bearer_token_env_var="KEA_MCP_TOKEN",default_tools_approval_mode="approve",
  tool_timeout_sec=1560}`; the token in the program's environment.
- **Gemini CLI:** `.gemini/settings.json` in Kea's own folder for the chat
  (`<userData>/engine-runs/gemini-cli/<hash of the chat>/`), with the header `Bearer $KEA_MCP_TOKEN` (Gemini reads the
  token from the environment), `trust: true`, and `GEMINI_CLI_TRUST_WORKSPACE=true` for that run. The chat's real
  folder, when it has one, is added with `--include-directories`.
- **Antigravity CLI:** `.agents/mcp_config.json` in Kea's own folder for the chat, holding the run's one-time token
  (Antigravity expands no variables there); the file is removed when the run ends, and the token dies with the run.
  The run's permission to call Kea's tools is `--settings={"permissions":{"allow":["mcp(kea/*)"]}}`, for that run.

Kea's instructions (`spec.system`): Codex `developerInstructions`; Gemini a file named by `GEMINI_SYSTEM_MD`
(it replaces Gemini's own); Antigravity `AGENTS.md` in the run folder.

### The person's own connectors in the engine
- Claude Code: as in Stage 2 (`spec.connectors`, on by default for `tools: 'all'`), asked through Kea's gate.
- **Codex: off unless `spec.connectors === true`.** Codex runs a tool of the person's own servers that calls itself
  read-only without asking anyone, so Kea's gate would not see it. Off means `features.apps=false`,
  `features.plugins=false` and `mcp_servers.<name>.enabled=false` for each server in their `config.toml` (read with
  `config/read`, set for the thread only). With it on, Kea answers the approvals Codex does ask
  (`gate.foreign`, the tool named `mcp__<server>__<tool>`).
- Gemini CLI: only Kea's server is allowed (`--allowed-mcp-server-names kea`).
- Antigravity CLI: the run's only permission is `mcp(kea/*)`, so a tool of any other server the person set up is
  refused by the program (seen for a server without the permission).

### What Codex asks Kea (`asksThroughKea`)
Codex's thread runs with `approvalPolicy: 'on-request'` and the sandbox `workspace-write` in a chat's folder,
`read-only` without one. Its questions go to `gate.foreign`:
| Codex asks | Kea's gate sees |
|---|---|
| `item/commandExecution/requestApproval` | `Bash` with the command |
| `item/fileChange/requestApproval` | `Edit` for each path |
| `mcpServer/elicitation/request` for another server's tool | `mcp__<server>__<tool>` |
| `item/permissions/requestApproval` (more access) | refused |
| `item/tool/requestUserInput` | answered empty (Kea's `ask_person` is the way to ask) |

## 2. The adapter (added; `start`, `stop` and the events are as in Stage 2)
```
adapter.engines()      → ['claude-code', 'codex', 'gemini-cli', 'antigravity']
adapter.status(id)     → Promise<{ installed, loggedIn, method, version, help } | null>   (null: the engine has none)
adapter.models(id)     → Promise<[{ id, name, efforts: string[], effort, isDefault, vision }]>   ([] when it has none)
adapter.usage(id)      → codex: { windows: [{ minutes, used, resetsAt }], fiveHour, week, plan, reached, at }
                         gemini-cli, antigravity: { day: { day, requests, input, output, cached } }   (Kea's own count)
```
- `status` runs the program's own "who is signed in" command (Codex `login status`, Antigravity `login --status`);
  Gemini CLI has none, so Kea reads which sign-in is chosen in its settings and whether a sign-in file or
  `GEMINI_API_KEY` exists (never their contents). `help` says what the person does next; Kea never signs in for them.
- `models('codex')` and `codexEngine.refreshUsage()` ask the app server (`model/list`, `account/rateLimits/read`):
  no model call. `models('antigravity')` runs `agy models`. Gemini's list is fixed (auto, pro, flash, flash-lite).
- No IPC channel was added. The picker's channels are B's; `aiEngine:capabilities` already lists all four.

### Events
As in `stage2.md` section 6, with one addition: `limits` also carries `windows: [{ minutes, used, resetsAt }]`.
Codex plans differ (a free plan has one 30-day window and no 5-hour one), so `fiveHour` or `week` can be null there
and `windows` holds whatever the plan has.

`Outcome.usage` is the turn's own on every engine (a carried-on Codex thread repeats its last count before the turn;
that one is not counted again).

### Usage recording
Each run on a new engine is recorded by the engine, in the main process: the day's totals under the model name
`own:<engine>:<model>` (priced at nothing: the person's own plan), and one call row with route `plan` and model
`<engine>.<model>`. `spec.tags` are used as on Claude Code.

## 3. Not done on the new engines (for B to know)
- `spec.web` is ignored (each program decides about its own web tools).
- `spec.fork`: Codex forks (`thread/fork`); Gemini and Antigravity carry the same conversation on.
- `spec.warmNext`: only Claude Code starts a spare ahead.
- One program per run. A run that takes more messages (`spec.followUps`, `adapter.send`): Codex starts the next turn
  on the same thread in its open app server; Gemini CLI and Antigravity CLI run a program a message, so the adapter
  starts the next turn with the run's session when the answer under way is done. Either way: the same run id and
  events, a `done` for each answer with that answer's usage, one Outcome with the usage added up. The app server is
  not kept open between runs.
- Gemini CLI's event stream says only that a failed tool "reported an error"; the model itself gets Kea's words, the
  chat's step line doesn't.

## 4. Testing
- `test/engines/conformance.test.mjs`: the same checks on every engine (start and stream, a tool call, `find_tools`
  then `use_tool`, a refused public action and the asking, stop, a message sent while the run works, resume, usage,
  capabilities), against Kea's real
  adapter, tool server and gate.
  - Always: stand-in programs (`test/engines/standins/fake*.cjs`) that speak each program's protocol.
  - With `KEA_ENGINES_REAL=1`: the real Codex, Gemini CLI and Antigravity CLI where installed, each pointed at a
    stand-in model server (`responsesApi.cjs`, `geminiApi.cjs`) with a scratch home. No account, no AI. Run it after
    changing an engine and when one of the programs has a new version.
- Stand-in programs for a development copy of Kea: `KEA_ENGINE_CODEX`, `KEA_ENGINE_GEMINI`, `KEA_ENGINE_ANTIGRAVITY`
  (a JSON array: the command). Ignored in an installed Kea.
- `KEA_ENGINE_LOG=<file>` (development copies only) keeps every line an engine's program said.
- `node test/engines/realCheck.cjs <engine>`: five tiny tasks on the account signed in on this PC. It spends a
  little of that plan; run it only when the owner agreed.
