# Stage 5 contract: one chat is the home

What Stage 5 built (both columns: the chats store in the main process, the shell and the one chat in the window), with
Stage 6's window half (the vault's screens) and what Stage 10 left for the chat to draw. Plan: Kea Suite
`plans/kea/rethink/build-plan.md`, Stage 5; `ui.md`; the owner-approved look in `design/ui-rebuild/`.

If the code and this file disagree, the code is right and this file gets fixed in the same commit.

## 1. Where things are

| Part | File |
|---|---|
| The chats store (no Electron): one file a chat, by project | `electron/core/chats/chats.cjs` |
| The store on this PC, the window's channel `chats:op`, the event `chats:event` | `electron/core/chats/index.cjs`, `electron/core/ipc/chats.preload.cjs`, `src/lib/api/chats.ts` |
| Data move 5: the older per-document conversations into the chats | `electron/core/dataMoves/0005-chats.cjs` |
| Data move 6: light or dark kept, the older looks' and Home's settings removed | `electron/core/dataMoves/0006-one-look.cjs` |
| The conversation in the window (by tab id) | `src/core/chat/store.ts` |
| Keeping and bringing back a conversation; the chat list | `src/core/chat/keep.ts` |
| The one chat | `src/core/chat/Chat.tsx` (`parts.tsx`: its lines; `chat.css`) |
| A chat as a page (the home and every chat on the left) | `src/core/chat/ChatPage.tsx` |
| The one AI chip: which AI, model, effort, usage, the budget mark | `src/core/chat/EnginePicker.tsx`, `UsageMenu.tsx` |
| Background jobs in a chat | `src/core/chat/jobLines.ts`, `JobLine.tsx` |
| The shell: left side, header, stage | `src/core/shell/Shell.tsx`, `LeftSide.tsx`, `shell.css`, `shellStore.ts` |
| Going places | `src/core/shell/nav.ts` |
| Files, Calendar and Alerts, as core places | `src/core/shell/FilesPlace.tsx`, `CalendarPlace.tsx`, `AlertsPlace.tsx` |
| The message box under a place or a pack's screen | `src/core/shell/MessageBox.tsx` |
| The bar (search, go to, add to this project) | `src/core/vault/AddBar.tsx`, `bar.ts` |
| Context panel, notes page and note editor, about-me page, the filing line | `src/core/vault/ContextPanel.tsx`, `NotesPage.tsx`, `AboutMe.tsx`, `filings.ts`, `vault.css` |
| The look: the two themes, applying them, the window frame | `electron/themes.json` (`paper`, `night`), `src/core/settings/applyAppearance.ts`, `electron/core/app/theme.cjs` |
| The logo (C, "Wingbeat") | `src/components/kea-mark.svg`, `src/components/Logo.tsx` |

## 2. Chats on disk

`<profile>/core/chats/index.json` (what the list shows, without opening a chat) and one `<folder>/<id>.jsonl` a chat:
a head line, then one line an item. `<folder>` is `_home` or `w-<workspace>-<hash>`.

A chat has a `project`: `''` (Home), a workspace's name, or a project folder's path. A document's chat (`about.kind
=== 'file'`) is found by its file's path, follows a rename, is copied by Save as (the copy branches off into its own
session at its next message), and is found again by what the file holds when the file was moved outside Kea.

Window calls (`chats.<op>()` in `src/lib/api/chats.ts`): `list`, `get`, `forFile`, `put`, `rename`, `move`, `remove`,
`removeAll`, `fileMoved`; event `{ type: 'changed', id? }`.

Data move 5 reads `doc-chats/index.json` and its records, writes each as a chat about its file in the project its
file is in, and leaves `doc-chats/` in the backup taken before the move.

## 3. The window

There is no tab strip, rail, title bar or Home board. `useTabs` is still the list of open things; the left side shows
them.

```
Shell
├─ LeftSide   brand · Search or go to · New chat · Files, Calendar, Alerts, the packs' places ·
│             Workspaces · this workspace's chats · open files · running jobs · the account menu
└─ main
   ├─ Header  a name only while the left side is folded (nothing is named twice) · Context · the file's menu
   └─ stage   one pane a tab (kept alive) · the Context panel beside it
