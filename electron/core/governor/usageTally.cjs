// Approximate Claude usage on this PC (Kea 0.101): every Claude run Kea starts on the person's own Claude (the Claude
// panel and Claude pages on their plan or API key, class scans and guides, study lessons), in tokens, per day (UTC),
// feature and model, with how often each tool was called. It's an estimate: what Claude Code and the API report back.
//
// - The Claude panel's Usage menu shows it to the person (today, 7 and 30 days, by feature, with an API-equivalent
//   cost estimate).
// - With Settings → Privacy → "Share approximate Claude usage with Kea" (privacy.shareUsage, on unless turned off),
//   the last 3 days' totals go to the Kea account (KeaC: POST /v1/usage/report) so Kea's developer can see which
//   features and tools cost the most and make them leaner. Only counts, feature names, models and tool names are sent:
//   never prompts, files or answers. Rows are full totals that replace what was sent before, so a retry never counts
//   twice. Turning it off stops it; "Delete what was sent" calls DELETE /v1/usage/report.
const fs = require('fs');
const path = require('path');
const { app, ipcMain } = require('electron');
const { handleApp } = require('../ipc/ipcGuard.cjs');
const settings = require('../settings.cjs');

const KEEP_DAYS = 400;
const REPORT_DAYS = 3;
const file = () => path.join(app.getPath('userData'), 'usage-tally.json');
const FIELDS = ['input', 'output', 'cacheRead', 'cacheWrite'];
// USD per million tokens, for the estimate only (Anthropic's list prices for these families).
const PRICES = {
  opus: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  sonnet: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  haiku: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  fable: { input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10 },
};
// (Kea 0.147: the person's own connections and models on this PC aren't Claude: never counted at Opus prices here.)
const FREE = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const priceOf = (model) => (/^(own|local):/.test(String(model)) ? FREE : PRICES[Object.keys(PRICES).find((k) => String(model).includes(k)) || 'opus']);

let data = null;
function load() {
  if (data) return data;
  try {
    data = JSON.parse(fs.readFileSync(file(), 'utf8'));
    if (!data || typeof data.days !== 'object') throw 0;
  } catch {
    data = { days: {} };
  }
  return data;
}
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.writeFileSync(file(), JSON.stringify(data));
    } catch {}
  }, 1500);
}
const today = () => new Date().toISOString().slice(0, 10);
// (2026-12-14: one name per feature here and in the per-call labels, so ":" is kept ("grade:estimate",
// "sessions:background"), up to 60 characters. A Kea account server from before that takes the old form: legacyRows.)
const cleanFeature = (f) => String(f || 'other').toLowerCase().replace(/[^a-z0-9._:-]+/g, '-').replace(/^[^a-z0-9]+/, '').slice(0, 60) || 'other';
/** A feature name as an older Kea account server takes it: no ":", at most 40 characters. */
const legacyFeature = (f) => String(f).replace(/:/g, '.').slice(0, 40);
/** The same rows for an older server: names in the old form, rows that become the same (day, feature, model) added up. */
function legacyRows(list) {
  const out = new Map();
  for (const r of list) {
    const feature = legacyFeature(r.feature);
    const key = `${r.day}|${feature}|${r.model}`;
    const have = out.get(key);
    if (!have) {
      out.set(key, { ...r, feature, toolCalls: { ...(r.toolCalls || {}) } });
      continue;
    }
    for (const k of [...FIELDS, 'calls']) have[k] += r[k] || 0;
    for (const [t, n] of Object.entries(r.toolCalls || {})) if (have.toolCalls[t] || Object.keys(have.toolCalls).length < 60) have.toolCalls[t] = (have.toolCalls[t] || 0) + n;
  }
  return [...out.values()];
}
const cleanModel = (m) => String(m || 'unknown').replace(/[^A-Za-z0-9._:-]+/g, '').slice(0, 80) || 'unknown';
// (A person's own connector tool, on their Claude plan: its tool name only. A claude.ai connector keeps its service
// ("claude_ai_Gmail:search_threads"); a server they named themselves becomes "connector:<tool>", since its name is theirs.)
const cleanTool = (t) => {
  let s = String(t || '').replace(/^mcp__kea__/, '');
  const m = /^mcp__(.+?)__(.+)$/.exec(s);
  if (m) s = /^claude_ai_/.test(m[1]) ? `${m[1]}:${m[2]}` : `connector:${m[2]}`;
  return s.replace(/[^A-Za-z0-9_.:-]+/g, '').slice(0, 64);
};
const num = (v) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

