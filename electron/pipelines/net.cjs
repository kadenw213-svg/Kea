// Pipelines (web blocks): the one way web steps reach the network. Plain Node http/https (it works the same in tests),
// with the safety rules of the class-site reader (scholar/hopFetch.cjs) generalised to any method:
// - http and https only;
// - every address, the first and each redirect, is looked up first and refused when it leads to this computer or the
//   home network (privateAddress: loopback, 10.x, 172.16-31.x, 192.168.x, 169.254.x, CGNAT, IPv6 local…), unless the
//   step's Advanced "Allow local network" is on; the connection then goes to exactly the address that was checked
//   (no second lookup a DNS trick could change);
// - redirects are followed by hand (at most 10), each one checked the same way and by the caller's `allowHop`;
// - a sign-in header or key never follows a redirect to another host;
// - a time limit and a size cap on every response.
// It also builds requests from a step's settings (method, query, headers, body) and applies auth from a credential.
const http = require('http');
const https = require('https');
const dns = require('dns');
const nodeNet = require('net');
const { privateAddress } = require('../scholar/hopFetch.cjs');

const MAX_HOPS = 10;
class RefusedError extends Error {
  constructor(message, url) {
    super(message);
    this.refused = String(url || '');
  }
}

const hostOf = (u) => {
  try {
    return new URL(u).hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  } catch {
    return '';
  }
};
const LOCAL_NAME = /(^|\.)(localhost|local|internal|intranet|lan|home\.arpa)$/;

/**
 * The first check, before any lookup: a real http(s) address, and (unless local is allowed) not a local name or a
 * private address written as numbers. Returns the URL object or throws RefusedError in plain words.
 */
function checkUrl(url, { allowLocal = false, httpsOnly = false } = {}) {
  let u;
  try {
    u = new URL(String(url || '').trim());
  } catch {
    throw new RefusedError(`“${String(url || '').slice(0, 120)}” isn’t a web address.`, url);
  }
  if (!/^https?:$/.test(u.protocol) || (httpsOnly && u.protocol !== 'https:' && !allowLocal)) throw new RefusedError(httpsOnly ? 'Only https addresses can be opened here.' : 'Only http and https addresses can be fetched.', url);
  if (u.username || u.password) throw new RefusedError('Addresses with a user name or password in them aren’t fetched. Use a saved sign-in (credential) instead.', url);
  const host = hostOf(u.href);
  if (!host) throw new RefusedError('That address has no host.', url);
  if (!allowLocal) {
    if (LOCAL_NAME.test(host) || (!host.includes('.') && !nodeNet.isIP(host))) throw new RefusedError(`${host} is on this computer or the local network. Kea doesn’t read those unless “Allow local network” is on (Advanced).`, url);
    if (nodeNet.isIP(host) && privateAddress(host)) throw new RefusedError(`${host} is on this computer or the local network. Kea doesn’t read those unless “Allow local network” is on (Advanced).`, url);
  }
  return u;
}

/** Look a host up and refuse it when any address is private (unless allowed). Resolves to the address to use. */
async function resolveSafe(url, { allowLocal = false, lookup = dns.promises.lookup } = {}) {
  const host = hostOf(url);
  if (nodeNet.isIP(host)) {
    if (!allowLocal && privateAddress(host)) throw new RefusedError(`${host} is on this computer or the local network.`, url);
    return { address: host, family: nodeNet.isIP(host) };
  }
  let addrs = [];
  try {
    addrs = [].concat(await lookup(host, { all: true, verbatim: true }));
  } catch {
    addrs = [];
  }
  const list = addrs.map((x) => (typeof x === 'string' ? { address: x, family: nodeNet.isIP(x) } : x)).filter((x) => x && x.address);
  if (!list.length) throw new RefusedError(`Kea couldn’t find ${host}. Check the address and your internet connection.`, url);
  if (!allowLocal && list.some((x) => privateAddress(x.address))) throw new RefusedError(`${host} leads to this computer or the local network, which Kea doesn’t read unless “Allow local network” is on (Advanced).`, url);
  return list[0];
}

const rows = (v) => (Array.isArray(v) ? v : v && typeof v === 'object' ? Object.entries(v).map(([name, value]) => ({ name, value })) : []).filter((r) => r && String(r.name ?? r.key ?? '').trim());
const nameOf = (r) => String(r.name ?? r.key).trim();

/**
 * A request from a step's settings: { method, url, query: [{name, value}], headers: [{name, value}], bodyType:
 * 'none' | 'json' | 'form' | 'raw', body, contentType }. Returns { method, url, headers, body } (body a string or
 * null). Throws in plain words for a body that isn't valid JSON.
 */
