// Pipelines, triggers on this PC (Kea 0.133): the pure rules the trigger service (pipelineTriggers.cjs) runs on. No
// Electron, no files, no clock of its own (every function takes `now`), so packs/pipelines/test/triggers.test.mjs checks
// them directly:
//   - schedules: the next run (every N minutes or hours, daily or weekly at a time, or a cron line), the runs missed
//     while the PC was asleep or off, and what to do about them (run each / run once for all / skip);
//   - the dedupe key per event and the cap of runs per pipeline per hour;
//   - Google Forms: the question titles, the timestamp cursor, and which responses are new;
//   - Google Sheets: which rows are new (row count plus a hash of each row);
//   - folders: which files count (temporary and half-downloaded ones never do) and what changed since the last look;
//   - school events and calendar events: which ones a trigger wants.
'use strict';
const crypto = require('crypto');

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const pad = (n) => String(n).padStart(2, '0');

// ---------- Schedules ----------
const DAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
/** "Mon, Wed, Fri" / "mon-fri" / "1,3" → [1, 3, 5]. Empty or unreadable: every day. */
function parseDays(s) {
  const out = new Set();
  for (const part of String(s || '').toLowerCase().split(/[,\s]+/).filter(Boolean)) {
    const one = (x) => {
      if (/^\d$/.test(x)) return Number(x) % 7;
      const i = DAY_NAMES.indexOf(x.slice(0, 3));
      return i >= 0 ? i : null;
    };
    const [a, b] = part.split('-');
    const from = one(a);
    const to = b !== undefined ? one(b) : from;
    if (from == null || to == null) continue;
    for (let d = from, k = 0; k < 7; d = (d + 1) % 7, k++) {
      out.add(d);
      if (d === to) break;
    }
  }
  return out.size ? [...out].sort() : [0, 1, 2, 3, 4, 5, 6];
}
/** "9:05" → [9, 5]; anything unreadable → 09:00. */
function parseTime(s) {
  const m = String(s || '').trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i);
  if (!m) return [9, 0];
  let h = Number(m[1]);
  const mi = Number(m[2] || 0);
  if (m[3]) h = (h % 12) + (/pm/i.test(m[3]) ? 12 : 0);
  return h > 23 || mi > 59 ? [9, 0] : [h, mi];
}

/** One cron field ("*", "5", "1-5", "*\/15", "1,15,30", "mon-fri") → the allowed numbers, or null when unreadable. */
function cronField(s, lo, hi, names) {
  const out = new Set();
  for (const part of String(s).toLowerCase().split(',')) {
    const [range, stepS] = part.split('/');
    const step = stepS === undefined ? 1 : Number(stepS);
    if (!Number.isInteger(step) || step < 1) return null;
    const val = (x) => {
      if (names && names.includes(x.slice(0, 3))) return names.indexOf(x.slice(0, 3)) + (names === MONTHS ? 1 : 0);
      return /^\d+$/.test(x) ? Number(x) : NaN;
    };
    let a;
    let b;
    if (range === '*') [a, b] = [lo, hi];
    else if (range.includes('-')) [a, b] = range.split('-').map(val);
    else {
      a = val(range);
      b = stepS === undefined ? a : hi;
    }
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    // (Sunday may be 7.)
    if (names === DAY_NAMES) {
      if (a === 7 && b === 7) a = b = 0;
      else if (b === 7) {
        b = 6;
        out.add(0);
      }
    }
    if (a < lo || b > hi || a > b) return null;
    for (let x = a; x <= b; x += step) out.add(x);
  }
  return out;
}
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** A 5-field cron line ("0 9 * * 1-5") → its sets, or throws in plain words. */
function parseCron(line) {
  const f = String(line || '').trim().split(/\s+/);
  if (f.length !== 5) throw new Error('A cron line has 5 parts: minute hour day-of-month month day-of-week (for example “0 9 * * 1-5”).');
  const sets = [cronField(f[0], 0, 59), cronField(f[1], 0, 23), cronField(f[2], 1, 31), cronField(f[3], 1, 12, MONTHS), cronField(f[4], 0, 6, DAY_NAMES)];
  if (sets.some((s) => !s)) throw new Error(`Kea can’t read the cron line “${line}”.`);
  return { min: sets[0], hour: sets[1], dom: sets[2], mon: sets[3], dow: sets[4], domAny: f[2] === '*', dowAny: f[4] === '*' };
}
function nextCron(line, after) {
  const c = parseCron(line);
  const d = new Date(after.getTime());
  d.setSeconds(0, 0);
  d.setMinutes(d.getMinutes() + 1);
  const dayOk = (x) => {
    const a = c.dom.has(x.getDate());
    const b = c.dow.has(x.getDay());
    // (Cron's rule: when both are limited, either one matching is enough.)
    return c.domAny && c.dowAny ? true : c.domAny ? b : c.dowAny ? a : a || b;
  };
  for (let guard = 0; guard < 200000; guard++) {
    if (!c.mon.has(d.getMonth() + 1)) {
      d.setMonth(d.getMonth() + 1, 1);
      d.setHours(0, 0, 0, 0);
      continue;
    }
    if (!dayOk(d)) {
      d.setDate(d.getDate() + 1);
      d.setHours(0, 0, 0, 0);
      continue;
    }
    if (!c.hour.has(d.getHours())) {
      d.setHours(d.getHours() + 1, 0, 0, 0);
      continue;
    }
    if (!c.min.has(d.getMinutes())) {
      d.setMinutes(d.getMinutes() + 1, 0, 0);
      continue;
    }
    return d;
  }
  return null;
}

