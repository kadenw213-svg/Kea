# Stage 8 (built early): Connect does the setup itself

What every Connect button, and the AI's `connect_service`, build against. If the code and this file disagree, the
code is right and this file gets fixed in the same commit.

## 1. Where things are

| Part | File |
|---|---|
| The one connect flow (routes, the sign-in window, IPC) | `electron/core/connect/connectFlow.cjs` |
| The agentic run and its tools (`connect-agent` family) | `electron/core/connect/connectAgent.cjs` |
| The password vault (one store, encrypted on the PC) | `electron/core/logins/vault.cjs` |
| Kea's script in every Kea browser page (typed sign-ins, Kea's line) | `electron/core/logins/browserPreload.cjs` |
| Signing up, handing over, outlining, in a Kea browser tab | `electron/core/logins/keaBrowser.cjs` |
| `window.api.connect` | `electron/core/ipc/connect.preload.cjs` |
| The window's side: `startConnect`, `useConnect` | `src/core/connect/connectFlow.ts` |
| The button, the one line, the result, "Enter a key by hand" | `src/core/connect/ConnectRun.tsx` |

Packs use `ConnectRun` and `startConnect` from core; core's connect code imports no pack.

## 2. The flow

`connect(input, { emit, id })` → `{ ok: true, route, connection, words, mcp? }` or
`{ ok: false, error, stopped?, needs?: 'own-ai', needsKey?, link?, switchTo? }`. It never throws. (A route's own
`needsPurchase` never reaches the caller: `connect` offers the purchase itself, `docs/contracts/stage15.md`, section 10.)

`input.engine` (an AI program Kea runs on) is route `engine`: `electron/core/engine/setup.cjs` installs the program,
signs it in and checks it (docs/contracts/stage3.md, 3C). Its sign-in is an agent run with `service.kind: 'signin'`
(feature `setup:engine`): no key to save, ended by the program saying it is signed in, with the extra tool
`connect_needs_plan` (a sign-in run buys nothing: `connect_checkout` is refused in it).

`input`: `{ service }` (a service in `keyServices.cjs`, by id or name), `{ mcpUrl }`, `{ oauth: <preset> }`,
`{ id }` (sign in again), or `{ site: { host, keyPage?, docs?, kind?, headerName?, paramName? }, label }` for a
service Kea has no entry for. Also `name` (the connection name a step looks for), `why`, `again` (a new key for one
that is connected).

The route, in order (`plan()`, pure):

1. **already**: it is connected; nothing opens.
2. **oauth**: the consent page opens in a Kea browser window. Kea signs in from the vault when the page asks,
   outlines Allow for the person's one click, and catches the answer on this PC. Google's sign-in opens in the
   person's own browser, because Google refuses a browser inside an app.
3. **mcp**: the server's tools are read; a sign-in uses the same window as 2; a key of a service Kea knows is got by
   route 4 first.
4. **agent**: the chosen engine works the service's own site in a visible Kea browser window. It needs the person's
   own AI: on Kea's included AI the result is `needs: 'own-ai'` and the by-hand way is offered.

Events while it runs (`emit`, and `connect:event` to the window): `{ type: 'line', text }`,
`{ type: 'waiting', text }` (the one thing Kea needs the person for), `{ type: 'ask', ask, question }` (answered with
`connect:answer`; today only the email to open an account with).

## 3. What the engine can and can't do

The run's chat is `connect:<id>` and is offered the `connect-agent` family alone (`alone: true` in the registry: no
other tools, and the window isn't asked). Its AI use is recorded under the feature `connect:agent`.

- It reads pages as text with numbered controls, and clicks and types by number.
- **Passwords:** `connect_sign_in` fills the saved sign-in; `connect_sign_up` fills the person's email and a password
  from the vault's generator, saved at once. The engine never types into a password box and never sees one.
- **Keys:** every key-like value on a page reaches the engine as `[secret N]`. `connect_save_key { secret: N }`
  hands the value to the connections store inside the main process.
- **Codes and links (Stage 15, `stage15.md` section 3):** `connect_verify` enters the code the site emailed (read
  from the person's connected email), opens its "confirm your email" link, or keeps an authenticator the site
  offers (`what: "setup"`) and types its codes. The engine never sees a code, a link or a secret.
- **Only the person:** `connect_hand_over` (a "prove you're human" check, a consent). Kea outlines that one thing and
  waits. A first sign-in to an account Kea has no password for is handed over too, and what the person types is kept
  in the vault; so is a code when Kea has no mailbox to read.
- **Pays only after the person approves** (2026-12-25; `docs/contracts/stage15.md`, section 10): a click named like
  paying, buying or subscribing is refused to the AI by the browser itself (`keaBrowser.acts`), for every run. When a
  key needs a paid plan, or a route answers `needsPurchase`, the run gets the checkout ready and calls
  `connect_checkout`: the person gets the approval card, and only their own press on Approve buys it.
- A wait for the person lasts at most four minutes per call and comes back "not yet"; the engine calls again.
  (Claude Code ends a tool call that stays silent for 300 s.)
- What worked goes to the site's memory (`_sites`), without secrets, and is given to the next run.

## 4. Checks

- `test/connect/connect.test.mjs`: routes, hiding secrets, which chat gets the tools, no steps or links in the window.
- `test/connect/connect-electron.test.mjs`: the whole flow in real windows against `fixtures/fakeService.cjs` with the
  scripted engine `fixtures/standinEngine.cjs` (no AI). `CONNECT_SHOTS=<folder>` keeps a picture of each step.
- Development copies only (never an installed Kea): `KEA_CONNECT_STANDIN=<module>` stands in for the engine,
  `KEA_CONNECT_FAKE_SITE=http://127.0.0.1:<port>` sends every service's site to the stand-in, beside the existing
  `KEA_KEYCHECK_FAKE` and `KEA_BROWSER_ALLOW_LOCAL`.
- By hand, with the owner's agreement: `electron.exe test/connect/fixtures/connectElectron.cjs real` runs the sign-up
  with a real engine against the stand-in site only.
