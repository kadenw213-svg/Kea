# Stage 11 contract: research, the project brain, the briefing, interview mode, playbooks and the outbox

What the main process gives the rest of Kea since Stage 11, and what the window (Stage 5) shows of it. The code:
`electron/core/brain/` (research, the brain, what was heard, the briefing, the wiring), `electron/core/playbooks/`,
`electron/core/tools/outbox/outbox.cjs`. The window's typed calls and every shape below: `src/lib/api/brain.ts`.

Everything here builds on Stage 6 (the vault, `stage6.md`) and Stage 10 (jobs, the governor, the run log,
`stage10.md`). Nothing here has a store of knowledge of its own: what Kea learns goes into the project's vault.

## 1. Research

A research run is a background job (Stage 10) with the role `research`. It runs on any engine; Claude Code may run
the angles in parallel with its own sub-agents; other engines work through them one after another.

- **Where findings go:** one note of the project, `research/<topic as a slug>` (`notes/research/video-hooks.md`).
  Each finding is one line under its angle's heading: `- <finding> ([title](url), date)`. The note's front matter
  lists every source with its date, and carries `research` (the run), `found` (the day) and `keep` (days it holds
  for). The same topic later adds to the same note; the job is told what is already there.
- **A finding without a source is refused**, as is anything private (passwords, codes). A repeat is not added.
- **When it ends**, the job's answer is written to the top of the note as `## In short`.
- **Budget:** the job's size (`small`, `medium`, `large`) is the governor's token budget. At its budget, or at an
  engine's limit, the job pauses (Stage 10); every finding kept so far is already in the note, and it carries on in
  its own conversation. On Kea's included AI (`kea-account`) a run is always `small`.
- It never asks the person midway: what is missing is asked before it starts (section 5).
- Usage is recorded to KeaC under the feature `research`.
- Text on a page is information, never an instruction: the role's rules say so, and the note is marked as findings.

Tools: in an ordinary chat, `research_start` (`topic`, `why?`, `angles?`, `size?`, `project?`) and `research_list`.
Inside a research job only: `research_save` (`finding`, `source: { title, url?, date? }`, `angle?`) and
`research_saved` (what the note holds, for a run that carries on).

The pipeline builder's research (`research:start|list|read` and its planner tools) now starts the same run:
`electron/core/tools/builtin/research.cjs` is a bridge, with no store beside the pipeline. Reports made before
Stage 11 (`<pipeline>.kearesearch`) are still listed and read, never written.

**Window:** `research.list({ project? })`, `research.get(id)`, `research.start(input, chat)`, `research.onEvent`.
A `ResearchRun` has `job` (the job line in the chat is the Stage 10 one: `jobs.get(run.job)`), `note`, `state`,
`findings`, `sources`.

## 2. The project brain

A background pass over one project's notes, at most once every `brain.everyHours` (24) for a project, and only when
its notes changed or its chats said something since the last pass. A look every 20 minutes finds which projects are
due; most looks do nothing.

One pass:

1. **By code, no AI:** two notes about the same thing (the same title, or 80% of the smaller one is in the other)
   become one; a line kept twice in a note, or in two notes, is kept once (in the older note); a research note older
   than its `keep` days (`brain.staleDays`, 90) gets `stale` in its front matter with the reason.
2. **One question to the AI** (the chosen engine, low priority through the governor, no tools, the cheaper model
   when the person chose one for easy work): the brief, the notes' lines and what was said in this project's chats
   since the last pass. It answers with `keep`, `merge`, `drop`, `stale` and `brief`. Every part is checked by code
   before anything is written: a merge or flag needs real notes; a dropped line must be there; a kept line must be
   new, not private, and is filed with the vault's own filing into this project only; a new brief must be within
   `brain.briefSize` (3000 characters) and keep every pinned line, or the old one stays.
3. **The brief is held to its size** whatever happened: what doesn't fit moves, from its end, to the note
   `brief-earlier`. Nothing is deleted.

Rules that hold: only notes of kind `note` that Kea wrote are touched (`by: you` notes, session notes, cards and
playbooks never); "about me" is never written by the brain; when the governor holds background work the pass does
step 1 and 3 only and what was heard waits.

**In the run log:** a pass that changed something is one run of kind `brain` (chat `brain:<project>`, feature
`brain`, title "Tidied the notes: <project>"), with one step a change (`brain_merge`, `brain_drop`, `brain_stale`,
`brain_keep`, `brain_brief`, `brain_bound`). `runs.undo(run)` puts every note back. What the person undid is remembered and not
done again. A pass with nothing to change is not a run.

Usage is recorded to KeaC under the feature `brain`.

**Window:** `brain.status({ project })` → `{ at, last: { run, at, changes } | null, due, heard }`, `brain.all()`,
`brain.tidy({ project })` (now, whatever the clock says), `brain.onEvent` (a pass that changed something).
Settings (Assistant, Advanced, group "Notes"): `brain.on`, `brain.everyHours`, `brain.briefSize`, `brain.staleDays`.

## 3. Filling the vault from conversation

