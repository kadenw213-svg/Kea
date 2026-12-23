// The post queue (2026-12-11), the pure part: the file each project folder keeps, what an item is, and the only ways
// its status may change. Owner's decision: Claude and pipelines make and schedule everything, but every post to a
// public account waits here until the person taps Approve (on the PC, or in the phone app), unless the person, with a
// real click, let that pipeline post without asking (Kea 0.167, makeGrant below): then it's approved as it arrives.
//
// The file: <folder>/.kea-social.json, so the queue travels and syncs with the folder. Pretty-printed, one field per
// line and items in the order they were made, so a change is a small diff.
//   { "kea": "social-queue", "v": 1, "items": [ { id, kind, platform, account, format, title, caption, media,
//     mediaUrls, options, scheduledAt, madeBy, status, createdAt, updatedAt, device, approval, result, replyTo,
//     phoneRequest } ] }
//
// Status:  waiting ──approve──▶ approved ──(its time, on the PC that posts it)──▶ posting ──▶ posted | failed
//            │  ▲                  │                                                            │
//            │  └──edit caption────┘                                       retry (a real click) ┘ (back to approved)
//            └──reject──▶ rejected ◀──reject── approved
//
// Approval can't be faked: `approval` carries a seal, an HMAC by this PC's key (core/tools/outbox/approvals/key.cjs) over exactly what
// was approved (platform, account, caption, media with their size and time, scheduled time, the PC that posts it). A
// file edit that writes "approved" (or changes the caption, the media or the time after approval) breaks the seal,
// and the scheduler posts only items whose seal holds. The seal is made only by approveItem(), which index.cjs calls
// only for a real click on the PC (core/tools/outbox/approvals/userAction.cjs) or the phone app's signed answer (core/tools/outbox/approvals/core.cjs).
'use strict';
const crypto = require('crypto');
const { canon } = require('./approvals/core.cjs');

const FILE = '.kea-social.json';
const STATUSES = ['waiting', 'approved', 'posting', 'posted', 'failed', 'rejected'];
const KINDS = ['post', 'reply'];
/** A post stuck in "posting" this long (Kea closed mid-way) is marked failed, never posted again by itself. */
const STUCK_MS = 30 * 60e3;

const str = (v, n) => String(v ?? '').slice(0, n);
const iso = (v) => {
  const t = Date.parse(String(v || ''));
  return Number.isFinite(t) ? new Date(t).toISOString() : '';
};

/** The queue file's items, cleaned (bad entries dropped). Never throws. */
function parseQueue(text) {
  let j;
  try {
    j = JSON.parse(String(text || ''));
  } catch {
    return { items: [], bad: !!String(text || '').trim() };
  }
  const items = Array.isArray(j?.items) ? j.items.filter((x) => x && typeof x === 'object' && typeof x.id === 'string' && STATUSES.includes(x.status)) : [];
  return { items };
}
/** The file's text: stable key order, one field per line. */
function writeQueue(items) {
  const ORDER = ['id', 'kind', 'platform', 'account', 'format', 'title', 'caption', 'media', 'mediaUrls', 'options', 'scheduledAt', 'madeBy', 'status', 'createdAt', 'updatedAt', 'device', 'approval', 'result', 'replyTo', 'phoneRequest'];
  const ordered = items.map((it) => {
    const o = {};
    for (const k of ORDER) if (it[k] !== undefined) o[k] = it[k];
    return o;
  });
  return `${JSON.stringify({ kea: 'social-queue', v: 1, items: ordered }, null, 2)}\n`;
}

/**
 * A new item from what a pipeline, a session or the person gave. Always "waiting": whatever status, approval or
 * result the input claims is ignored. `platforms`: the known platform ids and their formats. Throws in plain words.
 */
