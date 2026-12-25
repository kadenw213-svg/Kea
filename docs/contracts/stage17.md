# Stage 17 contract: the AI works inside every tab

The page in front of the person is the chat's context, and the AI can act on it: "help me find this" on a school
site, "fill in the gaps in the schedule" on a sheet. There is one mechanism for every web page Kea shows, the Kea
browser's tools (`docs/contracts/stage15.md`), and nothing new on screen: the chat the person already has works for
the page in front of it, the way a file's chat works for its file.

If the code and this file disagree, the code is right and this file gets fixed in the same commit.

## 1. Where things are

| Part | File |
|---|---|
| The page in front: what a chat is told, the official way first, who may work in the person's windows | `electron/core/logins/frontPage.cjs` |
| The person's own windows as tabs (`adopt`), which page is in front (`front`), which tab a call means (`pick`), what asks first there (`handsIn`) | `electron/core/logins/keaBrowser.cjs` |
| The tools (`browser_*`), for a chat and for an app outside Kea | `electron/core/logins/browserTools.cjs` |
| The chat adds the page to a message | `src/lib/assistant.ts` (`pageSent` in `src/core/chat/store.ts`) |
| School's class-site window and the school library hand their windows in | `packs/school/main/browser.cjs` (through the pack API's `frontPage`), `electron/core/vault/library.cjs` |
| The setting | `browser.pages` in `src/core/settings/sections/assistant.ts` (Advanced, default on) |

## 2. Every page Kea shows is a tab

A tab of the Kea browser is one of two things:

- **the browser's own tab**: a window the AI opened (`browser_open`, `read_site`, a connecting run). Hidden until Kea
  brings it up for the person (a hand-over, a Connect window);
- **the person's own window**: a window Kea shows them with a web page in it, handed in with
  `frontPage.track(win, label)`: School's class-site window (`class site`) and the school library (`school library`).
  It keeps its own session and cookies. `keaBrowser.adopt` gives it a tab number; closing the window takes the tab
  away.

A new kind of window that shows a web page calls `frontPage.track` once and gets all of this.

**The page in front** (`keaBrowser.front()`) is the tab whose window is showing (not hidden or minimised) and that
the person used last. → `{ tab, own, url, title }` or null.

## 3. What a chat is told

Before a message of the person's goes to the engine, the window asks `keaBrowser('front')`
(`frontPage.context()` → `{ tab, text, sig }` or null) and adds `text` to the message: once per conversation, and
again when `sig` (the tab and the address) changes. When the page is gone, one line says so.

The text holds:

- which tab it is, whether it is the person's own window or a Kea browser tab, and its **address** without the
  query or the fragment;
- that "this page", "here" and "this sheet" mean it, and that `browser_read`, `browser_click` and `browser_type`
  (with that tab) read it and work in it;
- **the official way first** (`officialWay`, the access order): a Google Sheet or file while the person's Google
  account is connected → `google_sheet_read`, `google_sheet_update`, `google_sheet_append`, `drive_read`, not the
  page; a site Kea has a connection for → that connection (`read_site` reads through it); a site with a saved
  adapter → `read_site`; otherwise the page, with a reminder to use a connector the engine has of its own;
- for the person's own window: that handing in, sending and deleting ask them first.

**Not in it: anything the page says.** The title and the text are a stranger's words. They come back only from
`browser_read`, inside `<page-content>`, and from that call on the step has read outside text
(`tools/outsideText.cjs`, stage 15 section 8): no password store, no sign-in codes, no mailbox in that step. A chat
that never reads the page is not cut off from them.

Not told: a pipeline's step, a background job, any run with its own `system` prompt.

## 4. Working in the page

`browser_read`, `browser_click`, `browser_type` and `browser_tabs` take the tab's number. With none, they mean the
tab used last (`keaBrowser.pick`).

**The person's own window stays theirs:**

| What | Rule |
|---|---|
| Reading, a link, a search, typing into a box | done |
| A click that hands in, sends or deletes (`handsIn`: its name, or a button that submits a form that isn't a search), and Enter in a box of such a form | asks the person in the chat, every time (`ctx.approve`); no means stop |
| Paying | refused there: a purchase is made in a Kea browser tab, after the person approved it (stage 15, section 10) |
| Signing in, a code, a "prove you're human" check (`browser_sign_in`, `browser_verify`, `browser_show`) | theirs: the AI is told to say what the page needs |
| Loading another address into it (`browser_open` with its tab), closing it (`browser_tabs`) | refused |
| A page that stops answering | said plainly within 8 s; never loaded again (it may hold unsaved work) |
| The AI included with the Kea account | may read and work in it (the browser's own tabs still need the person's own AI) |

**A Kea browser tab that is showing** follows stage 15: Kea acts on what was asked, pays only after the person approved that purchase, and asks once before
deleting something big.

**Who reaches the person's own windows** (`frontPage.mayUse`): a chat the person is in, and an app of theirs outside
Kea (which gets `browser_read`, `browser_click` and `browser_type` only, for pages that are showing). Never a
background job, a pipeline's step, a grading, brain, connecting or adapter-repair run: for those the tab doesn't
exist. With `browser.pages` off, for nobody, and no chat is told about a page.

## 5. What went

`electron/core/logins/windowAgent.cjs` and `electron/core/tools/builtin/window.cjs` (`window_read`, `window_click`,
`window_type`): the class-site window's AI is this mechanism now. Its rule that handing in or submitting asks first
is `keaBrowser.handsIn`; the pack API's `windowAgent` is `frontPage`.

## Tests

`test/browser/frontPage.test.mjs` (what a chat is told, the official way, who may use the person's windows, what
asks), `test/browser/browserTools.test.mjs` (the tools on the person's own window), and
`test/connect/connect-electron.test.mjs`, scenario `front` (real windows against the stand-in site: a class-site
page read, searched, a link followed, a hand-in asked and sent only on yes, a sheet-like page filled in and saved,
a frozen page, a job kept out, the setting off; `CONNECT_SHOTS=<folder>` keeps pictures). The walk:
`node scripts/walk.cjs --page` (the chat on a stand-in engine works in both pages; pictures of the chat and of the
page).
