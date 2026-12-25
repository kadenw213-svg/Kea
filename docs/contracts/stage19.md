# Stage 19 contract: voice everywhere

The person talks to Kea from any Kea window: the same one chat, every tool, and Kea answers out loud. One switch
(voice on or off) and one key (hold to talk). What is said while Kea works reaches the work.

If the code and this file disagree, the code is right and this file gets fixed in the same commit.

## 1. Where things are

| Part | File |
|---|---|
| The keys (hold to talk, Ctrl+Alt+V), with no Electron | `electron/core/voice/hotkey.cjs` |
| The keys in every window, the button in the windows Kea opens, `window.api.voice` | `electron/core/voice/index.cjs`, `electron/core/ipc/voice.preload.cjs`, types in `src/lib/api/voice.ts` |
| That button: its page, words and place | `electron/core/voice/chip.cjs`, `chipPreload.cjs` |
| The switch, the key, starting up | `src/core/voice/index.ts` |
| The microphone, phrases, the speech model | `src/core/voice/engine.ts` (the worker is `src/lib/speechWorker.ts`; models are `electron/editors/speech.cjs`) |
| Talking to Kea: which chat, "take me to", the answer read aloud, jobs out loud | `src/core/voice/talk.ts` |
| Typing what is said where the cursor is | `src/core/voice/typing.ts` |
| The rules about words (cleaning, commands, "Kea, …", fit to read aloud, the line sent with a spoken message) | `src/core/voice/text.ts` |
| What voice is doing now | `src/core/voice/store.ts` |
| The header's button, the one card; Settings' extras | `src/core/voice/VoiceButton.tsx`, `VoiceSettings.tsx` |
| Settings | `src/core/settings/sections/voice.ts` |
| Reading aloud (Windows' own voices) | `electron/editors/tts.cjs` |
| Tests | `test/voice/keys.test.mjs`, `text.test.mjs`, `talk.test.mjs`; the spoken message in `test/chats/sidebar.test.mjs`; the walk |

## 2. The two ways to talk

- **Voice on** (the button, or Ctrl+Alt+V in any Kea window): Kea listens until it is turned off. The microphone is
  cut into phrases at pauses; each phrase is turned into text on this PC and handed on in the order it was said.
  Voice is off at every start of Kea.
- **Hold to talk** (`voice.hotkey`, Ctrl+Space unless changed): everything said while the key is down is one message,
  sent when it comes up, whether voice is on or not. With voice off the microphone is open only while the key is down.
  A press shorter than about a third of a second sends nothing. Holding stops Kea's own voice.

Where what was heard goes:

| Voice is | Said freely | Said with the key held |
|---|---|---|
| on, "Kea does what I say" (`voice.to: talk`) | to Kea | to Kea |
| on, "Kea types what I say" (`voice.to: type`, or a document's Voice typing) | typed where the cursor is | to Kea |
| off | not heard | to Kea |

## 3. The keys, in every window

`electron/core/voice/index.cjs` listens to `before-input-event` on every page Kea has (`web-contents-created`): Kea's
own window, Kea's browser tabs, class-site windows, Connect and sign-in windows, the library, Payroll. The held key
is left to the page: Chromium drops the key-up that follows a key-down taken in the main process, and the key-up is
what sends. A site sees Ctrl+Space go down, which types nothing; Kea's own window keeps the key from its editors
itself (`isHoldKey`, index.ts). Ctrl+Alt+V is taken. `createKeys` (hotkey.cjs) is the state:

- the key going down → `{ type: 'hold', down: true }`; coming up → `down: false`. The modifier let go first ends it
  too (and the Space still down types nothing). A window that loses the keyboard while the key is down ends it;
- a key held by itself (right Ctrl, right Alt): pressing another key with it is a shortcut, so it is `cancel` and
  nothing is sent;
- Ctrl+Alt+V → `{ type: 'toggle' }`.

Commands go to Kea's own window on `voice:cmd` (`window.api.voice.onCmd`). When Kea's window is closed (Kea in the
notification area), "turn voice on" opens it hidden and is passed on once its voice code says hello; a hold is not
kept. The keys offered in Settings (`HOLD_KEYS` in text.ts) are exactly `KEYS` in hotkey.cjs (a test compares them).

## 4. The button

- **Kea's own window:** in the header, so on every screen: `VoiceButton` (`data-testid="voice-button"`,
  `data-voice`: `off`, `loading`, `on`, `hearing`, `speaking`, `error`). Quiet while off, the accent while Kea
  listens, a ring while it hears or answers. Nothing else shows while voice works.
- **Every window Kea opens beside its own:** a 34 px round button near the bottom-left corner, above the line Kea's
  browser draws along the bottom. It is a view of its own
  over the page (`WebContentsView`, its own session, a page with no script and a preload with two channels), added
  when a window is first shown (`browser-window-created`), so no window's code has to ask for it and the site under
  it can't see, move or press it. It is not in what the AI reads or pictures of the page. `voice.skip(win)` leaves a
  window out (the audience's screen while presenting).
- Kea's window tells the main process what voice is doing (`window.api.voice.state`), and the main process passes it
  to every button. A press there is a `toggle` with `away: true`.
- **The one card** (`VoiceNotice`, `data-testid="voice-notice"`): the speech model's one-time download, or why the
  microphone couldn't start. When that was asked for from another window, Kea's window comes to the front
  (`window.api.voice.front`). Voice starts by itself when the download ends.

## 5. Talking to Kea (`talk.ts`)

`sayToKea(text, seconds, held)`:

1. The text is tidied (`clean`): no "[music]", no "um", and nothing for a short noise ("Thank you." in a second of
   audio is what Whisper writes for a cough).
2. With "Only when I say Kea first" (`voice.wake`) on, and not held: only what starts with the name goes on.
3. "Stop listening" / "voice off" turns voice off; "be quiet" / "stop talking" stops the reading. Only when that is
   all that was said.
4. **Which chat** (`chatInFront`): the chat in front; a file's own chat when a file is in front; on a place or a
   pack's screen, the chat voice last talked in, while it is open and still working or was talked to in the last ten
   minutes. That is how talk guides work under way while the person looks at something else.
5. Otherwise, on a place: "take me to …" goes through Stage 18's list with no chat (`goBySaying`): Kea goes there,
   says "Opened …", and no engine runs. Anything else starts a chat in the picked workspace, as the message box under
   the place does.
6. In a chat it is `ask(chat, text, { spoken: true })`, the same call as a typed message. So:
   - "take me to …" is Stage 18's fast path (`goFromChat`): no engine run;
   - it is the person's own message for the gate (a send they asked for runs);
   - it never approves a purchase: "buy it" brings the approval card up, and only a press on its Approve button pays
     (`docs/contracts/stage15.md`, section 10). The hold-to-talk key is not such a press;
   - said while the chat is answering, it goes into the run under way (`followUp`), and the chat's AI passes a change
     for a running job on with `job_send` (Stage 10);
   - the AI gets one line in front of it (`spokenHint`): it was heard, not typed, so a word may be wrong; answer in
     one to three short plain sentences because the answer is read aloud; hand long work to a job;
   - usage is recorded as `voice:chat:<editor>` (typed: `sidebar:chat:<editor>`).

**The answer, aloud.** When the chat stops being busy, the AI's last words of that turn are read (`replyOf`;
"Opened …" for a place; "That didn't work. The reason is in the chat." for an error). A question the AI asks in the
middle (`ask_person`) is read when it appears. With voice on, a chat's job asking a question, finishing or failing is
read too. `forSpeech` strips code, tables, links and markdown marks and stops at the end of a sentence near 420
characters; the whole answer is in the chat. While Kea reads, the microphone is not listened to (it would hear Kea).
"Kea answers out loud" off (`voice.speak`): nothing is read, and the AI is not told its answer is.

Reading uses the voices installed in Windows (`tts.cjs`), with `voice.speakVoice` and `voice.speakRate`.

## 6. Settings (Settings → AI & tools → Voice)

| Setting | Default | |
|---|---|---|
| `voice.to` | `talk` | When voice is on: Kea does what I say, or types it where the cursor is |
| `voice.model`, `voice.language` | `base`, `auto` | The speech model (Whisper, on this PC) |
| `voice.hotkey` (Advanced) | `Ctrl+Space` | The key to hold: Ctrl+Space, Ctrl+Shift+Space, Ctrl+\`, right Ctrl, right Alt, F8, F9, Pause, none |
| `voice.speak` (Advanced) | on | Kea answers out loud |
| `voice.speakRate` (Advanced) | 1 | How fast (Windows' scale, -5 to 8) |
| `voice.wake` (Advanced) | off | Only when I say "Kea" first |
| `voice.idleStop` (Advanced) | 0 | Turn voice off after this much silence (0: never) |
| `voice.commands`, `voice.filterFillers`, `voice.pause`, `voice.maxPhrase`, `voice.sensitivity`, `voice.noiseSuppression` (Advanced) | | Typing commands, and how phrases are heard |
| `voice.mic`, `voice.speakVoice` | Windows default | Picked under the options: the microphone, and Kea's voice |

## 7. Tests and stand-ins

- `window.__keaVoice` (in a development copy and a built one alike): `standIn(true)` makes turning voice on open no
  microphone and load no model; `say(text, { held })` is "this was said"; `hear(audio)` puts real 16 kHz audio through
  the real model; `state()`.
- `KEA_TTS_LOG=<file>`: nothing is said out loud; each line Kea would read is written there.
- The walk (`scripts/walk.cjs`): the first-time card; voice on in the header; a tab of Kea's browser shown with its
  button (`[walk:window]` in `devWalk.cjs`, where the hold key and the button are then pressed for real in that
  window and must reach voice); "Take me to my calendar." said and timed.

## 8. What went

`src/components/VoiceTyping.tsx` (the floating voice-typing panel and its own microphone code), the Ctrl+Alt+V handler
in `App.tsx`, and the panel's styles. Voice typing is now `voice.to: type` and the document menu's Voice typing, on
the same microphone, model and button.

## 9. Not here

- The phone, and voice while Kea's window is closed and no Kea window is in front (the keys are Kea's windows' keys,
  not the whole PC's).
- A message that waited for a busy chat on an engine that can't take one mid-run is sent after the answer as a typed
  one: it is not marked spoken and its answer is not read.
- Reading starts when the answer ends, not while it is written.
