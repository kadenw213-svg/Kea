// The Kea account engine: Kea's included AI, which only sets things up (includedAi.cjs: the agent that connects the
// person's own AI plan and other services, inside a small one-time allowance on the Kea account server; everything
// else is refused before it is sent). The same loop as an
// API key (apiLoop.cjs: the lean tool list through the registry and the gate, the conversation kept in the main
// process, streaming, usage per feature); what answers a model call is the Kea account server's AI relay (KeaC
// POST /v1/ai/v1/messages, feature aiRelay), which speaks Anthropic's Messages API, runs the call on Kea's API credits
// and counts it against the person's allowance. The relay decides which model really answers (it holds a request to
// what the owner allows), and it counts its own calls: Kea keeps only the day's totals for the usage menu.
// Also here, for the School features that still call the relay themselves: client() and explain().
'use strict';
const { app } = require('electron');
const L = require('./apiLoop.cjs');
const A = require('./anthropicTurn.cjs');
const { Anthropic } = A;

const ID = 'kea-account';
// The models a chat may ask Kea's AI for (the relay allows Opus only for the chat, KeaC 0.21).
const MODELS = ['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5-5'];
const DEFAULT_MODEL = 'claude-sonnet-5-5';
const hub = () => require('../account/hub.cjs');

// Research labels on every call through Kea's AI (KeaC 0.22, docs/protocol.md "Research labels"): which feature, why
// that model, which conversation, which Kea. Counts and labels only; never anything the person wrote.
const tagValue = (v, n) => String(v ?? '').replace(/[^\w .:/+#-]/g, '').trim().slice(0, n);
function tagHeaders(tags) {
  const out = { 'x-kea-app': tagValue(`desktop/${app.getVersion()}`, 40) };
  if (tags?.feature) out['x-kea-feature'] = tagValue(tags.feature, 60);
  if (tags?.reason) out['x-kea-reason'] = tagValue(tags.reason, 80);
  if (tags?.conv) out['x-kea-conv'] = tagValue(tags.conv, 80);
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v));
}

/**
 * A client for the relay, or an { error, code } saying why there's none. `kind`: what the call is for (x-kea-kind).
 * `tags`: { feature, reason, conv }.
 */
async function relay(kind = 'panel', tags = null) {
  // (Only setting things up runs on the included AI: said here, before anything is sent.)
  let owner = false;
  try {
    owner = !!hub().cached()?.owner;
  } catch {}
  const no = require('./includedAi.cjs').refuse(kind, tags?.feature, { owner, reason: tags?.reason });
  if (no) return no;
  if (!hub().signedIn()) return { error: 'Sign in to your Kea account to use Kea’s included AI (Sign in, at the bottom left).', code: 'signin' };
  const org = hub();
  const feats = await org.accountFeatures().catch(() => []);
  if (!feats.includes('aiRelay') && org.accountUnreachable()) return { error: 'Kea can’t reach your Kea account right now, so its AI is paused. Check your internet connection; if it’s fine, Kea’s server may be down for a moment. Try again shortly.', code: 'offline' };
  if (!feats.includes('aiRelay')) return { error: 'Kea’s included AI isn’t available from your Kea account server yet. Try again later, or choose another AI in Settings → AI.', code: 'old_server' };
  let labels = {};
  try {
    labels = tagHeaders(tags);
  } catch {}
  return { client: new Anthropic({ apiKey: 'kea-account', baseURL: `${hub().url()}/v1/ai`, defaultHeaders: { authorization: `Bearer ${hub()._token()}`, 'x-kea-kind': kind, ...labels }, maxRetries: 1 }) };
}
/**
 * The relay's client for a School feature (teaching, questions, concept maps, guides), which still makes its own
 * calls. With another engine chosen in Settings → AI nothing of the person's goes through the Kea account server:
 * every caller already takes that engine's own way, and this is the backstop.
 */
