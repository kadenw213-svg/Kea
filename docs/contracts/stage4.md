# Stage 4 contract: packs, in place

What agent A (the pack loader and pack API; School and Personal moved into packs; the data move) and agent B (Work
and Pipelines moved into packs; `core/dates`; Settings › Packs) build against. Plan: Kea Suite
`plans/kea/rethink/build-plan.md`, sections 1.2, 1.3, 2 and Stage 4.

If the code and this file disagree, the code is right and this file gets fixed in the same commit.

**This stage moves code. It changes no behaviour of a pack that is on.** School on looks and works as in 0.200.

## 1. What a pack is

A folder `packs/<id>/` with a `pack.json`. Built into the app for now; on or off by one switch.

```
packs/<id>/
  pack.json             the manifest (data only: section 2)
  main/pack.cjs         the main-process entry (section 3; the manifest's "main" names it)
  main/*.preload.cjs    its halves of window.api (joined into electron/preload.cjs by scripts/preload.cjs)
  ui/index.tsx          the window entry (section 4)
  ui/…, lib/…           its screens and its own code
  prompts/*.md          what it adds to the AI's instructions
  resources/            real files it needs on disk beside the app (School's scan engine and skills): shipped
                        unpacked, found with ctx.resources(...parts)
  test/**/*.test.mjs    its tests (scripts/test.cjs runs test/ and packs/*/test/)
```
(School's and Personal's existing tests stayed under `test/`; `scripts/boundaries.cjs` knows which folders there are
School's. New pack tests can go in the pack's `test/`.)

The four rules (`scripts/boundaries.cjs`, unchanged):
1. Core and editors import nothing from `packs/`.
2. A pack imports only its own folder and the pack API: `electron/core/packs/api.cjs` (or files under
   `electron/core/packs/api/`) and `src/core/packs/api/*`. No pack imports another.
3. Core names no pack's file another way. The loader finds packs by listing `packs/*/pack.json`; the build lists
   `packs/**`. Neither names a pack.
4. A pack's tests are in its folder; a core test reads no pack's file.

### Ids, switch and data
| | |
|---|---|
| Ids | `school`, `work`, `pipelines`, `personal` |
| The switch | setting `packs.<id>.on` (boolean). Not set: the manifest's `defaultOn`. |
| Machine data | `<profile>/packs/<id>/` (`ctx.dataDir()`); made when first asked for |
| Its settings | keys starting with one of the manifest's `settings.keys` prefixes |
| Turning off | `unload`: its places, screens, home cards, tools, prompts, jobs, IPC handlers and timers go at once. Nothing is deleted. |
| Deleting its data | only while off: `<profile>/packs/<id>/` and its settings keys. Files it filed in a workspace or the vault stay. |