/**
 * The first time a schedule is due strictly after `after` (a Date). Every N minutes and every N hours count real time
 * (so a clock change doesn't make an hour vanish or repeat); daily and weekly follow the wall clock (9:00 stays 9:00
 * across a clock change; a time the clock skips, like 2:30 on the spring-forward night, runs at 3:30).
 */
/**
 * A Schedule step's settings as one shape: the step keeps the minutes (n), hours (hours) and times (at for every day,
 * atWeek for weekdays) in their own settings, because each shows for one choice only.
 */
function scheduleCfg(c = {}) {
  const every = c.every || 'day';
  return { every, n: every === 'hours' ? (c.hours ?? c.n) : c.n, at: every === 'week' ? (c.atWeek ?? c.at) : c.at, days: c.days, cron: c.cron };
}
function nextRun(raw, after) {
  const cfg = scheduleCfg(raw);
  const t = after.getTime();
  const every = cfg.every || 'day';
  if (every === 'minutes' || every === 'hours') {
    const n = Math.max(1, Math.min(every === 'minutes' ? 1440 : 168, Math.round(Number(cfg.n) || 1)));
    const step = n * (every === 'minutes' ? MIN : HOUR);
    return new Date((Math.floor(t / step) + 1) * step);
  }
  if (every === 'cron') return nextCron(cfg.cron, after);
  const [h, mi] = parseTime(cfg.at);
  const days = every === 'week' ? parseDays(cfg.days) : [0, 1, 2, 3, 4, 5, 6];
  for (let k = 0; k <= 8; k++) {
    const d = new Date(after.getFullYear(), after.getMonth(), after.getDate() + k, h, mi, 0, 0);
    if (d.getTime() > t && days.includes(d.getDay())) return d;
  }
  return null;
}

/** Every time a schedule was due in (from, to], oldest first: the newest `cap` of them. */
function slotsBetween(cfg, from, to, cap = 500) {
  // (The NEWEST `cap` slots: after a day off, an every-minute schedule has ~1440, and the last one is the one that's
  // due now. Audit M7: keeping the oldest 500 moved the "last look" 16 hours into the past, so each tick fired again.)
  const out = [];
  let s = nextRun(cfg, from);
  for (let n = 0; s && s.getTime() <= to.getTime() && n < 200000; n++) {
    out.push(s);
    if (out.length > cap) out.shift();
    s = nextRun(cfg, s);
  }
  return out;
}

/**
 * What to run for the slots that came due since the last look. A slot within `graceMs` of now is on time; older ones
 * were missed (the PC slept or Kea was closed). Slots older than `maxAgeMs` are dropped whatever the policy.
 *   each: every slot runs, oldest first (at most `cap`);
 *   once: one run for all of them, for the newest slot, with `missed` = how many more there were;
 *   skip: only an on-time slot runs.
 * Returns [{ scheduledFor: Date, missed: n }].
 */