async function client(kind = 'panel', tags = null) {
  try {
    const p = require('./claudeRoute.cjs').provider();
    if (p === 'own') return { error: 'Kea is set to run on another AI you connected (Settings → AI), so this didn’t go through Kea’s servers. Try again.', code: 'own_ai' };
    if (p === 'plan') return { error: 'Kea is set to run on your own Claude plan (Settings → AI), so this didn’t go through Kea’s servers. Try again.', code: 'own_plan' };
  } catch {}
  return relay(kind, tags);
}
/** What the relay said when it refused or failed, in its own plain words (never naming the model or its maker). */
function explain(err) {
  if (err instanceof Anthropic.APIUserAbortError) return { error: '' };
  const body = err?.error && typeof err.error === 'object' ? err.error : null;
  // (overflow: Kea's owner lets this account carry on on the owner's own plan when the AI credits are out: Teach and
  // practice then go through the shared queue instead. KeaC 0.19+.)
  if (body && typeof body.error === 'string') return { error: body.error, code: body.code || null, retryAt: body.retryAt || null, overflow: body.overflow === true, ...(body.connect ? { connect: String(body.connect) } : {}) };
  if (err instanceof Anthropic.AuthenticationError) return { error: 'Your Kea account sign-in has expired. Sign in again (Sign in, at the bottom left).', code: 'signin' };
  if (err instanceof Anthropic.APIConnectionError) return { error: 'Kea couldn’t reach your Kea account. Check your internet connection, then try again.', code: 'offline' };
  if (err instanceof Anthropic.InternalServerError || err?.status === 529) return { error: 'The AI service is busy right now. Try again in a moment.', code: 'busy' };
  if (err instanceof Anthropic.BadRequestError) return { error: `That request couldn’t be handled: ${String(body?.error?.message || err.message || '').replace(/^\d+\s*/, '').slice(0, 300)}` };
  return { error: String(err?.message || err) };
}
/** The loop's kind of failure for one of the relay's refusals: out of allowance is a limit, a lapsed sign-in is that. */
const codeOf = (e, status) => (e.code === 'signin' ? 'signin' : status === 429 || status === 402 || /allowance|limit|credit|quota|budget|_cap$/i.test(String(e.code || '')) ? 'limit' : e.code || 'failed');

const modelOf = (m) => (MODELS.includes(String(m)) ? String(m) : DEFAULT_MODEL);

/** What answers a model call for a run: the relay. */
function providerFor(spec) {
  const model = modelOf(spec.model);
  return {
    engine: ID,
    label: 'Kea’s included AI',
    model,
    key: `kea:${model}`,
    usageName: model,
    route: null,
    webTool: spec.web === true || spec.web === 'search',
    async turn(req, o) {
      const t = (req.tags && req.tags.call) || {};
      const k = await relay(t.kind || 'panel', { feature: t.feature, reason: t.reason, conv: t.conv });
      if (k.error) throw Object.assign(new Error(k.error), { code: k.code === 'signin' ? 'signin' : k.code || 'failed' });
      try {
        return await A.turn(k.client, req, { ...o, maxTokens: 32000 });
      } catch (err) {
        if (err?.code === 'stopped') throw err;
        const e = explain(err);
        throw Object.assign(new Error(e.error || 'Kea’s included AI gave no answer. Try again.'), { code: codeOf(e, err?.status) });
      }
    }
  };
}

const start = (id, spec, emit = () => {}) => L.start(id, spec, emit, providerFor(spec));
const stop = (id) => L.stop(ID, id);

/** Whether Kea's AI can be used: signed in to the Kea account. (Whether the server offers it is asked when a run starts.) */
async function status() {
  const on = !!hub().signedIn();
  return { installed: true, loggedIn: on, method: on ? 'your Kea account' : '', version: '', help: on ? '' : 'Sign in to your Kea account to use Kea’s included AI (Sign in, at the bottom left).' };
}
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const NAMES = { 'claude-sonnet-5-5': 'Sonnet 5.5', 'claude-haiku-5-5': 'Haiku 5.5', 'claude-opus-5-5': 'Opus 5.5' };
// (Only "Automatic" is offered: Kea's AI runs on the owner's account, and which model answers is the owner's tested rule.)
const models = async () => [{ id: 'auto', name: 'Automatic', efforts: EFFORTS, effort: 'medium', isDefault: true, vision: true }];

function register() {
  app.on('before-quit', () => L.stopAll(ID));
  L.sweepSessions(ID);
  const { ipcMain } = require('electron');
  const { handleApp } = require('../ipc/ipcGuard.cjs');
  // A thumbs up or down on an answer or a lesson (Research, KeaC 0.22): { conv, feature, rating: 1 | -1 | 0, reason? }.
  // An older Kea account server doesn't know it: nothing happens.
  handleApp(ipcMain, 'ai:rate', async (_e, r) => {
    if (!hub().signedIn() || !r || typeof r.conv !== 'string') return false;
    const reason = ['wrong', 'missed', 'too_long', 'too_short', 'off_topic', 'confusing', 'slow'].includes(r.reason) ? r.reason : undefined;
    return hub()
      .req('POST', '/v1/ai/rating', { conv: tagValue(r.conv, 80), feature: tagValue(r.feature, 60), rating: [1, -1, 0].includes(r.rating) ? r.rating : 0, ...(reason ? { reason } : {}) })
      .then(() => true)
      .catch(() => false);
  });
}

module.exports = { id: ID, capabilities: { ...L.capabilities }, start, stop, usage: () => L.usage(ID), status, models, register, client, relay, explain, tagValue, MODELS, _test: { providerFor, codeOf } };