const priced = (model, r) => FIELDS.reduce((s, k) => s + num(r?.[k]) * priceOf(model)[k], 0);
/** A run's models, the one that did the most work (by price) first. */
const byWork = (byModel) => Object.keys(byModel).sort((a, b) => priced(b, byModel[b]) - priced(a, byModel[a]));

const KEEP_SESSIONS = 300;
const sizeOf = (byModel) => Object.values(byModel).reduce((s, r) => s + FIELDS.reduce((a, k) => a + num(r?.[k]), 0), 0);
/**
 * This run's own share of a `result` event's usage. For a resumed session, Claude Code's `modelUsage` is the whole
 * session so far, so the last totals are kept per session and taken off. (Numbers smaller than "last totals plus this
 * message" are not running totals, and are counted as they are.)
 */
function sinceLast(ev, byModel) {
  const id = typeof ev?.session_id === 'string' ? ev.session_id : '';
  if (!id || !ev.modelUsage) return byModel;
  const d = load();
  d.sessions ||= {};
  const before = d.sessions[id];
  delete d.sessions[id]; // (so the newest is last)
  d.sessions[id] = byModel;
  for (const k of Object.keys(d.sessions).slice(0, -KEEP_SESSIONS)) delete d.sessions[k];
  save();
  const u = ev.usage || {};
  const own = num(u.input_tokens) + num(u.output_tokens) + num(u.cache_read_input_tokens) + num(u.cache_creation_input_tokens);
  if (!before || sizeOf(byModel) < sizeOf(before) + own) return byModel;
  const out = {};
  for (const [m, r] of Object.entries(byModel)) {
    const diff = Object.fromEntries(FIELDS.map((k) => [k, Math.max(0, num(r?.[k]) - num(before[m]?.[k]))]));
    if (FIELDS.some((k) => diff[k])) out[m] = diff;
  }
  return out;
}

/**
 * Add one run's usage. `byModel`: { model: { input, output, cacheRead, cacheWrite } } (usage.cjs usageOf).
 * `tools`: tool names called during it (each counts once per call). `calls`: Claude requests (default 1).
 */
function record(feature, byModel, tools = [], calls = 1) {
  if (!byModel || typeof byModel !== 'object') return;
  const d = load();
  const day = (d.days[today()] ||= {});
  const f = (day[cleanFeature(feature)] ||= {});
  byWork(byModel).forEach((m, i) => {
    const row = (f[cleanModel(m)] ||= { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, calls: 0, toolCalls: {} });
    for (const k of FIELDS) row[k] += num(byModel[m]?.[k]);
    // Calls and tools go on the model that did the most work.
    if (i === 0) {
      row.calls += num(calls) || 1;
      for (const t of tools) {
        const name = cleanTool(t);
        if (name && (row.toolCalls[name] || Object.keys(row.toolCalls).length < 60)) row.toolCalls[name] = (row.toolCalls[name] || 0) + 1;
      }
    }
  });
  // Old days go.
  const cutoff = new Date(Date.now() - KEEP_DAYS * 864e5).toISOString().slice(0, 10);
  for (const k of Object.keys(d.days)) if (k < cutoff) delete d.days[k];
  save();
  scheduleReport();
}

/**
 * A Claude Code result (the person's own plan): counted in the day's totals, and kept as one call for the per-call
 * report. `meta`: the run's labels ({ feature, reason, conv, kind, shape }), when the caller has them.
 */
