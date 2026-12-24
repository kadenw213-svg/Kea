# Stage 9: School on the core

What School's class sync, its notes in the vault and its AI calls build against. If the code and this file disagree,
the code is right and this file gets fixed in the same commit.

## 1. Where things are

| Part | File |
|---|---|
| The access order (api, connector, page as text, vision) | `electron/core/logins/ladder.cjs` |
| One plain call on Codex, Gemini CLI or Antigravity CLI, through the adapter | `electron/core/engine/engineChat.cjs` |
| A pack's own data moves | `electron/core/dataMoves.cjs` (`packMoves`), `packs/<id>/main/moves/NNNN-name.cjs` |
| First run of a Kea installed for one pack | `electron/core/app/firstRun.cjs` |
| The site adapters: D2L, Canvas, any other site | `packs/school/main/sync/adapters.cjs` (`d2lAreas.cjs`, `canvas.cjs`) |
| Answers as entries; dated lines of a text | `packs/school/main/sync/normalize.cjs`, `extract.cjs` |
| The sync of one class and one site; snapshots | `packs/school/main/sync/sync.cjs` |
| The sync on this PC: the job, the vault build | `packs/school/main/sync/live.cjs` |
| Linking a class site as a Connect | `packs/school/main/sync/link.cjs` |
| The side-by-side check against the class database | `packs/school/main/sync/compare.cjs`, `sideBySide.cjs`, `scripts/school-sync-compare.cjs` |
| A class as a project with linked notes | `packs/school/main/classVault.cjs` |
| School's move 1 | `packs/school/main/moves/0001-classes-in-vault.cjs` |

## 2. The access order

```
createLadder(rungs, { timeoutMs = 45000, retries = 1, waitMs, onStep, sleep })
  rungs: { api?, connector?, page?, vision? }   each async (want) → value; null or undefined: nothing there
ladder.read(want, { image?, only?, timeoutMs? }) → { ok, rung, value, tried: [{ rung, why }] }
```
- Always in the order api, connector, page, vision. The first rung that answers wins.
- `vision` runs only for a read with `image: true`: text is never read by looking at it.
- A timeout, 408, 429 or 5xx is tried once more; anything else passes to the next rung.
- Packs reach it as `api.ladder` (the pack API).

## 3. A site adapter

```
adapter: { id, areas, match(home), classes(t) → [{ ou, code, name, url }],
           rungs(t, cls, area) → { api?, page? }, entries(area, value, cls, t) → entries }
t (the reader for the signed-in site): { home, platform, getJson(rel) → { status, data }, open(url) → { title, url, text, links } }
```
- An adapter never signs in and never fetches by itself: it is handed `t`. In Kea that is the class-site browser; in
  tests and the side-by-side check it is recorded answers.
- `d2l`: the data API for each area; an area the API refuses (403/404) is read from its own page as text.
  `canvas`: Canvas's API through `canvas.cjs` (`withReader`). `general`: the class's page and the pages it links to
  on the same site that look like its work, as text, their dated lines read by code.
- `pick(home, platform)` chooses: the platform saved at setup, else by address, else `general`.

An entry: `{ key, area, kind, title, date, time, opens, closes, points, url, text, rubric, files, modified, stamp }`
(`normalize.cjs`). `kind` uses the scan engine's kinds. `stamp` is a fingerprint of the rest.

## 4. The sync

- `syncClass({ adapter, t, cls, before, ladder, detail?, maxDetails = 40, areas?, now })` →
  `{ snapshot, areas: [{ area, rung, state: 'same' | 'changed' | 'none' | 'failed', … }], details, detailsLeft, changed }`.
- Only what changed is read again: an entry whose stamp is as before keeps what was read for it (its `detail`); an
  area with nothing changed is left exactly as it was; a snapshot is written only when it differs.
