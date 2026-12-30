<p align="center"><img src="build/icon.png" width="96" alt=""></p>

# Kea

Kea connects Claude Code to the web the way you use it: a real Chrome or Edge window on your PC that stays signed
in, and a password vault Claude never sees into. Claude does the work; Kea opens the pages, types your sign-ins
itself and asks you before anything is bought, sent or deleted.

It is an independent project. It is not made by Anthropic.

## Install

In Claude Code:

```
/plugin marketplace add kadenw213-svg/kea
/plugin install kea@kea
```

That is all. The first time Claude uses Kea, Kea downloads and starts its background service by itself.

Or run **Kea-Setup.exe** from the [latest release](https://github.com/kadenw213-svg/kea/releases/latest). It installs
the service and adds the plugin to Claude Code for you. Both ways end in the same place.

Kea needs Windows 10 or 11 and Chrome or Edge.

## What Claude can do

| Tool | What it does |
|---|---|
| `open`, `read` | Open a page and read it: its text, its links, and a numbered list of its buttons, boxes and menus |
| `click`, `type`, `press`, `select` | Work the page: by a control's number or name, by a point on the page, or with real keystrokes |
| `script`, `screenshot` | Run JavaScript in the page; see what the page looks like |
| `tabs`, `close_tab`, `wait` | Several tabs at once; wait for a page or for you |
| `sign_in`, `vault_list` | Sign in with a saved sign-in; list which sites have one (names only) |
| `show_window` | Bring the window to you when only you can do the next step |
| `upload` | Give a page files from your PC (a video, a picture): through its file box, or the button that opens the file chooser |
| `page_markdown` | A page as clean markdown |
| `crawl` | A whole site into a folder of markdown files: links, sitemap, depth, include and exclude |
| `comments` | The comments on a page as a list (YouTube and its Studio, Instagram, TikTok, Reddit, X, any page with Reply buttons), or through the site's API when you connected one |
| `approve_batch`, `reply` | Every drafted reply in front of you in one question, a tick each; then only the ticked ones are sent, word for word, one at a time |
| `connect_api` | Connect a YouTube Data API key or a Meta Graph API token; Kea asks you for it in its own window and Claude never sees it |

The window is a real Chrome (or Edge) on a profile that belongs to Kea, so it works on sites that need a real,
signed-in browser: Google Sheets, Docs, Forms and Apps Script, dashboards, admin consoles. It is separate from your
own browser. Kea never opens your own profile and never reads your own browser's cookies.

While Claude works, the window sits behind your other windows. It comes to the front only when you are needed.

## You stay in charge

### Sign-ins

- When a page asks for a sign-in, Kea types the one it has saved for that exact site.
- When it has none, a small Kea window asks you once, and Kea keeps it for next time.
- Claude never receives a password. Kea types it into the page, and removes it from anything it hands back to
  Claude.
- Saved sign-ins stay on your PC, encrypted by Windows for your account. See or remove them from the Kea icon in
  the tray: **Saved sign-ins**.
- Google turns away a sign-in typed by a program. For Google, Kea opens a plain window where you sign in once
  yourself and close it. After that Kea's window is signed in to Google.

### What you approve

Kea asks you, every time, before it presses a button that:

- buys something or pays;
- sends a message, post or email to other people;
- deletes something large (an account, a repository, a folder, "delete all").

The question appears in Claude Code. If you say no, nothing is pressed. Everything else you asked Claude to do, Kea
does without asking.

**What the approval catches:** a button whose words say what it does ("Place order", "Buy now", "Send", "Post",
"Publish", "Delete account", "Empty trash"); a "Continue" or "Confirm" button on a page that shows a total next to a
card; Enter in a message box or in a form whose button sends; a confirm button inside a box that says the delete
can't be undone; the same buttons clicked by their place on the page.

**What it can't catch:** a button with no words or unusual words, pages not in English, apps drawn on a canvas,
keyboard shortcuts other than Enter, and anything a page script does. Claude is told to use `click` for these
buttons so that you are asked, but that is an instruction, not a lock. Messages sent through Claude's other tools
(an email connector, a command line) are outside Kea.

When Claude Code runs with nobody there to answer (a scheduled or `-p` run), an approval gets no answer and nothing
is pressed.

### What Kea never does

- It never disguises the browser. The browser tells sites what it is, and that a program is driving it.
- It never solves or gets round a "prove you're human" check. The window comes to you.
- It never copies cookies or sessions out of your own browser.
- It uses your own PC and your own connection. There is no proxy pool.

## Comments and replies

Claude can read the comments and messages on your accounts in Kea's window: `comments` lists them with who wrote
each and when. Reading asks you nothing.

Replies are messages to other people, so you approve them, all at once:

1. Claude drafts every reply and puts them to you in one question. Each has the comment it answers (as Kea read
   it from the page) and the exact text, with a tick.
2. You leave ticked the ones to send: all, some or none.
3. Kea sends only those, exactly as written, one at a time with a few seconds between. A reply you didn't tick, a
   reworded one, or one aimed at another comment is refused. An approval is used once and lasts two hours.

The same goes for direct messages: the approved text goes through the site's Send button once; any other text asks
you as usual. With nobody there to answer (a scheduled run), nothing is approved and nothing is sent.

Kea never posts on a timer. Instagram, X and LinkedIn ban automated posting and commenting through a browser and
close accounts for it; replies you approved, sent one by one, are not that.

Kea reads the site's own page by default. If you connect a YouTube Data API key or a Meta Graph API token
(`connect_api`), comments are read through the API, and Instagram replies are posted through it. Kea says which way
it used. The plugin's `social` skill tells Claude where each site keeps its comments and messages.

## Uploading and drafts

`upload` hands a page a file. It posts nothing. Saving a draft needs no approval; Post, Share, Publish and Schedule
ask you first, like every message to other people.

The plugin's `upload-draft` skill has the steps for getting a video onto YouTube Studio, Instagram (through Meta
Business Suite for a business or creator account, which saves a real draft; on Instagram's own site, for a personal
account, Kea stops at the Share screen and brings the window to you) and TikTok Studio as a draft you review.

