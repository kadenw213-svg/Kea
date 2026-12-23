# Stage 2 contract: one tool registry, one tool server, the engine adapter

What agent A (main process: registry, server, gate, engine adapter) and agent B (window: editors, tool families,
batch tools, the sidebar on the new events, the step-count measurement) build against. Plan: Kea Suite
`plans/kea/rethink/build-plan.md`, section 1.1 and Stage 2.

If the code and this file disagree, the code on `stage2-a` is right and this file gets fixed in the same commit.

## 1. Where things are

| Part | File | Owner |
|---|---|---|
| The registry (records, scopes, listing modes, search) | `electron/core/tools/registry.cjs` | A |
| The permission gate | `electron/core/tools/gate.cjs` | A |
| The one tool server (MCP over local HTTP) | `electron/core/tools/server.cjs`, `jsonrpc.cjs`, `stdio-bridge.cjs` | A |
| Main half of window-hosted tools | `electron/core/tools/windowHost.cjs` | A |
| Tools that run in the main process | `electron/core/tools/builtin/*.cjs` (each exports `records()`) | A |
| The engine adapter and its IPC | `electron/core/engine/adapter.cjs` | A |
| The Claude Code engine | `electron/core/engine/claudeCodeEngine.cjs` (was `assistantPlan.cjs`) | A |
| Window half of the tool host | `src/core/tools/host.ts` | A writes it, B uses it |
| Tool families that run in the window | `src/core/tools/families/*.ts`, listed in `src/core/tools/families.ts` | A: all but editors. B: editors |
| An editor's own tools | registered by the editor (section 5) | B |
| The sidebar drawing engine events | `src/lib/assistant.ts` (`askPlan`) | A moves it onto the events, B owns it after |

## 2. A tool record

One shape everywhere (the registry, `tools/list`, `tools:list`):

```
{
  id            the name engines call it by: [a-z0-9_]{1,64}, unique within a scope
  title         a few words for the chat's step line ("Set a range")
  description   what the AI reads
  input_schema  JSON schema, type "object"
  source        "core" | "pack:<id>" | "connector:<id>" | "mcp:<id>" | "api:<id>" | "saved"
  host          "main" | "window" | "sandbox" | "remote"
  effect        "read" | "write-local" | "write-external" | "public" | "spends-money"
  undo?         the id of the tool that undoes it
  tags          words find_tools matches besides the id, title and description: the family first ("sheet", "browser")
  needs         connection ids it can't run without; a record whose needs aren't connected isn't listed
  pinned?       true: always loaded, also in the lean list (section 3)
}
```

- `effect` is what the tool does at its worst. A tool whose effect depends on its input (a click that may submit a
  form) declares the ordinary one and asks the gate for the stronger one when it applies (`ctx.approve`, section 4).
- `host: "sandbox"` and `"remote"` are in the shape for Stage 7 and 12. The registry refuses to run them until then.
- Tool results are `{ ok, text, image? }` (`image`: `{ dataUrl, width, height, note? }`). Keep `text` short: what
  changed, not the content read back.

### Scope
Every list and call names a scope: which chat is asking.

```
{ tab?      the chat's own file: the tab id (a pipeline step's hidden chat: "pipeline:<run>:<step>")
  only?     true: only that tab's own tools, nothing shared (AiHooks.toolsOnly: a pipeline step, a web agent)
  project?  a project folder: the project tools act on it
  refs?     ["mcp:<url>#<tool>", "api:<name>#<op>"]: only these connection tools (a session's allow-list)
  outside?  true: an outside app on the control server: the workspace tools and the active tab's tools
  label?    who is asking, for an approval question ("A Claude Code session") }
```

A record with no scope of its own is offered to every scope except `only` and `outside`.

## 3. Listing modes

- **full**: every record in scope. For engines with their own tool search (Claude Code: it defers them).
- **lean**: the pinned records, every record that belongs to the scope's own tab when it is pinned, plus
  `find_tools` and `use_tool`. For engines without tool search (Codex, Gemini CLI, the API loops in Stage 3).
  - `find_tools({ query, file? })`: up to 12 matching records with their input schemas. Its description lists the
    families available right now, so the AI knows what it can search for. `file`: another open file (tab id or name)
    to search that file's editor tools.
  - `use_tool({ tool, input, file? })`: runs any record in scope through the gate.
  - Both are also in the full list: they are how a chat reaches a tool outside its own scope (another open file's
    editor). They replace `editor_tools`/`use_editor` and `project_tool`.

Pinned today: `find_tools`, `use_tool`, `ask_person`, `connect_service`, `list_project_files`, `read_project_file`,
and the current editor's read tool (`read_document`). B pins each editor's read tool and its main batch tool.

A session's mode comes from its engine's `toolSearch` capability. Until Stage 3 the window's API loop (`askApi`) takes
the full list.

