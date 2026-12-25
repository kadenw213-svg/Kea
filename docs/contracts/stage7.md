# Stage 7 contract: tools the AI builds and saves, connection limits and caps, gap reports

Main-process half. The window's Connections place (Stage 5) shows and changes what is described here through
`window.api.savedTools`, `window.api.connectionLimits` and `window.api.gaps` (`src/lib/api/savedTools.ts`, section 6).

The point: when Kea has no tool for a request, the AI writes one, Kea tests it in a sandbox, and from then on every
chat on every engine has it. Nothing has to be connected or explained again.

## 1. A saved tool

One folder per tool in the vault's `_tools` (`<vault root>/_tools/<id>/`, the vault root being `spaces.homeHere()`;
it syncs with the vault like any other file):

| File | What it is |
|---|---|
| `tool.json` | `{ id, title, description, input_schema, effect, hosts[], connections[], cost?, version, savedAt }` |
| `index.mjs` | `export default async function (input, kea) { … }`: returns text (or a value, sent as JSON) |
| `test.mjs` | `export default async function ({ run, assert, mock, kea }) { … }`: must call `run` at least once |
| `README.md` | written by Kea from the manifest, for a person reading the folder |
| `data/` | the tool's own files (the only place it can write, besides a scratch folder per call) |
| `previous/` | the version before the last edit |

Rules Kea checks before anything runs (`saved/store.cjs` `check`): the id is `a-z`, digits and `_`, 3 to 48
characters, and not the name of one of Kea's own tools; the description is at least 20 characters (later chats find
the tool by it); `effect` is one of the gate's five; `hosts` are host names or `host:port` (no wildcards over a
whole TLD); a tool that spends money through a connection states `cost`, the most one call can cost in dollars; the
code has no `import` or `require` and both files have `export default`.

A tool is **ready** on a PC once its test passed on that PC (`core/saved-tools/tested.json` in the profile holds a
hash of manifest, code and test). A folder that arrived by sync, or was changed by hand, is **untested** until Kea
has run its test here, and is not offered to any chat before that. **failed**: its test fails here. **broken**: the
folder can't be read as a tool.

## 2. The sandbox and the bridge

Tool code runs in a hidden Chromium page (`saved/sandbox.cjs`): `sandbox: true`, context isolation, no Node, its
own in-memory session, every request the page makes cancelled, a dead proxy, WebRTC off, permissions, navigation
and new windows denied. (The packaged app has Electron's run-as-Node fuse off, and Node's permission model doesn't
limit the network, so a Node child process was not an option.) About 90 ms a call; a call that runs too long is
stopped.

The page has one way out: `kea`, which is `window.__keaBridge.call(op, json)` → the main process
(`saved/bridge.cjs`). Everything is decided there, not in the page:

- `kea.fetch(url, { method, headers, body, connection })` → `{ status, ok, headers, body, text(), json() }`.
  Only the tool's declared hosts (redirects checked again), https only, plain http to this PC only. A tool whose
  effect is `read` can send GET and HEAD only. `connection: "<name>"` signs the request in the main process with
  that saved key or sign-in: the connection must be declared in `tool.json` and be allowed for that host, the tool
  never sees the secret, and the secret is replaced by `[secret]` if a service echoes it back. `set-cookie` is
  dropped. At most 60 requests a call.
- `kea.files.read|write|list|remove(path)`: the tool's own folder to read, `data/` and `scratch/` to write; real
  paths are checked, so a link or junction out of the folder is refused.