function buildRequest(c = {}) {
  const method = String(c.method || 'GET').toUpperCase();
  if (!/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/.test(method)) throw new Error(`“${c.method}” isn’t a request method Kea sends.`);
  const u = checkUrl(c.url, { allowLocal: true });
  for (const r of rows(c.query)) u.searchParams.append(nameOf(r), String(r.value ?? ''));
  const headers = {};
  for (const r of rows(c.headers)) headers[nameOf(r).toLowerCase()] = String(r.value ?? '');
  let body = null;
  const type = method === 'GET' || method === 'HEAD' ? 'none' : String(c.bodyType || 'none');
  if (type === 'json') {
    const raw = c.body;
    if (typeof raw === 'string') {
      if (raw.trim()) {
        try {
          body = JSON.stringify(JSON.parse(raw));
        } catch (e) {
          throw new Error(`The JSON body isn’t valid JSON: ${String(e.message).replace(/^JSON\.parse: /, '')}`);
        }
      } else body = null;
    } else if (raw !== undefined && raw !== null) body = JSON.stringify(raw);
    if (body !== null && !headers['content-type']) headers['content-type'] = 'application/json';
  } else if (type === 'form') {
    const p = new URLSearchParams();
    const list = typeof c.body === 'string' ? [...new URLSearchParams(c.body)].map(([name, value]) => ({ name, value })) : rows(c.body);
    for (const r of list) p.append(nameOf(r), String(r.value ?? ''));
    body = p.toString();
    if (!headers['content-type']) headers['content-type'] = 'application/x-www-form-urlencoded';
  } else if (type === 'raw') {
    body = c.body == null ? '' : String(c.body);
    if (!headers['content-type']) headers['content-type'] = String(c.contentType || 'text/plain');
  }
  return { method, url: u.href, headers, body };
}

/**
 * Put a credential into a request: auth { type: 'none' | 'bearer' | 'header' | 'query' | 'basic', header, param }.
 * `secret` is the credential's value (for basic: "user:password"). Returns the request with it applied.
 */
function applyAuth(req, auth, secret) {
  const type = String(auth?.type || 'none');
  if (type === 'none') return req;
  if (!secret) throw new Error(`The saved sign-in “${auth?.credential || ''}” isn’t set up for ${hostOf(req.url)}. Add it in Settings → Pipelines → Connections, allowed for this site.`);
  const out = { ...req, headers: { ...req.headers } };
  if (type === 'bearer') out.headers.authorization = `Bearer ${secret}`;
  else if (type === 'basic') out.headers.authorization = `Basic ${Buffer.from(String(secret)).toString('base64')}`;
  else if (type === 'header') {
    out.secretHeader = String(auth.header || 'x-api-key').toLowerCase();
    out.headers[out.secretHeader] = String(secret);
  }
  else if (type === 'query') {
    const u = new URL(out.url);
    u.searchParams.set(String(auth.param || 'key'), String(secret));
    out.url = u.href;
  } else throw new Error(`“${type}” isn’t a sign-in type Kea knows.`);
  out.secretHost = hostOf(req.url);
  return out;
}

/**
 * Send a request with every hop checked. Options: allowLocal, timeoutMs (45 s), maxBytes (10 MB), allowHop(next, from)
 * (the caller's own rule for redirects, e.g. an allowlist), lookup (for tests), userAgent, signal (an AbortSignal).
 * Resolves { status, ok, url, headers (lower-case object), body: Buffer, hops: [urls], ms }.
 */
async function request(req, opts = {}) {
  const { allowLocal = false, timeoutMs = 45000, maxBytes = 10 * 1024 * 1024, allowHop = () => true, lookup, userAgent = 'Kea', signal, httpsOnly = false } = opts;
  const started = Date.now();
  let cur = { method: req.method || 'GET', url: String(req.url), headers: { ...(req.headers || {}) }, body: req.body ?? null };
  const secretHost = req.secretHost || '';
  const hops = [cur.url];
  const deadline = started + Math.max(1000, timeoutMs);
  for (let hop = 0; ; hop++) {
    checkUrl(cur.url, { allowLocal, httpsOnly });
    const addr = await resolveSafe(cur.url, { allowLocal, lookup });
    const res = await once(cur, addr, { deadline, maxBytes, userAgent, signal });
    const loc = res.status >= 300 && res.status < 400 && res.headers.location;
    if (!loc) return { ...res, url: cur.url, hops, ms: Date.now() - started };
    if (hop >= MAX_HOPS) throw new RefusedError('That address redirects too many times.', cur.url);
    let next;
    try {
      next = new URL(loc, cur.url).href;
    } catch {
      throw new RefusedError('That address redirects somewhere that isn’t a web address.', loc);
    }
    checkUrl(next, { allowLocal, httpsOnly });
    if (allowHop(next, cur.url) !== true) throw new RefusedError(`That address redirects to ${hostOf(next)}, which this step isn’t allowed to read.`, next);
    const headers = { ...cur.headers };
    // A sign-in never goes to another host.
    if (secretHost && hostOf(next) !== secretHost) {
      delete headers.authorization;
      for (const k of Object.keys(headers)) if (req.secretHeader && k === req.secretHeader) delete headers[k];
    }
    if (hostOf(next) !== hostOf(cur.url)) delete headers.cookie;
    const keep = res.status === 307 || res.status === 308;
    cur = { method: keep ? cur.method : cur.method === 'HEAD' ? 'HEAD' : 'GET', url: next, headers, body: keep ? cur.body : null };
    if (!keep) {
      delete cur.headers['content-type'];
      delete cur.headers['content-length'];
    }
    hops.push(next);
  }
}

