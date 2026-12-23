// Pipelines, Generate steps (Kea 0.136): how an adapter talks to its provider. Every request goes through net.cjs
// (address checks, a time limit and a size cap on each answer), only to the adapter's own pinned hosts, with the
// provider's key put where that provider expects it (the key comes from a Connection, by name, and only when that
// Connection is allowed for the host). Downloads of finished files carry no key.
//
// Tests and the app's harness can point every provider at one local fake server: KEA_GEN_FAKE=http://127.0.0.1:port
// (set in the main process's environment, never from the window). Each provider then lives under /<provider id>/ there.
'use strict';
const crypto = require('crypto');
const net = require('../../../connect/net.cjs');
const { getCredential } = require('../../../connect/credAdapter.cjs');

// (Never in an installed Kea: the switch would send every provider request, keys included, to another server. Only a
// development copy, or plain node in tests, where there's no packaged app, reads it; and only a local address.)
const packaged = (() => {
  try {
    return !!require('electron').app?.isPackaged;
  } catch {
    return false;
  }
})();
let fakeBase = (!packaged && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(process.env.KEA_GEN_FAKE || '') && process.env.KEA_GEN_FAKE) || '';
/** For tests: send every provider to this server (or '' to go back to the real ones). */
const setFakeBase = (b) => (fakeBase = String(b || '').replace(/\/+$/, ''));
const isFake = () => !!fakeBase;

/** An adapter's base address for one of its hosts (`hostKey` picks among several, e.g. HeyGen's upload host). */
function baseOf(adapter, hostKey = 'api') {
  const real = (adapter.bases || {})[hostKey] || adapter.base;
  if (!fakeBase) return real;
  return `${fakeBase}/${adapter.id}${hostKey === 'api' ? '' : `/${hostKey}`}`;
}
const pinned = (adapter, url) => {
  const h = net.hostOf(url);
  // (Your own service, Kea 0.152: its own sites even in tests; it has no place on the fake server.)
  if (fakeBase && adapter.id !== 'custom') return h === net.hostOf(fakeBase);
  // (".replicate.delivery": that host and any under it.)
  return (adapter.hosts || []).some((x) => (x.startsWith('.') ? h.endsWith(x) || h === x.slice(1) : h === x));
};

class ProviderError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

/** The provider's own words from an error answer, cut short and with the key masked. */
function providerWords(res, secret) {
  let t = '';
  try {
    const j = JSON.parse(res.body.toString('utf8'));
    const d = j?.error?.message || j?.error || j?.detail?.message || j?.detail?.[0]?.msg || j?.detail || j?.message || j?.msg || j?.errors?.[0]?.message || j?.failure || j?.name;
    t = typeof d === 'string' ? d : JSON.stringify(d || j);
  } catch {
    t = res.body.toString('utf8').replace(/<[^>]+>/g, ' ');
  }
  t = t.replace(/\s+/g, ' ').trim().slice(0, 300);
  if (secret) for (const part of String(secret).split(':')) if (part.length >= 6) t = t.split(part).join('****');
  return t;
}
const STATUS_WORDS = {
  400: 'didn’t accept the request',
  401: 'didn’t accept the key (check the Connection)',
  402: 'says the account has no credit left',
  403: 'refused the request (the key may not have access to this)',
  404: 'doesn’t know this (a wrong model, voice or job id?)',
  409: 'reported a conflict',
  413: 'says the request is too big',
  422: 'didn’t accept the settings',
  429: 'is busy or the account hit its rate limit; try again in a minute'
};

