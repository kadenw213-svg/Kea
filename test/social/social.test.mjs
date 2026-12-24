// Social media from Kea (2026-12-11): the post queue, approval that can't be faked, the scheduler (approved items only,
// once), each platform's requests against fakes, the plain errors for quotas and audits, the stats roll-up into the
// folder's notes, and the phone approval round trip. No real accounts, no real posting, no real keys.
//   node --test test/social/social.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const Q = require('../../electron/core/tools/outbox/queueCore.cjs');
const { PLATFORMS, plainError, precheck, ttChunks } = require('../../electron/core/tools/builtin/social/platforms.cjs');
const R = require('../../electron/core/tools/builtin/social/notesRollup.cjs');
const { createSocial } = require('../../electron/core/tools/builtin/social/index.cjs');
const { createTracker } = require('../../electron/core/tools/outbox/approvals/userAction.cjs');
const { createApprovals } = require('../../electron/core/tools/outbox/approvals/index.cjs');
const core = require('../../electron/core/tools/outbox/approvals/core.cjs');
const oauth = require('../../electron/core/connect/oauth.cjs');

const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kea-social-'));
const KEY = crypto.randomBytes(32);
const MB = 1024 * 1024;
function video(dir, name, bytes) {
  const f = path.join(dir, name);
  fs.writeFileSync(f, Buffer.alloc(bytes, 7));
  return f;
}

// ---------- A fake internet: each platform's answers, every request kept ----------
function fakeNet(routes) {
  const calls = [];
  const fetchFn = async (url, init = {}) => {
    const body = init.body;
    calls.push({ url, method: init.method || 'GET', headers: init.headers || {}, size: body ? Buffer.byteLength(body) : 0, body: typeof body === 'string' ? body : undefined });
    for (const [re, fn] of routes) {
      const m = (init.method || 'GET') + ' ' + url;
      if (re.test(m)) {
        const r = await fn({ url, init, calls });
        return new Response(r.status === 204 ? null : r.body === undefined ? JSON.stringify(r.json ?? {}) : r.body, { status: r.status || 200, headers: r.headers || {} });
      }
    }
    return new Response('{"error":{"message":"no fake for this"}}', { status: 404 });
  };
  return { calls, fetchFn };
}
const creds = (list) => ({ list: () => list, fresh: async (name, host) => ({ value: `tok-${name}-${host}`, kind: 'bearer' }) });
const YT_ACCT = { name: 'My channel', kind: 'oauth', oauth: { preset: 'youtube' } };

function social({ routes = [], accounts = [YT_ACCT], approvals = null, now = () => Date.now(), device = 'pc-1', key = KEY } = {}) {
  const ud = scratch();
  const folder = scratch();
  const net = fakeNet(routes);
  const user = createTracker({ now });
  const logs = [];
  const notes = [];
  const s = createSocial({ notes: (folder, items) => notes.push({ folder, items }), key, device, foldersFile: path.join(ud, 'folders.json'), creds: creds(accounts), fetchFn: net.fetchFn, approvals, user, now, sleep: async () => {}, log: (m) => logs.push(m) });
  return { s, folder, net, user, logs, notes, file: path.join(folder, Q.FILE) };
}
const ytRoutes = (extra = []) => [
  ...extra,
  [/^POST https:\/\/www\.googleapis\.com\/upload\/youtube\/v3\/videos\?uploadType=resumable/, () => ({ status: 200, headers: { location: 'https://www.googleapis.com/upload/youtube/v3/videos?upload_id=S1' }, body: '' })],
  [/^PUT https:\/\/www\.googleapis\.com\/upload\/youtube\/v3\/videos\?upload_id=S1/, ({ init }) => (/\/(\d+)$/.exec(init.headers['content-range']) && init.headers['content-range'].split('-')[1].split('/')[0] * 1 + 1 === init.headers['content-range'].split('/')[1] * 1 ? { status: 201, json: { id: 'VID1' } } : { status: 308, headers: { range: `bytes=0-${init.headers['content-range'].split('-')[1].split('/')[0]}` }, body: '' })]
];
const ytItem = (dir, over = {}) => ({ platform: 'youtube', format: 'short', title: 'Three tips', caption: 'Three tips for new swimmers #Shorts', media: [video(dir, `clip-${crypto.randomBytes(3).toString('hex')}.mp4`, 9 * MB)], scheduledAt: new Date(Date.now() - 60e3).toISOString(), ...over });

// ---------- The queue's states ----------
test('state machine: added items always wait; approve, edit, reschedule, reject, post and retry move only as allowed', () => {
  const it = Q.newItem({ platform: 'youtube', caption: 'Hi', media: ['a.mp4'], status: 'approved', approval: { by: 'pc', at: 'x', seal: 'y' }, result: { id: 'z' } }, { platforms: PLATFORMS, device: 'pc-1' });
  assert.equal(it.status, 'waiting', 'whatever an item claims, it starts waiting');
  assert.equal(it.approval, null);
  assert.equal(it.result, null);
  assert.equal(it.format, 'short', 'the platform’s first format by default');
  const info = () => ({ s: 1, m: 1 });
  const ok = Q.approveItem(KEY, it, { by: 'pc', mediaInfo: info });
  assert.equal(ok.status, 'approved');
  assert.ok(Q.approvalHolds(KEY, ok, info));
  assert.throws(() => Q.approveItem(KEY, ok, { by: 'pc', mediaInfo: info }), /approved, so it can’t be approved/);
  const edited = Q.editCaption(ok, 'Hi there');
  assert.equal(edited.status, 'waiting', 'a new caption needs a new approval');
  assert.equal(edited.approval, null);
  const moved = Q.reschedule(KEY, ok, '2027-01-02T10:00:00Z', { mediaInfo: info });
  assert.equal(moved.status, 'approved', 'the person’s own reschedule keeps it approved');
  assert.ok(Q.approvalHolds(KEY, moved, info));
  const posting = Q.markPosting(moved);
  assert.throws(() => Q.markPosting(posting), /posting/);
  assert.throws(() => Q.rejectItem(posting), /posting, so it can’t be rejected/);
  const failed = Q.markFailed(posting, 'YouTube said no');
  assert.equal(Q.retryItem(KEY, failed, { mediaInfo: info }).status, 'approved');
  assert.equal(Q.markPosted(posting, { id: 'V', url: 'u' }).result.url, 'u');
  assert.equal(Q.rejectItem(it).status, 'rejected');
  assert.throws(() => Q.newItem({ platform: 'myspace' }, { platforms: PLATFORMS }), /can’t post to “myspace”/);
  assert.throws(() => Q.newItem({ platform: 'youtube', kind: 'reply' }, { platforms: PLATFORMS }), /needs the comment/);
});

