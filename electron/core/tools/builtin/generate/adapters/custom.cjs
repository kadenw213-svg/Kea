// Your own generation service (Kea 0.152): any picture, video, voice, music or sound API Kea has no adapter for, set
// up by the person (Settings → Connections → Your own generation service) as plain settings, no code:
//   - the request: method, address, headers and a JSON body template with {{prompt}}, {{seconds}}, {{width}},
//     {{height}}, {{aspect}}, {{seed}}, {{negative}}, {{voice}}, {{model}}, {{image_url}}, {{image_base64}},
//     {{image_data_uri}} (a value that is only "{{seconds}}" stays a number; a missing one drops its field);
//   - how the key is sent: Bearer, "Key <key>" (fal.ai style), a header of its own, in the address, or none;
//   - sync (the answer has the file, its address or base64) or async (a job id, then polls of a status address until
//     a done value; a failed value ends it with the service's own words);
//   - the price per unit (request, picture, second, minute or 1,000 characters), so the estimate and the step's
//     spending limit work as they do for the built-in providers. Kea refuses before sending when it's over.
// The key comes from a Connection by name and only for the service's own sites (http.cjs makeCaller pins them); the
// finished file is downloaded with no key unless the service says it needs one. A service on this PC (localhost) may
// use plain http; any other only https. Paths into an answer: "data[0].url", "result.sample", "images.0".
// The definition is copied into the job book with the job, so a job still running when Kea closes is polled again
// with the settings it was started with.
'use strict';

const UNITS = ['request', 'image', 'second', 'minute', '1k-chars'];
const AUTH = ['none', 'bearer', 'key', 'header', 'query'];
const LOOPBACK = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/i;
const fail = (m) => Object.assign(new Error(m), { jobFailed: true });

/** A value at a path ("data[0].url", "images.0", "result.sample") in an answer, or undefined. */
function at(obj, p) {
  const path = String(p || '').trim();
  if (!path) return undefined;
  let cur = obj;
  for (const part of path.replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean)) {
    if (cur === null || cur === undefined) return undefined;
    cur = cur[part];
  }
  return cur;
}

const hostOf = (u) => {
  try {
    return new URL(String(u).replace(/\{\{[^}]*\}\}/g, 'x')).hostname.toLowerCase();
  } catch {
    return '';
  }
};
/** Every site the service's key may go to: its request, poll and result addresses, and the extra sites named. */
function hostsOf(svc) {
  const out = new Set();
  for (const u of [svc.request?.url, svc.async?.pollUrl, svc.async?.resultUrl]) if (u && hostOf(u)) out.add(hostOf(u));
  for (const h of Array.isArray(svc.extraHosts) ? svc.extraHosts : String(svc.extraHosts || '').split(/[\s,]+/)) if (String(h || '').trim()) out.add(String(h).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/:].*$/, ''));
  return [...out];
}
const isLocal = (svc) => {
  const h = hostsOf(svc);
  return h.length > 0 && h.every((x) => LOOPBACK.test(x));
};