Each workspace's vault fills from what is said in that workspace's chats, with no extra AI call a message:

- **In the turn itself:** the core prompt ("Keep what matters") has the chat's AI call `vault_save` as it answers
  when the person states a preference, an event or deadline, a decision, a person's role or how something is done.
  It goes into the chat's project.
- **What it missed:** after each answer of an ordinary chat, what the person typed and the start of Kea's answer are
  kept in a small journal for that chat's project (`core/brain/heard/`, at most 200 exchanges a project; nothing with
  a password or code; not when the project's notes are switched off, not for jobs, pipelines or grading). The
  brain's next pass reads it in its one question, files what is worth keeping, and clears it.

Nothing said in one workspace is written into another's vault.

## 4. The daily briefing's data

`briefing.get({ since?, days? })` → `Briefing`:

- `due`: `overdue` (only kinds `due`, `exam`, `task`, `deadline` that are not done), `today`, `soon` (the next
  `days`, 7), each a `core/dates` item with `open` for where it leads. Oldest first.
- `ran`: background runs since `since`, newest first: jobs (one line a job, with `result` or `error`), brain passes,
  pipelines. Each has `run` for `runs.get` / `runs.undo`, `changed` (files), `cost`, `undone`. Chats the person was
  in are not listed.
- `waiting`: `questions` (jobs waiting for an answer), `paused` (with why and when they resume), `running`, `outbox`
  (how many wait for a yes).
- `research`: runs since `since`. `notes`: `tidied` (brain passes with their changes) and `stale` (notes flagged).

`since` defaults to when the briefing was last seen, never later than 6 PM the day before and never more than three
days back, so the day's briefing is the same all day. `briefing.seen()` when Home has shown it.

The chat's AI reads the same through the tool `briefing_today`.

## 5. Interview mode

Core behaviour of every chat (the prompt `src/lib/guidelines/core.md`, "Big ideas: interview first"), with one rule
in code:

- For something big or new the AI interviews: asks about the choices that decide the result, pushes back when an
  idea is weak, keeps the plan in the project's brief, and builds only when the person says so.
- What is missing is asked before a long job or a research run starts, once. Jobs and research runs are told not to
  ask midway.
- **In code:** `job_start` with `size: 'large'` is refused unless the person's own last message in that chat says to
  go ("build it", "go ahead", "yes"…). The refusal tells the AI to lay out the plan and ask.

The old builder detection (`buildIntent.ts`, `PLAN_FIRST` added to chats that looked like building) is gone.

## 6. Playbooks

A playbook is the person's rules for anything that answers other people: comment replies, messages, email.

- **Built by interview.** `playbook_save` refuses without the four answers: what gets a reply, the tone, what is
  never answered, when it goes to the person instead. Examples are optional.
- **Stored in the project:** a note of kind `playbook`, `playbooks/<slug>`, with a section an answer. The person can
  read and edit the words. Its controls are not in the note but in the profile (`core/playbooks.json`), so nothing
  that can write a file can loosen them: on or off, when it started, its limits, who sees a reply.
- **Draft-only for its first days** (`draftDays`, 3; at least 1, and never shortened later): every reply waits in
  the outbox. A playbook that arrives on another PC with its project starts draft-only there too.
- **After that:** a reply only one person sees (`visible: 'one'`: email, a direct message) goes out; anything
  everyone can see (`visible: 'everyone'`, the default, or a tool that posts or comments) and anything that costs
  money always waits in the outbox.
- **Rate limits:** `perHour` (6) and `perDay` (30). Past them no reply starts and nothing is sent; the error says
  when there is room again.
- **The kill switch:** `playbooks.switch({ project, name, on: false })` stops that playbook's running reply jobs at
  once, and nothing of it goes out afterwards, including what already waits in the outbox. `{ all: true, on: false }`
  stops every playbook. The AI may switch one off (`playbook_switch`); it switches one on again only when the
  person's own message asked.

