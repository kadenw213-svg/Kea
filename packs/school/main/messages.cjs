// Class-site messages in Kea, like email: read a message in full, write a reply or a new message here, and Kea sends it
// through the class site (browser.sendMessage presses the site's own Reply and Send). The messages come from the class
// site's whole mailbox (its Inbox and Sent folders, read every 15 minutes by the primary) and its alerts; drafts, what
// was sent from Kea and the bodies read are kept in the profile's messages.json.
//   messages.json  { drafts: { [key]: { course, to, subject, body, replyTo, at } }, sent: [{ id, at, course, to,
//                    subject, body, replyTo, confirmed, why }], bodies: { [id]: { text, at } },
//                    box: { at, inbox: [msg], sent: [msg], seeded }, seen }   msg = { id, url, subject, from, date,
//                    unread, course, first }
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { BrowserWindow } = require('electron');
// (ipcMain through the pack's handle: its handlers go when the pack is turned off.)
const { ipc: ipcMain } = require('../../../electron/core/packs/api.cjs').pack('school');
const profiles = require('./profiles.cjs');
const { handleApp } = require('../../../electron/core/packs/api.cjs').ipcGuard;
const sites = () => require('./sites.cjs');

const file = () => path.join(profiles.paths().dir, 'messages.json');
function read() {
  try {
    const m = JSON.parse(fs.readFileSync(file(), 'utf8'));
    return { drafts: m.drafts || {}, sent: m.sent || [], bodies: m.bodies || {}, box: m.box || { inbox: [], sent: [] }, seen: m.seen || null, readHere: m.readHere || [] };
  } catch {
    return { drafts: {}, sent: [], bodies: {}, box: { inbox: [], sent: [] }, seen: null };
  }
}
function write(m) {
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  const tmp = `${file()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(m, null, 1));
  fs.renameSync(tmp, file());
}
const changed = () => BrowserWindow.getAllWindows().forEach((w) => w.webContents.send('scholar:changed'));

let deps = null;
// (Each class site's mailbox is read on its own schedule.)
const syncing = new Map();
const lastSync = new Map();
const notes = [];
const mailId = (r) => `mail:${crypto.createHash('sha1').update(r.url || `${r.subject}|${r.from}|${r.date}`).digest('hex').slice(0, 16)}`;

/**
 * Read the class site's mailbox (Inbox and Sent) into Kea, at most every 15 minutes unless `force`. New unread
 * messages are notified (clicking one opens it in Kea's Messages). Returns { inbox, sent } counts, or null when skipped.
 */
async function syncMailbox(force = false) {
  if (!deps) return null;
  const site = profiles.active();
  if (syncing.has(site)) return syncing.get(site);
  if (!force && Date.now() - (lastSync.get(site) || 0) < 15 * 60e3) return null;
  lastSync.set(site, Date.now());
  const run = (async () => {
    const { browser, db } = deps;
    if (!(await browser.status()).signedIn) return null;
    const box = await browser.readMailbox();
    // Which class a message is about: its code in the subject or text, or its sender teaching the class.
    const classes = await db.courses(profiles.paths().db, profiles.paths().textbooks, {}).catch(() => []);
    const courseOf = (r) => {
      const hay = `${r.subject} ${r.text} ${r.from}`;
      const byCode = classes.find((c) => c.code && new RegExp(`\\b${c.code.replace(/(\D+)(\d+)/, '$1\\s*$2')}`, 'i').test(hay));
      if (byCode) return byCode.code;
      // (The surname: the last plain word, so "Kristin R. Rowan, Ph.D." is Rowan.)
      const last = (n) => String(n || '').replace(/,.*$/, '').split(/[^A-Za-z'-]+/).filter((w) => w.length > 2).pop() || '';
      const byTeacher = classes.find((c) => c.instructor && last(c.instructor) && new RegExp(`\\b${last(c.instructor)}\\b`, 'i').test(r.from || ''));
      return byTeacher?.code || '';
    };
    const m = read();
    const before = new Map((m.box.inbox || []).map((x) => [x.id, x]));
    const shape = (rows, folder) =>
      rows.map((r) => {
        const id = mailId(r);
        const old = (folder === 'inbox' ? before : new Map((m.box.sent || []).map((x) => [x.id, x]))).get(id);
        return { id, folder, url: r.url, subject: r.subject, from: r.from, date: r.date, unread: !!r.unread && !(m.readHere || []).includes(id), course: courseOf(r) || old?.course || '', first: old?.first || new Date().toISOString(), preview: r.text };
      });
    const inbox = shape(box.inbox, 'inbox');
    const sent = shape(box.sent, 'sent');
    // An empty read when messages were there before is a page Kea couldn't read, not an empty mailbox: keep the old.
    const keepOld = !inbox.length && before.size > 0;
    const fresh = read();
    // (Messages that scrolled off the class site's first page are kept: the mailbox in Kea only grows.)
    const merged = (now, old) => [...now, ...(old || []).filter((o) => !now.some((x) => x.id === o.id))].slice(0, 1000);
    fresh.box = {
      at: new Date().toISOString(),
      inbox: keepOld ? fresh.box.inbox : merged(inbox, fresh.box.inbox),
      sent: merged(sent, fresh.box.sent),
      seeded: true
    };
    fresh.seen = box.seen;
    write(fresh);
    changed();
    // New unread mail since the last read (not on the very first read, which would notify the whole mailbox).
    if (m.box.seeded && !keepOld) {
      // Each one is also a notification in Scholar's Notifications list.
      const who = (n) => String(n.from || '').replace(/<[^>]*>?.*$/, '').replace(/"/g, '').trim();
      deps.precheck.addInboxItems(inbox.filter((x) => x.unread && !before.has(x.id)).map((n) => ({ id: n.id, kind: 'message', course: n.course, title: n.subject || 'New message', body: [who(n) && `From ${who(n)}`, n.preview && !String(n.subject).startsWith(n.preview) ? n.preview : ''].filter(Boolean).join('\n'), at: n.first, url: n.url || '' })));
      const { Notification } = require('electron');
      const notify = require('../../../electron/core/packs/api.cjs').notify;
      for (const n of inbox.filter((x) => x.unread && !before.has(x.id)).slice(0, 5)) {
        if (!Notification.isSupported() || !notify.wanted('message', n.course)) continue;
        // Who sent it and the class, then the subject and the whole message; a click opens it in Kea with Reply open.
        const from = String(n.from || '').replace(/<[^>]*>?.*$/, '').replace(/"/g, '').trim();
        const note = new Notification({ title: [from || 'New message', n.course].filter(Boolean).join(' · '), body: `${n.subject}${n.preview && !String(n.subject).startsWith(n.preview) ? `\n${n.preview}` : ''}`, silent: notify.silent() });
        // (The id as Kea's window knows it, with its class site.)
        const shown = profiles.qualify(profiles.active(), n.id);
        note.on('click', () => openInKea(shown, true));
        note.show();
        notes.push(note);
        notes.splice(0, Math.max(0, notes.length - 20));
      }
    }
    // The newest messages' text, read ahead (a few each time), so they open at once.
    const fetched = read();
    for (const x of inbox.filter((i) => !fetched.bodies[i.id]).slice(0, 4)) {
      try {
        const page = await browser.readMessage(x.url ? x.url : { loc: { folder: 'inbox', subject: x.subject, date: x.date } });
        const now = read();
        now.bodies[x.id] = { text: page.text, at: new Date().toISOString() };
        write(now);
        // (Only messages that arrived since the mailbox was first read: old mail isn't a new hint.)
        if (m.box.seeded && !before.has(x.id)) await noteHint(x, cleanMessage(page.text).body);
      } catch {}
    }
    if (inbox.length) changed();
    // Each new message is a School trigger event for pipelines ("A new message comes in"), with its whole text when
    // Kea read it above (else the preview the mailbox shows). Not on the first read, like the notifications.
    if (m.box.seeded && !keepOld) {
      const bodies = read().bodies;
      const who = (n) => String(n.from || '').replace(/<[^>]*>?.*$/, '').replace(/"/g, '').trim();
      for (const n of inbox.filter((x) => x.unread && !before.has(x.id)).slice(0, 20)) {
        try {
          const full = bodies[n.id]?.text ? cleanMessage(bodies[n.id].text).body : '';
          require('../../../electron/core/packs/api.cjs').pipelineTriggers.schoolEvent({ kind: 'message', id: n.id, course: n.course, title: n.subject || 'New message', subject: n.subject || '', from: who(n), body: full || n.preview || '', date: n.date || n.first, url: n.url || '' });
        } catch {}
      }
    }
    return { inbox: inbox.length, sent: sent.length, unreadable: keepOld };
  })().finally(() => {
    syncing.delete(site);
  });
  syncing.set(site, run);
  return run;
}

/**
 * Just the message from a read class-site page: D2L's page around it (the site header, "Message Preview", the
 * From/To/Received/Subject lines, the Reply/Forward buttons) and its messaging disclaimer are dropped, and an earlier
 * message quoted under a reply ("At 12:48 AM on Monday, … wrote") is split off. { body, quoted }.
 */
function cleanMessage(text) {
  let t = String(text || '').replace(/\r/g, '');
  // The message starts after the Subject line (or the Received line when there's no subject).
  const lines = t.split('\n');
  let start = lines.findIndex((l) => /^Subject\s*\S/.test(l.trim()));
  if (start < 0) start = lines.findIndex((l) => /^Received\s*\S/.test(l.trim()));
  if (start >= 0) t = lines.slice(start + 1).join('\n');
  // …and ends at the page's own buttons.
  t = t.replace(/\n\s*Reply\s*Reply All[\s\S]*$/i, '');
  t = t.replace(/D2L internal messaging may be used by your instructor[^\n]*/gi, '');
  // An earlier message quoted under this one.
  let quoted = '';
  const q = t.search(/\n-{6,}\s*\n\s*At [^\n]{0,120}wrote|\nAt [^\n]{0,120}wrote\s*\n|\nOn [^\n]{0,120}wrote:?\s*\n/);
  if (q >= 0) {
    quoted = t
      .slice(q)
      .replace(/^\s*-{6,}\s*/, '')
      .trim();
    t = t.slice(0, q);
  }
  const tidy = (s) => s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return { body: tidy(t), quoted: tidy(quoted) };
}

// A message that tells the class what to practice for a test ("practice this, the practical will have more like it").
const TESTISH = /\b(exams?|tests?|quiz(zes)?|practicals?|midterms?|finals?)\b/i;
const PRACTICE = /\b(similar|like (this|these|it|that|the ones?)|more (of|like)|will (have|include|look like|be like)|same (type|kind|format|style)|focus on|make sure (you )?(know|can)|practice (this|these|that|those|problems?|questions?|exercises?)|be able to)\b/i;

/** The surname in a name as the class site shows it: the last plain word, so "Kristin R. Rowan, Ph.D." is rowan. */
const surname = (n) =>
  (String(n || '').replace(/<[^>]*>?.*$/, '').replace(/,.*$/, '').split(/[^A-Za-z'-]+/).filter((w) => w.length > 2).pop() || '').toLowerCase();
/**
 * Whether a message's sender is the class's instructor: the instructor's surname (from the class's own record) is a
 * whole word of the sender's name. A class whose instructor Kea doesn't know has no instructor messages: a hint steers
 * what every practice set is written from, so a classmate's or a stranger's message must never count as one.
 */
function fromInstructor(from, instructor) {
  const s = surname(instructor);
  if (!s) return false;
  const name = String(from || '').replace(/<[^>]*>?.*$/, '').toLowerCase();
  return name.split(/[^a-z'-]+/).includes(s);
}

/**
 * A new instructor message that's a study hint: kept for the class's practice sets, and 25 new questions in that
 * style written now for the class's next test (or the test it names). Only a message whose sender is the class's
 * instructor (fromInstructor), or a class announcement (`x.announcement`: only instructors post those), about a class
 * Kea knows. (Before 2026-12-14 any message not sent by the student counted, a classmate's included.)
 */
async function noteHint(x, body) {
  try {
    if (!x.course || !body || !TESTISH.test(body) || !PRACTICE.test(body)) return;
    if (/no.?reply|automated/i.test(x.from || '') || x.folder === 'sent') return;
    const { db } = deps;
    const p = profiles.paths();
    const course = (await db.courses(p.db, p.textbooks, {})).find((c) => c.code === x.course);
    if (!course) return;
    if (!x.announcement && !fromInstructor(x.from, course.instructor)) return;
    const study = require('./study.cjs');
    const from = String(x.from || '').replace(/<[^>]*>?.*$/, '').replace(/"/g, '').trim();
    if (!study.addHint(course.id, { id: x.id, at: new Date().toISOString(), from, subject: x.subject, text: body })) return;
    // (The hint is always kept: every set written for the class follows it. The setting is only about writing a new
    // set for it right away.)
    if (require('../../../electron/core/packs/api.cjs').settings.get('scholar.instructorHints', true) === false) return;
    // Which test: one the message names ("the practical", "Exam 3"), else the class's next one.
    const next = await db.nextTests(p.db);
    const tests = new Map();
    for (const [key, t] of Object.entries(next)) {
      const [cid, label] = key.split('|');
      if (cid !== course.id) continue;
      const k = `${t.date}|${t.title}`;
      if (!tests.has(k)) tests.set(k, { ...t, chapters: [] });
      tests.get(k).chapters.push(label);
    }
    const list = [...tests.values()].sort((a, b) => a.date.localeCompare(b.date));
    const words = (s) => String(s).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !/^(the|and|for|chapters?|exam|test|quiz)$/.test(w));
    const named = list.find((t) => words(t.title).some((w) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(body))) || list[0];
    if (!named) return;
    // (One new set per class every three days, however many hints arrive.)
    const recent = study.list().find((e) => e.courseId === course.id && e.fromHint && Date.now() - Date.parse(e.createdAt) < 3 * 864e5);
    if (recent) return;
    const { id } = await study.request({ kind: 'exam', courseId: course.id, chapters: named.chapters, count: 25, mode: 'new', fromHint: true });
    require('./runner.cjs').run('practice', id, 'schedule');
    changed();
  } catch (err) {
    console.error('Study hint', err);
  }
}

/** Bring Kea forward on its Messages page, with this message open. */
function openInKea(id, reply = false) {
  const w = BrowserWindow.getAllWindows().find((x) => !x.isDestroyed() && /index\.html|localhost/.test(x.webContents.getURL()));
  if (!w) return;
  if (w.isMinimized()) w.restore();
  w.show();
  w.focus();
  w.webContents.send('scholar:openMail', id, reply);
}

function register({ browser, precheck, db }) {
  deps = { browser, precheck, db };
  // Every message Kea knows: the class site's mailbox, and alerts for any the mailbox read hasn't caught yet.
  const inboxMessages = () => {
    const box = read().box.inbox || [];
    const urls = new Set(box.map((x) => x.url).filter(Boolean));
    const alerts = precheck
      .readInbox()
      .items.filter((i) => i.kind === 'message' && !i.id.startsWith('mail:') && !(i.url && urls.has(i.url)))
      .map((i) => ({ id: i.id, course: i.course || '', title: i.title, from: '', preview: i.body || '', at: i.at, url: i.url || '', read: !!i.read }));
    // (A mailbox message without a link of its own is opened by clicking it in its folder: its `loc`.)
    return [...box.map((x) => ({ id: x.id, course: x.course, title: x.subject, from: x.from, preview: x.preview || '', at: x.date || x.first, sortAt: x.first, url: x.url, loc: { folder: x.folder || 'inbox', subject: x.subject, date: x.date }, read: !x.unread })), ...alerts];
  };

  // (Every class site's messages together; each one's id says its site.)
  handleApp(ipcMain, 'scholar:mailList', async () => {
    const parts = await sites().each(() => listOne());
    const home = parts[0]?.value || { messages: [], sent: [], drafts: [], checked: null };
    const rest = parts.slice(1).filter((x) => x.value);
    if (!rest.length) return home;
    const tagged = (key) => parts.flatMap(({ ws, value }) => (value ? value[key].map((x) => sites().tag(ws, x)) : []));
    const at = (x) => String(x.at || '');
    return {
      messages: tagged('messages').sort((a, b) => at(b).localeCompare(at(a))),
      sent: tagged('sent').sort((a, b) => at(b).localeCompare(at(a))),
      drafts: home.drafts,
      checked: parts.map((x) => x.value?.checked).filter(Boolean).sort().pop() || null
    };
  });
  const listOne = () => {
    const m = read();
    // Sent: what Kea sent, then the class site's Sent folder (messages sent there directly, or before Kea).
    const mine = m.sent.slice(0, 200);
    const siteSent = (m.box.sent || [])
      .filter((x) => !mine.some((s) => s.confirmed && s.subject && x.subject && s.subject.toLowerCase().includes(x.subject.toLowerCase().replace(/^re:\s*/, ''))))
      .map((x) => ({ id: x.id, at: x.date || x.first, course: x.course, to: x.from, subject: x.subject, body: m.bodies[x.id]?.text ? cleanMessage(m.bodies[x.id].text).body : '', replyTo: null, confirmed: true, why: null, url: x.url, fromSite: true }));
    return {
      messages: inboxMessages().map((i) => {
        const c = m.bodies[i.id]?.text ? cleanMessage(m.bodies[i.id].text) : null;
        // (The mailbox row's own text is the subject, sender and size run together: no use as a preview.)
        const preview = c?.body || (String(i.preview || '').startsWith(i.title) ? '' : i.preview || '');
        return { id: i.id, course: i.course || '', title: i.title, from: i.from || '', preview: preview.replace(/\s+/g, ' ').slice(0, 200), at: i.at, url: i.url || '', canOpen: !!(i.url || i.loc), read: !!i.read, full: c?.body || null, quoted: c?.quoted || null };
      }),
      sent: [...mine, ...siteSent],
      drafts: Object.entries(m.drafts).map(([key, d]) => ({ key, ...d })),
      checked: m.box.at || null
    };
  };

  // Read the class site's mailbox now (the Refresh button).
  handleApp(ipcMain, 'scholar:mailSync', async () => {
    const parts = await sites().each(() => syncMailbox(true));
    return parts.map((x) => x.value).find(Boolean) || null;
  });
  // A message opened in Kea counts as read here (the class site marks it read when Kea opens it to read the body).
  const markRead = (id) => {
    const m = read();
    const x = (m.box.inbox || []).find((i) => i.id === id);
    if (x && x.unread) {
      x.unread = false;
      write(m);
    }
  };

  // The whole message, read from the class site (and kept, so it opens at once next time).
  handleApp(ipcMain, 'scholar:mailRead', (_e, id, refresh) => sites().routed(id, (raw) => readOne(raw, refresh)));
  const readOne = async (id, refresh) => {
    const m = read();
    const out = (b) => ({ ...b, ...(b.text ? { text: cleanMessage(b.text).body, quoted: cleanMessage(b.text).quoted } : {}) });
    if (!refresh && m.bodies[id]) return out(m.bodies[id]);
    const box = inboxMessages().find((i) => i.id === id);
    const sentItem = (read().box.sent || []).find((x) => x.id === id);
    const item = box || (sentItem && { ...sentItem, loc: { folder: 'sent', subject: sentItem.subject, date: sentItem.date } });
    if (!item?.url && !item?.loc) return { text: item?.preview || '', at: null, noLink: true };
    const page = await browser.readMessage(item.url ? item.url : { loc: item.loc });
    markRead(id);
    const fresh = read();
    fresh.bodies[id] = { text: page.text, at: new Date().toISOString() };
    // (Only the newest 300 are kept.)
    const keys = Object.keys(fresh.bodies);
    for (const k of keys.slice(0, Math.max(0, keys.length - 300))) delete fresh.bodies[k];
    write(fresh);
    return out(fresh.bodies[id]);
  };

  handleApp(ipcMain, 'scholar:mailDraft', (_e, key, draft) => {
    const m = read();
    const k = String(key || '').slice(0, 120);
    if (!k) return false;
    if (draft && String(draft.body || '').trim()) m.drafts[k] = { course: String(draft.course || ''), to: String(draft.to || '').slice(0, 500), subject: String(draft.subject || '').slice(0, 300), body: String(draft.body).slice(0, 20000), replyTo: draft.replyTo || null, at: new Date().toISOString() };
    else delete m.drafts[k];
    write(m);
    return true;
  });

  // Send: only when the student presses Send in Kea. One at a time, never retried by itself (a retry could send twice).
  let sending = false;
  // (Through the class site the message is from, or the one with the class it's sent in.)
  handleApp(ipcMain, 'scholar:mailSend', async (_e, msg) => {
    if (msg?.replyTo) {
      const { ws, id } = profiles.split(msg.replyTo);
      return profiles.within(ws, () => sendOne({ ...msg, replyTo: id }));
    }
    const code = String(msg?.course || '');
    const found = (await sites().each(async () => (await db.watchList(profiles.paths().db, { all: true })).some((c) => c.code === code))).find((x) => x.value);
    return profiles.within(found ? found.ws : profiles.home(), () => sendOne(msg));
  });
  const sendOne = async (msg) => {
    if (sending) throw new Error('A message is already being sent. Wait for it to finish.');
    const body = String(msg?.body || '').trim();
    if (!body) throw new Error('Write something first.');
    const reply = msg.replyTo ? inboxMessages().find((i) => i.id === msg.replyTo) : null;
    if (msg.replyTo && !reply?.url && !reply?.loc) throw new Error('That message has no class-site link to reply through. Open it on the class site instead.');
    const course = String(msg.course || reply?.course || '');
    const ou = course ? (await db.watchList(profiles.paths().db, { all: true })).find((c) => c.code === course)?.ou || '' : '';
    if (!reply && !ou) throw new Error('Pick the class to send it through.');
    if (!reply && !/@|\w/.test(String(msg.to || ''))) throw new Error('Add who it’s to.');
    sending = true;
    try {
      const r = await browser.sendMessage({ url: reply?.url || '', loc: reply && !reply.url ? reply.loc : null, ou, subject: String(msg.subject || ''), body, to: String(msg.to || '') });
      const m = read();
      m.sent.unshift({ id: `${Date.now()}`, at: new Date().toISOString(), course, to: String(msg.to || ''), subject: String(msg.subject || reply?.title || ''), body, replyTo: msg.replyTo || null, confirmed: !!r.sent, why: r.why || null });
      m.sent = m.sent.slice(0, 500);
      // A sent message's draft goes; one Kea couldn't confirm stays until the student says it went.
      if (r.sent && msg.draftKey) delete m.drafts[msg.draftKey];
      write(m);
      changed();
      return r;
    } finally {
      sending = false;
    }
  };
}

/** The class site's mailbox as the phone shows it, newest first: each message with its full text once Kea has read it. */
function phoneMail() {
  const m = read();
  return (m.box.inbox || []).slice(0, 200).map((x) => {
    const c = m.bodies[x.id]?.text ? cleanMessage(m.bodies[x.id].text) : null;
    const preview = String(x.preview || '').startsWith(x.subject) ? '' : x.preview || '';
    return { id: x.id, course: x.course || '', subject: x.subject || '', from: x.from || '', date: x.date || '', first: x.first || '', read: !x.unread, url: x.url || '', text: c?.body || preview };
  });
}

/** Mailbox messages read on the phone (phone.json `read`): read here too. Returns how many changed. */
function markMailRead(ids) {
  const want = new Set((ids || []).filter((x) => typeof x === 'string'));
  if (!want.size) return 0;
  const m = read();
  let n = 0;
  for (const x of m.box.inbox || []) if (x.unread && want.has(x.id)) (x.unread = false), n++;
  // (Remembered, since reading on the phone doesn't open it on the class site, which still says unread.)
  if (n) m.readHere = [...new Set([...(m.readHere || []), ...want])].slice(-500);
  if (n) {
    write(m);
    changed();
  }
  return n;
}

module.exports = { noteHint, register, syncMailbox, phoneMail, markMailRead, _test: { cleanMessage, fromInstructor, surname } };
