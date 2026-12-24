// The outbox (docs/contracts/stage11.md, section 6): where a public action that can't be undone waits for the
// person's yes when nobody is at the chat to ask: a playbook's reply, a background job's send or post.
//
// An item is one tool call that was about to run: which tool, with what input, for which project, and the words the
// person reads (who it goes to, what it says). It runs only after the person approved exactly that:
//   - the yes comes through the approvals channel (approvals/index.cjs): a real click on this PC, or the trusted
//     phone's signed answer. Nothing a tool, the AI or a script can call approves anything;
//   - each item carries a seal over its tool and input, made with this PC's key; the approval names the seal it was
//     given for. An item edited on disk, or changed after it was approved, no longer matches and is not sent;
//   - it runs once: it is marked "sending" before the call, and one left that way by a closed Kea is failed, never
//     sent again by itself.
// Rejecting leaves it in the list as rejected; the person may change the words before approving (a new seal, and the
// phone gets the new words).
//
// No Electron in here: the key, the approvals channel, the clock and how a call is run are handed in.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { canon } = require('./approvals/core.cjs');

const STATUSES = ['waiting', 'sending', 'sent', 'failed', 'rejected'];
const KEEP_ENDED = 300;
const TEXT_KEYS = ['text', 'body', 'message', 'caption', 'comment', 'reply', 'content'];
const TO_KEYS = ['to', 'recipient', 'recipients', 'channel', 'thread', 'replyTo', 'account', 'platform'];
const clip = (s, n) => (String(s ?? '').length > n ? `${String(s).slice(0, n - 1).trimEnd()}…` : String(s ?? ''));
const flat = (v) => (typeof v === 'string' ? v : Array.isArray(v) ? v.map(flat).join(', ') : v && typeof v === 'object' ? Object.values(v).filter((x) => typeof x === 'string').join(' · ') : String(v ?? ''));

/** The field of an input that holds the words going out ('' when none is plain text). */
const textKeyOf = (input) => TEXT_KEYS.find((k) => typeof input?.[k] === 'string' && input[k].trim()) || '';
const toOf = (input) => {
  const k = TO_KEYS.find((x) => input?.[x] !== undefined && flat(input[x]).trim());
  return k ? clip(flat(input[k]), 200) : '';
};

/**
 * o.file                 where the items are kept (outbox.json, in the profile)
 * o.key                  this PC's key (a Buffer): the seals
 * o.approvals            { open(input) → { request }, cancel(id), onDecided(fn) }  (approvals/index.cjs)
 * o.run(item)            → Promise<{ ok, text }>: makes the call, now that it is approved
 * o.allowed(item)        → '' or why it may not go out now (a playbook that was switched off)
 * o.now()                ms
 * o.emit(ev)             { type: 'outbox', item }
 */
