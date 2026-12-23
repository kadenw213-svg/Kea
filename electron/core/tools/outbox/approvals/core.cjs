// Approvals on the phone (2026-12-11), the pure part: one generic way for anything in Kea (a pipeline's Approve
// checkpoint, a step's "Ask me before it sends" card, a post in the social queue) to ask the person on their phone and
// wait for Approve or Reject. electron/core/tools/outbox/approvals/index.cjs connects it to the app, the phone feed and the timers.
//
// A request: { id, nonce, kind, title, message, rows, urgent, reply, source, createdAt, expiresAt, onTimeout, status,
// decided, seal }.
//   - status: waiting → approved | rejected | timeout | cancelled. It decides once: the first answer wins (the PC's
//     button or the phone's), and anything after it gets "already decided" with who decided.
//   - seal: an HMAC of the record with a key only this PC's Kea has (kept with Windows' own protection), so a record
//     edited on disk (a decision written into the file by hand, a pipeline or the AI) no longer counts.
//
// The phone's answer (in its phone.json, through Kea cloud): { d: 'approve'|'reject', nonce, reply, at, key, sig }.
//   - sig: an ECDSA P-256 signature, made by a key that never leaves the phone app (WebCrypto, not extractable), over
//     `kea-approval/1|<id>|<nonce>|<d>|<sha256(reply)>`. The nonce is new for every request and is used once.
//   - The phone's public key counts only after the person trusted it on this PC with a real click, comparing the code
//     both screens show. A key that turns up in phone.json by itself (a file edit) is only ever "waiting to be trusted".
// So an approval can come only from a real press on the PC (userAction.cjs) or from the trusted phone app.
'use strict';
const crypto = require('crypto');