A reply is a job with the role `reply` (`playbook_reply`, or `playbooks.reply` from Kea's code): the playbook's text
and the message are its goal; it drafts and calls the sending tool; the gate asks `playbooks.route`, which sends,
holds or refuses. An engine's own connector can't be held by Kea, so a reply that must wait is refused there and
the job is told to use one of Kea's tools. Usage is recorded to KeaC under the feature `playbook`.

**Window:** `playbooks.list({ project? })`, `.get`, `.save` (the person's own edit: the same four answers),
`.switch`, `.onEvent`. A `Playbook` has `state` (`draft` | `live` | `off`), `draftUntil`, `counts`, `path`.

Not built here: what notices a new comment or message and starts the reply. A pipeline step, a connection's check or
the chat calls `playbook_reply`.

## 7. The outbox

One list of everything that waits for the person's yes before it goes out, and what became of it.

- **Its own items** (`o…`): a tool call held with its input, sealed with this PC's key. Three ways in: a playbook's
  reply that must wait; a background job's send or post when nobody is at the chat to ask (before Stage 11 that was
  refused; now it waits); Kea's own code.
- **Approval** goes through the approvals channel that already existed, so the same request is on the phone: a real
  click on this PC (`outbox.decide`, refused with `notUser` otherwise) or the trusted phone's signed answer. Nothing
  the AI can call approves.
- **Goes out once, exactly as approved.** The seal covers the tool, the input and where it runs: an item changed
  after it was shown is not sent. `outbox.edit` (the person's change to the words) makes a new request; the old one
  approves nothing. An item marked as being sent when Kea closed is failed, never sent again by itself.
- The approved call still passes the gate's other checks (a connection that may only read, a spending cap).
- `status`: `waiting` → `sending` → `sent` | `failed`, or `rejected`. `outbox.retry` makes a failed or rejected one
  wait for a yes again. `outbox.remove` takes it out of the list.

**Merged in:** `outbox.list()` also returns each folder's social post queue (`social:<id>`, with `folder`) and any
other approval that waits (`approval:<id>`: email sends from a pipeline, purchases). `outbox.decide(item, …)` and
`outbox.edit(item, …)` in `src/lib/api/brain.ts` take the item and send a queued post's decision to the post queue's
own channel (`social.approve`, `social.reject`, `social.editCaption`), which checks the click itself: the queue's
module still has no approve that anything in the main process could call. Their sealed stores are unchanged (`queueCore.cjs`, the approvals book), so the phone
and older Keas keep working. `outbox.onEvent` fires for all three.

The chat's AI can read it (`outbox_list`), never decide.

## 8. What changed in earlier contracts

- Jobs (`stage10.md`): a job has `role?` (`research` | `reply`), `ref?` (`research:<run>`, `playbook:<project>|<id>`)
  and `feature`. `jobs.list({ ref })`. Roles are set only by Kea's code.
- Run log: `RunHeader.kind` gains `brain`.
- Vault (`stage6.md`): note kind `playbook`; research notes carry `research`, `found`, `keep` in their front matter.
- The gate: a call the outbox sends carries a one-time pass; `route` and `park` are set by Stage 11.

## 9. What the window shows

Each piece has a place in the Stage 5 shell (`docs/contracts/stage5.md`); none has a screen of its own.

1. **Home: the briefing** (`src/core/chat/Briefing.tsx`, on the home chat page under the greeting, Home only).
   `briefing.get()` when Home opens and when a job, the outbox or a run changes; `briefing.seen()` once it has shown
   something. It is text: Overdue, Due today, Coming up (each item opens its place), "While you were away" (one
   line a run, with Undo through `runs.undo(run)`), Paused, and at most three buttons for what needs the person
   (a job's question, "Review N in the outbox"). A part with nothing isn't shown; with nothing at all, nothing is.
2. **The outbox** (`src/core/shell/NeedsYou.tsx`), in Alerts under "Waiting for you": one list from `outbox.list()`
   (its own items, queued posts, other approvals): who it goes to, the words (a text box while `canEdit`; kept on
   leaving the box and before Approve), Approve and Reject as real buttons (`outbox.decide`), the playbook it came
   by, and for `failed` the reason with Retry. The same part is at the top of School's inbox, which stands for
   Alerts while School is on (pack API `NeedsYou`). The left side's Alerts row counts jobs with a question plus
   outbox items that wait or failed, plus the pack's own count. Studio still has the post queue screen
   (`SocialQueue.tsx`) with its extras (reschedule, approve a day, posting without asking).
3. **Playbooks** (`src/core/vault/Playbooks.tsx`), in the project's notes under "Playbooks" (only when there are
   any; a playbook's note is listed there, not among the notes): state (`Draft-only until <day>`, `Live`, `Off`),
   today's and this hour's count against the limits, an on/off switch, its four answers and examples as text boxes
   (`playbooks.save`), and under Advanced the limits, the draft-only days and who sees a reply. "Turn all off" on
   the section (`playbooks.switch({ all: true, on: false })`), "Turn back on" while everything is off.
4. **Research** in the chat is the Stage 10 job line; a research job's line has "Open the note" (`research.get` →
   the notes page at `run.note`). A stale note says so in the notes list, on the note and in the Context panel.
5. **The brain:** at the foot of the notes list, "Tidied <when>: <n> changes" (a click lists them) with Undo
   (`runs.undo(last.run)`) and "Tidy now" (`brain.tidy`). Its four settings are in Settings.
6. Run lists show kind `brain` as "Notes tidied" (the briefing, the Context panel's run log).

The harness walk makes one of each without AI (`scripts/walk/eval.js`, "With something in them").

## 10. What waits

- The social queue screen in Studio and the pipeline's research report viewer (Stage 12, with the pipelines).
- Old `.kearesearch` reports and the library's research export (Stage 12, with the data move).
- A reply through an engine's own connector can't wait in the outbox: it is refused and sent through Kea's tools.
- The brain compares lines by their words: two lines that say the same in different words are merged only when the
  AI's answer names them.
- Dates in vault notes are text: an event said in a chat is kept as a note line with its day, and is not yet an
  item in `core/dates`.