function once(req, addr, { deadline, maxBytes, userAgent, signal }) {
  return new Promise((resolve, reject) => {
    const u = new URL(req.url);
    const lib = u.protocol === 'https:' ? https : http;
    const headers = { 'user-agent': userAgent, accept: '*/*', 'accept-encoding': 'identity', ...req.headers };
    const body = req.body == null ? null : Buffer.isBuffer(req.body) ? req.body : Buffer.from(String(req.body));
    if (body) headers['content-length'] = String(body.length);
    const left = deadline - Date.now();
    if (left <= 0) return reject(new Error('The request took too long and was stopped (Advanced: Time limit).'));
    let done = false;
    const fail = (e) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      reject(e);
    };
    const r = lib.request(
      {
        protocol: u.protocol,
        hostname: u.hostname.replace(/^\[|\]$/g, ''),
        port: u.port || undefined,
        path: `${u.pathname}${u.search}`,
        method: req.method,
        headers,
        servername: nodeNet.isIP(u.hostname.replace(/^\[|\]$/g, '')) ? undefined : u.hostname,
        // The connection goes to the address that was checked, not to a second lookup.
        lookup: (_h, o, cb) => (o && o.all ? cb(null, [{ address: addr.address, family: addr.family }]) : cb(null, addr.address, addr.family))
      },
      (res) => {
        const chunks = [];
        let size = 0;
        res.on('data', (c) => {
          size += c.length;
          if (size > maxBytes) {
            r.destroy();
            return fail(new Error(`The answer was bigger than ${Math.round(maxBytes / 1048576)} MB, so Kea stopped reading it (Advanced: Largest answer).`));
          }
          chunks.push(c);
        });
        res.on('error', fail);
        res.on('end', () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          const h = {};
          for (const [k, v] of Object.entries(res.headers)) h[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v);
          resolve({ status: res.statusCode, ok: res.statusCode >= 200 && res.statusCode < 300, headers: h, body: Buffer.concat(chunks) });
        });
      }
    );
    const timer = setTimeout(() => {
      r.destroy();
      fail(new Error('The request took too long and was stopped (Advanced: Time limit).'));
    }, left);
    if (signal) {
      if (signal.aborted) return fail(new Error('Stopped.'));
      signal.addEventListener('abort', () => (r.destroy(), fail(new Error('Stopped.'))), { once: true });
    }
    r.on('error', (e) => fail(new Error(/ENOTFOUND|EAI_AGAIN/.test(e.code || '') ? `Kea couldn’t find ${u.hostname}.` : /ECONNREFUSED/.test(e.code || '') ? `${u.host} refused the connection.` : /CERT|SSL|TLS/i.test(`${e.code} ${e.message}`) ? `${u.hostname}’s security certificate isn’t valid, so Kea didn’t connect.` : e.message)));
    if (body) r.write(body);
    r.end();
  });
}

/** A response body as what a step gives on: JSON when it is JSON, text when it is text, else a file to save. */
function classify(res) {
  const type = String(res.headers['content-type'] || '').toLowerCase();
  const text = () => res.body.toString(/charset=([\w-]+)/.exec(type)?.[1]?.toLowerCase() === 'latin1' ? 'latin1' : 'utf8');
  if (/json/.test(type)) {
    try {
      return { kind: 'json', json: JSON.parse(text()), type };
    } catch {
      return { kind: 'text', text: text(), type };
    }
  }
  if (/^text\/|xml|javascript|x-www-form-urlencoded|csv|yaml/.test(type) || (!type && !res.body.includes(0))) return { kind: 'text', text: text(), type };
  return { kind: 'file', type };
}

/**
 * A value inside JSON by a simple path: "data.items", "items[0].id", "results.*.name" (* maps over a list). An empty
 * path is the whole value. Missing: undefined.
 */
function pick(value, path) {
  const parts = String(path || '')
    .replace(/\[(\d+|\*)\]/g, '.$1')
    .replace(/^\$\.?/, '')
    .split('.')
    .map((p) => p.trim())
    .filter(Boolean);
  let cur = [value];
  let many = false;
  for (const p of parts) {
    const next = [];
    for (const v of cur) {
      if (v == null || typeof v !== 'object') continue;
      if (p === '*') {
        many = true;
        next.push(...(Array.isArray(v) ? v : Object.values(v)));
      } else if (Object.prototype.hasOwnProperty.call(v, p)) next.push(v[p]);
    }
    cur = next;
  }
  return many ? cur : cur[0];
}

module.exports = { pick, checkUrl, resolveSafe, buildRequest, applyAuth, request, classify, RefusedError, hostOf };