function newItem(input, { platforms, now = Date.now, device = '', id = crypto.randomBytes(6).toString('hex') } = {}) {
  const p = platforms[String(input?.platform || '').toLowerCase()];
  if (!p) throw new Error(`Kea can’t post to “${str(input?.platform, 40)}”. It posts to ${Object.values(platforms).map((x) => x.name).join(', ')}.`);
  const kind = KINDS.includes(input.kind) ? input.kind : 'post';
  const format = kind === 'reply' ? 'reply' : p.formats.some((f) => f.id === input.format) ? input.format : p.formats[0].id;
  const media = (Array.isArray(input.media) ? input.media : input.media ? [input.media] : []).map((m) => str(m, 1000)).filter(Boolean).slice(0, 20);
  const mediaUrls = (Array.isArray(input.mediaUrls) ? input.mediaUrls : input.mediaUrls ? [input.mediaUrls] : []).map((m) => str(m, 2000)).filter((u) => /^https:\/\//i.test(u)).slice(0, 20);
  const caption = str(input.caption, 10000);
  if (kind === 'reply' && !input.replyTo?.commentId) throw new Error('A reply needs the comment it answers.');
  const at = iso(input.scheduledAt) || new Date(now()).toISOString();
  const t = new Date(now()).toISOString();
  return {
    id,
    kind,
    platform: p.id,
    account: str(input.account, 80),
    format,
    ...(input.title ? { title: str(input.title, 200) } : {}),
    caption,
    media,
    ...(mediaUrls.length ? { mediaUrls } : {}),
    ...(input.options && typeof input.options === 'object' ? { options: JSON.parse(JSON.stringify(input.options)) } : {}),
    scheduledAt: at,
    madeBy: { kind: ['pipeline', 'session', 'person'].includes(input.madeBy?.kind) ? input.madeBy.kind : 'pipeline', name: str(input.madeBy?.name || '', 120), ...(input.madeBy?.file ? { file: str(input.madeBy.file, 500) } : {}) },
    status: 'waiting',
    createdAt: t,
    updatedAt: t,
    device: str(device, 80),
    approval: null,
    result: null,
    ...(kind === 'reply' ? { replyTo: { postId: str(input.replyTo.postId, 200), commentId: str(input.replyTo.commentId, 200), text: str(input.replyTo.text, 2000), ...(input.replyTo.author ? { author: str(input.replyTo.author, 100) } : {}) } } : {})
  };
}

/** What an approval covers. `media`: each file's { size, mtime } (or null when it's gone). */
function approvedContent(it, mediaInfo = () => null) {
  return {
    id: it.id,
    kind: it.kind,
    platform: it.platform,
    account: it.account,
    format: it.format,
    title: it.title || '',
    caption: it.caption,
    media: (it.media || []).map((p) => ({ p, f: mediaInfo(p) })),
    mediaUrls: it.mediaUrls || [],
    options: it.options || null,
    scheduledAt: it.scheduledAt,
    device: it.device,
    replyTo: it.replyTo || null
  };
}
const sealFor = (key, it, by, at, mediaInfo) => crypto.createHmac('sha256', key).update(canon({ c: approvedContent(it, mediaInfo), by, at })).digest('base64url');
/** Whether an item's approval holds: made by this PC's key, over exactly what the item is now. */
function approvalHolds(key, it, mediaInfo) {
  const a = it?.approval;
  if (!a || typeof a.seal !== 'string' || typeof a.by !== 'string' || typeof a.at !== 'string') return false;
  const want = Buffer.from(sealFor(key, it, a.by, a.at, mediaInfo));
  const got = Buffer.from(a.seal);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

/** A short signature of an item's content (the phone request carries it: a phone "yes" to older content is void). */
const contentSig = (it, mediaInfo) => crypto.createHash('sha256').update(canon(approvedContent(it, mediaInfo))).digest('base64url').slice(0, 22);

// ---------- The only changes allowed ----------
const bad = (it, what) => {
  throw new Error(`This ${it.kind === 'reply' ? 'reply' : 'post'} is ${it.status}, so it can’t be ${what}.`);
};
/** Approve (by: 'pc' | 'phone'): only index.cjs calls this, for a real click or the phone's signed answer. */
function approveItem(key, it, { by, now = Date.now, mediaInfo }) {
  if (it.status !== 'waiting') bad(it, 'approved');
  const at = new Date(now()).toISOString();
  const next = { ...it, status: 'approved', updatedAt: at };
  next.approval = { by, at, seal: sealFor(key, next, by, at, mediaInfo) };
  return next;
}
function rejectItem(it, { now = Date.now } = {}) {
  if (it.status !== 'waiting' && it.status !== 'approved') bad(it, 'rejected');
  return { ...it, status: 'rejected', approval: null, updatedAt: new Date(now()).toISOString() };
}
/** A new caption needs a new approval. */
function editCaption(it, caption, { now = Date.now } = {}) {
  if (it.status !== 'waiting' && it.status !== 'approved') bad(it, 'changed');
  return { ...it, caption: str(caption, 10000), status: 'waiting', approval: null, updatedAt: new Date(now()).toISOString() };
}
/** A new time. An approved item stays approved: the person's own click re-seals it (index.cjs). */
function reschedule(key, it, at, { now = Date.now, mediaInfo } = {}) {
  if (it.status !== 'waiting' && it.status !== 'approved' && it.status !== 'failed') bad(it, 'rescheduled');
  const when = iso(at);
  if (!when) throw new Error('That isn’t a date and time Kea understands.');
  const next = { ...it, scheduledAt: when, updatedAt: new Date(now()).toISOString() };
  if (it.status === 'approved' && approvalHolds(key, it, mediaInfo)) {
    const a = it.approval;
    next.approval = { by: a.by, at: a.at, seal: sealFor(key, next, a.by, a.at, mediaInfo) };
  } else if (it.status !== 'failed') {
    next.status = 'waiting';
    next.approval = null;
  }
  return next;
}
/** Start posting: the scheduler marks it before the first request, so it's never sent twice. */
function markPosting(it, { now = Date.now } = {}) {
  if (it.status !== 'approved') bad(it, 'posted');
  return { ...it, status: 'posting', result: { startedAt: new Date(now()).toISOString() }, updatedAt: new Date(now()).toISOString() };
}
function markPosted(it, r, { now = Date.now } = {}) {
  return { ...it, status: 'posted', result: { ...(r.id ? { id: String(r.id) } : {}), ...(r.url ? { url: String(r.url) } : {}), at: new Date(now()).toISOString() }, updatedAt: new Date(now()).toISOString() };
}
function markFailed(it, error, { now = Date.now } = {}) {
  return { ...it, status: 'failed', result: { error: str(error, 600), at: new Date(now()).toISOString() }, updatedAt: new Date(now()).toISOString() };
}
/** Try a failed post again: back to approved, but only while its approval still holds. */
function retryItem(key, it, { now = Date.now, mediaInfo } = {}) {
  if (it.status !== 'failed') bad(it, 'tried again');
  if (!approvalHolds(key, it, mediaInfo)) return { ...it, status: 'waiting', approval: null, result: null, updatedAt: new Date(now()).toISOString() };
  return { ...it, status: 'approved', result: null, updatedAt: new Date(now()).toISOString() };
}

/**
 * What the scheduler posts now: approved, its time come, for this PC, and its approval holding. Items whose approval
 * doesn't hold (a file edit) come back in `void`, to be put back to waiting.
 */
function due(items, { key, device, now = Date.now, mediaInfo }) {
  const t = now();
  const ready = [];
  const voided = [];
  for (const it of items) {
    if (it.status !== 'approved') continue;
    if (!approvalHolds(key, it, mediaInfo)) {
      if (it.device === device) voided.push(it);
      continue;
    }
    if (it.device !== device) continue;
    if (Date.parse(it.scheduledAt) <= t) ready.push(it);
  }
  return { ready, voided };
}
/** Posts left in "posting" (Kea closed while posting) after STUCK_MS: failed, with a plain note. */
function stuck(items, { device, now = Date.now }) {
  return items.filter((it) => it.status === 'posting' && it.device === device && now() - Date.parse(it.result?.startedAt || it.updatedAt) > STUCK_MS);
}

// ---------- Posting without asking (Kea 0.167, owner 2026-12-13: "I want it to be able to post automatically as well") ----------
// A standing permission, given with a real click in the post queue (index.cjs actions.allowAuto): posts a pipeline adds
// for that platform and account are approved as they arrive, up to `perDay` a day, recorded as approved "auto". Sealed
// like an approval (an HMAC by this PC's key), so a file edit, a pipeline or the AI can't make one.
//   { id, pipeline, platform, account, perDay, at, seal }
// (Kea 0.167.1, audit: sealed to the pipeline's file and one account, not to a name any other pipeline could have.)
const fileKey = (f) => String(f || '').replace(/\//g, '\\').toLowerCase();
const grantSeal = (key, g) => crypto.createHmac('sha256', key).update(canon({ k: 'auto2', pipeline: g.pipeline, file: fileKey(g.file), platform: g.platform, account: g.account || '', perDay: g.perDay, at: g.at })).digest('base64url');
function makeGrant(key, { pipeline, file, platform, account = '', perDay = 10 }, { now = Date.now, id = crypto.randomBytes(5).toString('hex') } = {}) {
  const g = { id, pipeline: str(pipeline, 120), file: str(file, 500), platform: str(platform, 40), account: str(account, 120), perDay: Math.max(1, Math.min(200, Math.floor(Number(perDay) || 10))), at: new Date(now()).toISOString() };
  if (!g.pipeline || !g.platform) throw new Error('Kea needs the pipeline and the platform to post without asking.');
  if (!g.file) throw new Error('Save the pipeline first: posting without asking belongs to one saved pipeline.');
  if (!g.account) throw new Error('Kea needs the account it posts to. Connect the account, then try again.');
  return { ...g, seal: grantSeal(key, g) };
}
function grantHolds(key, g) {
  if (!g || typeof g.seal !== 'string') return false;
  const want = Buffer.from(grantSeal(key, g));
  const got = Buffer.from(g.seal);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}
/**
 * The permission that covers this new item, if any holds and today's count is under its cap. `usedToday(g)`: how many
 * posts it has approved today (local day), over every folder (index.cjs keeps that count).
 */
function grantFor(key, grants, it, usedToday, { now = Date.now } = {}) {
  if (it?.madeBy?.kind !== 'pipeline' || !it.madeBy.file) return null;
  const acct = String(it.account || '').toLowerCase();
  for (const g of grants || []) {
    if (!grantHolds(key, g) || !g.file || fileKey(g.file) !== fileKey(it.madeBy.file) || g.platform !== it.platform || !g.account || g.account.toLowerCase() !== acct) continue;
    if ((usedToday(g, now) || 0) < g.perDay) return g;
  }
  return null;
}

module.exports = { makeGrant, grantHolds, grantFor, FILE, STATUSES, STUCK_MS, parseQueue, writeQueue, newItem, approvedContent, approvalHolds, contentSig, approveItem, rejectItem, editCaption, reschedule, markPosting, markPosted, markFailed, retryItem, due, stuck };