test('the queue file is small, ordered and diff-friendly: one field per line, items in the order they were made', () => {
  const a = Q.newItem({ platform: 'x', caption: 'one' }, { platforms: PLATFORMS, id: 'a1', now: () => 1 });
  const b = Q.newItem({ platform: 'x', caption: 'two' }, { platforms: PLATFORMS, id: 'b2', now: () => 2 });
  const text = Q.writeQueue([a, b]);
  assert.match(text, /^\{\n  "kea": "social-queue",\n  "v": 1,/);
  assert.ok(text.indexOf('"one"') < text.indexOf('"two"'));
  assert.deepEqual(Q.parseQueue(text).items.map((x) => x.id), ['a1', 'b2']);
  assert.equal(Q.writeQueue(Q.parseQueue(text).items), text, 'read and written back, it’s the same text');
  const changed = Q.writeQueue([{ ...a, caption: 'one!' }, b]);
  const diff = changed.split('\n').filter((l, i) => l !== text.split('\n')[i]);
  assert.equal(diff.length, 1, 'a caption change is a one-line diff');
});

// ---------- Approval can't be faked ----------
test('approval can’t come from a file edit: “approved” written into the file is never posted, and goes back to waiting', async () => {
  const t = social({ routes: ytRoutes() });
  const it = await t.s.queue.add(t.folder, ytItem(t.folder), { kind: 'session', name: 'Claude' });
  assert.equal(it.status, 'waiting');
  // A pipeline, the AI or a person edits the file: status approved, with a made-up approval.
  const j = JSON.parse(fs.readFileSync(t.file, 'utf8'));
  j.items[0].status = 'approved';
  j.items[0].approval = { by: 'pc', at: new Date().toISOString(), seal: 'forged' };
  fs.writeFileSync(t.file, JSON.stringify(j));
  await t.s.postDue();
  assert.equal(t.net.calls.length, 0, 'nothing was sent');
  assert.equal(t.s.queue.list(t.folder)[0].status, 'waiting', 'it waits for a real approval again');
  assert.match(t.logs.join('\n'), /without a valid approval/);
});

test('approval can’t survive a change: a caption or file changed after approval voids it', async () => {
  const t = social({ routes: ytRoutes() });
  const it = await t.s.queue.add(t.folder, ytItem(t.folder, { scheduledAt: new Date(Date.now() + 3600e3).toISOString() }));
  t.user._press();
  await t.s.actions.approve(t.folder, it.id);
  assert.equal(t.s.queue.list(t.folder)[0].approvedOk, true);
  const j = JSON.parse(fs.readFileSync(t.file, 'utf8'));
  j.items[0].caption = 'Something the person never saw';
  j.items[0].scheduledAt = new Date(Date.now() - 1000).toISOString();
  fs.writeFileSync(t.file, JSON.stringify(j));
  assert.equal(t.s.queue.list(t.folder)[0].approvedOk, false);
  await t.s.postDue();
  assert.equal(t.net.calls.length, 0);
  assert.equal(t.s.queue.list(t.folder)[0].status, 'waiting');
  // The video file swapped after approval.
  const t2 = social({ routes: ytRoutes() });
  const it2 = await t2.s.queue.add(t2.folder, ytItem(t2.folder));
  t2.user._press();
  await t2.s.actions.approve(t2.folder, it2.id);
  fs.writeFileSync(it2.media[0], Buffer.alloc(MB, 1));
  await t2.s.postDue();
  assert.equal(t2.net.calls.length, 0, 'a different video is never posted on the old approval');
});

test('approval can’t come from a tool call: the module API has no approve, and the actions need a real click', async () => {
  const t = social();
  assert.deepEqual(Object.keys(t.s.queue).sort(), ['add', 'list', 'watch'], 'what Claude’s tools get: add, list, watch');
  const mod = require('../../electron/core/tools/builtin/social/index.cjs');
  assert.deepEqual(Object.keys(mod.queue).sort(), ['add', 'list', 'watch']);
  assert.ok(!('approve' in mod) && !('actions' in mod), 'no approve in the module API');
  const it = await t.s.queue.add(t.folder, ytItem(t.folder));
  await assert.rejects(async () => t.s.actions.approve(t.folder, it.id), /click or tap/);
  await assert.rejects(async () => t.s.actions.approveDay(t.folder, '2026-12-11'), /click or tap/);
  assert.equal(t.s.queue.list(t.folder)[0].status, 'waiting');
  // Added with every field a forger might try: still waiting.
  const sneaky = await t.s.queue.add(t.folder, { ...ytItem(t.folder), status: 'posted', approval: { by: 'pc', at: '1', seal: 'x' } });
  assert.equal(sneaky.status, 'waiting');
});

// ---------- The scheduler ----------
test('the scheduler posts only approved items whose time has come, once, and writes the result back', async () => {
  const t = social({ routes: ytRoutes() });
  const a = await t.s.queue.add(t.folder, ytItem(t.folder));
  const later = await t.s.queue.add(t.folder, ytItem(t.folder, { scheduledAt: new Date(Date.now() + 3600e3).toISOString() }));
  const waiting = await t.s.queue.add(t.folder, ytItem(t.folder));
  t.user._press();
  await t.s.actions.approve(t.folder, a.id);
  t.user._press();
  await t.s.actions.approve(t.folder, later.id);
  await Promise.all([t.s.postDue(), t.s.postDue()]);
  await t.s.postDue();
  const inits = t.net.calls.filter((c) => /uploadType=resumable/.test(c.url));
  assert.equal(inits.length, 1, 'posted once, however many times the scheduler ran');
  const list = t.s.queue.list(t.folder);
  const byId = Object.fromEntries(list.map((x) => [x.id, x]));
  assert.equal(byId[a.id].status, 'posted');
  assert.equal(byId[a.id].result.url, 'https://www.youtube.com/shorts/VID1');
  assert.equal(byId[a.id].result.id, 'VID1');
  assert.equal(byId[later.id].status, 'approved', 'not its time yet');
  assert.equal(byId[waiting.id].status, 'waiting', 'never approved: never posted');
});

test('a post left “posting” (Kea closed mid-way) is marked failed with a note, never posted again by itself', async () => {
  let t0 = Date.now();
  const t = social({ routes: ytRoutes(), now: () => t0 });
  const a = await t.s.queue.add(t.folder, ytItem(t.folder));
  t.user._press();
  await t.s.actions.approve(t.folder, a.id);
  const j = JSON.parse(fs.readFileSync(t.file, 'utf8'));
  j.items[0] = Q.markPosting(j.items[0], { now: () => t0 });
  fs.writeFileSync(t.file, JSON.stringify(j));
  t0 += 31 * 60e3;
  await t.s.postDue();
  assert.equal(t.net.calls.length, 0);
  const it = t.s.queue.list(t.folder)[0];
  assert.equal(it.status, 'failed');
  assert.match(it.result.error, /closed while posting.*Try again/);
});

test('another PC’s approved post is left for that PC; approving needs the sign-in on this PC', async () => {
  const t = social({ routes: ytRoutes(), accounts: [] });
  const a = await t.s.queue.add(t.folder, ytItem(t.folder));
  assert.match(t.s.queue.list(t.folder)[0].problem, /Sign in to YouTube first/);
  t.user._press();
  await assert.rejects(t.s.actions.approve(t.folder, a.id), /PC that has the YouTube sign-in/);
});

// ---------- Request shapes ----------
test('YouTube: a resumable upload: the start with the video’s size and type, then 8 MB pieces with Content-Range', async () => {
  const t = social({ routes: ytRoutes() });
  const a = await t.s.queue.add(t.folder, ytItem(t.folder, { options: { privacy: 'unlisted', tags: ['swim'] } }));
  t.user._press();
  await t.s.actions.approve(t.folder, a.id);
  await t.s.postDue();
  const [init, p1, p2] = t.net.calls;
  assert.equal(init.method, 'POST');
  assert.equal(init.url, 'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status');
  assert.equal(init.headers['x-upload-content-length'], String(9 * MB));
  assert.equal(init.headers['x-upload-content-type'], 'video/mp4');
  assert.equal(init.headers.authorization, 'Bearer tok-My channel-www.googleapis.com', 'the connection’s sign-in, for its own host');
  const meta = JSON.parse(init.body);
  assert.deepEqual(meta.status, { privacyStatus: 'unlisted', selfDeclaredMadeForKids: false });
  assert.equal(meta.snippet.title, 'Three tips');
  assert.deepEqual(meta.snippet.tags, ['swim']);
  assert.equal(p1.method, 'PUT');
  assert.equal(p1.headers['content-range'], `bytes 0-${8 * MB - 1}/${9 * MB}`);
  assert.equal(p1.size, 8 * MB, 'pieces are a multiple of 256 KB');
  assert.equal(p2.headers['content-range'], `bytes ${8 * MB}-${9 * MB - 1}/${9 * MB}`);
});

const igRoutes = (over = {}) => [
  [/^GET https:\/\/graph\.instagram\.com\/v24\.0\/me\?/, () => ({ json: { user_id: '178', username: 'swimclub', account_type: over.accountType || 'BUSINESS' } })],
  [/content_publishing_limit/, () => ({ json: { data: [{ quota_usage: over.used ?? 3, config: { quota_total: 100 } }] } })],
  [/^POST https:\/\/graph\.instagram\.com\/v24\.0\/178\/media\?/, ({ calls }) => ({ json: { id: `C${calls.filter((c) => /\/178\/media\?/.test(c.url)).length}` } })],
  [/^GET https:\/\/graph\.instagram\.com\/v24\.0\/C\d+\?fields=status_code/, ({ calls }) => ({ json: { status_code: calls.filter((c) => /status_code/.test(c.url)).length >= 2 ? 'FINISHED' : 'IN_PROGRESS' } })],
  [/^POST https:\/\/graph\.instagram\.com\/v24\.0\/178\/media_publish/, () => ({ json: { id: 'M9' } })],
  [/^GET https:\/\/graph\.instagram\.com\/v24\.0\/M9\?fields=permalink/, () => ({ json: { permalink: 'https://www.instagram.com/reel/abc/' } })]
];
const IG = { name: 'Club Instagram', kind: 'oauth', oauth: { preset: 'instagram' } };

test('Instagram: a container from the public link, its status until FINISHED, then media_publish', async () => {
  const t = social({ routes: igRoutes(), accounts: [IG] });
  const a = await t.s.queue.add(t.folder, { platform: 'instagram', format: 'reel', caption: 'Swim tips', mediaUrls: ['https://cdn.example.com/clip.mp4'], scheduledAt: new Date(Date.now() - 1000).toISOString() });
  t.user._press();
  await t.s.actions.approve(t.folder, a.id);
  await t.s.postDue();
  const it = t.s.queue.list(t.folder)[0];
  assert.equal(it.status, 'posted', it.result?.error);
  assert.equal(it.result.url, 'https://www.instagram.com/reel/abc/');
  const create = t.net.calls.find((c) => /\/178\/media\?/.test(c.url));
  const q = new URL(create.url).searchParams;
  assert.equal(q.get('media_type'), 'REELS');
  assert.equal(q.get('video_url'), 'https://cdn.example.com/clip.mp4');
  assert.equal(q.get('caption'), 'Swim tips');
  assert.ok(t.net.calls.filter((c) => /status_code/.test(c.url)).length >= 2, 'it waited for the container');
  const pub = t.net.calls.find((c) => /media_publish/.test(c.url));
  assert.equal(new URL(pub.url).searchParams.get('creation_id'), 'C1');
  assert.ok(t.net.calls.indexOf(pub) > t.net.calls.findIndex((c) => /status_code/.test(c.url)), 'published only after FINISHED');
});

test('Instagram carousel: one container per item, then the carousel with its children', async () => {
  const t = social({ routes: igRoutes(), accounts: [IG] });
  const a = await t.s.queue.add(t.folder, { platform: 'instagram', format: 'carousel', caption: 'Meet day', mediaUrls: ['https://cdn.example.com/1.jpg', 'https://cdn.example.com/2.jpg'], scheduledAt: new Date(Date.now() - 1000).toISOString() });
  t.user._press();
  await t.s.actions.approve(t.folder, a.id);
  await t.s.postDue();
  const creates = t.net.calls.filter((c) => /\/178\/media\?/.test(c.url)).map((c) => Object.fromEntries(new URL(c.url).searchParams));
  assert.equal(creates.length, 3);
  assert.equal(creates[0].is_carousel_item, 'true');
  assert.equal(creates[2].media_type, 'CAROUSEL');
  assert.equal(creates[2].children, 'C1,C2');
});

const TT = { name: 'Club TikTok', kind: 'oauth', oauth: { preset: 'tiktok' } };
const ttRoutes = (privacy = ['PUBLIC_TO_EVERYONE', 'SELF_ONLY']) => [
  [/creator_info\/query/, () => ({ json: { data: { privacy_level_options: privacy, creator_username: 'swimclub' }, error: { code: 'ok' } } })],
  [/post\/publish\/(inbox\/)?video\/init/, () => ({ json: { data: { publish_id: 'P1', upload_url: 'https://open-upload.tiktokapis.com/video/?upload_id=U1' }, error: { code: 'ok' } } })],
  [/^PUT https:\/\/open-upload\.tiktokapis\.com/, () => ({ status: 201, body: '' })],
  [/status\/fetch/, ({ calls }) => ({ json: { data: calls.filter((c) => /status\/fetch/.test(c.url)).length > 1 ? { status: 'PUBLISH_COMPLETE', publicaly_available_post_id: [7300000001] } : { status: 'PROCESSING_UPLOAD' }, error: { code: 'ok' } } })]
];

test('TikTok: creator info first, then init with the size and pieces, the pieces with Content-Range, then the status', async () => {
  const t = social({ routes: ttRoutes(), accounts: [TT] });
  const dir = t.folder;
  const a = await t.s.queue.add(dir, { platform: 'tiktok', caption: 'Tips #swim', media: [video(dir, 'tt.mp4', 25 * MB)], options: { privacy: 'public' }, scheduledAt: new Date(Date.now() - 1000).toISOString() });
  t.user._press();
  await t.s.actions.approve(dir, a.id);
  await t.s.postDue();
  const it = t.s.queue.list(dir)[0];
  assert.equal(it.status, 'posted', it.result?.error);
  assert.equal(it.result.url, 'https://www.tiktok.com/@swimclub/video/7300000001');
  const order = t.net.calls.map((c) => (/creator_info/.test(c.url) ? 'creator' : /video\/init/.test(c.url) ? 'init' : c.method === 'PUT' ? 'put' : /status/.test(c.url) ? 'status' : '?'));
  assert.deepEqual(order.slice(0, 4), ['creator', 'init', 'put', 'put']);
  const init = JSON.parse(t.net.calls[1].body);
  assert.deepEqual(init.source_info, { source: 'FILE_UPLOAD', video_size: 25 * MB, chunk_size: 10 * MB, total_chunk_count: 2 });
  assert.equal(init.post_info.privacy_level, 'PUBLIC_TO_EVERYONE');
  assert.equal(init.post_info.title, 'Tips #swim');
  const puts = t.net.calls.filter((c) => c.method === 'PUT');
  assert.equal(puts[0].headers['content-range'], `bytes 0-${10 * MB - 1}/${25 * MB}`);
  assert.equal(puts[1].headers['content-range'], `bytes ${10 * MB}-${25 * MB - 1}/${25 * MB}`, 'the last piece takes the rest');
  assert.equal(puts[0].headers.authorization, undefined, 'the upload address carries its own permission: no sign-in sent there');
  assert.deepEqual(ttChunks(3 * MB), { chunk: 3 * MB, count: 1 }, 'under 5 MB: one piece');
});

test('TikTok drafts go to the creator’s inbox (no creator info, no privacy)', async () => {
  const t = social({ routes: ttRoutes(), accounts: [TT] });
  const a = await t.s.queue.add(t.folder, { platform: 'tiktok', format: 'draft', caption: 'x', media: [video(t.folder, 'd.mp4', MB)], scheduledAt: new Date(Date.now() - 1000).toISOString() });
  t.user._press();
  await t.s.actions.approve(t.folder, a.id);
  await t.s.postDue();
  assert.ok(t.net.calls.some((c) => /\/post\/publish\/inbox\/video\/init\//.test(c.url)));
  assert.ok(!t.net.calls.some((c) => /creator_info/.test(c.url)));
});

test('X, Threads, LinkedIn and Facebook: the documented request shapes', async () => {
  // X: media initialize → append → finalize, then the post with the media id.
  const tx = social({
    accounts: [{ name: 'X', kind: 'oauth', oauth: { preset: 'x' } }],
    routes: [
      [/media\/upload\/initialize/, () => ({ json: { data: { id: 'MX' } } })],
      [/media\/upload\/MX\/append/, () => ({ status: 204, body: '' })],
      [/media\/upload\/MX\/finalize/, () => ({ json: { data: { id: 'MX' } } })],
      [/^POST https:\/\/api\.x\.com\/2\/tweets/, () => ({ status: 201, json: { data: { id: '19' } } })]
    ]
  });
  const ax = await tx.s.queue.add(tx.folder, { platform: 'x', caption: 'Pool opens at 6', media: [video(tx.folder, 'x.mp4', 5 * MB)], scheduledAt: new Date(Date.now() - 1000).toISOString() });
  tx.user._press();
  await tx.s.actions.approve(tx.folder, ax.id);
  await tx.s.postDue();
  assert.equal(tx.s.queue.list(tx.folder)[0].result.url, 'https://x.com/i/web/status/19');
  assert.equal(JSON.parse(tx.net.calls[0].body).media_category, 'tweet_video');
  assert.equal(tx.net.calls.filter((c) => /append/.test(c.url)).length, 2, '4 MB pieces');
  assert.deepEqual(JSON.parse(tx.net.calls.at(-1).body), { text: 'Pool opens at 6', media: { media_ids: ['MX'] } });

  // Threads: a TEXT container, then threads_publish.
  const th = social({
    accounts: [{ name: 'T', kind: 'oauth', oauth: { preset: 'threads' } }],
    routes: [
      [/\/me\?fields=id,username/, () => ({ json: { id: '55', username: 'club' } })],
      [/threads_publishing_limit/, () => ({ json: { data: [{ quota_usage: 1, config: { quota_total: 250 } }] } })],
      [/\/55\/threads\?/, () => ({ json: { id: 'TC' } })],
      [/\/55\/threads_publish\?creation_id=TC/, () => ({ json: { id: 'T1' } })]
    ]
  });
  const at = await th.s.queue.add(th.folder, { platform: 'threads', caption: 'Lanes open', scheduledAt: new Date(Date.now() - 1000).toISOString() });
  th.user._press();
  await th.s.actions.approve(th.folder, at.id);
  await th.s.postDue();
  assert.equal(th.s.queue.list(th.folder)[0].status, 'posted');
  assert.equal(new URL(th.net.calls.find((c) => /\/55\/threads\?/.test(c.url)).url).searchParams.get('media_type'), 'TEXT');

  // LinkedIn: the Posts API with its version headers and the member as author.
  const li = social({
    accounts: [{ name: 'L', kind: 'oauth', oauth: { preset: 'linkedin' } }],
    routes: [
      [/v2\/userinfo/, () => ({ json: { sub: 'abc' } })],
      [/rest\/posts/, () => ({ status: 201, headers: { 'x-restli-id': 'urn:li:share:9' }, body: '' })]
    ]
  });
  const al = await li.s.queue.add(li.folder, { platform: 'linkedin', caption: 'We are hiring lifeguards', scheduledAt: new Date(Date.now() - 1000).toISOString() });
  li.user._press();
  await li.s.actions.approve(li.folder, al.id);
  await li.s.postDue();
  const lp = li.net.calls.find((c) => /rest\/posts/.test(c.url));
  assert.equal(lp.headers['linkedin-version'], '202611');
  assert.equal(lp.headers['x-restli-protocol-version'], '2.0.0');
  assert.equal(JSON.parse(lp.body).author, 'urn:li:person:abc');
  assert.equal(li.s.queue.list(li.folder)[0].result.url, 'https://www.linkedin.com/feed/update/urn:li:share:9/');

  // Facebook: the Page's own token, the reels start → upload → finish.
  const fb = social({
    accounts: [{ name: 'F', kind: 'oauth', oauth: { preset: 'facebook' } }],
    routes: [
      [/me\/accounts/, () => ({ json: { data: [{ id: 'PG', name: 'Swim Club', access_token: 'PAGETOK' }] } })],
      [/video_reels\?upload_phase=start/, () => ({ json: { video_id: 'V7', upload_url: 'https://rupload.facebook.com/video-upload/v24.0/V7' } })],
      [/rupload\.facebook\.com/, () => ({ json: { success: true } })],
      [/video_reels\?upload_phase=finish/, () => ({ json: { success: true } })]
    ]
  });
  const af = await fb.s.queue.add(fb.folder, { platform: 'facebook', format: 'reel', caption: 'Meet highlights', media: [video(fb.folder, 'f.mp4', MB)], scheduledAt: new Date(Date.now() - 1000).toISOString() });
  fb.user._press();
  await fb.s.actions.approve(fb.folder, af.id);
  await fb.s.postDue();
  const up = fb.net.calls.find((c) => /rupload/.test(c.url));
  assert.equal(up.headers.authorization, 'OAuth PAGETOK', 'the Page token, not the person’s');
  assert.equal(up.headers.file_size, String(MB));
  assert.match(fb.net.calls.at(-1).url, /upload_phase=finish.*video_id=V7.*video_state=PUBLISHED/);
});

// ---------- Limits in plain words ----------
test('quota, audit and account-type errors come back in plain words', async () => {
  const yq = plainError('youtube', { status: 403, json: { error: { errors: [{ reason: 'quotaExceeded' }], message: 'quota' } } });
  assert.equal(yq.code, 'quota');
  assert.match(yq.message, /daily allowance.*resets at midnight Pacific/);
  const tta = plainError('tiktok', { status: 403, json: { error: { code: 'unaudited_client_can_only_post_to_private_accounts' } } });
  assert.equal(tta.code, 'audit');
  assert.match(tta.message, /hasn’t audited.*private account.*Only me/);
  assert.match(plainError('x', { status: 402, text: 'CreditsDepleted' }).message, /no credits left/);
  assert.match(plainError('instagram', { status: 400, json: { error: { code: 9, message: 'limit' } } }).message, /posting limit/);
  assert.equal(plainError('linkedin', { status: 401 }).signInAgain, true);

  // TikTok before anything is uploaded: an unaudited app offers only "Only me".
  const t = social({ routes: ttRoutes(['SELF_ONLY']), accounts: [TT] });
  const a = await t.s.queue.add(t.folder, { platform: 'tiktok', caption: 'x', media: [video(t.folder, 'v.mp4', MB)], options: { privacy: 'public' }, scheduledAt: new Date(Date.now() - 1000).toISOString() });
  t.user._press();
  await t.s.actions.approve(t.folder, a.id);
  await t.s.postDue();
  const it = t.s.queue.list(t.folder)[0];
  assert.equal(it.status, 'failed');
  assert.match(it.result.error, /audited.*Only me/);
  assert.ok(!t.net.calls.some((c) => c.method === 'PUT'), 'nothing was uploaded');

  // Instagram: a personal account, and the 24-hour limit, before anything is made.
  for (const [over, re] of [
    [{ accountType: 'PERSONAL' }, /Business or Creator/],
    [{ used: 100 }, /limit of 100 posts in 24 hours/]
  ]) {
    const ti = social({ routes: igRoutes(over), accounts: [IG] });
    const b = await ti.s.queue.add(ti.folder, { platform: 'instagram', caption: 'x', mediaUrls: ['https://cdn.example.com/a.mp4'], scheduledAt: new Date(Date.now() - 1000).toISOString() });
    ti.user._press();
    await ti.s.actions.approve(ti.folder, b.id);
    await ti.s.postDue();
    assert.match(ti.s.queue.list(ti.folder)[0].result.error, re);
    assert.ok(!ti.net.calls.some((c) => /\/media\?/.test(c.url)));
  }

  // YouTube's quota, from the real answer during the upload start.
  const ty = social({ routes: ytRoutes([[/uploadType=resumable/, () => ({ status: 403, json: { error: { errors: [{ reason: 'quotaExceeded' }], message: 'The request cannot be completed because you have exceeded your quota.' } } })]]) });
  const c = await ty.s.queue.add(ty.folder, ytItem(ty.folder));
  ty.user._press();
  await ty.s.actions.approve(ty.folder, c.id);
  await ty.s.postDue();
  assert.match(ty.s.queue.list(ty.folder)[0].result.error, /daily allowance/);
});

test('problems Kea can see before a run: a file where only a public link works, text too long, no video', () => {
  const it = (o) => Q.newItem({ caption: 'x', ...o }, { platforms: PLATFORMS });
  assert.match(precheck(it({ platform: 'instagram', media: ['C:\\clip.mp4'] }))[0], /public link/);
  assert.match(precheck(it({ platform: 'threads', caption: 'x'.repeat(501) }))[0], /500 characters/);
  assert.match(precheck(it({ platform: 'x', caption: 'x'.repeat(281) }))[0], /280 characters/);
  assert.match(precheck(it({ platform: 'youtube', media: [] }))[0], /needs a video/);
  assert.match(precheck(it({ platform: 'tiktok', kind: 'reply', replyTo: { commentId: '1' } }))[0], /no way to answer comments/);
  assert.deepEqual(precheck(it({ platform: 'linkedin' })), []);
});

test('every platform: a sign-in preset with checks and plain setup steps, limits with the day they were read', () => {
  for (const p of Object.values(PLATFORMS)) {
    const pr = oauth.PRESETS[p.preset];
    assert.ok(pr && pr.authUrl.startsWith('https://') && pr.tokenUrl.startsWith('https://'), `${p.id} has a sign-in preset`);
    assert.ok(pr.check?.url, `${p.id} has a check`);
    assert.ok(pr.help.length > 40, `${p.id} says what to register`);
    assert.equal(p.checked, '2026-12-11');
    assert.ok(p.limits.length && p.setupUrl.startsWith('https://'));
  }
  // TikTok: client_key and a hex challenge; YouTube: Kea's own Google client with its secret.
  const tt = oauth.setupOf({ preset: 'tiktok', clientId: 'ck', clientSecret: 'cs' });
  assert.match(oauth.authorizeUrl(tt, { port: 53682, challenge: 'c', state: 's' }), /client_key=ck/);
  assert.match(oauth.tokenBody(tt, { grant_type: 'authorization_code', code: 'x' }).body, /client_key=ck/);
  assert.equal(tt.pkceHex, true);
  const yt = oauth.setupOf({ preset: 'youtube' }, (w) => (w === 'google' ? { id: 'gid', secret: 'gsec' } : ''));
  assert.deepEqual([yt.clientId, yt.clientSecret, yt.builtIn], ['gid', 'gsec', true]);
  assert.throws(() => oauth.setupOf({ preset: 'instagram', clientId: 'a' }), /needs the client secret/);
});

test('Instagram and Threads: the short token traded for the 60-day one, renewed with the platform’s own refresh', async () => {
  const setup = oauth.setupOf({ preset: 'instagram', clientId: 'app', clientSecret: 'sec' });
  const asked = [];
  const get = async (u) => (asked.push(u), { status: 200, text: JSON.stringify({ access_token: 'LONG', token_type: 'bearer', expires_in: 5184000 }) });
  const t = await oauth.exchangeToken(setup, { accessToken: 'SHORT' }, oauth.PRESETS.instagram.exchange.url, oauth.PRESETS.instagram.exchange.params(setup, 'SHORT'), get);
  assert.equal(t.accessToken, 'LONG');
  assert.match(asked[0], /grant_type=ig_exchange_token&client_secret=sec&access_token=SHORT/);
  const renewed = await oauth.refresh(setup, { accessToken: 'LONG', expiresAt: Date.now() + 1000 }, undefined, get);
  assert.equal(renewed.accessToken, 'LONG');
  assert.match(asked[1], /refresh_access_token\?grant_type=ig_refresh_token&access_token=LONG/);
});

// ---------- Stats and comments into the notes ----------
test('stats roll up into one note per platform per week, kept as lines in the project’s vault', () => {
  const now = new Date('2026-12-11T12:00:00Z');
  const posts = [
    { platform: 'youtube', platformName: 'YouTube', format: 'short', postedAt: '2026-12-08T10:00:00Z', title: 'Three tips', caption: '', stats: { views: 12000, likes: 600, comments: 40, watchMinutes: 900 } },
    { platform: 'youtube', platformName: 'YouTube', format: 'short', postedAt: '2026-12-09T10:00:00Z', title: 'Kick drill', caption: '', stats: { views: 3000, likes: 90, comments: 5 } },
    { platform: 'instagram', platformName: 'Instagram', format: 'reel', postedAt: '2026-12-10T10:00:00Z', caption: 'Meet day', stats: { views: 800, likes: 70, comments: 3, shares: 4 } },
    { platform: 'youtube', platformName: 'YouTube', format: 'short', postedAt: '2026-09-01T10:00:00Z', title: 'Old', caption: '', stats: { views: 1 } }
  ];
  const notes = R.weekNotes(posts, now);
  assert.equal(notes.length, 2, 'one per platform per week; older than 8 weeks left out');
  const yt = notes.find((n) => n.id === 'soc-youtube-2026w50');
  assert.match(yt.text, /^YouTube week of 2026-12-07: 2 posts \(short\), 15k views, 690 likes, 45 comments, 900 min watched \(4\.9% engaged\); best: “Three tips” \(12k views\)\.$/);
  // In the vault: Kea's own lines in the project's Facts note; the person's lines there are left as they are.
  const dir = scratch();
  const v = require('../../electron/core/vault/index.cjs').open({ root: path.join(dir, 'spaces'), profile: path.join(dir, 'profile') });
  const club = path.join(dir, 'Swim Club');
  fs.mkdirSync(club, { recursive: true });
  fs.writeFileSync(path.join(club, '.kea-project.json'), '{"name":"Swim Club"}');
  const p = v.lines.at(path.join(club, 'Posts'));
  assert.equal(p.dir, club, 'a folder inside the project is the project’s');
  v.lines.add(p, [{ text: 'Captions are short and friendly.', category: 'facts' }]);
  const soc = () => v.lines.all(p).filter((l) => l.id.startsWith('soc-'));
  assert.equal(v.lines.sync(p, R.PREFIX, notes, 'Social stats'), true);
  assert.equal(soc().length, 2);
  assert.equal(soc()[0].cat, 'Facts');
  assert.equal(soc()[0].src, 'Social stats');
  assert.ok(v.lines.all(p).some((l) => /Captions are short/.test(l.text)), 'the other notes are kept');
  // Updated stats replace the line in place; the same stats change nothing.
  assert.equal(v.lines.sync(p, R.PREFIX, notes, 'Social stats'), false);
  const more = R.weekNotes(posts.map((x) => (x.platform === 'youtube' ? { ...x, stats: { ...x.stats, views: x.stats.views * 2 } } : x)), now);
  assert.equal(v.lines.sync(p, R.PREFIX, more, 'Social stats'), true);
  assert.equal(soc().length, 2, 'replaced, not added');
  assert.match(soc().find((l) => l.id === 'soc-youtube-2026w50').text, /30k views/);
  // A week that falls out of the window goes.
  v.lines.sync(p, R.PREFIX, notes.filter((n) => n.id !== 'soc-youtube-2026w50'), 'Social stats');
  assert.deepEqual(soc().map((l) => l.id), ['soc-instagram-2026w50']);
  assert.equal(fs.existsSync(path.join(club, '.kea-memory.md')), false, 'no notes file beside the project');
});

test('the stats poll reads each posted item (respecting its gap), keeps new comments, and writes the week notes', async () => {
  let t0 = Date.now();
  const t = social({
    now: () => t0,
    routes: ytRoutes([
      [/youtube\/v3\/videos\?part=statistics/, () => ({ json: { items: [{ id: 'VID1', statistics: { viewCount: '1500', likeCount: '80', commentCount: '2' } }] } })],
      [/youtubeanalytics/, () => ({ json: { rows: [[420, 31]] } })],
      [/commentThreads/, () => ({ json: { items: [{ id: 'th1', snippet: { topLevelComment: { id: 'c1', snippet: { textDisplay: 'Great tips!', authorDisplayName: 'Mia', publishedAt: '2026-12-11T10:00:00Z' } } } }] } })]
    ])
  });
  const a = await t.s.queue.add(t.folder, ytItem(t.folder));
  t.user._press();
  await t.s.actions.approve(t.folder, a.id);
  await t.s.postDue();
  const st = await t.s.pollStats(t.folder);
  assert.deepEqual(st.posts[a.id].stats, { views: 1500, likes: 80, comments: 2, watchMinutes: 420 });
  assert.deepEqual(st.posts[a.id].comments.map((c) => [c.id, c.author, c.new]), [['c1', 'Mia', true]]);
  assert.match(t.notes.at(-1).items[0].text, /YouTube week of .*1\.5k views, 80 likes, 2 comments, 420 min watched/);
  assert.equal(t.notes.at(-1).folder, t.folder);
  assert.equal(fs.existsSync(path.join(t.folder, '.kea-memory.md')), false);
  const n = t.net.calls.length;
  await t.s.pollStats(t.folder);
  assert.equal(t.net.calls.length, n, 'read again only after its gap (3 hours while new)');
  t0 += 3 * 3600e3 + 1;
  await t.s.pollStats(t.folder);
  assert.ok(t.net.calls.length > n);
  assert.equal(JSON.parse(fs.readFileSync(path.join(t.folder, '.kea-social-stats.json'), 'utf8')).posts[a.id].comments[0].new, false, 'a comment seen before isn’t new');
  assert.equal(require('../../electron/core/tools/builtin/social/index.cjs').pollGap(90 * 24 * 3600e3), Infinity, 'old posts are left alone');
});

test('a reply to a comment goes through the same queue and approval, then out through the platform’s reply call', async () => {
  const t = social({ routes: [[/youtube\/v3\/comments\?part=snippet/, () => ({ json: { id: 'R1' } })]] });
  const r = await t.s.queue.add(t.folder, { kind: 'reply', platform: 'youtube', caption: 'Thanks Mia!', replyTo: { postId: 'VID1', commentId: 'c1', text: 'Great tips!', author: 'Mia' }, scheduledAt: new Date(Date.now() - 1000).toISOString() });
  assert.equal(r.status, 'waiting');
  await t.s.postDue();
  assert.equal(t.net.calls.length, 0, 'not before approval');
  t.user._press();
  await t.s.actions.approve(t.folder, r.id);
  await t.s.postDue();
  assert.deepEqual(JSON.parse(t.net.calls[0].body), { snippet: { parentId: 'c1', textOriginal: 'Thanks Mia!' } });
  assert.equal(t.s.queue.list(t.folder)[0].status, 'posted');
});

// ---------- The phone ----------
test('phone round trip: a queued post goes to the phone feed; the phone’s signed Approve approves it; then it posts', async () => {
  const cloud = scratch();
  const ud = scratch();
  const user = createTracker();
  const ch = createApprovals({ stateFile: path.join(ud, 's.json'), keyFile: path.join(ud, 'k.bin'), cloudDir: () => cloud, user });
  const kp = await crypto.webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
  const jwk = await crypto.webcrypto.subtle.exportKey('jwk', kp.publicKey);
  const phoneKey = { name: 'Pixel', jwk: { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y } };
  let n = 0;
  const writePhone = (o) => {
    fs.writeFileSync(path.join(cloud, 'phone.json'), JSON.stringify(o));
    const tt = new Date(Date.now() + ++n * 1000);
    fs.utimesSync(path.join(cloud, 'phone.json'), tt, tt);
  };
  writePhone({ approvalKey: phoneKey });
  ch.readPhone();
  user._press();
  ch.trustPhone(core.codeOf(phoneKey.jwk));
  const t = social({ routes: ytRoutes(), approvals: ch });
  const a = await t.s.queue.add(t.folder, ytItem(t.folder), { kind: 'session', name: 'Claude' });
  await t.s.queue.add(t.folder, ytItem(t.folder));
  await t.s.queue.add(t.folder, ytItem(t.folder));
  const feed = JSON.parse(fs.readFileSync(path.join(cloud, 'feed', 'approvals.json'), 'utf8'));
  const posts = feed.requests.filter((r) => r.kind === 'post' && r.status === 'waiting');
  assert.equal(posts.length, 3, 'the phone can say “3 posts waiting”');
  const req = posts.find((r) => r.id === t.s.queue.list(t.folder).find((x) => x.id === a.id).phoneRequest);
  assert.match(req.title, /^YouTube short, /);
  assert.equal(req.rows[0].fields[0].value, 'Three tips for new swimmers #Shorts');
  assert.equal(req.message, 'Made by Claude.');
  const sig = await crypto.webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, kp.privateKey, new TextEncoder().encode(core.signedText(req.id, req.nonce, 'approve', '')));
  writePhone({ approvalKey: phoneKey, approvals: { [req.id]: { d: 'approve', nonce: req.nonce, reply: '', at: new Date().toISOString(), key: core.codeOf(phoneKey.jwk), sig: Buffer.from(sig).toString('base64') } } });
  const res = ch.readPhone();
  assert.deepEqual(res.refused, []);
  assert.equal(res.decided.length, 1);
  await new Promise((r) => setTimeout(r, 30));
  const it = t.s.queue.list(t.folder).find((x) => x.id === a.id);
  assert.equal(it.status, 'approved');
  assert.equal(it.approval.by, 'phone');
  assert.equal(it.approvedOk, true);
  await t.s.postDue();
  assert.equal(t.s.queue.list(t.folder).find((x) => x.id === a.id).status, 'posted');
  assert.equal(t.s.queue.list(t.folder).filter((x) => x.status === 'waiting').length, 2, 'the others still wait');
  // Approved on the PC instead: the phone's request is withdrawn, so the phone shows it decided.
  const other = t.s.queue.list(t.folder).find((x) => x.status === 'waiting');
  t.user._press();
  await t.s.actions.approve(t.folder, other.id);
  const f2 = JSON.parse(fs.readFileSync(path.join(cloud, 'feed', 'approvals.json'), 'utf8'));
  assert.equal(f2.requests.find((r) => r.id === other.phoneRequest).status, 'cancelled');
});

test('a phone “yes” to an older caption doesn’t approve the edited post', async () => {
  const cloud = scratch();
  const ud = scratch();
  const ch = createApprovals({ stateFile: path.join(ud, 's.json'), keyFile: path.join(ud, 'k.bin'), cloudDir: () => cloud });
  const t = social({ routes: ytRoutes(), approvals: ch });
  const a = await t.s.queue.add(t.folder, ytItem(t.folder));
  const oldReq = t.s.queue.list(t.folder)[0].phoneRequest;
  await t.s.actions.editCaption(t.folder, a.id, 'New words');
  const cur = t.s.queue.list(t.folder)[0];
  assert.notEqual(cur.phoneRequest, oldReq, 'the edit sent a new request');
  assert.equal(ch.get(oldReq).status, 'cancelled', 'and withdrew the old one');
  // Even if the old request were decided, the post stays waiting (its id and content no longer match).
  await t.s.fromApprovals({ ...ch.get(oldReq), status: 'approved', decided: { by: 'phone', decision: 'approve' }, source: ch.get(oldReq).source });
  assert.equal(t.s.queue.list(t.folder)[0].status, 'waiting');
});

// ---------- The pipeline step, the catalog and the builder ----------
let S;
before(async () => {
  const out = path.join(os.tmpdir(), `kea-social-specs-${process.pid}.cjs`);
  await require('esbuild').build({
    stdin: { contents: "export * from './socialSpecs'; export * from './socialPure'; export * from '../../../src/core/connect/connPlan'; export * from '../../../src/core/connect/connCatalog'; export { specOf, fieldsOf } from './specs';", resolveDir: path.resolve(here, '../../packs/pipelines/lib'), loader: 'ts' },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    logLevel: 'silent'
  });
  S = require(out);
  fs.rmSync(out, { force: true });
});

test('“Post to social media” knows the same platforms and formats as the poster, and only queues', () => {
  assert.deepEqual(S.SOCIAL_PLATFORMS.map((p) => p.id), Object.keys(PLATFORMS));
  for (const p of S.SOCIAL_PLATFORMS) assert.deepEqual(p.formats.map((f) => f.id), PLATFORMS[p.id].formats.map((f) => f.id), `${p.id} formats`);
  const spec = S.specOf('social-post');
  assert.match(spec.what, /waits for your Approve/);
  assert.ok(!S.fieldsOf(spec).some((f) => /approv|skip/i.test(f.key)), 'no setting skips the approval');
  const it = S.socialItem({ platform: 'instagram', format: 'reel', caption: 'Hi {{ $json.x }}', title: '', media: 'files', mediaUrls: 'https://cdn.example.com/a.mp4\nhttp://insecure/b.mp4', when: 'at', at: '2026-12-14 18:00', privacy: 'public' }, { json: {}, files: ['C:\\clips\\a.mp4', 'C:\\notes.txt'] }, { pipeline: 'Weekly' });
  assert.equal(it.caption, '', 'an unfilled {{ }} is never posted');
  assert.deepEqual(it.media, ['C:\\clips\\a.mp4'], 'only pictures and videos');
  assert.deepEqual(it.mediaUrls, ['https://cdn.example.com/a.mp4'], 'only https links');
  assert.equal(new Date(it.scheduledAt).getHours(), 18);
  assert.deepEqual(it.madeBy, { kind: 'pipeline', name: 'Weekly' });
  assert.equal(S.socialItem({ platform: 'x', format: 'reel', when: 'approve' }, { json: {}, text: 'From the AI' }, { pipeline: 'p' }).format, 'post', 'a format the platform lacks: its own first');
  assert.equal(S.whenOf('soon'), '');
  // Instagram without a public link: said before the run.
  assert.match(spec.check({ platform: 'instagram', format: 'reel', media: 'files', mediaUrls: '' }, { inputs: 1 })[0].text, /public link/);
});

test('the catalog lists each platform with its sign-in, price and date; the plan finds the step and the platform the goal names', () => {
  for (const id of ['post-youtube', 'post-instagram', 'post-tiktok', 'post-facebook', 'post-threads', 'post-linkedin', 'post-x']) {
    const s = S.catalogService(id);
    assert.equal(s.connect.kind, 'oauth');
    assert.ok(PLATFORMS[s.socialPlatform], id);
    assert.equal(s.connect.preset, PLATFORMS[s.socialPlatform].preset);
    assert.equal(s.prices.post.checked, '2026-12-11');
  }
  assert.equal(S.catalogService('post-x').prices.post.amount, 0.015);
  const flow = { v: 1, name: 'x', nodes: [{ id: 'a', type: 'social-post', title: 'Post', x: 0, y: 0, config: { platform: 'tiktok' } }], edges: [] };
  assert.deepEqual(S.stepUses(flow).map((u) => [u.cap, u.service]), [['post', 'post-tiktok']]);
  const have = { creds: [{ name: 'Club TikTok', kind: 'oauth', oauth: { preset: 'tiktok' } }], keys: [] };
  assert.deepEqual(S.resolveStatus(S.catalogService('post-tiktok'), 'TikTok', have), { status: 'connected', via: 'Club TikTok' });
  assert.equal(S.postServiceForGoal('Post my clips to TikTok and Instagram').id, 'post-tiktok');
  assert.equal(S.postServiceForGoal('daily tweets about swimming').id, 'post-x');
  assert.equal(S.postServiceForGoal('a newsletter'), null);
  // Switching the platform keeps the step and changes its platform.
  const need = S.planNeeds(flow)[0];
  const next = S.switchService(flow, need, 'post-youtube');
  assert.equal(next.nodes[0].type, 'social-post');
  assert.equal(next.nodes[0].config.platform, 'youtube');
});

test('the builder knows the step, the queue rule and “Ask me on my phone”', () => {
  const src = fs.readFileSync(path.resolve(here, '../../packs/pipelines/lib/aiTools.ts'), 'utf8');
  assert.ok(!/there's no step that posts to Instagram/.test(src));
  assert.match(src, /social-post \(Post to social media/);
  assert.match(src, /Ask me on my phone: when a goal needs the person to authorize/);
  assert.match(src, /askPhone true/);
});
