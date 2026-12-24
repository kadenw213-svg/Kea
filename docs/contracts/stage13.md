# Stage 13: organizations in Kea

What Work builds against now that an organization lives in its owner's Kea and KeaS is retired. If the code and this
file disagree, the code is right and this file gets fixed in the same commit.

## 1. Where things are

| Part | File |
|---|---|
| The org engine and payroll, moved from KeaS 0.11.0 unchanged but for import paths | `packs/work/main/engine/` (`org/`, `server/`, `shared/`, `web/`, `hub/lib/`) |
| Their tests, moved with them | `packs/work/test/engine/` |
| One organization per folder; every call to one | `packs/work/main/host/orgHost.cjs` |
| What may reach an organization, by where the call comes from | `packs/work/main/host/gate.cjs` |
| This Kea's side of the relay; taking in the queue | `packs/work/main/host/relay.cjs` |
| The standby copy and the staff page's three calls | `packs/work/main/host/standby.cjs` |
| The staff page (plain HTML, CSS and JS; no build step) | `packs/work/main/staff/` |
| The payroll vault beside the organization | `packs/work/main/host/vault.cjs` |
| Payroll's window and the at-this-PC confirmation to finalize | `packs/work/main/host/payrollWindow.cjs` |
| Export and import (moving to another PC) | `packs/work/main/host/transfer.cjs` |
| The page's bridge: which organization is where | `packs/work/main/hubOrg.cjs` |
| Work's one AI tool | `packs/work/main/tools.cjs` |
| The Kea account server's side (relay, standby, queue, the page's address) | KeaC `server/work.mjs`, `docs/protocol.md` section 10 |

Data, per organization: `<profile>/packs/work/orgs/<org id>/` holds `org.db` (the engine's tables plus the host's:
`host_people`, `host_links`, `host_conflicts`, `host_meta`, `host_audit`), `org-data.key`, `identity.pem` and
`payroll/payroll-vault.db` (with `payroll/Exports/`). One engine instance per database. The organizations this account
joined on other PCs are a list of ids in `<profile>/packs/work/joined.json` and nothing else.

Roles are the engine's: Owner, Admin, Manager and Member, plus the organization's own. The person at the PC is the
owner: the Kea account signed in when the organization was set up (setting one up needs a Kea account, because that
is how staff reach it).

## 2. How a call reaches an organization

- **On this PC** (the page, `hubOrg:call`): `gate.checkWindow`, then `orgHost.callLocal` as the owner.
- **Staff with Kea**: their Kea posts `{ method, path, body }` to the account server's `POST /v1/work/orgs/:id/call`.
  The account server says who they are, passes the call down the owner's Kea's waiting request
  (`GET /v1/work/host/calls`), and passes the answer back as `{ online: true, answer: { status, body } }`. It stores
  nothing of either. The owner's Kea runs it through `gate.checkRemote` and the engine as that person.
- **Staff without Kea**: the staff page at `<account server>/w/<handle>/`, served from this Kea's `main/staff/`
  through the same relay, under a content policy that allows only that address. Sign-in is a personal link
  (`#k=<key>`, never sent to a server by the browser) plus a 6-digit PIN a manager made (Settings → Staff access);
  this Kea keeps only hashes. The page has three calls: `api/me`, `api/clock`, `api/time-off`.
- **Joining**: a join code is the organization's 8-letter handle followed by the engine's 12-character code. Kea asks
  the account server which organization the handle names (`GET /v1/work/find`), then sends the engine's code through
  the relay.

Not built: signing in to the staff page with a Kea account. People with a Kea account use Kea.

## 3. While the owner's PC is off

- The owner's Kea pushes a standby copy (`standby.buildStandby`) a few seconds after the schedule, the people or a
  punch changed, and every six hours: the organization's name and time zone, the clock's rules, the kinds of time
  off, the published schedule (only when the organization shows it to everyone), each person's own shifts and
  whether they're clocked in, the staff links' PIN checks, and the staff page's files. It is built field by field
  from named columns; the account server refuses a copy whose keys name pay or tax.
- The account server answers reads with the person's own part of the copy and "Your manager’s computer is offline."
  A clock punch, an availability answer and a time-off request are stamped with the account server's time and
  queued; the person is told "Saved. Your manager’s computer is offline, so this is sent to it when it’s back on."
- When the owner's Kea is back it takes the queue in order (`orgHost.applyQueued`): each item goes through the same
  route as a live one with the clock set to its stamp, so the same checks apply. What is refused, and a punch older
  than one already recorded for that person, becomes a row in `host_conflicts`: a to-do for whoever approves
  timecards, listed in Time → Everyone ("Sent while this computer was off"). Items are acknowledged as they are
  taken in and never applied twice.
- The copy is deleted 14 days after the owner's Kea was last connected; from then nothing more is queued. What was
  queued before is still delivered (kept 90 days).
- With an organization on this PC, Kea stays in the notification area and starts with Windows
  (`work.background`, on by default).

## 4. Payroll

- Payroll code is the vault from KeaS, unchanged. `run.mjs` refuses to finalize unless the year's tax and labor
  tables are verified, and the bank file needs a finalized run. Tables are marked verified only by a person editing
  `engine/shared/tax` and `engine/shared/labor`.
- The vault runs only while Payroll's window is open, on `127.0.0.1` at a free port, and answers only a session made
  in this process after the person typed the vault's passphrase (signed in with a token from the organization's own
  `identity.pem`). Hours and pay codes are read from the engine in this process; finalized stubs go back the same way.
- `gate.cjs` refuses the pay feed, publishing stubs and anything under `payrun`, `payroll` or `vault` from the relay,
  the staff page, the queue, the page's bridge, AI tools and pipelines. KeaC refuses the same paths before asking.
- Finalizing: the request is held by `payrollWindow.cjs` until the person confirms in a dialog Kea shows itself.
  Work's tool `work_payroll` only reads whether payroll is set up, and answers anything else with the rule.
- SSNs and bank details are in the vault only, sealed with its passphrase. They are not in `org.db`, the standby
  copy or the notes vault.
- `packs/work/test/payrollSafety.test.mjs` tries each route against a real vault on the real (unverified) tables.

## 5. Moving an organization

Settings → This computer → Advanced. "Move to another computer" writes one `.keaorg` file (the database, the keys
and the vault, each with its hash), renames the folder here to `<id>.moved-<date>-…` and tells the account server it
left. "Save a backup copy" writes the file and changes nothing. Work → Set up an organization → Advanced → Import
brings a file in; a damaged file, or an organization already on the PC, changes nothing. Staff keep their codes,
links and PINs.

## 6. What went

`orgPipelines.cjs`, `pipelineKeas.cjs`, `OrgRunnerPcs.tsx`, `orgApi.ts`, `PipelineAsk.tsx` and `ApprovalCard.tsx`
(an organization has no pipelines of its own any more); the core hooks they filled (`setWorkEvents`,
`setOrgLinks`); Work's use of joined KeaS servers and of organizations hosted on the account server (join links,
the hosting application, the server notes). Payroll's pages are rebuilt with `node scripts/work-payroll-web.cjs`.

Still in the core, because Kea cloud's sync choices, team folders, shared context folders and Connections read
them: `core/account/orgs.cjs`, `core/connect/servers*.cjs`, `core/account/teamFolders*.cjs`. Team folders don't work
for an organization in Kea yet (files don't go through the relay).