/** Plain-words problems with a definition ([] when it's usable). */
function problemsOf(svc) {
  const p = [];
  if (!svc || typeof svc !== 'object') return ['There’s no service.'];
  if (!String(svc.name || '').trim()) p.push('Give the service a name.');
  if (!Array.isArray(svc.kinds) || !svc.kinds.length) p.push('Say what it makes (pictures, video, voice, music or sound).');
  const url = String(svc.request?.url || '').trim();
  let u = null;
  try {
    u = new URL(url.replace(/\{\{[^}]*\}\}/g, 'x'));
  } catch {}
  if (!u || !/^https?:$/.test(u.protocol)) p.push('Type the address Kea sends the request to (https://…).');
  else if (u.protocol === 'http:' && !isLocal(svc)) p.push('Only a service on this PC (localhost) may use http://; any other needs https://.');
  if (!AUTH.includes(svc.auth?.type || 'none')) p.push('Pick how the key is sent.');
  if ((svc.auth?.type || 'none') !== 'none' && !String(svc.connection || '').trim()) p.push('Name the Connection that holds the key.');
  const body = String(svc.request?.body || '').trim();
  if (body) {
    try {
      JSON.parse(body);
    } catch (e) {
      p.push(`The body template isn’t valid JSON (${String(e.message).slice(0, 80)}). Put each {{…}} inside quotes: "{{prompt}}".`);
    }
  }
  if (svc.mode === 'async' && !String(svc.async?.pollUrl || '').trim() && !String(svc.async?.pollUrlPath || '').trim()) p.push('An async service needs its status address (with {{id}}), or where the answer gives it.');
  if (svc.mode === 'async' && !String(svc.async?.statusPath || '').trim()) p.push('Say where the status is in the status answer (e.g. status).');
  const pr = svc.price || {};
  if (!(typeof pr.amount === 'number' && pr.amount >= 0 && Number.isFinite(pr.amount))) p.push('Give its price (0 when it’s free), so Kea can keep to the spending limit.');
  if (pr.unit && !UNITS.includes(pr.unit)) p.push('Pick what the price is per.');
  return p;
}

/** What one job costs at the service's own price, in dollars, or null when it has none. Same maths as genCustom.ts. */
function priceOf(svc, p = {}) {
  const pr = svc?.price || {};
  if (!(typeof pr.amount === 'number' && pr.amount >= 0)) return null;
  const secs = Math.max(1, Number(p.seconds) || 0);
  const chars = String(p.text || p.prompt || '').length;
  const n = { request: 1, image: 1, second: secs, minute: secs / 60, '1k-chars': Math.max(1, chars) / 1000 }[pr.unit || 'request'] ?? 1;
  return Math.round(pr.amount * n * 10000) / 10000;
}

const SIZES = { '1:1': [1, 1], '16:9': [16, 9], '9:16': [9, 16], '4:5': [4, 5], '4:3': [4, 3], '3:4': [3, 4] };
/** Width and height for a shape at the service's long side (rounded to 16). */
function sizeFor(aspect, longSide = 1024) {
  const [a, b] = SIZES[aspect] || SIZES['1:1'];
  const L = Math.max(64, Math.min(8192, Number(longSide) || 1024));
  const r16 = (x) => Math.max(16, Math.round(x / 16) * 16);
  return a >= b ? [r16(L), r16((L * b) / a)] : [r16((L * a) / b), r16(L)];
}

/** The values a template may use, for one job. Pictures from this PC are read only when the template asks for them. */
function varsFor(svc, p, h, template) {
  const [width, height] = sizeFor(p.aspect, svc.defaults?.longSide);
  const v = {
    prompt: String(p.prompt ?? p.text ?? ''),
    text: String(p.text ?? p.prompt ?? ''),
    negative: p.negative || undefined,
    seconds: Number(p.seconds) || undefined,
    width,
    height,
    aspect: p.aspect || '1:1',
    seed: Number(p.seed) > 0 ? Number(p.seed) : undefined,
    model: p.model || svc.defaults?.model || undefined,
    voice: p.voice || svc.defaults?.voice || undefined,
    image_url: p.firstFrameUrl && /^https:\/\//.test(p.firstFrameUrl) ? p.firstFrameUrl : undefined
  };
  if (/\{\{\s*image_(base64|data_uri)\s*\}\}/.test(template) && p.firstFrame && h?.readInput) {
    const f = h.readInput(p.firstFrame);
    v.image_base64 = f.buf.toString('base64');
    v.image_data_uri = f.dataUri;
  }
  if (/\{\{\s*image_url\s*\}\}/.test(template) && !v.image_url && p.firstFrame) throw new Error(`${svc.name} takes the picture as a web address ({{image_url}}), and the picture that came in is a file on this PC. Use {{image_data_uri}} or {{image_base64}} in the body if the service takes the picture itself.`);
  return v;
}