/** A multipart/form-data body: fields { name: string | { buf, filename, type } }. */
function multipart(fields) {
  const boundary = `----KeaGen${crypto.randomBytes(12).toString('hex')}`;
  const parts = [];
  // (Kea 0.149: a list sends one part per entry under the same name, e.g. OpenAI's image[] references.)
  for (const [name, v] of Object.entries(fields).flatMap(([k, x]) => (Array.isArray(x) ? x.map((y) => [k, y]) : [[k, x]]))) {
    if (v === undefined || v === null || v === '') continue;
    if (v && typeof v === 'object' && Buffer.isBuffer(v.buf)) {
      parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"; filename="${String(v.filename || 'file').replace(/"/g, '')}"\r\nContent-Type: ${v.type || 'application/octet-stream'}\r\n\r\n`), v.buf, Buffer.from('\r\n'));
    } else parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${String(v)}\r\n`));
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return { body: Buffer.concat(parts), type: `multipart/form-data; boundary=${boundary}` };
}

/**
 * A caller for one adapter and one Connection: call(method, pathOrUrl, { json, form, headers, query, hostKey, accept,
 * raw, timeoutMs, maxBytes }) → { status, headers, body (Buffer), json? }. Throws ProviderError in plain words.
 */
function makeCaller(adapter, credential, { signal } = {}) {
  let secretCache = null;
  const secretFor = async (url) => {
    const host = net.hostOf(url);
    const v = await getCredential(credential, host);
    if (!v) throw new ProviderError(`There’s no Connection called “${credential}” allowed for ${host} on this PC. Add it in Settings → Connections (the key from your ${adapter.title} account), allowed for ${host}.`);
    secretCache = v;
    return v;
  };
  async function call(method, where, o = {}) {
    const url = /^https?:\/\//.test(where) ? where : `${baseOf(adapter, o.hostKey)}${where}`;
    if (!pinned(adapter, url)) throw new ProviderError(`Kea only sends your ${adapter.title} key to ${adapter.title} itself, not to ${net.hostOf(url)}.`);
    const u = new URL(url);
    for (const [k, v] of Object.entries(o.query || {})) if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
    const headers = { accept: o.accept || 'application/json', ...(o.headers || {}) };
    let body = null;
    if (o.json !== undefined) {
      body = JSON.stringify(o.json);
      headers['content-type'] = 'application/json';
    } else if (o.form) {
      const m = multipart(o.form);
      body = m.body;
      headers['content-type'] = m.type;
    } else if (o.raw) {
      body = o.raw;
      if (o.rawType) headers['content-type'] = o.rawType;
    }
    // (Your own service that takes no key, Kea 0.152: nothing is looked up or sent.)
    const secret = adapter.noKey ? '' : await secretFor(u.href);
    const req = adapter.sign({ method, url: u.href, headers, body }, secret);
    req.secretHost = net.hostOf(u.href);
    let res;
    try {
      // (A service of the person's own on this PC, Kea 0.152: localhost over plain http, its own sites only.)
      const local = isFake() || adapter.local === true;
      res = await net.request(req, { allowLocal: local, httpsOnly: !local, timeoutMs: o.timeoutMs || 120000, maxBytes: o.maxBytes || 50 * 1024 * 1024, signal, userAgent: 'Kea', allowHop: (next) => pinned(adapter, next) || o.followAnywhere === true });
    } catch (e) {
      throw new ProviderError(`${adapter.title}: ${String(e.message || e)}`);
    }
    if (!res.ok) throw new ProviderError(`${adapter.title} ${STATUS_WORDS[res.status] || `answered with an error (${res.status})`}${providerWords(res, secretCache) ? `: ${providerWords(res, secretCache)}` : '.'}`, res.status);
    const type = String(res.headers['content-type'] || '');
    if (/json/.test(type)) {
      try {
        res.json = JSON.parse(res.body.toString('utf8'));
      } catch {}
    }
    return res;
  }
  return { call, secret: () => secretCache, secretFor };
}

/** Download a finished file (no key; a public https address, or the fake server in tests). */
async function download(url, { maxBytes = 300 * 1024 * 1024, timeoutMs = 10 * 60000, signal, local = false } = {}) {
  let res;
  try {
    // (`local`: a service on this PC gives its files from localhost. Kea 0.152.)
    const near = isFake() || (local && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//i.test(String(url)));
    res = await net.request({ method: 'GET', url }, { allowLocal: near, httpsOnly: !near, timeoutMs, maxBytes, signal, userAgent: 'Kea' });
  } catch (e) {
    throw new ProviderError(`Kea couldn’t download the finished file: ${String(e.message || e)}`);
  }
  if (!res.ok) throw new ProviderError(`Kea couldn’t download the finished file (${res.status}). The provider’s link may have expired.`, res.status);
  return res.body;
}

/**
 * Upload a file to a provider's presigned storage address (Higgsfield's upload_url): a PUT with only the headers the
 * provider said to send, never a key. A public https address (or the fake server in tests).
 */
async function putFile(url, buf, headers = {}, { timeoutMs = 5 * 60000, signal } = {}) {
  let res;
  try {
    res = await net.request({ method: 'PUT', url, headers: { ...headers }, body: buf }, { allowLocal: isFake(), httpsOnly: !isFake(), timeoutMs, maxBytes: 1024 * 1024, signal, userAgent: 'Kea' });
  } catch (e) {
    throw new ProviderError(`Kea couldn’t upload the file: ${String(e.message || e)}`);
  }
  if (!res.ok) throw new ProviderError(`Kea couldn’t upload the file (${res.status}). The upload address may have expired.`, res.status);
  return true;
}

/**
 * Upload a file with a multipart POST to a provider's presigned form address (Runway's uploadUrl + fields): only the
 * fields the provider gave and the file, never a key. A public https address (or the fake server in tests).
 */
async function postForm(url, fields, { timeoutMs = 10 * 60000, signal } = {}) {
  const m = multipart(fields);
  let res;
  try {
    res = await net.request({ method: 'POST', url, headers: { 'content-type': m.type }, body: m.body }, { allowLocal: isFake(), httpsOnly: !isFake(), timeoutMs, maxBytes: 1024 * 1024, signal, userAgent: 'Kea' });
  } catch (e) {
    throw new ProviderError(`Kea couldn’t upload the file: ${String(e.message || e)}`);
  }
  if (!res.ok) throw new ProviderError(`Kea couldn’t upload the file (${res.status}). The upload address may have expired.`, res.status);
  return true;
}

module.exports = { makeCaller, download, putFile, postForm, multipart, baseOf, setFakeBase, isFake, ProviderError, providerWords };