## 4. The gate

`gate.check({ record, input, scope, chat })` runs before every call, whoever the engine is.

| Effect | What happens |
|---|---|
| `read`, `write-local` | Runs. Never asks. |
| `write-external` | Runs when the connection in `needs` is granted changes (granted when it was connected; Stage 7 adds least access). Refused in words when it isn't. |
| `public`, `spends-money` | Asks the person once in the chat (Allow / Don't), with what and where. No chat to ask in (an unattended run): refused, with "needs the person". Stage 11's outbox replaces the refusal. `spends-money` also checks the connection's cap (Stage 7 sets caps; none today). |

- A tool that finds out mid-run that this call is stronger than its record (`browser_click` on "Place order"):
  `await ctx.approve({ effect: 'public', what: 'click “Place order”', where: url })` → `true`/`false`. Window tools
  get the same `ctx.approve`; it goes to the main gate over `tools:approve`.
- **Tools the engine brings itself** (Claude Code's shell and file tools, the person's own Claude connectors) reach the
  gate through the engine's permission tool (`kea_permission`, served only to Claude Code sessions):
  - a command, or a file read or change inside the chat's folder: runs;
  - a file outside the folder: asks;
  - a connector tool: classed by its name (`gate.classify`): reading runs; changing runs; sending, posting, sharing,
    deleting, paying asks. A connector the person switched off in Settings is refused.
- Every call is logged (`gate.log`): `{ at, chat, tool, source, host, effect, ok, ms, inBytes, outBytes, asked }`.
  `tools:stats` reads it (section 7). This is the base of the step-count measurement.

Removed with it: `shellPermission.ts` (matching the person's message, "Always allow"), the window agent's dialog on
every click, `sessionConnectors.ts`'s dialog, the settings `assistant.connectorsAskFirst`, `assistant.shellTools`,
`assistant.askBeforeCommands`, `assistant.shellAllow`.

## 5. Window-hosted tools (B)

```ts
import { provide, type WindowTool, type ToolScope } from '../../core/tools/host';

// A family every chat can use:
provide('browser', (scope: ToolScope) => WindowTool[]);
// An editor's tools, for its tab only (call when the editor mounts; call the returned function when it unmounts):
const off = provide(`doc:${tabId}`, () => tools, { tab: tabId });
```

```ts
interface WindowTool {
  name: string;                 // the record's id
  title?: string;
  description: string;
  input_schema: { type: 'object'; properties: Record<string, unknown>; required?: string[] };
  effect?: Effect;              // default 'write-local'
  source?: string;              // default 'core'
  tags?: string[];
  needs?: string[];
  pinned?: boolean;
  undo?: string;
  run(input: any, ctx: ToolCtx): string | Promise<string | { text: string; image?: ToolImage }>;
}
interface ToolCtx { scope: ToolScope; isStopped(): boolean; approve(a: { effect: 'public' | 'spends-money'; what: string; where?: string }): Promise<boolean> }
```

- The provider is called each time the tools are listed or one is run, so it reads the editor's current state. Throw
  from `run` with what went wrong; the text goes back to the AI.
- `AssistantTool` (`src/store.ts`) has the same optional fields (`effect`, `title`, `tags`, `pinned`, `undo`), so a
  tool can be marked where it is defined before it moves.
- **Until an editor registers itself**, `src/core/tools/families/editor.ts` offers its tools from its `AiHooks`
  (`hooks.tools` plus the shared read, replace, insert, comment, look and `apply_edits`), as `write-local` unless the
  tool says otherwise or is one of the read tools. When B registers an editor with `provide(..., { tab })`, that
  editor's entry in `editor.ts` goes.
- **Batch tools** are ordinary records an editor registers for its tab: effect `write-local`, tags
  `[<editor>, 'batch']`, the main one `pinned`. One call each, short results, no read-back:
  `set_range` (2D array), `format_range`, `insert_rows`/`delete_rows`/`insert_columns`/`delete_columns`,
  `find_replace`, and `apply_edits` (a list of edits at once; today's shared one stays until each editor has its own).
- How the main process reaches them: `tools:window:req` / `tools:window:res` (section 7). With no window open the
  server opens one hidden.

## 6. The engine adapter

In the main process (`adapter.cjs`):

```
adapter.capabilities(engineId)   → { toolSearch, streamsText, subAgents, ownFileTools, usageWindows, perRunMcp, asksThroughKea, vision }
adapter.start(spec)              → run { id, on(listener), send(content), stop(), done: Promise<Outcome> }
adapter.resume(spec, session)    → start() with spec.resume
adapter.usage(engineId)          → the engine's last usage reading (Claude Code: 5-hour and weekly windows)
```

A run belongs to the main process: it goes on when the window closes, and what it used is recorded in the main
process (`usageTally`), not by the window.

### `spec` (also what the window sends with `engine:run`)
```
{ engine: 'claude-code',
  chat: string,               // the chat it belongs to (today the tab id; "pipeline:<run>:<step>", "grade:<tab>")
  content: ContentBlock[],    // the message, as Anthropic content blocks
  system: string,
  model?, effort?,
  resume?: string, fork?: boolean,
  cwd?: string,               // the chat's folder: the engine's own file tools and commands work there
  web?: boolean | 'search',
  tools?: 'all' | 'own' | 'none',   // all (default): scope { tab: chat }; own: { tab: chat, only: true }; none: no Kea tools
  connectors?: boolean,       // the person's own connectors in that engine (default: Settings → AI → Advanced)
  warmNext?: boolean,
  tags?: { feature, reason, conv, start?, shape? } }   // usage labels for KeaC
```
`Outcome`: `{ session?, usage?, turns?, steps?, error?, errorKind?: 'limit' | 'signed_out' | 'failed', stopped? }`.

### Events (`engine:event` → `{ run, ev }`)
| `ev.type` | Fields | When |
|---|---|---|
| `started` | `engine`, `session` | The engine began; `session` is its id to resume with |
| `text` | `id`, `delta` | Words as they stream (`id`: the message) |
| `thinking` | `id`, `delta` | Reasoning as it streams |
| `message` | `id`, `text?`, `thinking?` | A whole message from an engine that doesn't stream |
| `tool` | `id`, `name`, `title`, `input`, `own` | A tool call began. `name` without the `mcp__kea__` prefix; `own`: true for the engine's own tool or connector |
| `tool-result` | `id`, `ok`, `text`, `image?` | It ended (`image`: a data URL) |
| `usage` | `id`, `input`, `output`, `cached`, `context` | One model call's tokens (`context`: the whole prompt plus answer, for "how big is this conversation") |
| `limits` | `fiveHour`, `week` | The engine's plan windows changed |
| `done` | `usage: { input, output, cached }`, `turns`, `steps` | The turn finished (`steps`: tool calls) |
| `error` | `kind`, `message` | It failed |
| `stopped` | | The person stopped it |

Unchanged until Stage 3's engine picker: `assistant:plan-status`, `assistant:plan-signin`, `assistant:plan-usage-get`,
`assistant:plan-usage-refresh`, `assistant:plan-usage`, `assistant:connectors`.
Gone: `assistant:plan-send`, `assistant:plan-stop`, `assistant:plan-event`.

## 7. IPC channels

| Channel | Direction | Payload → answer |
|---|---|---|
| `tools:list` | window → main (invoke) | `(scope, { mode? })` → records |
| `tools:find` | window → main (invoke) | `(scope, query)` → records |
| `tools:call` | window → main (invoke) | `(scope, name, input, { chat?, call? })` → `{ ok, text, image? }` (through the gate) |
| `tools:stop` | window → main (invoke) | `(call)` → stops a running `tools:call` |
| `tools:stats` | window → main (invoke) | `(chat?)` → `{ calls, byTool, asked, ms, inBytes, outBytes, log }` |
| `tools:approve` | window → main (invoke) | `(callId, { effect, what, where? })` → `{ allow }` (a window tool asking the gate) |
| `tools:window:req` | main → window (send) | `{ callId, kind: 'list' \| 'call' \| 'resources' \| 'resource' \| 'tabs', scope, name?, input?, uri? }` |
| `tools:window:res` | window → main (send) | `{ callId, ok, result?, error? }` |
| `tools:window:stop` | main → window (send) | `{ callId }` |
| `tools:ask` | main → window (send) | `{ askId, chat, effect, what, where? }` (the gate's question, shown in that chat) |
| `tools:answer` | window → main (send) | `{ askId, allow }` |
| `engine:capabilities` | window → main (invoke) | `()` → `{ [engine]: capabilities }` |
| `engine:run` | window → main (invoke) | `(runId, spec)` → `Outcome`, when the turn ends |
| `engine:stop` | window → main (invoke) | `(runId)` → `true` |
| `engine:event` | main → window (send) | `{ run, ev }` |

`control:*` (Settings: other apps using Kea) is unchanged. `kea-control:req` / `kea-control:res` are gone
(`tools:window:*` replaces them).

In the window these are `api.tools` and `api.engine` (`src/lib/api/tools.ts`,
`electron/core/ipc/tools.preload.cjs`, `engine.preload.cjs`).

## 8. Prompts
`systemFor()` in `src/lib/assistant.ts`: the core prompt is `core.md` plus the editor's own guides. School's two files
(`academic.md`, `classes.md`) are added only when the person has classes (`hasClasses`), `academic.md` only in a
document. In Stage 4 they become the School pack's `prompts` with the same rule.
