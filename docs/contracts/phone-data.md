# The phone's data contract (the old `mobile/` app), written down for the Phone stage

The Android app in `mobile/` was built before the rebuild and still ships with every release. The Phone stage
rebuilds it. This is what it reads and writes today, so the new phone can keep working with computers and phones
that have not updated, and so nothing below is changed by accident before then.

Everything goes through the person's Kea account server. The phone never talks to a computer directly.

## 1. The feed: computer → phone

Written by Kea on a computer (`packs/school/main/phoneFeed.cjs`, schema 1) into
`<Kea folder>/<profile>/feed/`, which Kea cloud sync mirrors to `kea/Kea/<profile>/feed/` in the person's Kea
storage. Names are encoded as on the computer (`mobile/src/sync/paths.ts`, `~<hex>~` for characters Kea storage
refuses). A file is rewritten only when its content changed.

| File | Content |
|---|---|
| `meta.json` | `{ schema, keaVersion, synced, device, files: { name: sha256 } }`, written last. The newest `meta.json` decides which profile the phone shows |
| `courses.json` | `{ sites, profile, home, platform, look, courses, details, withdrawn }` |
| `items-YYYY-MM.json`, `items-undated.json` | `{ month, items }`: calendar items by the month they fall in. Personal events are items here too (`personalId`) |
| `grades.json` | `{ grades }` by class code |
| `inbox.json` | `{ inbox, inboxDeleted }`: the newest 300 |
| `mail.json` | `{ mail }`: the class site's messages |
| `done.json` | `{ doneLog }`: `{ [itemId]: { on, at } }` |
| `notebooks.json` | `{ notebooks }` (first site only) |
| `study/<path>.json` | one per study file: `sets/<id>.json`, `index.json`, progress files, `concepts/<CODE>.json` (`{ version, code, questions[] }`, `mobile/src/data/concepts.ts`) |
| `approvals.json` | `{ schema, phones, requests[] }` (`mobile/src/data/approvals.ts ApprovalRequest`), written by `electron/core/tools/outbox/approvals/`, never by the feed writer |

Item, course, grade and inbox shapes are the School pack's (`src/lib/api` `ScholarItem`, `ScholarCourse`,
`ScholarCourseDetail`, `ScholarGrades`, `ScholarInboxItem`); the phone imports School's own rules for them
(`packs/school/ui/itemRules`, `packs/school/main/studyMerge.cjs`, `packs/school/lib/studyQueue`).

How the phone follows it (`mobile/src/sync/feedSync.ts`, `live.ts`): the journal's cursor
(`GET /v1/file-changes?cursor=now`), one listing of the feed (`GET /v1/files`), then only the files whose version
differs (`GET /v1/files/<path>`, gzip asked with `x-kea-gzip: 1`, checked against `x-kea-sha256`); after that the
journal, long-polled while the app is open. `reset` from the journal means list again. The copy is kept in
IndexedDB (`kea-feed`).

## 2. `phone.json`: phone → computer

`kea/Kea/<profile>/phone.json`, written only by the phone (`mobile/src/data/mine.ts`), about 1.5 s after a change:

```
{ at, done, read, deleted, study, look, withdrawn, approvalKey?, approvals? }
```

| Field | Content | Merged on the computer by |
|---|---|---|
| `done` | `{ [itemId]: { on, at } }` | `packs/school/main/index.cjs applyMarks`: the newer change wins on either side |
| `read`, `deleted` | Inbox keys `course|title|first 60 of body` (the last 1000) | the same |
| `withdrawn` | `{ [courseId]: { on, at, by, code } }` | the same |
| `study` | study progress files changed on the phone, by path | `packs/school/main/devices.cjs mergeStudy` with `studyMerge.cjs mergeProgress` |
| `look` | the theme picked on the phone | the one synced theme |
| `approvalKey` | `{ jwk, name }`: this phone's public key (ECDSA P-256) | trusted on the PC after the person compares the code |
| `approvals` | `{ [requestId]: { d: 'approve'|'reject', nonce, reply, at, key, sig } }`; the signed text is `kea-approval/1|id|nonce|d|sha256(reply)` | `electron/core/tools/outbox/approvals/core.cjs` |

## 3. Kea account calls

Sent by native code (`Hub.java`), which keeps the session token; the web code never sees it. Every call carries
`x-kea-client: Kea-Phone/<version>`, which the account server checks against `minClients.phone` (too old: `426`
with a plain message, shown by `mobile/src/update.ts`).

- Account: `/v1/health` (also `latest.kea` for updates), `/v1/me`, `/v1/identity`, `/v1/auth/oauth`,
  `/v1/auth/google`, `/v1/auth/pass`, `/v1/auth/logout`, `/v1/sign-in-clients`, `/v1/terms`, `/v1/terms/changes`,
  `/v1/terms/accept`, `/v1/me/notifications`, `/v1/me/notifications/read`, `/v1/pair/start`, `/v1/pair/claim`.
- Storage: `/v1/files`, `/v1/files/<path>`, `/v1/file-changes`. Photos sent to the PC go to
  `kea/Documents/Phone photos/<name>` (`mobile/src/photoSendCore.ts`).
- AI: `POST /v1/ai/v1/messages` with `x-kea-kind: teach | mark` (`mobile/src/teachPhone.ts`).
- Work: `/v1/orgs`, `/v1/orgs/join`, `/v1/orgs/<id>/…`, `/v1/pass`, `/v1/todo`, `/v1/todo/snooze`
  (`mobile/src/orgCore.ts`, `orgs.ts`).

## 4. On the phone only

- The class site, signed in on the phone (`KeaPlugin.java`): a background check for announcements, grades and
  messages between computer scans, replies to messages, and opening a hand-in page with a scanned file attached.
- Scans and files the person picked, kept in the app's own storage.
- Updates: the APK `Kea-Android.apk` from the same GitHub release as the PC app.

## 5. What the Phone stage must keep

- A computer on any released Kea writes feed schema 1; a rebuilt phone reads it, and an old phone keeps reading
  what a new computer writes. Add files or fields; don't rename or remove them. A change that can't be additive
  bumps `schema` in `meta.json` and the phone says plainly that it needs an update.
- `phone.json` stays readable by `applyMarks` and `mergeStudy`: new fields are ignored by older computers.
- The approval signature text and the code shown on both sides stay as they are, or trusted phones stop being
  trusted.
- The feed is School's. Work reaches the phone through the account server's organization routes, not the feed.
  Whatever the rebuilt phone shows from other packs or the core (chats, notes, the vault) needs its own files,
  beside the feed, not inside School's.