function planSlots(slots, { policy = 'once', now, graceMs = 2 * MIN, maxAgeMs = DAY, cap = 50 } = {}) {
  const t = now.getTime();
  const recent = slots.filter((s) => t - s.getTime() <= maxAgeMs);
  if (!recent.length) return [];
  if (policy === 'each') return recent.slice(-cap).map((s) => ({ scheduledFor: s, missed: 0, late: t - s.getTime() > graceMs }));
  if (policy === 'skip') {
    const onTime = recent.filter((s) => t - s.getTime() <= graceMs);
    return onTime.length ? [{ scheduledFor: onTime[onTime.length - 1], missed: 0, late: false }] : [];
  }
  const last = recent[recent.length - 1];
  return [{ scheduledFor: last, missed: recent.length - 1, late: t - last.getTime() > graceMs }];
}

/** A schedule in words, for the trigger card ("Every 15 minutes", "Weekdays at 9:00"). */
function describeSchedule(raw) {
  const cfg = scheduleCfg(raw);
  const every = cfg.every || 'day';
  const n = Math.max(1, Math.round(Number(cfg.n) || 1));
  if (every === 'minutes') return n === 1 ? 'Every minute' : `Every ${n} minutes`;
  if (every === 'hours') return n === 1 ? 'Every hour' : `Every ${n} hours`;
  if (every === 'cron') return `Cron: ${cfg.cron || '(not set)'}`;
  const [h, mi] = parseTime(cfg.at);
  const at = `${h}:${pad(mi)}`;
  if (every === 'week') {
    const d = parseDays(cfg.days);
    const words = d.join() === '1,2,3,4,5' ? 'Weekdays' : d.length === 7 ? 'Every day' : d.map((x) => DAY_NAMES[x][0].toUpperCase() + DAY_NAMES[x].slice(1)).join(', ');
    return `${words} at ${at}`;
  }
  return `Every day at ${at}`;
}

// ---------- Dedupe and the rate cap ----------
/** Remember a handled event's key (newest last, at most `cap`). Returns false when it was already handled. */
function remember(list, key, cap = 2000) {
  if (list.includes(key)) return false;
  list.push(key);
  if (list.length > cap) list.splice(0, list.length - cap);
  return true;
}
/**
 * The cap on runs per pipeline: `times` are the start times (ms) of its runs; a run may start when fewer than `max`
 * started in the last hour. Returns { ok, times } (times trimmed to the last hour, plus this run when ok).
 */
function rateCheck(times, now, max = 60, windowMs = HOUR) {
  const t = now.getTime();
  const kept = (times || []).filter((x) => t - x < windowMs);
  if (kept.length >= max) return { ok: false, times: kept };
  return { ok: true, times: [...kept, t] };
}

// ---------- Google Forms ----------
/** questionId → the question's title, from forms.get (grid rows read "Title [Row]"). */
function formQuestions(form) {
  const map = {};
  for (const it of form?.items || []) {
    const title = String(it.title || '').trim() || 'Question';
    const q = it.questionItem?.question;
    if (q?.questionId) map[q.questionId] = title;
    for (const g of it.questionGroupItem?.questions || []) if (g.questionId) map[g.questionId] = `${title} [${String(g.rowQuestion?.title || '').trim()}]`;
  }
  return map;
}
/** One answer as plain values: text (a list when several are ticked), or uploaded files' names and links. */
function answerValue(a) {
  if (a?.fileUploadAnswers) {
    const files = (a.fileUploadAnswers.answers || []).map((f) => ({ name: f.fileName || '', link: f.fileId ? `https://drive.google.com/open?id=${f.fileId}` : '' }));
    return files.length === 1 ? files[0] : files;
  }
  const vals = (a?.textAnswers?.answers || []).map((x) => x.value ?? '');
  return vals.length === 1 ? vals[0] : vals;
}
/** A form response as a pipeline item: answers under their question titles (and also at the top level). */
function responseItem(r, questions = {}) {
  const answers = {};
  for (const [qid, a] of Object.entries(r.answers || {})) {
    let title = questions[qid] || qid;
    for (let k = 2; Object.prototype.hasOwnProperty.call(answers, title); k++) title = `${questions[qid] || qid} (${k})`;
    answers[title] = answerValue(a);
  }
  const meta = { responseId: r.responseId, submittedAt: r.lastSubmittedTime || r.createTime || '', createdAt: r.createTime || '', email: r.respondentEmail || '', ...(r.totalScore != null ? { score: r.totalScore } : {}) };
  const json = { ...meta, answers };
  for (const [k, v] of Object.entries(answers)) if (!(k in json)) json[k] = v;
  return { json };
}
/** forms.responses.list for everything at or after the cursor (RFC 3339), one page. */
function responsesUrl(base, formId, cursor, pageToken) {
  const q = new URLSearchParams({ filter: `timestamp >= ${cursor}`, pageSize: '100' });
  if (pageToken) q.set('pageToken', pageToken);
  return `${base.replace(/\/$/, '')}/v1/forms/${encodeURIComponent(formId)}/responses?${q}`;
}
/** Where a new Form trigger starts: from now (default), or with every response already there. */
const formStartCursor = (start, now) => (start === 'all' ? '1970-01-01T00:00:00Z' : now.toISOString());
/**
 * Which responses are new, given everything the poll returned (all pages) and the trigger's state
 * { cursor, handled: ["id@lastSubmittedTime"], seen: [ids] }. Two responses in the same second are never lost (the
 * query is ">= cursor" and the pairs already handled are dropped). With edited = false (the default), an edited
 * response is not run again. Returns { fresh (oldest first), state }.
 */
