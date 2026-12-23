// Kea's shared Claude on the owner's PC: the one model each kind of job may run on, and what a job used.
//
// The models are the owner's decision and can't be changed by whoever asks (the Kea account server has the same
// table and hands each job out with its model; a job that names another is refused here):
//   class scans, light checks, practice questions, assignment guides   Opus   (claude-opus-5-5)
//   Teach explainers (lessons and follow-ups)                          Sonnet (claude-sonnet-5-5), effort medium;
//                                                                      or Opus (claude-opus-5-5) when the account
//                                                                      server's job names it (the owner's decision,
//                                                                      2026-12-14: lessons on Opus). A job that names
//                                                                      no model (an older account server) is Sonnet.
// Never Fable or any other model on the owner's plan, whatever the owner's own settings say for their own Kea.
//
// Usage: Claude Code's stream-json `result` event carries `usage` (input_tokens, output_tokens,
// cache_read_input_tokens, cache_creation_input_tokens) and, per model, `modelUsage` (inputTokens, outputTokens,
// cacheReadInputTokens, cacheCreationInputTokens). A job adds up every run's result and sends the total with its
// finish, so the account server can count it against the person's daily cap.
const OPUS = 'claude-opus-5-5';
const SONNET = 'claude-sonnet-5-5';
const LOCKED = {
  initial_scan: { model: OPUS, effort: null },
  update_scan: { model: OPUS, effort: null },
  more_questions: { model: OPUS, effort: null },
  guide: { model: OPUS, effort: null },
  explain: { model: SONNET, effort: 'medium' },
};
// The other models a job of a kind may name (the account server's choice among these, never the asker's).
const ALSO = { explain: [OPUS] };
/** The locked model and effort for a job kind (anything unknown: Opus, the scan model). */
const lockedFor = (kind) => LOCKED[kind] || { model: OPUS, effort: null };

/**
 * Throws when a job from the account server names a model or effort other than the locked one for its kind (a server
 * that names none, an older one, is fine: the locked one is used either way).
 */
function checkJob(job) {
  let want = lockedFor(job?.kind);
  if (job?.model != null && (ALSO[job?.kind] || []).includes(job.model)) want = { ...want, model: job.model };
  if (job?.model != null && job.model !== want.model) throw new Error(`This job asks for ${job.model}, but Kea’s shared Claude runs ${want.model} for it.`);
  if (job?.effort != null && want.effort != null && job.effort !== want.effort) throw new Error(`This job asks for effort ${job.effort}, but Kea’s shared Claude uses ${want.effort} for it.`);
  return want;
}

const n = (v) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
/** One `result` event's usage: { byModel: { model: { input, output, cacheRead, cacheWrite } } }, or null. */
function usageOf(ev, fallbackModel = OPUS) {
  if (!ev || ev.type !== 'result') return null;
  const byModel = {};
  if (ev.modelUsage && typeof ev.modelUsage === 'object' && Object.keys(ev.modelUsage).length) {
    for (const [m, u] of Object.entries(ev.modelUsage))
      byModel[m] = { input: n(u?.inputTokens), output: n(u?.outputTokens), cacheRead: n(u?.cacheReadInputTokens), cacheWrite: n(u?.cacheCreationInputTokens) };
  } else if (ev.usage && typeof ev.usage === 'object') {
    const u = ev.usage;
    byModel[fallbackModel] = { input: n(u.input_tokens), output: n(u.output_tokens), cacheRead: n(u.cache_read_input_tokens), cacheWrite: n(u.cache_creation_input_tokens) };
  } else return null;
  return { byModel };
}
/** a + b (either may be null). */
function addUsage(a, b) {
  if (!b) return a;
  const out = { byModel: { ...(a?.byModel || {}) } };
  for (const [m, u] of Object.entries(b.byModel)) {
    const t = (out.byModel[m] = { ...(out.byModel[m] || { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }) });
    for (const k of ['input', 'output', 'cacheRead', 'cacheWrite']) t[k] += u[k] || 0;
  }
  return out;
}
/** A running total over a job's runs: add(ev) for each stream-json event (only `result` events count). */
function tally(fallbackModel = OPUS) {
  let total = null;
  return {
    add(ev) {
      total = addUsage(total, usageOf(ev, fallbackModel));
    },
    get: () => total,
    reset() {
      total = null;
    },
  };
}

/**
 * One run's usage as per-call rows, in the shape Kea reports its own calls to the Kea account (usageTally.cjs addCall,
 * POST /v1/usage/calls): one row per model that ran, the one that wrote the most first. Counts and labels only, never
 * anything the person or the model wrote.
 *   { at, route, kind, feature, reason?, conv?, model, input, output, cacheRead, cacheWrite, ms, toolCalls, stop, effort? }
 * The run's time, tool calls and effort go on the first row (the others are the same run's smaller models). A run with
 * no usage at all (it failed before Claude answered) is still one row, with zeros, so its ending is seen.
 */
function callRows(usage, { route = 'plan', kind = 'scholar', feature = '', reason = null, conv = null, effort = null, ms = null, toolCalls = 0, stop = null, at = Date.now() } = {}) {
  const by = usage?.byModel || {};
  const models = Object.keys(by).sort((a, b) => (by[b]?.output || 0) - (by[a]?.output || 0));
  const row = (model, u, first) => ({
    at,
    route,
    kind,
    feature,
    ...(reason ? { reason } : {}),
    ...(conv ? { conv } : {}),
    model: model || undefined,
    input: n(u?.input),
    output: n(u?.output),
    cacheRead: n(u?.cacheRead),
    cacheWrite: n(u?.cacheWrite),
    ms: first && ms != null ? n(Number(ms)) : null,
    toolCalls: first ? n(Number(toolCalls)) : 0,
    stop: stop || null,
    ...(first && effort ? { effort: String(effort).slice(0, 20) } : {}),
  });
  if (!models.length) return [row(null, null, true)];
  return models.map((m, i) => row(m, by[m], i === 0));
}

module.exports = { OPUS, SONNET, LOCKED, ALSO, lockedFor, checkJob, usageOf, addUsage, tally, callRows };