```

Tab kinds: `chat` (id `home` is the permanent new chat), `files`, `calendar`, `alerts`, `notes`, `about-me`, a pack's
screen (`scholar`, `work`, `studio`), or an editor's kind (a file).

- A chat page is `Chat variant="page"`; a file is its editor with `Chat variant="side"` as the column on its left
  (Ctrl+Shift+J). Below 1100 px the left side folds to a strip and a file shows its chat or its editor, one at a time;
  below 800 px the Context panel takes the stage.
- A place and a pack's screen have the message box under them: what is typed starts a chat in the picked workspace.
  A pack may say what its screen's box does (`PackDef.asks`): Pipelines opens a new pipeline with those words.
- Calendar and Alerts are core places over `window.api.dates` (and the jobs waiting for an answer, and the Kea
  account's news). They are the core's own tabs whichever packs are on (Stage 14, `stage14.md`): a pack draws its
  fuller view inside them through the slots `calendar.view` and `alerts.view` (School's calendar and inbox) and never
  shows them in its own screen. With School off, or no packs, the core's agenda and list show.
- Files lists every workspace with its newest files; "All files" opens the browser for that workspace
  (`components/home/FilesPage.tsx`).

Keys: Ctrl+K (also Ctrl+Shift+P, Alt+/) the bar; Ctrl+1 new chat, Ctrl+2 Calendar, Ctrl+5 Files, Ctrl+6 Pipelines,
the packs' own keys; Ctrl+Shift+J the file's chat.

## 4. The one chat

Every conversation is `Chat` over `useAssistant.chats[tabId]`, run by `src/lib/assistant.ts`. What differs is what is
attached:

| Was | Is |
|---|---|
| Home's ask bar, the Claude page | the chat home (`home`), and each chat on the left |
| The document sidebar | the file's chat beside its editor |
| The pipeline builder chat | the pipeline file's chat beside the map; the Pipelines screen's message box starts one |
| School and Work screens | their message box starts a chat in the picked workspace |

Each run tells the vault which project the chat is in (`vault.chatProject`) and, once a conversation, sends the
project's memory (`vault.prompt`) as a `<project>` block. The AI files what matters with `vault_save`
(`guidelines/vault.md`); a filing shows as "Saved to … · Undo" (`filings.ts`).

Pack slots in the chat: `chat.strip` (above a file chat's message box: School's assignment), `chat.start` (a run the
AI proposed: Pipelines' Start card), `chat.empty` (under the home's heading: Pipelines' "Show on Home" results), and
the home cards (`slot: study`, `slot: upnext`), each quiet: nothing until there is something to say.

From Stage 10 (`docs/contracts/stage10.md`, section 6): a job is one line in the chat that started it, with its
activity under it, its question answered there (choices or typing), its reports under its title; the left side lists
what is running, with Stop; the AI chip shows a mark only when the budget is at `soft` or `hard`, and holds Usage
(`governor.usage`); the Context panel lists what the chat did, with Undo for a run and for each step that can be
undone.

From Stage 7 (`docs/contracts/stage7.md`, section 6), in Settings → Connections
(`src/components/connections/Limits.tsx`), each part only when it has something: what each connection may do and its
spending cap with what is spent and left; the tools Kea built (state, what they use; Test again, Open folder, Remove);
what Kea couldn’t do, with whether it is shared.

A workspace's facts stay in that workspace: a chat started in a workspace (from its home, or the message box under
School's or Work's screen) is in that workspace's project, what the AI saves goes to that project's vault
(`guidelines/vault.md`), and a pack's home cards show in Home and in that pack's own workspace only.

## 5. The look

Two themes, `paper` and `night`, in `electron/themes.json`; `appearance.theme` is `auto` (follow Windows), `paper` or
`night`. An older palette's name (the phone may still send one) keeps its light or dark. The older palettes stay in
the file for the phone app.

Tokens: `--bg --surface --sunk --hover --line --line-2 --text --text-2 --text-3 --accent --accent-strong
--accent-soft --on-accent --accent-text --need --need-soft --need-text --warn --warn-soft --bad --bad-soft --shadow
--shadow-big --scrim --logo-1/2/3`, with the older names (`--surface-2…`, `--border…`) mapped onto them so every
screen takes the look. Orange (`--need`) is only for "Kea needs you". Corners 6, 8, 12, 16. No backdrop, photos or
glass.

`shell.css`, `chat.css` and `vault.css` load with the shell: nothing in them relies on an editor's stylesheet.

## 6. What went

`TitleBar`, `NavRail`, `WorkspaceBar`, `WsFrame`, `Backdrop`, `Home` with its board, widgets and layouts, `Welcome`
and the tour, `CommandPalette`, `ClaudePage`, `AssistantPanel`, the old `ChatPage`, `BuildChip`, `FolderBar`,
`SharedFolder`, `ProjectChip`, the Sessions screen, `electron/core/chat/docChats.cjs`, `src/lib/docChats.ts`,
`contextNotes.ts`, `docNotes.ts`, `contextCards*.ts`, `DocNotesDialog`, `NotesList`, `FolderNotes`, `ContextFolder`,
`guidelines/memory.md` and `notes.md`, the accent, logo colour, backdrop, glass, contrast and corner settings, Home's
settings and the first-run screen.

After Stage 11: `src/lib/notesCore.ts`, `projectMemory.ts`, `projectBrief.ts` and `electron/sessions/spaceLog.cjs`.
The project builder's notes tools, the pipelines step "Update the folder's notes" and the weekly social numbers write
one-line notes to the vault (`vault.linesAdd`, `linesRead`, `linesForget`; `electron/core/vault/lines.cjs`), and a
session's note is a vault note (`sessions/<id>`). Nothing writes `.kea-memory.md` any more, so the vault retires the
older stores (`fold.retire`: a copy in the profile's `backups\<day>\vault-fold\`, then removed). The rules for
screens that are gone were taken out of `home.css`, `global.css` and `redesign.css`.

## 7. Still to do

- School's lesson chat (`packs/school/ui/TeachChat.tsx`) stays its own component, a structured lesson (the owner's
  rule for the teach panel); it wears the chat's classes, so it looks like the one chat.
- `src/core/vault/handOver.ts` stays as the one-time move of notes older Keas kept in the window's storage.
- `public/backdrops/` and `scripts/make-backdrop.cjs`, `make-photo-backdrops.cjs`: nothing shows a backdrop any more.
- The phone's notification icon is still the older logo (the phone's stage).