function newResponses(responses, state = {}, { edited = false } = {}) {
  const handled = new Set(state.handled || []);
  const seen = new Set(state.seen || []);
  let cursor = state.cursor || '1970-01-01T00:00:00Z';
  const sorted = [...(responses || [])].filter((r) => r && r.responseId).sort((a, b) => String(a.lastSubmittedTime || a.createTime).localeCompare(String(b.lastSubmittedTime || b.createTime)));
  const fresh = [];
  for (const r of sorted) {
    const at = String(r.lastSubmittedTime || r.createTime || '');
    const key = `${r.responseId}@${at}`;
    if (at > cursor) cursor = at;
    if (handled.has(key)) continue;
    handled.add(key);
    if (seen.has(r.responseId) && !edited) continue;
    seen.add(r.responseId);
    fresh.push(r);
  }
  // Only pairs at the cursor's own second can come back (the query is ">= cursor"); older ones are dropped.
  const keepHandled = [...handled].filter((k) => k.slice(k.lastIndexOf('@') + 1) >= cursor).slice(-500);
  return { fresh, state: { cursor, handled: keepHandled, seen: [...seen].slice(-5000) } };
}
/** The dedupe key of a form response (research §4.3). */
const formKey = (formId, r) => `form:${formId}:${r.responseId}:${r.lastSubmittedTime || r.createTime || ''}`;

