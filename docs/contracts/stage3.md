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
- An engine without `asksThroughKea` has nobody to ask in a headless run, and what the program does then is the
  person's own setting (a Google account's Antigravity runs commands and reads files without asking). So Kea says
  what each run may use, for that run only, and the program's own tools are never left to its defaults:
  - **A call with no tools** (`tools: 'none'`: a pack's single calls, whose text can come from a class site) has
    none: not Kea's, not the program's own, no MCP server. It runs in a new, empty folder in the PC's temporary
    folder (`kea-engine-scratch/`), removed when the call ends; a folder the call names is not added. Antigravity's
    folder holds `AGENTS.md` (Kea's instructions for the call: it has no other way to be given them) and nothing else.
  - **A chat** has Kea's tools only. **In a chat with a folder** the program's own file reading and editing work
    there (Gemini `--approval-mode auto_edit`, Antigravity `--mode=accept-edits`). Its own shell never runs.
  - Gemini CLI: a policy file for the run (`geminiEngine.cjs runPolicy`, given with `--policy` and
    `--admin-policy`) denies every tool (`toolName = "*"`) and allows Kea's server, and in a folder its file tools.
    A denied tool isn't shown to the model.
  - Antigravity CLI: `--settings` for the run (`antigravityEngine.cjs runSettings`) with deny rules, which win over
    every mode and over the person's own allow rules: `command(*)`, `read_url(*)`, `execute_url(*)`, with its
    terminal sandbox off for the run (so it offers no way round it), and outside a chat's folder `read_file(*)` and `write_file(*)`; a call with no tools also
    `mcp(*)`, `toolPermission: "strict"` and `--disable-slash-commands`. Antigravity still lists its tools to the
    model; each call of one is refused. Not covered by any rule it has: its `search_web` (a Google search, nothing
    on the PC), and its own file tools also reach the PC's temporary folder in a chat with a folder.
  Kea's own tools are gated by Kea on every engine. (Checked with the real programs against the stand-in model
  server: `SCENARIO:own` in the conformance suite.)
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
  The run's permission to call Kea's tools is `permissions.allow: ["mcp(kea/*)"]` in the run's `--settings`.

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

## 3B. The engines Kea loops itself (Stage 3B)
Two more engines, with no program behind them: Kea's own loop in the main process (`apiLoop.cjs`) asks a model,
runs the tools it calls through the registry and the gate (in-process: no tool server), and asks again.

| Engine id | File | What answers | `spec.model` |
|---|---|---|---|
| `api` | `apiEngine.cjs` | One of the person's AI connections (`ownAi.cjs`, `ownAiProviders.cjs`): Anthropic, OpenAI and every OpenAI-compatible service, Gemini's API, a model on this PC | `own:<connection id or provider>:<model>` |
| `kea-account` | `keaAccountEngine.cjs` | Kea's AI: the Kea account's relay (`POST /v1/ai/v1/messages`), signed in | a Claude model the relay offers; anything else is its usual one |

Capabilities of both: `followUps`, `streamsText`, `asksThroughKea` and `vision` yes; `toolSearch`, `subAgents`,
`ownFileTools`, `usageWindows` and `perRunMcp` no.

- **Tools:** the lean list every step (`tools.list(scope, { mode: 'lean' })`: the pinned ones with `find_tools` and
  `use_tool`), listed again each step because an editor's change as its file does. `spec.tools`: `'all'`, `'own'`,
  `'none'` as everywhere. `spec.web`: on Anthropic's API and the relay, the API's own web search tool; on any other
  provider, Kea's `web_search`.
- **The conversation** is kept in the main process: `userData/engine-sessions/<engine>/<id>.json` (and in memory).
  `Outcome.session` is its id; `spec.resume` goes on with it, also after Kea restarts. Past Settings → AI → Advanced
  "Summarise the conversation past", the older part becomes one summary (`history.cjs`). Reasoning stays with the
  model that wrote it: left out when the conversation moves to another model. Old sessions are swept at start.
- **Follow-ups:** the adapter's own queue (no `engine.send`): a message sent while it works is answered in the same
  run, when the answer under way ends.
- **Waiting out a limit:** a new event, `{ type: 'wait', message }`, with the words to show ("gemini-2.5-flash ·
  Gemini is at its limit for the moment (10 requests a minute on the free plan). Trying again in 36 seconds…").
  Gemini's free plan: a per-minute 429 is waited for as long as Gemini says (its `RetryInfo`) and asked again, up
  to four times, and later calls keep to the per-minute number its answer named (or Settings → AI → Advanced
  "Gemini requests a minute"); a used-up day is said at once and never retried.
- **Errors:** `Outcome.error` in plain words, `errorKind` `limit` (rate, quota, credit, the Kea account's allowance),
  `signed_out` (a refused or missing key, not signed in to the Kea account, a removed connection) or `failed`.
- **Usage:** the day's totals under `own:<provider>:<model>` (a connection) or the Claude model's name (the relay),
  per `spec.tags.feature`; one call row for the report with `route: 'api'` and `engine` on a connection (the Kea
  account counts its own calls). A program's run also carries `engine` in its row.

`turn.cjs` (`assistant:send`): one model call on the same providers, for the few pipeline steps that still loop in
the window with tools the registry doesn't hold (the web agent, a step's `give_result`, the scout). No routing, key
or gate of its own. It goes with those steps (Stage 12).

### The one choice (Settings → AI and the chat's picker)
`ai.engine` (`kea-account` by default), `ai.model` (`''`: the engine's own choice; on `api`
`own:<connection>:<model>`), `ai.effort`, and `ai.models` (what each engine was last set to). Read in main by
`engineChoice.cjs`, in the window by `core/account/aiChoice.ts` (`aiEngine()`, `programFor()`). `aiEngine:list` gives the
picker every engine's capabilities, status and models. Data move 3 (`dataMoves/0003-one-engine.cjs`) made them from
`assistant.provider`, `assistant.ownModel`, `assistant.model`, `assistant.funnel` and `assistant.effort`; the Claude
API key Kea kept by itself (`assistant-key.bin`) becomes a connection at the next start (`ownAi.cjs adoptClaudeKey`).

Advanced: `ai.geminiPerMinute`, and `ai.codexConnectors` ("Let Codex chats use my own ChatGPT apps and plug-ins",
off): `spec.connectors` for a Codex chat with all of Kea's tools when the run doesn't say.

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