const STATUSES = ['waiting', 'approved', 'rejected', 'timeout', 'cancelled'];
const ON_TIMEOUT = ['reject', 'stop', 'wait'];
const KINDS = ['post', 'email', 'http', 'items', 'reply'];
const sha256 = (s) => crypto.createHash('sha256').update(String(s ?? ''), 'utf8').digest('hex');
const clip = (s, n) => {
  const t = String(s ?? '').replace(/\s+\n/g, '\n').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const rid = (n = 12) => crypto.randomBytes(n).toString('base64url');

/** A canonical text of a record (keys sorted, the seal left out), for the seal. */
function canon(v) {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (v && typeof v === 'object')
    return `{${Object.keys(v)
      .filter((k) => k !== 'seal' && v[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canon(v[k])}`)
      .join(',')}}`;
  return JSON.stringify(v ?? null);
}
const sealOf = (key, rec) => crypto.createHmac('sha256', key).update(canon(rec)).digest('base64url');
const sealed = (key, rec) => ({ ...rec, seal: sealOf(key, rec) });
const sealOk = (key, rec) => {
  if (!rec || typeof rec.seal !== 'string') return false;
  const want = Buffer.from(sealOf(key, rec));
  const got = Buffer.from(rec.seal);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
};

/** What the phone signs. */
const signedText = (id, nonce, d, reply) => `kea-approval/1|${id}|${nonce}|${d}|${sha256(reply || '')}`;

/** A phone key's short code ("4F2A-91C0-7B3E"), the same on both screens. From the key's x and y only. */
function codeOf(jwk) {
  const h = sha256(`${jwk?.x || ''}.${jwk?.y || ''}`).toUpperCase();
  return `${h.slice(0, 4)}-${h.slice(4, 8)}-${h.slice(8, 12)}`;
}
/** A public P-256 key as the phone sends it (JWK), checked, or null. */
function cleanJwk(j) {
  if (!j || typeof j !== 'object' || j.kty !== 'EC' || j.crv !== 'P-256') return null;
  if (!/^[\w-]{40,48}$/.test(String(j.x || '')) || !/^[\w-]{40,48}$/.test(String(j.y || ''))) return null;
  if (j.d) return null; // (never a private key)
  try {
    crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: j.x, y: j.y }, format: 'jwk' });
  } catch {
    return null;
  }
  return { kty: 'EC', crv: 'P-256', x: j.x, y: j.y };
}
/** Whether `sig` (base64 or base64url, r||s as WebCrypto makes it) is the phone key's signature of `text`. */
function verifySig(jwk, text, sig) {
  try {
    const key = crypto.createPublicKey({ key: jwk, format: 'jwk' });
    const buf = Buffer.from(String(sig || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64');
    if (buf.length !== 64) return false;
    return crypto.verify('sha256', Buffer.from(text, 'utf8'), { key, dsaEncoding: 'ieee-p1363' }, buf);
  } catch {
    return false;
  }
}

/** A request's rows for the phone: titles and read-only fields, kept short (the phone shows them, it never edits). */
function cleanRows(rows) {
  return (Array.isArray(rows) ? rows : []).slice(0, 25).map((r, i) => ({
    key: clip(r?.key ?? String(i + 1), 40),
    title: clip(r?.title ?? `Item ${i + 1}`, 120),
    fields: (Array.isArray(r?.fields) ? r.fields : []).slice(0, 12).map((f) => ({ label: clip(f?.label ?? f?.key ?? '', 60), value: clip(f?.value ?? '', f?.long ? 1500 : 300) })),
    ...(Array.isArray(r?.files) && r.files.length ? { files: r.files.slice(0, 10).map((p) => clip(String(p).split(/[\\/]/).pop(), 120)) } : {})
  }));
}

/**
 * The book of requests: everything kept on this PC. `key`: the HMAC key (Buffer). `state`: what was saved
 * ({ requests, phones, used }); records whose seal doesn't hold are dropped (with `dropped` counting them).
 */
function createBook({ key, state = {}, now = Date.now } = {}) {
  if (!Buffer.isBuffer(key) || key.length < 16) throw new Error('Approvals need this PC’s key.');
  let dropped = 0;
  const keep = (list) => (Array.isArray(list) ? list : []).filter((r) => (sealOk(key, r) ? true : (dropped++, false)));
  const requests = new Map(keep(state.requests).map((r) => [r.id, r]));
  const phones = new Map(keep(state.phones).map((p) => [p.id, p]));
  // (Nonces already answered: a phone answer replayed later, even for a request rebuilt with the same id, is refused.)
  const used = new Set((Array.isArray(state.used) ? state.used : []).filter((x) => typeof x === 'string').slice(-2000));

  function open(input = {}) {
    const t = now();
    const timeoutMin = Math.max(0, Math.min(60 * 24 * 14, Number(input.timeoutMin ?? 0) || 0));
    const onTimeout = ON_TIMEOUT.includes(input.onTimeout) ? input.onTimeout : 'reject';
    const rec = {
      id: rid(),
      nonce: rid(18),
      kind: KINDS.includes(input.kind) ? input.kind : 'items',
      title: clip(input.title || 'Approve this?', 120),
      message: clip(input.message || '', 600),
      rows: cleanRows(input.rows),
      urgent: !!input.urgent,
      reply: input.reply ? { label: clip(typeof input.reply === 'object' ? input.reply.label : 'Reply', 60) || 'Reply' } : null,
      source: input.source && typeof input.source === 'object' ? JSON.parse(JSON.stringify(input.source)) : null,
      createdAt: t,
      expiresAt: timeoutMin && onTimeout !== 'wait' ? t + timeoutMin * 60e3 : 0,
      onTimeout,
      status: 'waiting',
      decided: null
    };
    const s = sealed(key, rec);
    requests.set(s.id, s);
    return s;
  }

  /**
   * Decide a request once. `d`: { by: 'pc'|'phone'|'timeout'|'cancel', decision: 'approve'|'reject'|'stop', reply?,
   * answer? (the PC card's per-row decisions and edits), device? }. Returns { ok, request } or { ok: false, why,
   * request } (already decided: `request.decided` says by whom).
   */
  function decide(id, d = {}) {
    const r = requests.get(id);
    if (!r) return { ok: false, why: 'unknown', request: null };
    if (r.status !== 'waiting') return { ok: false, why: 'decided', request: r };
    const by = ['pc', 'phone', 'timeout', 'cancel'].includes(d.by) ? d.by : null;
    if (!by) return { ok: false, why: 'who', request: r };
    const decision = by === 'cancel' ? 'cancel' : by === 'timeout' ? (r.onTimeout === 'stop' ? 'stop' : 'reject') : d.decision === 'approve' ? 'approve' : 'reject';
    const status = by === 'cancel' ? 'cancelled' : by === 'timeout' ? 'timeout' : decision === 'approve' ? 'approved' : 'rejected';
    const rec = {
      ...r,
      status,
      decided: {
        by,
        decision,
        at: now(),
        ...(d.reply ? { reply: clip(d.reply, 1000) } : {}),
        ...(d.answer && typeof d.answer === 'object' ? { answer: JSON.parse(JSON.stringify(d.answer)) } : {}),
        ...(d.device ? { device: clip(d.device, 80) } : {})
      }
    };
    delete rec.seal;
    const s = sealed(key, rec);
    requests.set(id, s);
    used.add(r.nonce);
    return { ok: true, request: s };
  }

  /** Requests past their time: decided as timed out (returns them). */
  function expire() {
    const t = now();
    const out = [];
    for (const r of requests.values()) if (r.status === 'waiting' && r.expiresAt && r.expiresAt <= t) out.push(decide(r.id, { by: 'timeout' }).request);
    return out;
  }

  // ---------- The phone ----------
  /** A phone key seen in phone.json: trusted already, or waiting for the person to trust it on this PC. */
  function phoneKeyState(k) {
    const jwk = cleanJwk(k?.jwk);
    if (!jwk) return null;
    const id = codeOf(jwk);
    return { id, name: clip(k?.name || 'Phone', 60), jwk, trusted: phones.has(id) };
  }
  /** Trust a phone's key (only ever from a real click on this PC: index.cjs checks that). */
  function trustPhone(k) {
    const st = phoneKeyState(k);
    if (!st) throw new Error('That isn’t a phone key Kea can use.');
    const rec = sealed(key, { id: st.id, name: st.name, jwk: st.jwk, trustedAt: now() });
    phones.set(st.id, rec);
    return rec;
  }
  const forgetPhone = (id) => phones.delete(id);

  /**
   * The answers in a phone.json: each checked (a trusted key, its signature, the request's nonce, used once) and
   * decided. Returns { decided: [request], refused: [{ id, why }] }. Never throws.
   */
  function fromPhone(phone) {
    const out = { decided: [], refused: [] };
    const answers = phone && typeof phone === 'object' && phone.approvals && typeof phone.approvals === 'object' ? phone.approvals : {};
    for (const [id, a] of Object.entries(answers).slice(0, 200)) {
      const r = requests.get(id);
      if (!r) continue;
      if (!a || typeof a !== 'object') continue;
      if (r.status !== 'waiting') {
        if (a.nonce === r.nonce && r.decided?.by !== 'phone') out.refused.push({ id, why: 'decided' });
        continue;
      }
      const why = checkAnswer(r, a);
      if (why) {
        out.refused.push({ id, why });
        continue;
      }
      const res = decide(id, { by: 'phone', decision: a.d, reply: r.reply ? String(a.reply || '') : '', device: phones.get(a.key)?.name || 'Phone' });
      if (res.ok) out.decided.push(res.request);
    }
    return out;
  }
  function checkAnswer(r, a) {
    if (a.d !== 'approve' && a.d !== 'reject') return 'decision';
    if (typeof a.nonce !== 'string' || a.nonce !== r.nonce) return 'nonce';
    if (used.has(a.nonce)) return 'replay';
    const phone = phones.get(String(a.key || ''));
    if (!phone || !sealOk(key, phone)) return 'untrusted';
    if (!verifySig(phone.jwk, signedText(r.id, r.nonce, a.d, r.reply ? String(a.reply || '') : ''), a.sig)) return 'signature';
    return '';
  }

  /** What goes to the phone (feed/approvals.json): what waits, and what was decided in the last day. */
  function feed() {
    const t = now();
    const list = [...requests.values()]
      .filter((r) => r.status === 'waiting' || (r.decided && t - r.decided.at < 24 * 3600e3))
      .sort((a, b) => a.createdAt - b.createdAt)
      .slice(-100)
      .map((r) => ({
        id: r.id,
        nonce: r.status === 'waiting' ? r.nonce : '',
        kind: r.kind,
        title: r.title,
        message: r.message,
        rows: r.rows,
        urgent: r.urgent,
        reply: r.reply,
        createdAt: r.createdAt,
        expiresAt: r.expiresAt,
        status: r.status,
        ...(r.decided ? { decidedBy: r.decided.by, decidedAt: r.decided.at } : {}),
        ...(r.source?.type ? { source: r.source.type } : {})
      }));
    return { schema: 1, phones: [...phones.keys()], requests: list };
  }

  /** Tidy: decided requests older than a week go (their nonces stay in `used`). */
  function prune() {
    const t = now();
    for (const [id, r] of requests) if (r.status !== 'waiting' && r.decided && t - r.decided.at > 7 * 24 * 3600e3) requests.delete(id);
  }

  return {
    open,
    decide,
    expire,
    fromPhone,
    trustPhone,
    forgetPhone,
    phoneKeyState,
    feed,
    prune,
    get: (id) => requests.get(id) || null,
    list: () => [...requests.values()],
    phones: () => [...phones.values()].map(({ id, name, trustedAt }) => ({ id, name, trustedAt })),
    state: () => ({ requests: [...requests.values()], phones: [...phones.values()], used: [...used].slice(-2000) }),
    dropped: () => dropped
  };
}

module.exports = { createBook, signedText, codeOf, cleanJwk, verifySig, sealOk, sealOf, canon, STATUSES, ON_TIMEOUT, sha256 };