// ---------- Google Sheets ----------
const rowHash = (row) => crypto.createHash('sha1').update(JSON.stringify((row || []).map((v) => String(v ?? '')))).digest('hex').slice(0, 12);
const blankRow = (row) => !(row || []).some((v) => String(v ?? '').trim());
const colName = (i) => {
  let s = '';
  for (i += 1; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
  return s;
};
/**
 * New rows of a sheet, from the values Google returned (the first row is the header when `header` is on) and the
 * trigger's state { count, hashes }. Rows added at the bottom are found by the row count (the last known row must be
 * unchanged); if rows were inserted, removed or sorted, a row is new when its hash isn't among the earlier ones.
 * On the first look (no state) nothing is new unless `start` is "all". Returns { rows: [{ row, json }], state }.
 */
function newSheetRows(values, state = null, { header = true, start = 'now' } = {}) {
  const all = values || [];
  const head = header ? (all[0] || []).map((h, i) => String(h ?? '').trim() || `Column ${colName(i)}`) : [];
  const first = header ? 1 : 0;
  const data = all.slice(first);
  const hashes = data.map(rowHash);
  const next = { count: data.length, hashes: hashes.slice(-20000) };
  const toItem = (row, i) => {
    const json = { row: i + first + 1 };
    row.forEach((v, c) => (json[header ? head[c] || `Column ${colName(c)}` : `Column ${colName(c)}`] = v));
    return { row: i + first + 1, json };
  };
  if (!state || state.count == null) {
    const rows = start === 'all' ? data.map((r, i) => (blankRow(r) ? null : toItem(r, i))).filter(Boolean) : [];
    return { rows, state: next };
  }
  const old = state.hashes || [];
  let fresh = [];
  if (data.length >= state.count && (state.count === 0 || hashes[state.count - 1] === old[state.count - 1])) {
    for (let i = state.count; i < data.length; i++) fresh.push(i);
  } else {
    const left = new Map();
    for (const h of old) left.set(h, (left.get(h) || 0) + 1);
    hashes.forEach((h, i) => {
      if (left.get(h)) left.set(h, left.get(h) - 1);
      else fresh.push(i);
    });
  }
  fresh = fresh.filter((i) => !blankRow(data[i]));
  return { rows: fresh.map((i) => toItem(data[i], i)), state: next };
}

// ---------- Folders ----------
const TEMP_NAME = /^(~\$|\.~lock|~|\.)|~$|\.(tmp|temp|crdownload|part|partial|download|opdownload|swp|swx|lck|lock|kearuns|keaflow|keapipe|keaversions|!ut|dwl|dwl2)$/i;
const JUNK = new Set(['desktop.ini', 'thumbs.db', '.ds_store']);
/** A file that's still being written or is a program's own scratch file (never fires a trigger). */
const isTempName = (name) => TEMP_NAME.test(String(name)) || JUNK.has(String(name).toLowerCase());
/** "pdf, .docx  mp4" → ["pdf", "docx", "mp4"]. */
const parseKinds = (s) => [...new Set(String(s || '').toLowerCase().split(/[,;\s]+/).map((x) => x.replace(/^\*?\./, '')).filter(Boolean))];
/** Whether a file counts for a folder trigger: not temporary, and one of its kinds (all kinds when none are set). */
function fileWanted(name, cfg = {}) {
  const base = String(name).split(/[\\/]/).pop();
  if (!base || isTempName(base)) return false;
  const kinds = parseKinds(cfg.kinds);
  if (!kinds.length) return true;
  const ext = base.includes('.') ? base.split('.').pop().toLowerCase() : '';
  return kinds.includes(ext);
}
/**
 * What changed between two looks at a folder ({ relPath: { m: mtimeMs, s: size } }): "added" and "changed" files, each
 * only once it has settled (not written to for `settleMs`). Files still settling are returned as `waiting`, so the
 * next look tries them again. `change`: added (default), changed, or both.
 */
function folderChanges(prev, now, { change = 'added', settleMs = 2000, at = Date.now() } = {}) {
  const out = [];
  const waiting = [];
  for (const [rel, e] of Object.entries(now || {})) {
    const p = prev ? prev[rel] : undefined;
    const kind = !p ? 'added' : p.m !== e.m || p.s !== e.s ? 'changed' : null;
    if (!kind) continue;
    if (change !== 'both' && change !== kind) continue;
    if (at - e.m < settleMs) {
      waiting.push(rel);
      continue;
    }
    out.push({ rel, change: kind, size: e.s, mtime: e.m });
  }
  return { changes: out.sort((a, b) => a.mtime - b.mtime), waiting };
}

// ---------- School and calendar ----------
// (Kea 0.143: also what the class site sends: messages (its email), announcements, updates such as a due date moved or
// work added, and notes that need the student; 'any' is everything.)
const SCHOOL_KINDS = { assignment: ['assignment'], grade: ['grade'], feedback: ['feedback'], missing: ['missed', 'late'], message: ['message'], announcement: ['announcement'], update: ['update'], needs: ['needs_you'] };
SCHOOL_KINDS.any = [...new Set(Object.values(SCHOOL_KINDS).flat())];
const classList = (s) => String(s || '').toUpperCase().split(/[,;]+/).map((x) => x.trim()).filter(Boolean);
const words = (s) => String(s || '').toLowerCase().split(/[,;]+/).map((x) => x.trim()).filter(Boolean);
/** Whether a Scholar event ({ kind, course, percent, from, title, body }) is one a School trigger wants. */
function schoolWants(cfg, ev) {
  const kinds = SCHOOL_KINDS[cfg.event || 'assignment'];
  if (!kinds || !ev || !kinds.includes(String(ev.kind))) return false;
  const classes = classList(cfg.classes);
  if (classes.length && !classes.includes(String(ev.course || '').toUpperCase())) return false;
  if (cfg.event === 'grade' && cfg.below != null && cfg.below !== '' && Number(cfg.below) > 0 && ev.percent != null && Number(ev.percent) >= Number(cfg.below)) return false;
  // Only from these senders (any part of the name or address), and only with these words in the subject or text.
  const from = words(cfg.from);
  if (from.length && !from.some((w) => String(ev.from || '').toLowerCase().includes(w))) return false;
  const has = words(cfg.contains);
  if (has.length && !has.some((w) => `${ev.title || ''} ${ev.body || ''}`.toLowerCase().includes(w))) return false;
  return true;
}
/** What a School trigger hands the pipeline for one event: the item's values (the same names for every kind). */
function schoolItem(ev) {
  const body = String(ev.body || '').slice(0, 20000);
  const title = String(ev.title || '');
  return {
    event: String(ev.kind || ''),
    class: String(ev.course || ''),
    title,
    subject: String(ev.subject || title),
    from: String(ev.from || ''),
    body,
    score: ev.score ?? null,
    percent: ev.percent ?? null,
    points: ev.points ?? null,
    date: ev.date || ev.at || null,
    due: ev.due || null,
    url: String(ev.url || ''),
    link: String(ev.url || ''),
    id: String(ev.id || '')
  };
}
const whenOf = (it, field) => {
  const time = it[field];
  if (!it.date || !/^\d{1,2}:\d{2}$/.test(String(time || ''))) return null;
  const [y, m, d] = String(it.date).split('-').map(Number);
  const [h, mi] = String(time).split(':').map(Number);
  return new Date(y, m - 1, d, h, mi, 0, 0);
};
const groupOf = (it) => (it.type === 'personal' || it.courseId === 'personal' ? 'personal' : /^work:/.test(String(it.courseId || '')) || it.type === 'shift' ? 'work' : 'class');
/**
 * Calendar events that start within `minutes` from now ({ minutes, which: any|class|work|personal }), each with its
 * dedupe key. An event that already started is never "starting soon" (so missed ones are skipped by nature).
 */
function calendarSoon(items, cfg, now) {
  const lead = Math.max(0, Number(cfg.minutes ?? 15)) * MIN;
  const which = cfg.which || 'any';
  const out = [];
  for (const it of items || []) {
    const at = whenOf(it, 'start');
    if (!at || it.done) continue;
    if (which !== 'any' && groupOf(it) !== which) continue;
    const ahead = at.getTime() - now.getTime();
    if (ahead < 0 || ahead > lead) continue;
    out.push({ key: `cal:${it.id}:${it.date}:${it.start}`, item: it, startsAt: at });
  }
  return out;
}
const DUE_TYPES = new Set(['quiz', 'assignment', 'discussion', 'project', 'presentation', 'paper', 'draft', 'peer_review', 'pre_lab_quiz', 'other_deadline', 'lab_handout']);
/** School work due within `hours` (not done), each with its dedupe key. Work already past due isn't "due soon". */
function dueSoon(items, cfg, now) {
  const span = Math.max(1, Number(cfg.hours ?? 24)) * HOUR;
  const classes = classList(cfg.classes);
  const out = [];
  for (const it of items || []) {
    if (it.done || it.withdrawn || groupOf(it) !== 'class') continue;
    // (Work to hand in only: a class meeting on the calendar isn't "due".)
    if (!it.due && !DUE_TYPES.has(String(it.type))) continue;
    if (classes.length && !classes.includes(String(it.courseCode || '').toUpperCase())) continue;
    const at = whenOf({ ...it, due: it.due || (it.date ? '23:59' : null) }, 'due');
    if (!at) continue;
    const ahead = at.getTime() - now.getTime();
    if (ahead < 0 || ahead > span) continue;
    out.push({ key: `due:${it.id}:${it.date}`, item: it, dueAt: at });
  }
  return out;
}

/** Cut an item's json to about `max` characters of JSON (kept trigger data and the log stay small). */
function clipItems(items, max = 8000) {
  const s = JSON.stringify(items || []);
  if (s.length <= max) return items || [];
  return (items || []).slice(0, 5).map((i) => ({ ...i, json: JSON.parse(JSON.stringify(i.json || {}, (_k, v) => (typeof v === 'string' && v.length > 400 ? `${v.slice(0, 400)}…` : v))) }));
}

// ---------- One poll of Google (fetchJson is the network: Kea's Google connection, or a stand-in in tests) ----------
const FORMS = 'https://forms.googleapis.com';
const SHEETS = 'https://sheets.googleapis.com';
/** Google's "this API is switched off for the project" errors. */
const API_OFF = /has not been used in project|it is disabled|SERVICE_DISABLED|accessNotConfigured|API_OFF/i;
/**
 * Poll a Google Form once: read its questions (when not known yet), then every response at or after the cursor (all
 * pages), and work out which are new. `st` is the trigger's saved state ({ form: { cursor, handled, seen }, questions }).
 * Returns { items: [{ key, item }], state } with the items oldest first.
 */
async function pollForm(fetchJson, formId, st = {}, cfg = {}, now = new Date()) {
  const state = { ...st };
  if (!state.questions || state.formId !== formId) {
    const form = await fetchJson(`${FORMS}/v1/forms/${encodeURIComponent(formId)}`);
    state.questions = formQuestions(form);
    state.title = form?.info?.title || form?.info?.documentTitle || '';
  }
  if (!state.form || state.formId !== formId) state.form = { cursor: formStartCursor(cfg.start, now), handled: [], seen: [] };
  state.formId = formId;
  const all = [];
  let token = '';
  for (let page = 0; page < 50; page++) {
    const r = await fetchJson(responsesUrl(FORMS, formId, state.form.cursor, token));
    all.push(...(r?.responses || []));
    token = r?.nextPageToken || '';
    if (!token) break;
  }
  const { fresh, state: form } = newResponses(all, state.form, { edited: cfg.edited === 'edited' });
  state.form = form;
  return { items: fresh.map((r) => ({ key: formKey(formId, r), item: responseItem(r, state.questions) })), state };
}
/**
 * Poll a Google Sheet once: its first tab (or the one named in cfg.tab), every row, and which rows are new.
 * Returns { items: [{ key, item }], state }.
 */
async function pollSheet(fetchJson, sheetId, st = {}, cfg = {}) {
  const state = { ...st };
  if (state.sheetId !== sheetId) {
    state.rows = null;
    state.sheetId = sheetId;
  }
  let tab = String(cfg.tab || '').trim();
  if (!tab) {
    const meta = await fetchJson(`${SHEETS}/v4/spreadsheets/${encodeURIComponent(sheetId)}?fields=properties.title,sheets.properties.title`);
    tab = meta?.sheets?.[0]?.properties?.title || 'Sheet1';
    state.title = meta?.properties?.title || state.title || '';
  }
  const range = `'${tab.replace(/'/g, "''")}'!A1:ZZ`;
  const v = await fetchJson(`${SHEETS}/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(range)}?majorDimension=ROWS`);
  const { rows, state: rowsState } = newSheetRows(v?.values || [], state.rows, { header: cfg.header !== false, start: cfg.start });
  state.rows = rowsState;
  return { items: rows.map((r) => ({ key: `sheet:${sheetId}:${tab}:${r.row}:${rowHash(Object.values(r.json))}`, item: { json: { ...r.json, sheet: state.title || '', tab } } })), state };
}
/** A Google error in words the person can act on (and whether the trigger should wait longer before the next poll). */
function googleProblem(err, what = 'form') {
  const msg = String(err?.message || err || '');
  const api = what === 'sheet' ? 'Google Sheets' : 'Google Forms';
  if (API_OFF.test(msg) || err?.code === 'API_OFF') return { text: `The ${api} API needs turning on for Kea.`, apiOff: true };
  if (err?.code === 'NO_ACCOUNT' || err?.status === 401) return { text: 'Connect Google again (Settings → Google account), then turn the trigger on again.' };
  if (err?.status === 403 || err?.status === 404)
    return { text: what === 'sheet' ? 'Kea can’t read this sheet any more (it was deleted, or you no longer have access). Choose it again.' : 'Kea can’t read this form any more. Google only shares responses with the form’s editors: you’re no longer an editor, or the form was deleted. Choose it again.', pause: true };
  if (err?.status === 429 || err?.code === 'BUSY' || /rate limit|quota/i.test(msg)) return { text: 'Google asked Kea to slow down; it will check less often for a while.', backoff: true };
  return { text: msg || 'Google didn’t answer.' };
}

module.exports = {
  FORMS,
  SHEETS,
  pollForm,
  pollSheet,
  googleProblem,
  MIN,
  HOUR,
  DAY,
  parseDays,
  parseTime,
  parseCron,
  scheduleCfg,
  nextRun,
  slotsBetween,
  planSlots,
  describeSchedule,
  remember,
  rateCheck,
  formQuestions,
  answerValue,
  responseItem,
  responsesUrl,
  formStartCursor,
  newResponses,
  formKey,
  rowHash,
  newSheetRows,
  isTempName,
  parseKinds,
  fileWanted,
  folderChanges,
  schoolWants,
  schoolItem,
  SCHOOL_KINDS,
  calendarSoon,
  dueSoon,
  clipItems
};
