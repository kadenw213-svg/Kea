# Stage 14 contract: the core's places stay the core's, and the Personal pack

Two things were settled in Stage 14 that later work builds on.

## 1. A pack adds to a core place; it never takes it over

Owner, 2026-12-24: with a School test open, clicking Calendar showed the test, because School's manifest claimed the
`calendar` and `notifications` places and drew them inside School's one tab. The rule since:

- **Calendar, Alerts, Notes and About me are the core's own tabs** (`Tab.kind` `calendar`, `alerts`, `notes`,
  `about-me`), whichever packs are on. `goPlace('<core place>')` always opens that tab (`src/core/shell/nav.ts`).
- **A manifest can't claim them.** `electron/core/packs/manifest.cjs` refuses a pack place whose id is `calendar`,
  `alerts`, `notes` or `about-me` (as it already did `home`, `files`, `studio`, `sessions`).
- **Each place keeps its own state.** What is open in a pack's screen (a test, a lesson, a class) stays in that pack's
  tab and shows again only when the pack's own place is picked.

How a pack adds to a core place:

| What | How | Who uses it |
|---|---|---|
| A fuller view of the place | `PackDef.parts['calendar.view']`, `parts['alerts.view']`: the first loaded pack's part is drawn in the core's tab in place of the core's agenda or list | School (its calendar, its inbox) |
| Something in the place's heading | `parts['calendar.add']`, drawn by the core's agenda and by any `calendar.view` (`<PackSlot name="calendar.add" />`) | Personal ("Add event") |
| A count on the place's row | `PackDef.badges: { alerts: live(() => n) }`, summed with the core's own (`usePackBadge`) | School (unread) |
| Dated items | the dates feed (`ctx.dates.add`, `stage4.md`); an item's `open: { place, args }` is what clicking it does | School, Work, Personal |
| A dialog that can open over any place | `parts['app.dialogs']`, mounted once by the shell | Personal (the event form) |

Asking a place to show something: `goPlace('calendar', { item, day })` opens the tab and leaves the args in
`usePlaceAsk` (`{ [place]: { args, n } }`, `n` counts asks); whoever draws the place takes them.

Things a pack opens that are not places: `PackDef.opens: { event: (args) => … }`, reached with
`goPlace('event', args)`. A dated item's `open.place` may name one. Core places win over pack places, pack places
over `opens`.

Rows in the bar: `PackDef.finds(q)` returns `{ id, group, label, hint?, icon, run }[]` for what is typed; the bar
(`src/core/vault/AddBar.tsx`) lists them above its own results. Nothing is offered for an empty query.

Pack window code reaches these through `src/core/packs/api/nav.ts` (`goPlace`, `usePlaceAsk`) and
`api/pack.ts` (`PackSlot`, `usePackSlotFilled`).

### School after the change
- Manifest: one place, `school`. `ScholarView` has no `calendar` or `inbox` view.
- `ScholarScreen` is drawn three ways: School's tab (`<ScholarScreen />`), and `SchoolCalendar` / `SchoolAlerts`
  (`place="calendar"` / `"inbox"`) inside the core's tabs. Only School's tab draws a test or lesson
  (`study = place ? null : studying`).
- A class picked, or studying started, from the Calendar or Alerts brings School's tab forward (the store's
  subscription in `scholarStore.ts`); School's start settling into the class looked at last does not
  (`settleSchool`).

## 2. The Personal pack (`packs/personal/`, 1.1.0)

Small on purpose: it has no screen, no place and no workspace. Anything general lives in the core.

| Part | Where | What |
|---|---|---|
| Personal events | `main/personalEvents.cjs` (store, repeats, reminders), `ui/PersonalEvent.tsx` (the form) | the person's own events on the Calendar, with reminders; `calendar.add` puts "Add event" on the Calendar, `opens.event` opens the form (`{ id?, day? }`) |
| The agenda when School is off | the core's agenda (`CalendarPlace.tsx`) over the dates feed | Personal's dated items and "Add event" are all it adds |
| Links and quick notes | `ui/quick.ts` | lines of two notes in Home's vault, "Links" (`- [name](https://…)`) and "Quick notes" (`- text`). The bar offers "Save link" for a typed address, "Save as a quick note" for `note …`, "Add an event", and saved links by name. They are ordinary notes: the person and the AI read and edit them like any other |
| Briefing preferences | `ui/settings.ts`, `main/pack.cjs` | Settings › Daily briefing: show it, how many days ahead, whether it lists what ran. The core asks by name (`briefing.prefs`) and applies them (`electron/core/brain/briefing.cjs withPrefs`); with Personal off the briefing is as before |
| A chat's tool | `main/tools.cjs` | `personal_event` (list, add, change, remove), effect `write-local` |

Where the events are kept:
- With School on, in School's synced study folder (`personal-events.json`, as since 0.153), so they reach the
  person's other computers and the phone feed.
- Personal remembers that folder (`<pack folder>/where.json`), so the events stay on the Calendar when School is
  turned off.
- If School was never on, in Personal's own folder; they are joined into the synced store once when School is
  turned on (the own file is renamed `.joined`).

Asked by name: `personal.items` (School's calendar and phone feed read it), `briefing.prefs` (the core),
`study.dir` (Personal asks School).