const ONE = /^\{\{\s*([\w.[\]]+)\s*\}\}$/;
const ANY = /\{\{\s*([\w.[\]]+)\s*\}\}/g;
const lookup = (vars, name) => (/[.[]/.test(name) ? at(vars, name) : vars[name]);
/** A JSON template with the values filled in: "{{x}}" alone keeps x's type (dropped when it's missing). */
function fillJson(template, vars) {
  const walk = (x) => {
    if (typeof x === 'string') {
      const m = ONE.exec(x);
      if (m) return lookup(vars, m[1]);
      return x.replace(ANY, (_, k) => {
        const v = lookup(vars, k);
        return v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
      });
    }
    if (Array.isArray(x)) return x.map(walk).filter((y) => y !== undefined);
    if (x && typeof x === 'object') {
      const o = {};
      for (const [k, y] of Object.entries(x)) {
        const w = walk(y);
        if (w !== undefined) o[k] = w;
      }
      return o;
    }
    return x;
  };
  return walk(JSON.parse(template));
}
/** An address with the values filled in (each one escaped). */
const fillUrl = (u, vars) => String(u || '').replace(ANY, (_, k) => encodeURIComponent(String(lookup(vars, k) ?? '')));

/** The media in an answer when no path was given: the first data: URI, base64 field or file address it has. */
function findMedia(j, depth = 0) {
  if (depth > 6 || j === null || j === undefined) return null;
  if (typeof j === 'string') {
    if (/^data:(image|audio|video)\//.test(j)) return { b64: j };
    if (/^https?:\/\/\S+\.(png|jpe?g|webp|gif|mp4|mov|webm|wav|mp3|m4a|ogg|flac)(\?|$)/i.test(j)) return { url: j };
    return null;
  }
  if (Array.isArray(j)) {
    for (const x of j) {
      const r = findMedia(x, depth + 1);
      if (r) return r;
    }
    return null;
  }
  if (typeof j === 'object') {
    for (const k of ['b64_json', 'base64', 'image_base64', 'audio_base64', 'audio', 'image', 'data']) if (typeof j[k] === 'string' && j[k].length > 200 && /^[A-Za-z0-9+/=\s]+$/.test(j[k].slice(0, 400))) return { b64: j[k] };
    for (const k of ['url', 'image_url', 'video_url', 'audio_url', 'download_url', 'sample', 'output', 'file_url'])
      if (typeof j[k] === 'string' && /^https?:\/\//.test(j[k])) return { url: j[k] };
    for (const v of Object.values(j)) {
      const r = findMedia(v, depth + 1);
      if (r) return r;
    }
  }
  return null;
}
const unData = (s) => String(s).replace(/^data:[^,]*,/, '');

/** The files in a finished answer (JSON or the file itself): [{ buf } | { url, withKey }]. */
function outputsOf(svc, res) {
  const type = String(res.headers?.['content-type'] || '');
  if (!/json/.test(type) && res.body?.length && !/^\s*[[{]/.test(res.body.toString('latin1', 0, 8))) return [{ buf: res.body }];
  let j = res.json;
  if (j === undefined) {
    try {
      j = JSON.parse(res.body.toString('utf8'));
    } catch {
      throw fail(`${svc.name} sent back something that isn’t JSON or a file.`);
    }
  }
  const r = svc.result || {};
  const list = (v) => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]).filter((x) => typeof x === 'string' && x);
  const max = Math.max(1, Math.min(4, Number(r.max) || 1));
  if (String(r.base64Path || '').trim()) {
    const got = list(at(j, r.base64Path));
    if (!got.length) throw fail(`${svc.name} finished, but there’s nothing at “${r.base64Path}” in its answer.${hint(j)}`);
    return got.slice(0, max).map((b) => ({ buf: Buffer.from(unData(b), 'base64') }));
  }
  if (String(r.urlPath || '').trim()) {
    const got = list(at(j, r.urlPath));
    if (!got.length) throw fail(`${svc.name} finished, but there’s no address at “${r.urlPath}” in its answer.${hint(j)}`);
    return got.slice(0, max).map((u) => (/^data:/.test(u) ? { buf: Buffer.from(unData(u), 'base64') } : { url: u, withKey: !!r.withKey }));
  }
  const m = findMedia(j);
  if (!m) throw fail(`${svc.name} finished, but Kea found no file, address or base64 in its answer. Say where it is (Advanced → Where the file is).${hint(j)}`);
  return [m.b64 ? { buf: Buffer.from(unData(m.b64), 'base64') } : { url: m.url, withKey: !!r.withKey }];
}
/** A short look at an answer's shape, for the setup's error messages (values cut short, never keys). */
function hint(j) {
  try {
    const s = JSON.stringify(j, (k, v) => (typeof v === 'string' && v.length > 60 ? `${v.slice(0, 40)}…` : v));
    return ` The answer was: ${s.slice(0, 300)}`;
  } catch {
    return '';
  }
}

const STATUS_WORDS = (v) => String(v ?? '').trim().toLowerCase();
const listOf = (v, d) => (Array.isArray(v) ? v : String(v ?? d).split(',')).map(STATUS_WORDS).filter(Boolean);

/** An adapter (index.cjs's interface) for one service definition. */
function makeAdapter(svc) {
  const auth = svc.auth || { type: 'none' };
  const hosts = hostsOf(svc);
  const local = isLocal(svc);
  const timeoutMs = Math.max(1, Math.min(1800, Number(svc.timeoutSeconds) || 120)) * 1000;
  async function fetchFiles(outs, h) {
    const done = [];
    for (const o of outs) {
      // (A file that needs the key to download goes through the pinned caller; any other with no key.)
      if (o.url && o.withKey) done.push({ buf: (await h.call('GET', o.url, { accept: '*/*', maxBytes: 500 * 1024 * 1024, timeoutMs: 10 * 60000 })).body });
      else done.push(o.url ? { url: o.url } : o);
    }
    return done;
  }
  return {
    id: 'custom',
    title: String(svc.name || 'Your service'),
    hosts,
    local,
    noKey: (auth.type || 'none') === 'none',
    base: '',
    kinds: Array.isArray(svc.kinds) ? svc.kinds : [],
    minPollMs: Math.max(500, (Number(svc.async?.everySeconds) || 2) * 1000),
    sign(req, secret) {
      const t = auth.type || 'none';
      if (t === 'none' || !secret) return req;
      if (t === 'bearer') return { ...req, headers: { ...req.headers, authorization: `Bearer ${secret}` } };
      if (t === 'key') return { ...req, headers: { ...req.headers, authorization: `Key ${secret}` } };
      if (t === 'header') {
        const name = String(auth.header || 'x-api-key').toLowerCase();
        return { ...req, headers: { ...req.headers, [name]: secret }, secretHeader: name };
      }
      const u = new URL(req.url);
      u.searchParams.set(String(auth.param || 'key'), secret);
      return { ...req, url: u.href, secretParam: String(auth.param || 'key') };
    },
    async start(kind, p, h) {
      const bad = problemsOf(svc);
      if (bad.length) throw new Error(`${svc.name}: ${bad[0]}`);
      if (!(svc.kinds || []).includes(kind)) throw new Error(`${svc.name} isn’t set up to make this kind of file.`);
      // The service's own price, checked against what the step may still spend (as Higgsfield's estimate is).
      const cost = priceOf(svc, p);
      if (cost === null) throw new Error(`${svc.name} has no price, so Kea didn’t send anything. Give it one in its settings (0 when it’s free).`);
      if (typeof p.capLeft === 'number' && cost > p.capLeft + 1e-9) throw new Error(`${svc.name} would charge about $${cost.toFixed(2)} for this, more than this step may still spend ($${Math.max(0, p.capLeft).toFixed(2)}). Nothing was sent. Raise Advanced → Spending limit to make it.`);
      const req = svc.request || {};
      const template = String(req.body || '').trim();
      const vars = varsFor(svc, p, h, `${template} ${req.url}`);
      const method = String(req.method || 'POST').toUpperCase();
      const headers = {};
      for (const x of Array.isArray(req.headers) ? req.headers : []) if (x && x.name && !/^(authorization|host|content-length)$/i.test(x.name)) headers[String(x.name).toLowerCase()] = String(x.value ?? '').replace(ANY, (_, k) => String(lookup(vars, k) ?? ''));
      const res = await h.call(method, fillUrl(req.url, vars), { ...(template && method !== 'GET' ? { json: fillJson(template, vars) } : {}), headers, accept: req.accept || 'application/json, */*', timeoutMs, maxBytes: 300 * 1024 * 1024 });
      if (svc.mode !== 'async') return { done: true, outputs: await fetchFiles(outputsOf(svc, res), h), cost };
      const j = res.json ?? (() => {
        try {
          return JSON.parse(res.body.toString('utf8'));
        } catch {
          return null;
        }
      })();
      if (!j) throw new Error(`${svc.name} didn’t answer with JSON, so Kea can’t follow the job.`);
      const a = svc.async || {};
      const id = a.idPath ? at(j, a.idPath) : j.id ?? j.request_id ?? j.task_id ?? j.job_id;
      const fromAnswer = a.pollUrlPath ? at(j, a.pollUrlPath) : undefined;
      if ((id === undefined || id === null || id === '') && !fromAnswer) throw new Error(`${svc.name} didn’t give a job id${a.idPath ? ` at “${a.idPath}”` : ''}.${hint(j)}`);
      const pollUrl = typeof fromAnswer === 'string' && fromAnswer ? fromAnswer : fillUrl(a.pollUrl, { ...vars, id, submit: j });
      return { done: false, state: { id: String(id ?? ''), pollUrl, submit: trim(j) }, cost };
    },
    async poll(s, h) {
      const a = svc.async || {};
      const res = await h.call(String(a.pollMethod || 'GET').toUpperCase(), s.pollUrl, { accept: 'application/json, */*', timeoutMs, maxBytes: 300 * 1024 * 1024 });
      const type = String(res.headers?.['content-type'] || '');
      // (A status address that answers with the file itself when it's ready.)
      if (!/json/.test(type) && res.body?.length && !/^\s*[[{]/.test(res.body.toString('latin1', 0, 8))) return { done: true, outputs: [{ buf: res.body }] };
      const j = res.json ?? JSON.parse(res.body.toString('utf8') || 'null');
      const status = STATUS_WORDS(at(j, a.statusPath || 'status'));
      if (listOf(a.failed, 'failed,error,canceled,cancelled').includes(status)) {
        const why = a.errorPath ? at(j, a.errorPath) : j?.error?.message || j?.error || j?.message;
        throw fail(`${svc.name}: the job ${status}${why ? `: ${String(typeof why === 'string' ? why : JSON.stringify(why)).slice(0, 200)}` : '.'}`);
      }
      if (!listOf(a.done, 'succeeded,completed,complete,done,success,ready').includes(status)) {
        const pr = a.progressPath ? Number(at(j, a.progressPath)) : NaN;
        return { done: false, progress: Number.isFinite(pr) ? pr : null };
      }
      let fin = res;
      if (String(a.resultUrl || '').trim()) fin = await h.call('GET', fillUrl(a.resultUrl, { id: s.id, submit: s.submit, poll: j }), { accept: 'application/json, */*', timeoutMs, maxBytes: 300 * 1024 * 1024 });
      else fin = { ...res, json: j };
      return { done: true, outputs: await fetchFiles(outputsOf(svc, fin), h) };
    }
  };
}
/** The submit answer kept for {{submit.x}} in later addresses: small values only. */
function trim(j) {
  try {
    const s = JSON.stringify(j, (k, v) => (typeof v === 'string' && v.length > 500 ? undefined : v));
    return s.length < 8000 ? JSON.parse(s) : {};
  } catch {
    return {};
  }
}

module.exports = { makeAdapter, problemsOf, priceOf, hostsOf, isLocal, fillJson, fillUrl, at, findMedia, sizeFor, UNITS, AUTH };