function createOutbox(o) {
  if (!Buffer.isBuffer(o.key) || o.key.length < 16) throw new Error('The outbox needs this PC’s key.');
  const now = o.now || (() => Date.now());
  let items = null;
  const load = () => {
    if (items) return items;
    try {
      const j = JSON.parse(fs.readFileSync(o.file, 'utf8'));
      items = Array.isArray(j?.items) ? j.items.filter((x) => x && typeof x.id === 'string' && STATUSES.includes(x.status)) : [];
    } catch {
      items = [];
    }
    // (Left "sending" by a Kea that closed mid-call: it may or may not have gone out, so never again by itself.)
    for (const it of items) if (it.status === 'sending') Object.assign(it, { status: 'failed', result: 'Kea closed while this was being sent. Check whether it went out before sending it again.', endedAt: now() });
    return items;
  };
  const save = () => {
    const all = load();
    const ended = all.filter((x) => x.status !== 'waiting' && x.status !== 'sending');
    for (const x of ended.slice(0, Math.max(0, ended.length - KEEP_ENDED))) all.splice(all.indexOf(x), 1);
    fs.mkdirSync(path.dirname(o.file), { recursive: true });
    fs.writeFileSync(`${o.file}.tmp`, JSON.stringify({ v: 1, items: all }, null, 1));
    fs.renameSync(`${o.file}.tmp`, o.file);
  };
  const sealOf = (it) => crypto.createHmac('sha256', o.key).update(canon({ id: it.id, tool: it.tool, input: it.input, scope: it.scope || {} })).digest('base64url');
  const holds = (it) => {
    try {
      return !!it.seal && crypto.timingSafeEqual(Buffer.from(it.seal), Buffer.from(sealOf(it)));
    } catch {
      return false;
    }
  };
  const view = ({ seal, input, scope, ...it }) => ({ ...it, canEdit: it.status === 'waiting' && !!it.textKey });
  const emit = (it) => {
    try {
      o.emit?.({ type: 'outbox', item: view(it) });
    } catch {}
  };

  /** Ask on the PC and the phone for this item as it is now. */
  function ask(it) {
    if (!o.approvals) return;
    try {
      if (it.request) o.approvals.cancel(it.request);
    } catch {}
    const { request } = o.approvals.open({
      kind: it.kind === 'post' ? 'post' : it.kind === 'email' ? 'email' : 'reply',
      title: clip(it.title, 120),
      message: it.playbook ? `By the playbook “${it.playbookTitle || it.playbook}”.` : it.why || '',
      rows: [{ key: it.id, title: it.to ? `To ${it.to}` : it.title, fields: [{ label: it.kind === 'post' ? 'Post' : 'Reply', value: it.text, long: true }] }],
      urgent: false,
      timeoutMin: 0,
      onTimeout: 'wait',
      source: { type: 'outbox', outbox: it.id, seal: it.seal }
    });
    it.request = request.id;
  }

  /**
   * Put a call in the outbox. a: { tool, input, scope?, title?, kind?, project?, playbook?, playbookTitle?, job?,
   * chat?, why? }. → the item as the window sees it.
   */
  function add(a = {}) {
    const input = a.input && typeof a.input === 'object' ? JSON.parse(JSON.stringify(a.input)) : {};
    const textKey = textKeyOf(input);
    const it = {
      id: `o${crypto.randomBytes(5).toString('hex')}`,
      kind: ['reply', 'post', 'email', 'action'].includes(a.kind) ? a.kind : /post|publish|tweet|upload|share/i.test(String(a.tool)) ? 'post' : /mail/i.test(String(a.tool)) ? 'email' : /reply|respond|comment|send|message/i.test(String(a.tool)) ? 'reply' : 'action',
      title: clip(a.title || String(a.tool || '').replace(/^mcp__.+?__/, '').replace(/[_-]+/g, ' '), 160),
      to: toOf(input),
      text: textKey ? input[textKey] : clip(Object.entries(input).map(([k, v]) => `${k}: ${flat(v)}`).join('\n'), 2000),
      textKey,
      tool: String(a.tool || ''),
      input,
      scope: a.scope && typeof a.scope === 'object' ? JSON.parse(JSON.stringify(a.scope)) : {},
      project: String(a.project || ''),
      ...(a.playbook ? { playbook: String(a.playbook), playbookTitle: String(a.playbookTitle || '') } : {}),
      ...(a.job ? { job: String(a.job) } : {}),
      ...(a.chat ? { chat: String(a.chat) } : {}),
      ...(a.why ? { why: clip(a.why, 200) } : {}),
      status: 'waiting',
      createdAt: now()
    };
    if (!it.tool) throw new Error('Nothing to put in the outbox.');
    it.seal = sealOf(it);
    ask(it);
    load().push(it);
    save();
    emit(it);
    return view(it);
  }

  const need = (id) => {
    const it = load().find((x) => x.id === id);
    if (!it) throw new Error('That isn’t in the outbox any more.');
    return it;
  };

  /** The person changed the words before approving (the window's own edit box; index.cjs checks the click). */
  function edit(id, text) {
    const it = need(id);
    if (it.status !== 'waiting') throw new Error('It can only be changed while it waits.');
    if (!it.textKey) throw new Error('This one has no words to change: approve it as it is, or reject it.');
    const t = String(text || '').trim();
    if (!t) throw new Error('It can’t be empty. Reject it instead.');
    it.input[it.textKey] = t;
    it.text = t;
    it.edited = true;
    it.seal = sealOf(it);
    ask(it);
    save();
    emit(it);
    return view(it);
  }

  /** An approved item goes out: once. */
  async function send(it, by) {
    const why = o.allowed ? o.allowed(view(it)) : '';
    if (why) {
      Object.assign(it, { status: 'failed', result: clip(why, 400), endedAt: now() });
      save();
      emit(it);
      return view(it);
    }
    Object.assign(it, { status: 'sending', approvedBy: by, approvedAt: now() });
    save();
    emit(it);
    let out;
    try {
      out = await o.run({ id: it.id, tool: it.tool, input: it.input, scope: it.scope, project: it.project, chat: it.chat || '' });
    } catch (e) {
      out = { ok: false, text: String(e?.message || e) };
    }
    Object.assign(it, { status: out && out.ok ? 'sent' : 'failed', result: clip(out?.text || (out?.ok ? 'Sent.' : 'It didn’t go out.'), 600), endedAt: now() });
    save();
    emit(it);
    return view(it);
  }

  /** A decision from the approvals channel (a real click on this PC, or the trusted phone). */
  async function decided(r) {
    const id = r && r.source && r.source.outbox;
    const it = id ? load().find((x) => x.id === id) : null;
    if (!it || it.status !== 'waiting' || it.request !== r.id) return null;
    if (r.status === 'approved') {
      // (Approved for exactly these words and this call: anything else doesn't go.)
      if (!holds(it) || r.source.seal !== it.seal) {
        Object.assign(it, { status: 'failed', result: 'It was changed after it was shown for approval, so it wasn’t sent.', endedAt: now() });
        save();
        emit(it);
        return view(it);
      }
      return send(it, r.decided?.by === 'phone' ? 'phone' : 'pc');
    }
    if (r.status === 'rejected') {
      Object.assign(it, { status: 'rejected', endedAt: now(), ...(r.decided?.reply ? { result: clip(r.decided.reply, 400) } : {}) });
      save();
      emit(it);
      return view(it);
    }
    // (Cancelled or timed out without an answer: asked again, it still waits.)
    if (r.status === 'cancelled') return null;
    ask(it);
    save();
    return view(it);
  }
  const off = o.approvals?.onDecided ? o.approvals.onDecided((r) => void decided(r).catch(() => {})) : () => {};

  /** A failed one waits for a yes again (from the person: the window's Retry). */
  function retry(id) {
    const it = need(id);
    if (it.status !== 'failed' && it.status !== 'rejected') throw new Error('Only something that failed or was rejected can wait again.');
    Object.assign(it, { status: 'waiting', result: undefined, endedAt: undefined });
    it.seal = sealOf(it);
    ask(it);
    save();
    emit(it);
    return view(it);
  }
  /** Take one out of the list (not while it is being sent). */
  function remove(id) {
    const it = need(id);
    if (it.status === 'sending') throw new Error('It is being sent.');
    try {
      if (it.status === 'waiting' && it.request) o.approvals?.cancel(it.request);
    } catch {}
    load().splice(load().indexOf(it), 1);
    save();
    emit({ ...it, status: 'removed' });
    return true;
  }

  /** The items, newest first. q: { status?, project?, playbook? }. */
  const list = (q = {}) =>
    load()
      .filter((x) => (!q.status || x.status === q.status) && (q.project === undefined || x.project === q.project) && (!q.playbook || x.playbook === q.playbook))
      .map(view)
      .reverse();
  const get = (id) => {
    const it = load().find((x) => x.id === id);
    return it ? view(it) : null;
  };

  return { add, edit, retry, remove, list, get, requestOf: (id) => need(id).request || '', stop: off, _test: { decided, holds, raw: (id) => need(id) } };
}

module.exports = { createOutbox, STATUSES, textKeyOf };
