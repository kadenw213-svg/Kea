// Social media from Kea (2026-12-11): the post queue with one-tap approval, posting at the scheduled time, and stats
// and comments coming back. The pure parts: queueCore.cjs (the queue file and its states), platforms.cjs (each
// platform's API, limits and errors), notesRollup.cjs (weekly notes). Approvals on the phone go through the generic
// channel, electron/core/tools/outbox/approvals/index.cjs.
//
// ==================== Module API (for the Claude-session side: expose these to Claude as tools) ====================
//   const social = require('./social/index.cjs');
//   social.queue.add(folder, item, madeBy?) → item          always "waiting"; whatever status or approval it claims is
//       item: { platform: 'youtube'|'instagram'|'tiktok'|'facebook'|'threads'|'linkedin'|'x', account: '<connection
//       name>' (optional: the first sign-in for that platform), format: 'short'|'video'|'reel'|'post'|'carousel'|
//       'story'|'draft', title?, caption, media: ['<file path>'], mediaUrls?: ['https://…'], scheduledAt: ISO,
//       options?: { privacy, tags, … } }
//       madeBy: { kind: 'session'|'pipeline'|'person', name } (who made it, shown in the queue)
//       Also replies: { kind: 'reply', platform, account, caption, replyTo: { postId, commentId, text, author } }
//   social.queue.list(folder) → [item]                       each with `problem` (plain words) when it can't post
//   social.queue.watch(fn) → off()                           fn({ folder, id, status }) on every change
//   social.stats(folder) → { posts: { [itemId]: { platform, stats, comments, at } }, notes: [week notes] }
//   social.platforms() → [{ id, name, status: 'connected'|'missing'|'problem', connected, formats, limits, needs,
//       setup, setupUrl, stats, comments }]
// Deliberately absent: approve, publish, or anything that changes `status` past "waiting". Approval comes only from
// the person (a real click in Kea's Queue, core/tools/outbox/approvals/userAction.cjs; or the phone app's signed answer). The scheduler
// posts only approved items whose seal holds (queueCore.cjs), once (it marks "posting" before the first request).
//
// IPC (Kea's page): social:platforms, :folders, :list, :add, :approve, :approve-day, :reject, :edit-caption,
// :reschedule, :retry, :stats, :poll-now; event 'social:changed'.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Q = require('../../outbox/queueCore.cjs');
const { PLATFORMS, SocialError, precheck } = require('./platforms.cjs');
const R = require('./notesRollup.cjs');
const { tracker } = require('../../outbox/approvals/userAction.cjs');

const STATS_FILE = '.kea-social-stats.json';
const MIME = { mp4: 'video/mp4', mov: 'video/quicktime', m4v: 'video/mp4', webm: 'video/webm', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };

/** How often a posted item's stats are read (quota-friendly): often while new, then rarely, then never. */
function pollGap(ageMs) {
  const h = 3600e3;
  if (ageMs < 48 * h) return 3 * h;
  if (ageMs < 14 * 24 * h) return 12 * h;
  if (ageMs < 60 * 24 * h) return 48 * h;
  return Infinity;
}

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, text);
  fs.renameSync(`${file}.tmp`, file);
}
const readText = (f) => {
  try {
    return fs.readFileSync(f, 'utf8');
  } catch {
    return null;
  }
};
const mediaInfo = (p) => {
  try {
    const st = fs.statSync(p);
    return { s: st.size, m: Math.round(st.mtimeMs) };
  } catch {
    return null;
  }
};
const fileHelpers = {
  size: (p) => fs.statSync(p).size,
  type: (p) => MIME[String(p).split('.').pop().toLowerCase()] || 'application/octet-stream',
  read(p, start, end) {
    const fd = fs.openSync(p, 'r');
    try {
      const buf = Buffer.alloc(Math.max(0, end - start));
      fs.readSync(fd, buf, 0, buf.length, start);
      return buf;
    } finally {
      fs.closeSync(fd);
    }
  }
};

/**
 * The social module, with everything it touches handed in (the tests use scratch folders, fakes and a fake press):
 *   key: Buffer (core/tools/outbox/approvals/key.cjs); device: this PC's id; foldersFile: the list of queue folders (userData);
 *   creds: { list(), fresh(name, host) } (credentials.cjs); fetchFn(url, init) for the platforms;
 *   approvals: the phone channel (core/tools/outbox/approvals/index.cjs) or null; user: the real-press tracker; send(channel, payload).
 */