- An area that failed keeps its last entries. A calendar date already past that the site no longer lists is kept.
- Snapshots: `<profile>/packs/school/profiles/<site>/sync/<CODE>.json` (`{ v: 1, code, ou, adapter, home, areas }`).
- The job `class-sync` (every 6 hours, and 3 minutes after School starts) syncs every signed-in site. It never opens
  a sign-in window, runs no AI, and does not run on a follower device or in a shared-Claude worker.
- The class database is still the calendar's source. The sync runs beside the scan until the side-by-side check
  passes on real classes.

## 5. Classes in the vault

- Each class is a project: `<School workspace>\<CODE>\` with `.kea-project.json`
  (`{ name, kind: 'personal', exclude, school: { code, site, courseId } }`).
- Notes (`by: kea`, each with its sources and dates): `assignments/…` (due, instructions word for word, rubric, files,
  guide), `rubrics/…`, `readings/…`, `pages/…` (class documents and site pages as text, announcements),
  `schedule/schedule`. Notes link to each other with `[[id|title]]`.
- Built from the class database and the sync's snapshot by one writer (`createClassVault(...).build`). A build that
  changes nothing writes nothing. A note the student deleted stays deleted; a note that is `by: you` is never
  overwritten; the brief is replaced only while the student hasn't edited it. State: `.kea-vault\school.json`.
- Study sets, attempts, lessons and mastery stay in the pack's own data folder.
- School's move 1 keeps a copy of every class database and writes `packs/school/vault.json` (`build: 'pending'`);
  School builds the notes 8 seconds after it starts, after each sync, and when a scan changes a class database.

## 6. A pack's data moves

`packs/<id>/main/moves/0001-name.cjs`, numbered within the pack, the same shape as the core's. They run after the
core's, are recorded in `migrations.json` with `pack: '<id>'`, get the same backup first, and may touch only
`packs/<id>/` in the profile. A profile moved by a newer version of the pack leaves that pack's moves alone.

## 7. Linking a class site

- `ctx.connectors.add({ id, kind, label, status(), matches(input), connect(input, run) })`: the core's connect run
  (`connectFlow.connect`) asks each pack connector first; one that says the request is its own links it (route
  `'pack'`), with the same lines and answer as every other route. `run`: `{ emit, line, onStop }`.
- School's `class-site` connector saves the address (https only), signs in through the class-site window and starts
  the sync. Kea never makes a school account.
- A class site's password is in the password vault (`vault.secretFor(host, username)`); `school.bin` keeps the host,
  user name and form fields with `vault: true`. A sign-in the vault can't take stays in `school.bin` as before.

## 8. School's AI on every engine

- `engineChoice.route()`: `kea-account` → `kea`; `claude-code` → `plan`; `api` → `api` or `own`; `codex`,
  `gemini-cli`, `antigravity` → `own`, with the model `own:@<engine>:<model>` (`auto` for the program's default).
- `ownAi.chat` sends such a model to `engineChat.chat`: one adapter run with `tools: 'none'`, the conversation written
  out as one message, the answer and its usage in Anthropic's shape. No Kea Plus check: it is the person's own
  program. The adapter records the usage under the caller's feature.
- Class scans do not run on those three (`ownRoute.viaEngine()`): they stay on the Kea account's scan or the person's
  Claude plan. Lessons, questions, marking, concept maps, guides and made classes do.

## 9. First run for one pack

`--for=<pack id>` on the command line, `KEA_FOR`, or `"for"` in `electron/buildConfig.json`. On a profile's first
start with it: the pack is turned on and the window opens its workspace once (`firstRun.open`, cleared by the
window; `firstRun.done` stays). School shows its own setup there when no class is linked.

## 10. The side-by-side check

`node scripts/school-sync-compare.cjs --profile "<a copy of a Kea profile>"` reads the class databases and, for
each class, the class site's answers the daily check saved (`scholar/data/digests/kea-precheck/<day>/`) or the
sync's snapshot, plus the class documents' saved text. It fetches nothing and writes nothing in the profile. A class
matches when no graded work is missing and no date differs. Exit code 0: every compared class matches.
