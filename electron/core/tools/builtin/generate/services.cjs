// Your own generation services (Kea 0.152, adapters/custom.cjs): their definitions, kept in the profile folder
// (pipeline-gen-services.json). Only settings: the address, the body template, where the answers' values are, the price
// and the NAME of the Connection with the key. A key is never written here (it's in credentials.cjs, encrypted).
// Written atomically (a temporary file, then a rename).
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { problemsOf } = require('./adapters/custom.cjs');

const MAX = 100;
let fileFn = null;
const fileOf = () => {
  if (fileFn) return fileFn();
  const { app } = require('electron');
  return path.join(app.getPath('userData'), 'pipeline-gen-services.json');
};
/** For tests: keep the list in this file. */
const _useFile = (f) => (fileFn = f ? () => f : null);

function all() {
  try {
    const j = JSON.parse(fs.readFileSync(fileOf(), 'utf8'));
    return Array.isArray(j?.services) ? j.services.filter((s) => s && s.name) : [];
  } catch {
    return [];
  }
}
function write(list) {
  const f = fileOf();
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(`${f}.tmp`, JSON.stringify({ v: 1, services: list }, null, 1));
  fs.renameSync(`${f}.tmp`, f);
}
const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
/** One service by its name (or id). */
const byName = (name) => all().find((s) => same(s.name, name) || s.id === name) || null;

/** Only the settings a service has (anything else, a pasted key included, is left out). */
function clean(s) {
  const str = (v, n = 2000) => String(v ?? '').slice(0, n);
  const out = {
    id: str(s.id, 40) || crypto.randomBytes(6).toString('hex'),
    name: str(s.name, 60).trim(),
    kinds: (Array.isArray(s.kinds) ? s.kinds : []).filter((k) => ['image', 'video', 'voice', 'music', 'sfx'].includes(k)),
    request: { method: str(s.request?.method || 'POST', 10).toUpperCase(), url: str(s.request?.url).trim(), body: str(s.request?.body, 20000), headers: (Array.isArray(s.request?.headers) ? s.request.headers : []).filter((h) => h && h.name && !/^(authorization|x-api-key|api-key|x-key|xi-api-key)$/i.test(h.name)).slice(0, 20).map((h) => ({ name: str(h.name, 80), value: str(h.value, 500) })) },
    auth: { type: str(s.auth?.type || 'none', 10), ...(s.auth?.header ? { header: str(s.auth.header, 80) } : {}), ...(s.auth?.param ? { param: str(s.auth.param, 80) } : {}) },
    connection: str(s.connection, 80).trim(),
    mode: s.mode === 'async' ? 'async' : 'sync',
    result: { urlPath: str(s.result?.urlPath, 200), base64Path: str(s.result?.base64Path, 200), withKey: !!s.result?.withKey, max: Number(s.result?.max) || 1 },
    async: { idPath: str(s.async?.idPath, 200), pollUrl: str(s.async?.pollUrl), pollUrlPath: str(s.async?.pollUrlPath, 200), pollMethod: str(s.async?.pollMethod || 'GET', 10), statusPath: str(s.async?.statusPath, 200), done: str(s.async?.done, 300), failed: str(s.async?.failed, 300), errorPath: str(s.async?.errorPath, 200), progressPath: str(s.async?.progressPath, 200), resultUrl: str(s.async?.resultUrl), everySeconds: Number(s.async?.everySeconds) || 2 },
    price: { amount: typeof s.price?.amount === 'number' ? s.price.amount : s.price?.amount === '' || s.price?.amount == null ? null : Number(s.price.amount), unit: str(s.price?.unit || 'request', 20) },
    defaults: { longSide: Number(s.defaults?.longSide) || 1024, model: str(s.defaults?.model, 200), voice: str(s.defaults?.voice, 200) },
    extraHosts: str(Array.isArray(s.extraHosts) ? s.extraHosts.join(', ') : s.extraHosts, 500),
    timeoutSeconds: Number(s.timeoutSeconds) || 120,
    ...(s.preset ? { preset: str(s.preset, 40) } : {}),
    updatedAt: Date.now()
  };
  if (!Number.isFinite(out.price.amount)) out.price.amount = null;
  return out;
}

/** Save one (a new one, or the one of that name or id). Returns the saved definition; throws its first problem. */
function save(s, replaceName) {
  const c = clean(s || {});
  const bad = problemsOf(c);
  if (bad.length) throw new Error(bad[0]);
  const list = all();
  if (list.some((x) => same(x.name, c.name) && x.id !== c.id && !same(x.name, replaceName))) throw new Error(`There’s already a service called “${c.name}”. Give this one another name.`);
  const next = list.filter((x) => x.id !== c.id && !same(x.name, replaceName) && !same(x.name, c.name));
  if (next.length >= MAX) throw new Error(`Kea keeps up to ${MAX} services. Remove one you no longer use.`);
  next.push(c);
  write(next);
  return c;
}
function remove(nameOrId) {
  const list = all();
  const next = list.filter((x) => !(same(x.name, nameOrId) || x.id === nameOrId));
  write(next);
  return list.length - next.length;
}

module.exports = { all, byName, save, remove, clean, _useFile };
