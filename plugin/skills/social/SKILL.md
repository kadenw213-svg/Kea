---
name: social
description: How to read comments and messages on YouTube, Instagram, TikTok, Reddit and X in Kea's signed-in window, and how to answer them - every reply drafted first, approved by the person in one batch, then sent one at a time. Use when asked to check, read, summarise, answer or reply to comments, mentions, replies or direct messages on a social site, or to "respond to my comments".
---

# Comments and messages: read freely, answer with one approval

Reading is yours to do. Anything other people will see is the person's to approve. They approve a whole batch in
one go, and Kea sends only what they ticked, word for word.

## The loop

1. **Read.** `comments` on the page that lists them (addresses below). It gives each comment an id, who wrote it,
   what they wrote and when, and says which way it read: from the page in Kea's window, or through the site's API.
2. **Draft every reply first.** Write them all before asking. Skip comments that need no answer; say which you
   skipped and why.
3. **Ask once.** `approve_batch` with every draft: `to` (the comment's id) and `text` (exactly what will be sent).
   The person sees all of them in one question with a tick each: all, some or none. Kea shows them the comment as
   Kea read it, not as you describe it.
4. **Send the approved ones.** `reply` with the same `to` and the same `text`, one call per reply. Kea opens the
   comment's reply box, types the text and presses the site's own button.
5. **Report.** Which were sent, which the person left out, and any that didn't go through.

A reply that wasn't ticked is not sent: not reworded, not through `click`, not through another tool. A changed
text is a new draft and needs a new `approve_batch`. An approval is used once and lasts two hours.

### When `reply` can't work a site's reply box

`reply` says so and sends nothing. Do it by hand in the window: `click` the comment's Reply, `type` the approved
text into the box, `click` the site's send button. Kea compares what is in the box with what the person approved
for that site: the same text goes through with no second question; any other text asks them again.

### Direct messages, and new posts or comments

`comments` reads comment lists. For an inbox, `open` it and `read` the thread. To answer, put the drafts in the same
`approve_batch`, with `site` (the address, like `instagram.com`) and `where` ("answer to Robin's message about
prints") in place of `to`. Then `type` each approved text into the message box and `click` Send.

## Pace: one at a time, never on a timer

- **Reading** goes as fast as the site allows. Scroll, open threads, read every page.
- **Sending** goes at a person's pace: one `reply`, look at the result, then the next. Kea leaves a few seconds
  between replies on a site by itself.
- **Never post on a timer.** No scheduled task, loop or sub-agent that posts, comments or replies on its own, and no
  batch fired off in parallel. The reason: Instagram, X and LinkedIn ban automated posting and commenting through a
  browser, and they close accounts for it. Replies the person read and approved, sent one by one, are what a person
  does. Replies sent by a program on a schedule are what gets an account closed.
- A scheduled run with nobody there can read and draft, and leave the drafts for the person. `approve_batch` gets no
  answer, so nothing is sent.
- If a site shows a "prove you're human" check or says it has limited the account, stop sending, `show_window`, and
  tell the person.

## Which way Kea reads

- **The page, by default.** Kea's window is signed in as the person, so it sees what they see. Nothing to set up.
- **The site's API, when the person connected one.** `connect_api` asks them for the key in Kea's own window; you
  never see it.
  - `youtube`: a YouTube Data API key. `comments` with a video's address reads through it. A key only reads:
    replies go through the page (`comments` with `route: "browser"` gives the ids for that).
  - `instagram`: a Meta Graph API token, for a business or creator account. `comments` with a post's address, or
    with `site: "instagram"` for the newest posts, reads through it, and `reply` posts through it.
- Don't ask the person to connect an API unless they want one. Say in your report which way was used.
- If `comments` finds no list, it hands you the page. Scroll (`scroll`), open the right tab of the page, or read the
  comments from the text.

## Where each site keeps them

Sites move things. These are where to start; `read` the page and follow the names it shows now.

### YouTube

- Every comment on the channel: `https://studio.youtube.com`, then "Community" in the left menu (older layouts:
  "Comments"). The filter at the top shows "I haven't responded" by default.
- One video's comments: `https://studio.youtube.com/video/<id>/comments`, or the video's own page
  (`https://www.youtube.com/watch?v=<id>`), where they load under the video as you scroll.
- Signed out: `sign_in` (Google: the person signs in once in a plain window).

### Instagram

- A business or creator account: Meta Business Suite's inbox, `https://business.facebook.com/latest/inbox/all`. Its
  tabs split Messenger, Instagram messages, and Instagram and Facebook comments. Prefer it: comments from every post
  are in one list.
- Any account: a post's own page (`https://www.instagram.com/p/<code>/`), with its comments beside the picture.
  Messages: `https://www.instagram.com/direct/inbox/`.

### TikTok

- Comments on your videos: `https://www.tiktok.com/tiktokstudio/comment`.
- Messages: `https://www.tiktok.com/messages`.

### Reddit

- Replies to your posts and comments: `https://www.reddit.com/notifications`. A thread's comments: the post's page.
- Messages and chat: `https://www.reddit.com/message/inbox` and `https://chat.reddit.com`.
- Each subreddit has its own rules on self-promotion. Read them before drafting anything that promotes.

### X

- Replies and mentions: `https://x.com/notifications/mentions`. A post's replies: the post's own page.
- Messages: `https://x.com/messages`.

## What to say afterwards

Two or three lines: how many comments you read and where, which way (page or API), which replies went out, which the
person left unticked, and anything waiting on them.