function createSocial({ key, device, foldersFile, creds, fetchFn = (...a) => fetch(...a), approvals = null, user = tracker, send = () => {}, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), platforms = PLATFORMS, log = () => {}, notes = null }) {
  const watchers = new Set();
  const emit = (folder, it) => {
    send('social:changed', { folder });
    for (const fn of [...watchers]) {
      try {
        fn({ folder, id: it?.id || '', status: it?.status || '' });
      } catch {}
    }
  };

  // ---------- Folders with a queue ----------
  const folders = () => {
    try {
      const j = JSON.parse(readText(foldersFile) || '[]');
      return Array.isArray(j) ? j.filter((x) => typeof x === 'string') : [];
    } catch {
      return [];
    }
  };
  const remember = (folder) => {
    const list = folders();
    if (!list.some((f) => f.toLowerCase() === folder.toLowerCase())) writeAtomic(foldersFile, JSON.stringify([...list, folder].slice(-200)));
  };
  // (Posting without asking, Kea 0.167: the permissions, kept beside the folder list on this PC. queueCore makeGrant.)
  const grantsFile = path.join(path.dirname(foldersFile), 'social-auto.json');
  const grants = () => {
    try {
      const j = JSON.parse(readText(grantsFile) || '[]');
      return Array.isArray(j) ? j.filter((g) => g && typeof g === 'object') : [];
    } catch {
      return [];
    }
  };
  // How many posts each permission approved today (local day), over every folder: { [grant id]: { day, n } }.
  const countsFile = path.join(path.dirname(foldersFile), 'social-auto-count.json');
  const counts = () => {
    try {
      const j = JSON.parse(readText(countsFile) || '{}');
      return j && typeof j === 'object' ? j : {};
    } catch {
      return {};
    }
  };
  const usedToday = (g, nowFn = now) => {
    const c = counts()[g.id];
    return c && c.day === new Date(nowFn()).toDateString() ? Number(c.n) || 0 : 0;
  };
  const countUse = (g) => {
    const all = counts();
    const day = new Date(now()).toDateString();
    all[g.id] = { day, n: (all[g.id]?.day === day ? Number(all[g.id].n) || 0 : 0) + 1 };
    try {
      writeAtomic(countsFile, JSON.stringify(all));
    } catch {}
  };
  const cleanFolder = (folder) => {
    const f = path.resolve(String(folder || ''));
    if (!folder || !fs.existsSync(f) || !fs.statSync(f).isDirectory()) throw new Error('Choose the project folder the posts belong to.');
    return f;
  };

  // ---------- The queue file (one change at a time per folder) ----------
  const locks = new Map();
  function locked(folder, fn) {
    const prev = locks.get(folder) || Promise.resolve();
    const next = prev.then(fn, fn);
    locks.set(
      folder,
      next.catch(() => {})
    );
    return next;
  }
  const qfile = (folder) => path.join(folder, Q.FILE);
  const read = (folder) => Q.parseQueue(readText(qfile(folder)) || '').items;
  const write = (folder, items) => {
    const text = Q.writeQueue(items);
    if (readText(qfile(folder)) !== text) writeAtomic(qfile(folder), text);
  };
  async function change(folder, id, fn) {
    return locked(folder, () => {
      const items = read(folder);
      const i = items.findIndex((x) => x.id === id);
      if (i < 0) throw new Error('That post isn’t in the queue any more.');
      const next = fn(items[i], items);
      items[i] = next;
      write(folder, items);
      emit(folder, next);
      return next;
    });
  }

  // ---------- Connections ----------
  function connectionsFor(pid) {
    const preset = platforms[pid]?.preset;
    return (creds.list() || []).filter((c) => c.kind === 'oauth' && c.oauth?.preset === preset);
  }
  function accountFor(it) {
    const list = connectionsFor(it.platform);
    const c = it.account ? list.find((x) => x.name.toLowerCase() === it.account.toLowerCase()) : list[0];
    return c || null;
  }
  /** A platform request: the connection's sign-in added for its own hosts (credentials.cjs keeps it to them). */
  const httpFor = (account) => async (req) => {
    const headers = { ...(req.headers || {}) };
    if (req.auth) {
      const host = new URL(req.url).host;
      const c = await creds.fresh(account, host);
      if (!c?.value) throw new SocialError(`The sign-in “${account}” isn’t allowed to reach ${host}.`, 'auth');
      headers.authorization = `Bearer ${c.value}`;
    }
    const res = await fetchFn(req.url, { method: req.method || 'GET', headers, body: req.body, redirect: 'follow' });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {}
    const h = {};
    res.headers.forEach((v, k) => (h[k.toLowerCase()] = v));
    return { status: res.status, headers: h, text, json };
  };
  const ctxFor = (account) => ({ http: httpFor(account), file: fileHelpers, sleep, now });

  /** What stops an item posting now, in plain words ('' when nothing). */
  function problemOf(it) {
    if (!['waiting', 'approved', 'failed'].includes(it.status)) return '';
    const p = platforms[it.platform];
    if (!p) return 'Unknown platform.';
    const acct = accountFor(it);
    if (!acct) return `Sign in to ${p.name} first: Settings → Connections → Sign in with a service → ${p.name}.`;
    if (acct.oauth?.signInAgain) return `${p.name} needs you to sign in again (Settings → Connections).`;
    for (const f of it.media || []) if (!mediaInfo(f)) return `The file ${path.basename(f)} isn’t there any more.`;
    const pre = precheck(it);
    if (pre.length) return pre[0];
    if (it.device && it.device !== device) return 'Posted by another PC (the one that approved it).';
    return '';
  }
  const view = (it) => ({ ...it, approval: it.approval ? { by: it.approval.by, at: it.approval.at } : null, approvedOk: it.status === 'approved' ? Q.approvalHolds(key, it, mediaInfo) : undefined, problem: problemOf(it) || undefined });

  // ---------- The phone ----------
  function askPhone(folder, it) {
    if (!approvals || it.status !== 'waiting') return it;
    try {
      if (it.phoneRequest) approvals.cancel(it.phoneRequest);
    } catch {}
    const p = platforms[it.platform];
    const when = new Date(it.scheduledAt).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    const { request } = approvals.open({
      kind: it.kind === 'reply' ? 'reply' : 'post',
      title: it.kind === 'reply' ? `Reply on ${p.name}` : `${p.name} ${p.formats.find((f) => f.id === it.format)?.label.split(' (')[0].toLowerCase() || 'post'}, ${when}`,
      message: it.madeBy?.name ? `Made by ${it.madeBy.name}.` : '',
      rows: [
        {
          key: it.id,
          title: it.title || (it.kind === 'reply' ? `To ${it.replyTo?.author || 'a comment'}: “${String(it.replyTo?.text || '').slice(0, 80)}”` : p.name),
          fields: [
            { label: it.kind === 'reply' ? 'Reply' : 'Caption', value: it.caption, long: true },
            { label: 'Account', value: it.account || accountFor(it)?.name || '' },
            { label: 'When', value: when }
          ],
          files: it.media
        }
      ],
      urgent: false,
      timeoutMin: 0,
      onTimeout: 'wait',
      source: { type: 'social', folder, id: it.id, sig: Q.contentSig(it, mediaInfo) }
    });
    return { ...it, phoneRequest: request.id };
  }
  function cancelPhone(it) {
    if (approvals && it.phoneRequest) {
      try {
        approvals.cancel(it.phoneRequest);
      } catch {}
    }
  }
  /** The phone (or the PC card for the same request) decided: approve or reject the post, if it's still the same. */
  async function fromApprovals(r) {
    const s = r?.source;
    if (!s || s.type !== 'social' || !r.decided || (r.decided.by !== 'phone' && r.decided.by !== 'pc')) return null;
    try {
      return await change(s.folder, s.id, (it) => {
        if (it.status !== 'waiting' || it.phoneRequest !== r.id) return it;
        if (Q.contentSig(it, mediaInfo) !== s.sig) return it; // (changed since: the phone's yes was for older content)
        if (r.decided.decision === 'approve') return Q.approveItem(key, { ...it, device }, { by: r.decided.by, now, mediaInfo });
        return Q.rejectItem(it, { now });
      });
    } catch (e) {
      log(`Social: the decision for ${s.id} couldn’t be kept (${e?.message || e}).`);
      return null;
    }
  }
  if (approvals) approvals.onDecided((r) => fromApprovals(r).catch(() => {}));

  // ---------- The queue ----------
  const queue = {
    async add(folder0, input, madeBy) {
      const folder = cleanFolder(folder0);
      remember(folder);
      const it0 = Q.newItem({ ...(input || {}), ...(madeBy ? { madeBy } : {}) }, { platforms, now, device });
      if (!it0.account) it0.account = connectionsFor(it0.platform)[0]?.name || '';
      // (A pipeline the person lets post without asking: approved as it arrives, within its daily cap.)
      let it = null;
      await locked(folder, () => {
        const items = read(folder);
        const g = Q.grantFor(key, grants(), it0, usedToday, { now });
        if (g && accountFor(it0)) {
          it = Q.approveItem(key, { ...it0, device }, { by: 'auto', now, mediaInfo });
          countUse(g);
          log(`Social: ${it.id} from “${g.pipeline}” approved by its standing permission.`);
        } else it = askPhone(folder, it0);
        write(folder, [...items, it]);
      });
      emit(folder, it);
      return view(it);
    },
    list(folder0) {
      const folder = cleanFolder(folder0);
      return read(folder).map(view);
    },
    watch(fn) {
      watchers.add(fn);
      return () => watchers.delete(fn);
    }
  };

  // ---------- The person's own actions (IPC: a real click each) ----------
  const actions = {
    /** Let a pipeline post to this platform (and account) without asking, up to perDay a day: a real click only. */
    allowAuto(folder0, id, perDay) {
      user.require('Post without asking');
      // (Kea 0.167.1, audit: everything but the cap comes from the waiting post Kea stored, never from the window.)
      const it = read(cleanFolder(folder0)).find((x) => x.id === id);
      if (!it) throw new Error('That post isn’t in the queue any more.');
      if (it.madeBy?.kind !== 'pipeline') throw new Error('Only a post made by a pipeline can do this.');
      const acct = accountFor(it);
      const g = Q.makeGrant(key, { pipeline: it.madeBy.name, file: it.madeBy.file, platform: it.platform, account: acct?.name || it.account, perDay }, { now });
      writeAtomic(grantsFile, JSON.stringify([...grants().filter((x) => !(String(x.file || '').toLowerCase() === g.file.toLowerCase() && x.platform === g.platform && (x.account || '') === g.account)), g], null, 1));
      send('social:changed', {});
      return { id: g.id, pipeline: g.pipeline, platform: g.platform, account: g.account, perDay: g.perDay, at: g.at };
    },
    /** Stop a permission (no click needed: taking one away is always allowed). */
    stopAuto(id) {
      writeAtomic(grantsFile, JSON.stringify(grants().filter((g) => g.id !== id), null, 1));
      send('social:changed', {});
      return true;
    },
    autoList() {
      return grants()
        .filter((g) => Q.grantHolds(key, g))
        .map((g) => ({ id: g.id, pipeline: g.pipeline, platform: g.platform, account: g.account, perDay: g.perDay, at: g.at }));
    },
    approve(folder0, id) {
      user.require('Approve');
      const folder = cleanFolder(folder0);
      return change(folder, id, (it) => {
        const acct = accountFor(it);
        if (!acct) throw new Error(`Approve it on the PC that has the ${platforms[it.platform]?.name || it.platform} sign-in: this PC has none.`);
        cancelPhone(it);
        return Q.approveItem(key, { ...it, device }, { by: 'pc', now, mediaInfo });
      }).then(view);
    },
    /** "Approve all for this day": one click approves each waiting post that day, each recorded on its own. */
    async approveDay(folder0, day) {
      user.require('Approve all');
      const folder = cleanFolder(folder0);
      return locked(folder, () => {
        const items = read(folder);
        const out = [];
        for (let i = 0; i < items.length; i++) {
          const it = items[i];
          if (it.status !== 'waiting' || localDay(it.scheduledAt) !== day || !accountFor(it)) continue;
          cancelPhone(it);
          items[i] = Q.approveItem(key, { ...it, device }, { by: 'pc', now, mediaInfo });
          out.push(items[i]);
        }
        write(folder, items);
        emit(folder, out[0]);
        return out.map(view);
      });
    },
    reject(folder0, id) {
      user.require('Reject');
      return change(cleanFolder(folder0), id, (it) => (cancelPhone(it), Q.rejectItem(it, { now }))).then(view);
    },
    editCaption(folder0, id, caption) {
      const folder = cleanFolder(folder0);
      return change(folder, id, (it) => askPhone(folder, Q.editCaption(it, caption, { now }))).then(view);
    },
    reschedule(folder0, id, at) {
      user.require('Reschedule');
      const folder = cleanFolder(folder0);
      return change(folder, id, (it) => {
        const next = Q.reschedule(key, it, at, { now, mediaInfo });
        return next.status === 'waiting' && it.status !== 'waiting' ? askPhone(folder, next) : next;
      }).then(view);
    },
    retry(folder0, id) {
      user.require('Try again');
      const folder = cleanFolder(folder0);
      return change(folder, id, (it) => {
        const next = Q.retryItem(key, it, { now, mediaInfo });
        return next.status === 'waiting' ? askPhone(folder, next) : next;
      }).then(view);
    }
  };
  const localDay = (isoText) => {
    const d = new Date(isoText);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  // ---------- Posting at the scheduled time ----------
  let ticking = false;
  async function postDue() {
    if (ticking) return;
    ticking = true;
    try {
      for (const folder of folders()) {
        if (!fs.existsSync(folder)) continue;
        const work = await locked(folder, () => {
          const items = read(folder);
          let dirty = false;
          for (let i = 0; i < items.length; i++) {
            const s = Q.stuck([items[i]], { device, now });
            if (s.length) {
              items[i] = Q.markFailed(items[i], `Kea closed while posting. Check ${platforms[items[i].platform]?.name || 'the account'} first: if it isn’t there, press Try again.`, { now });
              dirty = true;
            }
          }
          const { ready, voided } = Q.due(items, { key, device, now, mediaInfo });
          for (const v of voided) {
            const i = items.indexOf(v);
            items[i] = { ...v, status: 'waiting', approval: null, updatedAt: new Date(now()).toISOString() };
            log(`Social: “${v.id}” was marked approved without a valid approval (changed after approval or edited by hand); it waits for approval again.`);
            dirty = true;
          }
          const go = [];
          for (const r of ready) {
            if (problemOf(r)) continue;
            const i = items.indexOf(r);
            items[i] = Q.markPosting(r, { now });
            go.push(items[i]);
            dirty = true;
          }
          if (dirty) write(folder, items);
          return go;
        });
        for (const it of work) {
          let next;
          try {
            const acct = accountFor(it);
            const adapter = platforms[it.platform].adapter;
            const r = it.kind === 'reply' ? await adapter.reply(it, ctxFor(acct.name)) : await adapter.publish(it, ctxFor(acct.name));
            next = (cur) => Q.markPosted(cur, r, { now });
            log(`Social: posted ${it.id} to ${it.platform}.`);
          } catch (e) {
            const msg = String(e?.message || e);
            next = (cur) => Q.markFailed(cur, msg, { now });
            log(`Social: ${it.id} on ${it.platform} failed: ${msg}`);
          }
          await change(folder, it.id, (cur) => (cur.status === 'posting' ? next(cur) : cur)).catch(() => {});
        }
      }
    } finally {
      ticking = false;
    }
  }

  // ---------- Stats and comments ----------
  const sfile = (folder) => path.join(folder, STATS_FILE);
  const readStats = (folder) => {
    try {
      const j = JSON.parse(readText(sfile(folder)) || '{}');
      return j && typeof j === 'object' && j.posts ? j : { posts: {} };
    } catch {
      return { posts: {} };
    }
  };
  /** Read what's due (each post on its own gap, pollGap), then write the stats file and the weekly notes. */
  async function pollStats(folder, { force = false } = {}) {
    const items = read(folder).filter((x) => x.status === 'posted' && x.kind === 'post' && x.result?.id);
    if (!items.length) return readStats(folder);
    const st = readStats(folder);
    const t = now();
    const due = items.filter((it) => {
      const prev = st.posts[it.id];
      const age = t - Date.parse(it.result.at || it.updatedAt);
      return force || !prev || t - (prev.at || 0) >= pollGap(age);
    });
    const groups = new Map();
    for (const it of due) {
      const acct = accountFor(it);
      if (!acct || !platforms[it.platform]?.stats) continue;
      const k = `${it.platform}|${acct.name}`;
      if (!groups.has(k)) groups.set(k, { acct, platform: it.platform, list: [] });
      groups.get(k).list.push(it);
    }
    let changed = false;
    for (const g of groups.values()) {
      const p = platforms[g.platform];
      const ctx = ctxFor(g.acct.name);
      try {
        const got = await p.adapter.stats(
          g.list.map((it) => ({ id: it.result.id, format: it.format, postedAt: it.result.at, options: it.options })),
          ctx
        );
        for (const it of g.list) {
          const prev = st.posts[it.id] || { comments: [] };
          st.posts[it.id] = { ...prev, platform: it.platform, stats: got[it.result.id] || prev.stats || null, at: t };
          changed = true;
        }
      } catch (e) {
        log(`Social stats (${p.name}): ${e?.message || e}`);
      }
      if (!p.comments) continue;
      for (const it of g.list) {
        try {
          const list = await p.adapter.comments({ id: it.result.id, options: it.options }, ctx);
          const prev = st.posts[it.id] || {};
          const seen = new Set((prev.comments || []).map((c) => c.id));
          const fresh = list.filter((c) => !seen.has(c.id)).map((c) => ({ ...c, text: String(c.text).slice(0, 1000), new: true }));
          st.posts[it.id] = { ...prev, comments: [...fresh, ...(prev.comments || []).map((c) => ({ ...c, new: false }))].slice(0, 30) };
          changed = true;
        } catch (e) {
          log(`Social comments (${p.name}): ${e?.message || e}`);
        }
      }
    }
    if (changed) {
      writeAtomic(sfile(folder), `${JSON.stringify(st, null, 1)}\n`);
      // The week notes in the folder's notes (one per platform per week).
      const posts = items
        .filter((it) => st.posts[it.id]?.stats)
        .map((it) => ({ platform: it.platform, platformName: platforms[it.platform].name, format: it.format, postedAt: it.result.at, caption: it.caption, title: it.title, stats: st.posts[it.id].stats }));
      // (They go into the notes of the project the folder is in: `notes`, the vault's own lines in the app.)
      try {
        notes?.(folder, R.weekNotes(posts, new Date(t)));
      } catch (e) {
        log(`Social notes: ${e?.message || e}`);
      }
      emit(folder, null);
    }
    return st;
  }
  async function pollAll() {
    for (const f of folders()) if (fs.existsSync(f)) await pollStats(f).catch((e) => log(`Social stats: ${e?.message || e}`));
  }

  function platformsInfo() {
    return Object.values(platforms).map((p) => {
      const conn = connectionsFor(p.id);
      return {
        id: p.id,
        name: p.name,
        formats: p.formats,
        connected: conn.map((c) => ({ name: c.name, ...(c.oauth?.signInAgain ? { signInAgain: true } : {}) })),
        status: !conn.length ? 'missing' : conn.every((c) => c.oauth?.signInAgain) ? 'problem' : 'connected',
        limits: p.limits,
        needs: p.needs,
        setup: p.setup,
        setupUrl: p.setupUrl,
        docs: p.docs,
        checked: p.checked,
        stats: !!p.stats,
        comments: !!p.comments
      };
    });
  }

  let timers = [];
  return {
    queue,
    actions,
    platforms: platformsInfo,
    folders,
    stats: (folder0) => {
      const folder = cleanFolder(folder0);
      return { ...readStats(folder), notes: R.weekNotes(read(folder).filter((x) => x.status === 'posted').map((it) => ({ platform: it.platform, platformName: platforms[it.platform]?.name || it.platform, format: it.format, postedAt: it.result?.at, caption: it.caption, title: it.title, stats: readStats(folder).posts[it.id]?.stats })), new Date(now())) };
    },
    pollStats: (f, o) => pollStats(cleanFolder(f), o),
    pollAll,
    postDue,
    fromApprovals,
    start() {
      if (timers.length) return;
      const a = setInterval(() => postDue().catch((e) => log(`Social: ${e?.message || e}`)), 30e3);
      const b = setInterval(() => pollAll().catch(() => {}), 30 * 60e3);
      a.unref?.();
      b.unref?.();
      timers = [a, b];
    },
    stop() {
      timers.forEach(clearInterval);
      timers = [];
    }
  };
}

// ---------- Kea's own ----------
let main = null;
function instance(log = () => {}) {
  if (!main) {
    const { app, safeStorage, BrowserWindow } = require('electron');
    const ud = app.getPath('userData');
    const devFile = path.join(ud, 'social-device.json');
    let device = '';
    try {
      device = JSON.parse(fs.readFileSync(devFile, 'utf8')).id || '';
    } catch {}
    if (!device) {
      device = `${require('os').hostname().replace(/[^\w-]/g, '').slice(0, 30)}-${crypto.randomBytes(4).toString('hex')}`;
      writeAtomic(devFile, JSON.stringify({ id: device }));
    }
    main = createSocial({
      notes(folder, items) {
        const v = require('../../../vault/index.cjs').get();
        v.lines.sync(v.lines.at(folder), R.PREFIX, items, 'Social stats');
      },
      key: require('../../outbox/approvals/key.cjs').loadKey(path.join(ud, 'social-key.bin'), safeStorage),
      device,
      foldersFile: path.join(ud, 'social-folders.json'),
      creds: require('../../../connect/credentials.cjs'),
      approvals: require('../../outbox/approvals/index.cjs'),
      fetchFn: (url, init) => require('electron').net.fetch(url, init),
      send: (ch, p) => {
        for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(ch, p);
      },
      log
    });
    main.start();
  }
  return main;
}

function register({ log = () => {} } = {}) {
  const { ipcMain } = require('electron');
  const { handleApp } = require('../../../ipc/ipcGuard.cjs');
  const wrap = (fn) => async (...a) => {
    try {
      return { ok: true, value: await fn(...a) };
    } catch (e) {
      return { ok: false, error: String(e?.message || e), ...(e?.notUser ? { notUser: true } : {}) };
    }
  };
  const S = () => instance(log);
  const str = (v) => String(v || '');
  handleApp(ipcMain, 'social:platforms', wrap(() => S().platforms()));
  handleApp(ipcMain, 'social:folders', wrap(() => S().folders()));
  handleApp(ipcMain, 'social:list', wrap((_e, folder) => (folder ? [{ folder: str(folder), items: S().queue.list(str(folder)) }] : S().folders().filter((f) => fs.existsSync(f)).map((f) => ({ folder: f, items: S().queue.list(f) })))));
  handleApp(ipcMain, 'social:add', wrap((_e, folder, item) => S().queue.add(str(folder), item && typeof item === 'object' ? item : {}, { kind: item?.madeBy?.kind === 'pipeline' ? 'pipeline' : 'person', name: String(item?.madeBy?.name || '').slice(0, 120), ...(item?.madeBy?.kind === 'pipeline' && item?.madeBy?.file ? { file: String(item.madeBy.file).slice(0, 500) } : {}) })));
  handleApp(ipcMain, 'social:approve', wrap((_e, folder, id) => S().actions.approve(str(folder), str(id))));
  handleApp(ipcMain, 'social:approve-day', wrap((_e, folder, day) => S().actions.approveDay(str(folder), str(day))));
  handleApp(ipcMain, 'social:reject', wrap((_e, folder, id) => S().actions.reject(str(folder), str(id))));
  handleApp(ipcMain, 'social:edit-caption', wrap((_e, folder, id, caption) => S().actions.editCaption(str(folder), str(id), str(caption))));
  handleApp(ipcMain, 'social:reschedule', wrap((_e, folder, id, at) => S().actions.reschedule(str(folder), str(id), str(at))));
  handleApp(ipcMain, 'social:allow-auto', wrap((_e, folder, id, perDay) => S().actions.allowAuto(str(folder), str(id), Number(perDay))));
  handleApp(ipcMain, 'social:stop-auto', wrap((_e, id) => S().actions.stopAuto(str(id))));
  handleApp(ipcMain, 'social:auto-list', wrap(() => S().actions.autoList()));
  handleApp(ipcMain, 'social:retry', wrap((_e, folder, id) => S().actions.retry(str(folder), str(id))));
  handleApp(ipcMain, 'social:stats', wrap((_e, folder) => S().stats(str(folder))));
  handleApp(ipcMain, 'social:poll-now', wrap((_e, folder) => (folder ? S().pollStats(str(folder), { force: true }) : S().pollAll())));
}

module.exports = {
  createSocial,
  register,
  pollGap,
  STATS_FILE,
  // (The module API above, for the Claude-session side.)
  queue: {
    add: (folder, item, madeBy) => instance().queue.add(folder, item, madeBy),
    list: (folder) => instance().queue.list(folder),
    watch: (fn) => instance().queue.watch(fn)
  },
  stats: (folder) => instance().stats(folder),
  platforms: () => instance().platforms(),
  // (For the outbox, core/brain/index.cjs: every folder's queue in the one list. Approving stays on social:approve,
  // from the window's own click.)
  folders: () => instance().folders()
};