- `kea.spent(usd)`: what the call really cost (otherwise the manifest's `cost` is counted).
- `kea.log(text)`.

In a test, `mock(match, answer)` answers requests whose URL contains `match`. A tool that isn't `read` makes no
live request during its test at all (it must mock), so a test never sends, posts or pays.

## 3. The tools

In every ordinary chat and background job (not in pipeline runs, grading, connect runs, or scopes limited to one
file), on every engine, through the one registry and the gate:

| Tool | Effect | What it does |
|---|---|---|
| `save_tool` | write-local | checks, runs the test in the sandbox, keeps the folder; refused with the test's failure otherwise |
| `edit_tool` | write-local | changes any part; tested again; the old version goes to `previous/` and stays in use if the new one fails |
| `list_saved_tools` | read | every saved tool and its state |
| `remove_tool` | write-local | removes the folder |
| a saved tool | its own | `source: 'saved'`, `host: 'sandbox'`, `needs`: its connections, `cost` |
| `connection_limits` | read | what each connection may do, its cap and what is left |
| `set_connection_access` | public | asks the person to let a connection do more (or less) |
| `set_spending_cap` | spends-money | asks the person to set a cap where there is none |
| `report_gap` | read | the AI notes what it couldn't do and what was missing |

Saved tools are found with `find_tools` like any other (engines with their own tool search get them by name).
`find_tools` tells a chat that may write tools to write the missing one instead of answering that it can't be done.
An engine with the lean list has never seen `save_tool`, so a search that finds nothing answers with `save_tool`
whole (its description and input) and how to run it (`use_tool` when it isn't in the engine's list); a search that
finds other tools says in one line where to go when none of them does it.
A saved tool never shadows one of Kea's own: Kea's come first and the name is refused at save.

The gate treats a saved tool as it treats every tool, by its declared effect: `public` and `spends-money` ask the
person (or run on the person's own typed request, as Stage 2 says); the bridge then holds the code to what it
declared.

## 4. Connection limits and caps (`connect/caps.cjs`, `core/connection-limits.json` in the profile)

Per connection name: `may` (`read` | `change` | `public`) and `cap` (`{ usd, per: day | month | total }` or none).

- **Least access.** The first saved tool that uses a connection sets `may` to what that tool needs (a tool that
  only reads: `read`). The AI and Kea can only ever lower it. Raising it is the person's: `set_connection_access`
  asks them in the chat, Connections changes it directly. A connection no saved tool uses and nothing was said
  about keeps what it could do before Stage 7 (`public`), so nothing that worked stops working.
- **The gate refuses** (`gate.cjs`, `o.limits`): a `write-external` call when a connection it needs may only
  read; a `public` or `spends-money` call unless it may `public`; a `spends-money` call through a connection with
  no cap, or whose remaining amount is less than the call's `cost`. Over the cap is refused without asking.
- **A cap is set once, by the person.** `set_spending_cap` works only where there is no cap and asks the person
  (the ask shows the amount); changing or removing a cap is done in Connections only. Each call that spends is
  counted (`kea.spent` or the record's `cost`) in the cap's period.

## 5. Gap reports (`tools/gaps.cjs`, `core/gaps.json` in the profile)

A gap is `{ wanted, missing, need: tool | connection | access | other, tools[], engine, model, kind: chat | job }`.
It is recorded when the AI calls `report_gap`, or by itself when a chat's or job's answer says it couldn't do what
was asked (not when the run errored or was stopped, the AI already reported, or a tool was saved in that run). The
same gap within a day is kept once. The last 300 stay on the PC.

Sharing with Kea's developer:

| Who | What goes |
|---|---|
| the owner's account | every gap, as written |
| everyone else, setting `assistant.gapReports` on (off by default) | the gap with emails, links, file paths, numbers and handles taken out (`tools/scrub.cjs`, the same rules as `src/lib/problemScrub.ts` and KeaC) |
| everyone else, setting off | nothing; the gap stays on the PC |

Sent as `POST /v1/ai-reports` `{ category: 'gap', request, problem, need, place, model, tools }`, only when signed
in and the Kea account lists the feature `gapReports` (KeaC 0.42). An older KeaC is never sent one; an older Kea
sends none; both ways nothing breaks. KeaC keeps the owner's as written (`from_owner`), cleans everyone else's
again, and lists gaps apart from problem reports in the owner console ("What Kea couldn’t do").

The window's automatic "the AI said it can’t" problem report (0.137) is gone: that case is a gap now.

## 6. The window's API (for Stage 5)

`src/lib/api/savedTools.ts` has the types and typed helpers.

```ts
api.savedTools.list(): SavedTool[]              // id, state, stateWords, title, description, effect, hosts,
                                                // connections, cost, version, savedAt, problem, folder
api.savedTools.remove(id)
api.savedTools.retest(id): SavedTool | null     // run its test again on this PC
api.savedTools.onEvent(cb)                      // { type: 'changed' }

api.connectionLimits.list(): ConnectionLimits[] // name, may, cap, spent, left, capSetAt, last[]
api.connectionLimits.get(name)
api.connectionLimits.set(name, { may?, cap? })  // the person's own change; cap: null removes it
api.connectionLimits.onEvent(cb)                // { type: 'changed' }

api.gaps.list({ since?, limit? }): { gaps: Gap[], sharing: 'owner' | 'optin' | 'off' }
api.gaps.remove(id)
api.gaps.onEvent(cb)                            // { type: 'gap', gap }
```

What the Connections place has to show (nothing in the current window shows any of it; the AI's tools above are
the only surface until then):

1. **Saved tools**: each tool's title, what it does, state in words, the hosts it calls and the connections it
   uses; Remove; Test again (for a failed or untested one); Open folder.
2. **Per connection**: what it may do (read / change / send, post and delete) and its spending cap with spent and
   left; the person changes both here.
3. **What Kea couldn’t do**: the gaps list (what was wanted, what was missing), Remove, and whether they are shared
   (the `assistant.gapReports` setting, which today is in Settings → AI → Advanced).
4. Asks for `set_connection_access` and `set_spending_cap` arrive as ordinary gate asks (`tools:ask`); they need
   nothing new.

## 7. Tests

- `test/tools/saved.test.mjs`: validation; sandbox escapes (files outside the folder incl. links, hosts outside
  the list incl. look-alikes and redirects, secrets); a probe page run in the real sandbox (direct fetch, XHR,
  WebSocket, workers, frames, navigation: nothing reaches a local server); save → find → call; edit and remove;
  synced and hand-changed folders; connections, least access, caps.
- `test/tools/gaps.test.mjs`: what counts as "couldn't", the three sharing modes, the scrubs agree.
- `test/engines/conformance.test.mjs`: on every engine, a tool saved in one chat is used from another.
- `test/tools/registry.test.mjs`: the gate's refusals for limits and caps.
- `test/compat/cell.mjs`: a gap report against the current and previous KeaC.
- The sandbox tests start one Electron (`test/tools/sandboxClient.mjs`); without one they are skipped.