function recordResult(feature, ev, tools = [], fallbackModel = 'claude-opus-5-5', meta = null) {
  const u = require('./usage.cjs').usageOf(ev, fallbackModel);
  if (!u) return;
  const byModel = sinceLast(ev, u.byModel);
  if (!Object.keys(byModel).length) return;
  record(feature, byModel, tools, ev?.num_turns || 1);
  // One row per model, so each is priced as itself; the run's time, tools and shape go with the main one.
  byWork(byModel).forEach((model, i) => {
    addCall({
      route: 'plan',
      kind: meta?.kind || (String(feature).startsWith('scholar.') ? 'scholar' : 'panel'),
      feature: meta?.feature || feature,
      reason: meta?.reason,
      conv: meta?.conv,
      model,
      ...byModel[model],
      ms: i === 0 ? num(ev?.duration_ms) || null : null,
      toolCalls: i === 0 ? tools.length : 0,
      stop: typeof ev?.subtype === 'string' ? ev.subtype : null,
      // (Kea 0.152: how a document's sidebar conversation went on: resume, fresh (from its recap) or new.)
      start: i === 0 ? meta?.start : undefined,
      shape: i === 0 ? meta?.shape || null : null
    });
  });
}

// ---------- per-call reports (Kea 0.126, KeaC features usageCalls) ----------
// Calls on the person's own Claude plan or API key, one by one with their labels and what the request was made of
// (sizes only, electron/core/engine/aiShape.cjs), so the owner's research sees every route, not only Kea's own AI (whose calls KeaC
// counts itself). Only while usage sharing is on (Settings → Privacy), sent with the daily totals, kept on disk until
// sent (at most 2,000; the oldest go first).
const callsFile = () => path.join(app.getPath('userData'), 'usage-calls.json');
let calls = null;
function loadCalls() {
  if (calls) return calls;
  try {
    calls = JSON.parse(fs.readFileSync(callsFile(), 'utf8'));
    if (!Array.isArray(calls)) calls = [];
  } catch {
    calls = [];
  }
  return calls;
}
function saveCalls() {
  try {
    fs.writeFileSync(callsFile(), JSON.stringify(calls));
  } catch {}
}
const tagOf = (v, n = 60) => (typeof v === 'string' && v ? v.replace(/[^\w .:/+#-]/g, '').slice(0, n) || undefined : undefined);
function addCall(c) {
  if (!sharing() || !c || !['api', 'plan'].includes(c.route)) return;
  const l = loadCalls();
  const model = typeof c.model === 'string' ? (c.model.toLowerCase().match(/^[a-z0-9][a-z0-9.-]*/) || [])[0] : undefined;
  l.push({
    at: Date.now(),
    route: c.route,
    kind: tagOf(c.kind, 30),
    feature: tagOf(c.feature),
    reason: tagOf(c.reason, 80),
    conv: tagOf(c.conv, 80),
    model,
    input: num(c.input),
    output: num(c.output),
    cacheRead: num(c.cacheRead),
    cacheWrite: num(c.cacheWrite),
    ms: c.ms == null ? null : num(c.ms),
    toolCalls: num(c.toolCalls),
    toolsSent: num(c.toolsSent),
    stop: tagOf(c.stop, 30),
    ...(tagOf(c.start, 20) ? { start: tagOf(c.start, 20) } : {}),
    // (Which engine ran it, the rebuild's Stage 3: claude-code, codex, gemini-cli, antigravity, api. A Kea account
    // server from before it leaves this out.)
    ...(tagOf(c.engine, 40) ? { engine: tagOf(c.engine, 40) } : {}),
    // (How hard it was asked to think, when the caller knows: low, medium, high…)
    ...(tagOf(c.effort, 20) ? { effort: tagOf(c.effort, 20) } : {}),
    ...(c.shape ? { shape: c.shape } : {})
  });
  if (l.length > 2000) l.splice(0, l.length - 2000);
  saveCalls();
  scheduleReport();
}

/** Totals for the last `days` days (today included), overall and by feature, with the API-equivalent estimate. */
function summary(days = 30) {
  const d = load();
  const from = new Date(Date.now() - (Math.max(1, days) - 1) * 864e5).toISOString().slice(0, 10);
  const blank = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, calls: 0, cost: 0 });
  const total = blank();
  const byFeature = {};
  const byModel = {};
  for (const [day, feats] of Object.entries(d.days)) {
    if (day < from) continue;
    for (const [feat, models] of Object.entries(feats))
      for (const [model, r] of Object.entries(models)) {
        const p = priceOf(model);
        const cost = FIELDS.reduce((s, k) => s + (r[k] * p[k]) / 1e6, 0);
        for (const t of [total, (byFeature[feat] ||= blank()), (byModel[model] ||= blank())]) {
          for (const k of FIELDS) t[k] += r[k];
          t.calls += r.calls;
          t.cost += cost;
        }
      }
  }
  return { days, total, byFeature, byModel };
}

/** The rows the Kea account gets: the last few days, full totals. */
function rows() {
  const d = load();
  const out = [];
  for (let i = 0; i < REPORT_DAYS; i++) {
    const day = new Date(Date.now() - i * 864e5).toISOString().slice(0, 10);
    for (const [feature, models] of Object.entries(d.days[day] || {}))
      for (const [model, r] of Object.entries(models)) out.push({ day, feature, model, input: r.input, output: r.output, cacheRead: r.cacheRead, cacheWrite: r.cacheWrite, calls: r.calls, toolCalls: r.toolCalls || {} });
  }
  return out.slice(0, 500);
}

const sharing = () => settings.get('privacy.shareUsage', true) !== false;
let reportTimer = null;
let lastReport = 0;
/** Send soon after use (at most every 15 minutes), when sharing is on and the person is signed in. */
function scheduleReport(delay = 60_000) {
  if (reportTimer || !sharing()) return;
  const wait = Math.max(delay, lastReport + 15 * 60_000 - Date.now());
  reportTimer = setTimeout(() => {
    reportTimer = null;
    report().catch(() => {});
  }, wait);
  reportTimer.unref?.();
}
async function report() {
  if (!sharing()) return { ok: false, off: true };
  const hub = require('../account/hub.cjs');
  if (!hub.signedIn()) return { ok: false, signedOut: true };
  // (Only to a Kea account server that takes reports: features usageReports.)
  if (!(await require('../account/features.cjs').accountFeatures().catch(() => [])).includes('usageReports')) return { ok: false, unsupported: true };
  const r = rows();
  lastReport = Date.now();
  if (r.length) {
    const client = { app: 'kea', version: app.getVersion() };
    try {
      await hub.req('POST', '/v1/usage/report', { client, rows: r });
    } catch (e) {
      // (A Kea account server from before ":" in feature names refuses the whole report: sent once more in the old form.)
      if (e?.status !== 400 || !/feature/i.test(String(e?.message || '')) || !r.some((x) => x.feature !== legacyFeature(x.feature))) throw e;
      await hub.req('POST', '/v1/usage/report', { client, rows: legacyRows(r) });
    }
  }
  // The calls one by one, to a server that takes them (features usageCalls), 200 at a time.
  let sentCalls = 0;
  if ((await require('../account/features.cjs').accountFeatures().catch(() => [])).includes('usageCalls')) {
    const l = loadCalls();
    while (l.length) {
      const batch = l.slice(0, 200);
      await hub.req('POST', '/v1/usage/calls', { calls: batch });
      l.splice(0, batch.length);
      sentCalls += batch.length;
      saveCalls();
    }
  }
  return { ok: true, sent: r.length, calls: sentCalls };
}

function register() {
  handleApp(ipcMain, 'usage:summary', (_e, days) => summary(Number(days) || 30));
  // From the window: a Claude panel run. `ev`: Claude Code's result event (on the plan); or `byModel` (API key).
  handleApp(ipcMain, 'usage:add', (_e, a) => {
    if (!a || typeof a !== 'object') return false;
    const tools = Array.isArray(a.tools) ? a.tools.slice(0, 200).map(String) : [];
    if (a.ev) recordResult(a.feature, a.ev, tools, a.model, a.call && typeof a.call === 'object' ? a.call : null);
    else if (a.byModel) record(a.feature, a.byModel, tools, a.calls);
    return true;
  });
  handleApp(ipcMain, 'usage:forget', async () => {
    const hub = require('../account/hub.cjs');
    if (!hub.signedIn()) return { ok: false };
    try {
      const r = await hub.req('DELETE', '/v1/usage/report');
      calls = [];
      saveCalls();
      return { ok: true, deleted: r?.deleted ?? 0 };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });
  // Once a while after starting, in case Kea closed before a report went.
  setTimeout(() => scheduleReport(0), 5 * 60_000).unref?.();
}

module.exports = { register, record, recordResult, addCall, summary, rows, report, cleanTool, priceOf, _test: { cleanFeature, legacyRows, priceOf, reset: () => (data = { days: {} }), resetCalls: () => (calls = []), calls: () => loadCalls() } };