Kea never gives a page a file from its own folder, a key folder (`.ssh`, `.aws`) or a browser's profile.

## Where things are

| | |
|---|---|
| Kea's folder | `%LOCALAPPDATA%\KeaConnector` (the vault, the browser profile, logs) |
| Downloads and saved pages | `Downloads\Kea` |
| The service | **Kea Connector** in Windows' installed apps; the Kea icon in the tray; starts with Windows |

## Updates

Nothing to click, and no setting.

- **The service** looks at this repository's newest release when it starts and every three hours. A newer
  `Kea-Setup.exe` is downloaded, checked against the release's checksum and installed quietly once Claude hasn't
  used Kea for five minutes. The service starts again by itself, and the next thing Claude asks of Kea reaches the
  new version.
- **The plugin** (the tool list, the skills) follows this repository's newest commit. The service refreshes it in
  Claude Code when it starts and every three hours; Claude Code loads the new copy the next time it starts, or at
  once with `/reload-plugins`. Without the service, turn on auto-update for `kea` under `/plugin`, Marketplaces,
  or run `/plugin marketplace update kea`.
- **Releases** are made by GitHub Actions on every push to `main` (`.github/workflows/release.yml`): the tests run,
  the installer is built, and the release is published. The version is `package.json`'s first two numbers and the
  run's number (0.1.7 is the seventh run).

To remove Kea: `/plugin uninstall kea@kea` in Claude Code, and uninstall **Kea Connector** in Windows settings.
Delete `%LOCALAPPDATA%\KeaConnector` to remove the saved sign-ins and the browser profile too.

## Developing

```
npm install
npm test          # unit tests, and every tool against a stand-in site in a real browser window kept off screen
npm run e2e       # a real Claude Code session using the plugin (uses your Claude plan)
npm run dist      # Kea-Setup.exe and kea-update.json, into %LOCALAPPDATA%\KeaBuild\kea
```

- `plugin/` is the Claude Code plugin: the MCP server (`server/bridge.cjs`, no dependencies) and the skills.
- `service/` is the background service (Electron): `core/` holds the vault, the browser window, the tools, the
  approvals, the updater.
- A release is `Kea-Setup.exe` and `kea-update.json` attached to a GitHub release, made by the workflow on every
  push to `main`. Never a file named `latest.yml`.
- `node test/e2e/update.mjs` installs one version, serves a newer one from a stand-in release and watches the
  service install it and start again by itself (it installs and removes the real program; data stays in scratch
  folders).