The settings the switch replaces (`scholar.enabled`, `modes.school`, `modes.personal`) are read once by data move 4:
it writes `packs.school.on: false` when School was off (on is the manifest's default, so nothing is written for it) and
`packs.work.on: true` when `modes.work` was on. The old keys are left in the profile untouched (an older Kea on another
PC still reads them); nothing in this Kea reads them. `areas.auto` is gone. Until Work is a pack, Work keeps
`modes.work`, `modes.asked` and `modes.autoSeen` (src/lib/modes.ts, autoModes*.ts: B's to delete).
A pack is never turned on behind the person's back. Two things turn one on: its switch, and going to one of its places
by name while it is off ("Open School" in Connections, "Go to Calendar" in the command palette: `goPlaceOn`).
The switch is a setting, so whoever changes it (Settings, the workspace's ⋯ → Turn off, `packs:op set`), the loader
follows (`settings.onChange`).

## 2. `pack.json`

Everything in it is data; the code that goes with an entry is in the pack's entries (sections 3 and 4), found by `id`.

```jsonc
{
  "id": "school",                       // folder name; small letters, digits, dashes
  "name": "School",
  "version": "1.0.0",
  "needsCore": ">=0.201.0",             // Kea's version; a pack that needs a newer Kea is listed, off, with the reason
  "about": "Classes from your class site, the calendar, study and hand-in.",
  "defaultOn": true,
  "main": "main/index.cjs",             // optional
  "ui": "ui/index.tsx",                 // optional
  "workspace": {                        // optional: its premade workspace (section 5)
    "name": "School", "icon": "GraduationCap",
    "title": "School: your classes, study and school files",
    "tabs": ["home", "school", "files"],  // the workspace bar: core places (home, files, studio, sessions) and its own
    "plain": true                         // no pipelines, sessions, shell or file tools for the AI here
  },
  "screens": [{ "id": "scholar" }],     // tab kinds it draws (Tab.kind); the component is in the window entry
  "places": [                           // where it shows in the app's navigation
    { "id": "school", "label": "Classes", "in": "workspace", "key": "3" },
    { "id": "calendar", "label": "Calendar", "icon": "CalendarDays", "in": "rail", "key": "2", "title": "Calendar: classes, shifts and your own events" },
    { "id": "notifications", "label": "Alerts", "icon": "Bell", "in": "rail-end", "title": "Alerts: news from your classes, Kea and your account" }
  ],
  "homeCards": [{ "id": "continue-study", "slot": "continue" }],
  "tools": ["school"],                  // the tool families its main entry registers (for Settings › Packs to list)
  "prompts": [
    { "id": "academic", "file": "prompts/academic.md", "when": "classes && editor == 'document' && !lean" },
    { "id": "classes", "file": "prompts/classes.md", "when": "classes && !lean" }
  ],
  "settings": { "sections": ["scholar"], "keys": ["scholar.", "study."] },
  "jobs": [{ "id": "daily-check", "about": "Checks your class sites each day." }],
  "connectors": [{ "id": "class-site", "kind": "login", "label": "Your class site", "optional": false }],
  "contextKinds": [{ "id": "assignment", "label": "Assignment" }],
  "dates": true,                        // it publishes dated items (section 6)
  "modes": ["worker"],                  // ways Kea can start without its window that this pack runs (section 3)
  "data": { "machine": true }           // it keeps data in <profile>/packs/<id>/
}
```

- `places[].in`: `workspace` (a tab of its workspace's bar), `rail` (below the workspaces), `rail-end` (bottom group,
  above Feedback). `key`: Ctrl+that digit.
- `prompts[].when`: a small expression over facts the chat knows, checked by `src/core/packs/when.ts`:
  names, `'text'`, `==`, `!=`, `!`, `&&`, `||`, brackets. Facts: `editor` (the open editor's noun: `'document'`,
  `'presentation'`, `'spreadsheet'`… or `''`), `lean`, `workspace` (the showing workspace's pack id or `''`), and
  each fact a loaded pack's window entry provides (`facts`, section 4; School gives `classes`).
  An unknown name is false. A prompt's place in the system prompt is fixed (after the core's, in manifest order), so
  prompts stay cached.
- The loader refuses a manifest with an unknown field type, a wrong id, or two packs claiming the same screen id,
  place id, home-card id, context kind or connector id, and says which.

## 3. Main process: `electron/core/packs/`

| File | What |
|---|---|
| `manifest.cjs` | `read(dir)`, `check(json)`: a manifest made whole, or an Error in plain words |
| `loader.cjs` | finds packs, loads and unloads them, the switch, IPC |
| `api.cjs` | **the pack API**: the only core file a pack's main code requires |

### A pack's main entry
```js
// packs/<id>/main/pack.cjs
module.exports = {
  activate(ctx) { … },     // register everything; may be called again after deactivate
  deactivate(ctx) { … }    // optional: stop what ctx can't stop for it (child processes, hidden windows)
};
```

### `ctx` (also `require(api).pack('<id>')`, the same object, usable at the top of any of the pack's files)
| | |
|---|---|
| `ctx.id`, `ctx.manifest` | |
| `ctx.dataDir(...parts)` | `<profile>/packs/<id>/…`, the folder made |
| `ctx.resources(...parts)` | a path inside the pack's `resources/` folder as real files (in an installed Kea: `resources/packs/<id>/resources/`) |
| `ctx.ipc` | `handle`, `on`, `once`, `removeHandler`, `removeListener`: `ipcMain`'s, remembered and removed on unload |
| `ctx.timers` | `setInterval`, `setTimeout`, `clearInterval`, `clearTimeout`: cleared on unload |
| `ctx.onUnload(fn)` | run on unload, last added first |
| `ctx.tools.add(record)` → remove | a registry record (`stage2.md`); taken out on unload |
| `ctx.jobs.add({ id, every, at?, run })` → stop | a background job; `every` in ms. Stopped on unload. Listed by `packs:op list` |
| `ctx.dates.provide(fn)` → remove | its dated items (section 6): `fn({ from, to }) → items[]` (or a promise of them) |
| `ctx.connectors.add({ id, kind, label, status() })` | what it needs connected; Connections lists it (Stage 7 draws it) |
| `ctx.contextKinds.add({ id, label, list(q), read(ref) })` | things of its own a chat can attach (Stage 5 draws the picker) |
| `ctx.modes.add(name, run)` | a way Kea starts without its window. `KEA_WORKER_JOB` runs mode `worker` |
| `ctx.provide(name, fn)` → remove | answer something the core, or another pack, asks for by name (below) |
| `ctx.getWindow()`, `ctx.send(channel, ...args)` | Kea's window; a message to it when it is open |
| `ctx.log(...parts)` | Kea's log |
| `ctx.isOn(id)` | whether a pack is loaded (never a reason to require its files) |

### What the rest of `api.cjs` gives
The core's services a pack may use, each read when first asked for: `api.settings`, `api.stateFile`, `api.hub`,
`api.claudeRoute`, `api.ownAi`… one property per core module, listed in the file (`SERVICES`). A core module a pack
needs that is not there is added there, in one line, by the agent that needs it (the list is the pack API's surface).
`api.ask(name, ...args)` / `api.askAll(name, ...args)`: what another loaded pack offers by that name (the next part).

### Asking by name (how the core, or a pack, uses what a pack has without importing it)
A pack offers: `ctx.provide('calendar.items', fn)`. Whoever needs it asks: `loader.ask('calendar.items', q)` (the first
loaded pack's answer; `undefined` when no one offers it) or `loader.askAll(name, …)` (every loaded pack's). With the
pack off no one answers, and the asker does without. The names in use:

| Name | Asked by | Answered by |
|---|---|---|
| `calendar.items` `({ from, to })` → items | the `calendar_items` business step, pipeline triggers | School |
| `calendar.events` `()` → events | Google Calendar's copy (`connect/gcal.cjs`); no answer: nothing is copied | School |
| `account.seen` `(latest)` | the Kea account's background check, for the account's notifications | School |
| `sync.target` `()` → folder | where the phone's copy goes on the chosen drive (`syncChoice.cjs`, approvals) | School |
| `sync.driveChanged` `()` | after the drive choice changes (`askAll`) | School |
| `drives.workerRoot` `()` → folder | a shared-Claude worker's own Kea cloud folder (`drives.cjs`) | School |
| `addressMap.dir` `()` → folder | where a class site's learned addresses are kept (`logins/addressMap.cjs`) | School |
| `background.wanted` `()` → words | stay running after the window closes, and the tray's words (`askAll`) | School |
| `busy` `()` → boolean | don't install an update now (`askAll`) | School |
| `study.dir` `()` → folder | School's synced study folder: Personal keeps its events there so the phone gets them | School |
| `personal.items` `({ from, to })` → items | School's calendar and phone feed show the person's own events | Personal |

B: Work's shifts on the calendar are asked for the same way once Work is a pack (today `packs/school/main/index.cjs`
requires `electron/hubOrg.cjs` for them: listed in the allow-list).

### The loader (core's side)
```js
const packs = require('./core/packs/loader.cjs');
packs.start({ getWindow, log, wakeWindow });  // main.cjs, once: loads every pack that is on
packs.list();                 // [{ id, name, version, about, on, loaded, canRun, why, manifest }]
packs.isOn(id); packs.loaded(id);
packs.setOn(id, on);          // the switch: saves the setting, loads or unloads, tells the window
packs.clearData(id);          // off packs only
packs.runMode(name);          // main.cjs for KEA_WORKER_JOB; false when no loaded pack has it
packs.ask(name, ...args); packs.askAll(name, ...args);   // what a loaded pack offers by name (above)
packs.workspaces();           // { <id>: { name, icon, … } } of loaded packs (core/vault/spaces.cjs)
packs.datedProviders();       // [{ pack, fn }]  (core/dates reads these: agent B)
packs.connectors(); packs.contextKinds(); packs.jobs();
packs.onChange(fn);           // after any load or unload
```

IPC (window.api.packs, `electron/core/ipc/packs.preload.cjs`):
| Channel | |
|---|---|
| `packs:op` `(op, args)` → `{ ok, value } \| { ok: false, error }` | `list`; `set` `{ id, on }`; `clearData` `{ id }` |
| event `packs:changed` `(list)` | after any load or unload |

`KEA_PACKS_DIR` points the loader at another packs folder (tests; the no-packs run uses an empty one).

## 4. Window: `src/core/packs/`

| File | What |
|---|---|
| `registry.ts` | the manifests and window entries found by `import.meta.glob('../../../packs/*/…')`; loading, unloading; the stores below |
| `when.ts` | prompt conditions |
| `PackSlot.tsx` | `PackScreen` (a tab whose kind is a loaded pack's screen), `PackSlot` (the packs' pieces for a named slot of a core screen), `PackHomeCards` |
| `icons.ts` | the icons a manifest may name |
| `api/*.ts` | **the pack API**: the only core files a pack's window code imports |

### A pack's window entry
```ts
// packs/<id>/ui/index.tsx
import { definePack } from '<…>/src/core/packs/api/pack';
export default definePack({
  id: 'school',
  screens: { scholar: lazy(() => import('./ScholarScreen')) },          // by manifest screen id
  places: {                                                               // by manifest place id
    school:        { open: () => …, },
    calendar:      { open: () => … },
    notifications: { open: () => …, badge: live(() => unread) }
  },
  place: live(() => 'school' | 'calendar' | … | null),   // which of its places its screen is showing
  framed: live(() => boolean),                           // whether the workspace bar shows above its screen now
  homeCards: { 'continue-study': ContinueStudy },
  parts: { 'editor.handIn': HandInButton },             // pieces for the core's named slots (below)
  editors: { flow: FlowEditor },                         // editors for tab kinds it adds (B: Pipelines)
  settings: [section],                                   // Settings sections (Section + { after?: '<section id>' })
  prompts: { academic, classes },                        // by manifest prompt id: the text (imported ?raw)
  facts: () => Promise<Record<string, boolean | string>>,// for prompt conditions
  start() { …; return () => stop }                       // listeners; the return runs on unload
});
```
`live(get, subscribe)` is `{ get, subscribe }`: a value the core reads with `useSyncExternalStore`;
`fromStore(store, pick)` makes one from a zustand store.

The window API a pack imports, one file per part of the app (`src/core/packs/api/`): `pack.ts` (definePack, live,
fromStore, usePackOn…), `app.ts` (window.api and its types), `store.ts` (tabs, open editors, toasts and dialogs),
`settings.ts`, `files.ts` (a file's key, files named on purpose). A core module a pack needs that has no file there
yet is added as one (a re-export), by the agent that needs it.

Slots: places in the core's own screens where a loaded pack puts a piece. The core draws
`<PackSlot name="…" {...props} />` and names no pack; with no pack filling it nothing is drawn.

| Slot | Where | Props | Filled by |
|---|---|---|---|
| `editor.handIn` | a document's and a PDF's toolbar | `path`, `dirty` | School (Hand in) |
| `connections.gcal` | Connections → Google Calendar | — | School (the calendar's copy in Google) |
| `account.settings` | Settings → Kea account | — | School (the name on class leaderboards) |
| Home card slot `study` | Home's Continue studying card (`PackHomeCards`) | `title`, `visible` | School |

### What core code uses (`src/core/packs/registry.ts`)
| | |
|---|---|
| `loadPacks()` | `main.tsx`, after the settings load and before the first render |
| `usePacks()` / `packList()` | every pack: `{ id, name, on, loaded, manifest }` |
| `usePackOn(id)` / `packOn(id)` | loaded in this window |
| `setPackOn(id, on)` | the switch (calls `packs:op set`; the window loads or unloads when `packs:changed` arrives) |
| `whenPackOn(id)` | resolves once that pack's window entry is loaded here |
| `usePackScreen(kind)` / `isPackScreen(kind)` | the component for a tab kind, or null |
| `usePackPlaces(where)` / `packPlaces()` | the loaded packs' places for `'rail'`, `'rail-end'`, or `'workspace'` (a workspace's tabs) |
| `usePackPlace(kind)` / `usePackFramed(kind)` | the pack place showing in a tab of that kind (`'calendar'`…) or null; whether the workspace bar shows above it |
| `usePackWorkspaces()` | the loaded packs' premade workspaces |
| `usePackHomeCards(slot)` / `usePackParts(slot)` | components for a Home slot / a core slot |
| `packFacts()` | what the loaded packs know, for prompt conditions (`classes`) |
| `packPrompts(facts)` | the prompt texts whose `when` holds, in order |
| `packWorkspace(id)` | the manifest's `workspace` for a pack id |

## 5. Workspaces

A pack's premade workspace is a space whose `.kea-space.json` has `"builtin": "<pack id>"` (as School's and Work's
have had since 0.192, so nothing on disk changes). It is made the first time the pack's rail entry is opened, named
by `workspace.name`. It **can be renamed** (the marker stays with the folder) and can't be deleted (turn the pack
off). `spaces.cjs` gets the names from `packs.workspaces()`; `Space.builtin` in the window is the pack id, and
`Workspace.kind` is that id, `'custom'` or `'everything'`. While a pack is off its workspace is hidden from the rail;
its folder and files stay.

## 6. Dated items (`ctx.dates.provide`)

```ts
{ id: string,              // unique within the pack
  pack: string,            // filled in by the loader
  kind: string,            // 'due' | 'class' | 'exam' | 'shift' | 'event' | …
  title: string,
  start: string,           // ISO date ("2026-12-23") or date-time
  end?: string, allDay?: boolean,
  group?: string,          // a class, an organization
  done?: boolean,
  open?: { place?: string, args?: any } }   // what opens it in Kea
```
Agent B builds `electron/core/dates/` (the merged feed, its IPC and window API) on `packs.datedProviders()`.

## 7. Who owns what in this stage

| | Agent A (`stage4-a`) | Agent B (`stage4-b`) |
|---|---|---|
| New | `electron/core/packs/**`, `src/core/packs/**`, `packs/school/**`, `packs/personal/**`, `electron/core/ipc/packs.preload.cjs`, `src/lib/api/packs.ts`, data move `0004-packs` | `packs/work/**`, `packs/pipelines/**`, `electron/core/dates/**`, `src/core/dates/**`, the Settings › Packs section, a data move `0005-…` if one is needed |
| Shared files, edited by A only until A is merged | `electron/main.cjs`, `src/App.tsx`, `src/main.tsx`, `src/components/NavRail.tsx`, `WorkspaceBar.tsx`, `WsFrame.tsx`, `electron/core/vault/spaces.cjs`, `src/lib/spaces.ts`, `src/lib/modes.ts`, `areas.ts`, `autoModes*.ts`, `scripts/boundaries.cjs`, `scripts/preload.cjs`, `scripts/test.cjs`, `vite.config.mjs`, `tsconfig.json`, `package.json` (`build`), `src/core/settings/registry.ts`, `sections.ts` | — |
| After A is merged, B (rebased) | — | deletes the Work and Pipelines lines A left in those files (each is marked `// (Work: until its pack, stage4-b.)` or `// (Pipelines: …)`), which empties and deletes `modes.ts` |
| `pack.json` | School's, Personal's | Work's, Pipelines' |
| The pack API lists (`api.cjs`, `src/core/packs/api/*`) | adds what School and Personal need | adds what Work and Pipelines need (lines only; a merge is a line merge) |
| Boundary list | School and Personal entries | Work and Pipelines entries |

Merge order: A, then B rebases and runs the full suite.

### For B: how Work and Pipelines plug in
- **Rail and bar:** give Work's manifest `workspace` (`name: "Work"`, `tabs: ["home", "work", "files"]`,
  `plain: true`), a screen `work` and a place `{ "id": "work", "label": "Schedule", "in": "workspace", "key": "4" }`;
  its window entry gives `screens.work` and `places.work.open`. Pipelines: a screen `studio` and a place
  `{ "id": "studio", "label": "Pipelines", "in": "workspace", "key": "6" }`, plus the `flow` editor (the window entry's
  `editors: { flow: FlowEditor }`, drawn for tabs of that kind).
- **The switch:** `packs.work.on` already holds `true` where `modes.work` was on (data move 4; not set otherwise, so
  give Work `defaultOn: false`). `packs.pipelines.on` is new (`defaultOn: true`). Settings → Home has the two
  switches as plain toggles (`packs.school.on`, `modes.work`) until your Settings → Packs page lists every pack: then
  delete those two fields from `src/core/settings/sections/home.ts`.
- **What A left for Work, each marked `(Work: until its pack, stage4-b.)`:** `src/lib/modes.ts` (all of what is left),
  `autoModes.ts` and `autoModesCore.ts` (Work turns on when an organization is joined), `NavRail.tsx` (the Work rail
  entry, `goPlace('work')`, Ctrl+4 in `App.tsx`), `WorkspaceBar.tsx` (Work's tabs and Turn off), `ModePicker.tsx` (the
  Work card), `spaces.cjs` (`BUILTINS = { work: 'Work' }`), `main.cjs` (`hubOrg.register()`), and the `work` screen in
  `App.tsx`. With Work's manifest in place each of these is deleted, not rewritten: the generic code beside it
  already draws a pack's workspace, places, screens and choice card.
- **Home's Up next** (`src/components/home/UpNext.tsx`, `homeData.ts`) is shared by School and Work and stayed in the
  core, importing both (on the allow-list). It wants to become core over `core/dates`.
- **Main:** Work's `activate` calls what `main.cjs` calls today for `hubOrg`, `orgPipelines` (and `pipelineKeas`).
- **Dated items:** School and Personal publish theirs through `ctx.dates.provide`. Until `core/dates` is merged the
  calendar still reads Work's shifts and personal events the old way (the `school -> work` and `school -> personal`
  entries on the boundary list); B switches the calendar to the feed after rebasing.

## 8. Stage 4B as built (Work, Pipelines, `core/dates`, Settings › Packs)

- **`core/dates`** (`electron/core/dates/index.cjs`): the feed of every loaded pack's dated items.
  - A pack publishes with `ctx.dates.provide(fn)`; `fn()` (it may be async) returns items
    `{ id, kind, title, start, end?, allDay?, group?, groupId?, done?, open?: { place, args } }`. `start` is an ISO date
    (all day; `end` is then the last day, inclusive) or an ISO date-time (a timed `end` at midnight counts as the day
    before). Other fields pass through untouched.
  - Reading: `api.dates.items({ from, to, pack?, except? })` gives them sorted, each with `pack`, `allDay`, `date` and
    `dateEnd` (local days). A provider that throws is skipped. The window has `window.api.dates.items/sources/onChanged`.
  - A pack says its items changed with `api.dates.changed('<id>')`; turning a pack on or off says it too.
  - School's calendar draws the other packs' items through `packs/school/main/datedItems.cjs` (the feed → the
    calendar's item shape). Personal events still reach the calendar from Personal's own file.
- **Work** (`packs/work`): `main/index.cjs` registers the page's calls on `ctx.ipc`, provides its dated items, and
  fills two core hooks while it is on: `pipelineTriggers.setWorkEvents` (the "Work event" trigger) and
  `pipelineRemote.setOrgLinks` (an organization's webhook and form links). Off, those answer "Work is turned off".
  The router to each organization's server is the core's (`core/account/orgs.cjs`), and what the account server can
  do is `core/account/features.cjs`. Its window entry fills the slots `home.upnext` and `settings.runnerPcs`, and its
  place takes `{ ask }` (an approval to open). A `kea://join` link turns Work on (`core/app/links.cjs`).
- **Pipelines** (`packs/pipelines`; what a pipeline is since Stage 12: `stage12.md`): a screen `studio`, the editor
  `flow`, its Settings section and the slot `settings.pipelines`. It has no place of its own: `studio` is one of the core's workspace tabs (section 2), shown
  while a loaded pack draws that screen. Its main entry un-pauses the trigger service and the runs sent between PCs
  (`setPaused`); the main process pauses both before the packs start, so with the pack off nothing starts by itself.
  With it off the AI has no pipeline tools, and a pipeline file says where to turn it on.
- **Window pack API**: one file per core module a pack uses in `src/core/packs/api/` (a re-export).
- **Settings › Packs** (`src/components/settings/PacksPanel.tsx`): one switch per pack; Advanced lists what each adds
  and deletes an off pack's data. New workspace on the rail offers the premade workspace of a pack that is off.
