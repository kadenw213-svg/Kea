// Attached context: what a project has in every one of its chats, besides its notes (docs/contracts/stage6.md,
// sections 2 and 5). A Kea file, a cloud file by its provider's id, a page, an email, a class item, a chat, a note:
// each is one record in the project's attached.json with a link back to where it really is.
//
// - Attaching never copies a file that is on this PC: the record points at it. A page, an email or a cloud file keeps
//   its text beside the list (sources\attached\<id>.md), so the AI can read it without the connection.
// - A linked item follows its source: a cheap fingerprint (a file's time and size, a page's ETag) is compared, and
//   only when it changed is anything read again or written. When an item was last checked is this PC's own business
//   (`state`), never in the synced list.
// - Who knows how to check a kind is in `probes`: the built-in ones are here; connectors and packs add theirs.
// No Electron in here.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const L = require('./layout.cjs');

const KIND = /^[a-z][a-z-]{0,29}$/;
const TEXT_MAX = 400_000;
const MAX_ITEMS = 500;
/** How long a kind's last check stands before it is checked again (a file's check is one stat: every time). */
const DUE_MS = { file: 0, folder: 0, note: 0, pipeline: 0, url: 60 * 60_000, cloud: 10 * 60_000 };
const DUE_DEFAULT = 10 * 60_000;
/** Kinds that are a copy taken once unless the caller says otherwise. */
const ONCE = new Set(['email', 'chat']);

const clip = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 1).trimEnd()}…` : String(s));
const hostOf = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
};
/** A page's words without its markup (enough for the AI to read; the real page stays one click away). */
function pageText(html) {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const text = String(html)
    .replace(/<(script|style|noscript|svg|head|nav|footer)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, '’')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
  return { title: title ? title[1].replace(/\s+/g, ' ').trim().slice(0, 200) : '', text: text.slice(0, TEXT_MAX) };
}

/**
 * How each kind is checked: async (item, ctx) → { stamp, text?, title?, where? } | { gone: true } | null (can't tell).
 * ctx: { dir (the project's folder), abs(ref.path), fetch, vault }. A probe gives `text` only when the stamp differs
 * from item.stamp (reading is the dear part).
 */
const probes = new Map();
const fileProbe = async (item, ctx) => {
  const stamp = L.stamp(ctx.abs(item.ref.path));
  return stamp ? { stamp } : { gone: true };
};
probes.set('file', fileProbe);
probes.set('folder', fileProbe);
probes.set('pipeline', fileProbe);
probes.set('note', async (item, ctx) => {
  try {
    const n = ctx.vault.notes.find(item.ref.project ?? '', item.ref.note);
    return n ? { stamp: L.stamp(n.file), title: n.title } : { gone: true };
  } catch {
    return { gone: true };
  }
});
probes.set('url', async (item, ctx) => {
  if (!ctx.fetch) return null;
  const url = item.ref.url;
  const tag = (res) => res.headers.get('etag') || res.headers.get('last-modified') || '';
  const opts = { redirect: 'follow', signal: AbortSignal.timeout(15_000) };
  // (Ask for the headers only; a server that won't answer that, or names no version, is asked for the page.)
  let head = null;
  try {
    head = await ctx.fetch(url, { ...opts, method: 'HEAD' });
  } catch {}
  if (head && head.ok && tag(head) && tag(head) === item.stamp) return { stamp: item.stamp };
  let res;
  try {
    res = await ctx.fetch(url, { ...opts, headers: item.stamp && !item.stamp.startsWith('h:') ? { 'If-None-Match': item.stamp } : {} });
  } catch {
    return null;
  }
  if (res.status === 304) return { stamp: item.stamp };
  if (res.status === 404 || res.status === 410) return { gone: true };
  if (!res.ok) return null;
  const type = res.headers.get('content-type') || '';
  const raw = (await res.text()).slice(0, 4_000_000);
  const page = /html/i.test(type) || /^\s*<(!doctype|html)/i.test(raw) ? pageText(raw) : { title: '', text: raw.slice(0, TEXT_MAX) };
  // (A page with no version of its own: its words are the fingerprint, so a changed advert isn't a changed page.)
  const stamp = tag(res) || `h:${crypto.createHash('sha1').update(page.text).digest('hex').slice(0, 16)}`;
  return stamp === item.stamp ? { stamp } : { stamp, text: page.text, ...(page.title ? { title: page.title } : {}) };
});

/**
 * o.vault     the vault (createVault)
 * o.state     { get(key), set(key, value) }: this PC's own record (when each item was last checked)
 * o.fetch     (url, init) => Response, for pages (none: pages keep what they were attached with)
 * o.now       () => Date
 * o.onChange  ({ project, what: 'attached', id? }) => void
 */
function createAttached(o) {
  const vault = o.vault;
  const now = o.now || (() => new Date());
  const state = o.state || { get: () => undefined, set() {} };
  const fileOf = (p) => L.of(p.dir).attached;
  const textFile = (p, id) => path.join(L.of(p.dir).attachedText, `${id}.md`);
  const load = (p) => {
    const j = L.readJson(fileOf(p), null);
    return j && Array.isArray(j.items) ? j.items.filter((i) => i && typeof i.id === 'string' && KIND.test(i.kind || '') && i.ref && typeof i.ref === 'object') : [];
  };
  const save = (p, items, id) => {
    if (L.writeJson(fileOf(p), { v: 1, items })) o.onChange?.({ project: p.id, what: 'attached', ...(id ? { id } : {}) });
  };
  const abs = (p) => (rel) => (path.isAbsolute(String(rel || '')) ? path.resolve(rel) : path.resolve(p.dir, String(rel || '')));
  const checkedKey = (p, id) => `checked:${p.id || '_home'}:${id}`;
  const shown = (p, i) => ({ ...i, checkedAt: state.get(checkedKey(p, i.id)) || i.changedAt || i.addedAt, ...(i.ref.path !== undefined ? { path: abs(p)(i.ref.path) } : {}) });

  /** The ref as it is kept: a path inside the project relative with "/", a page's address whole. */
  function cleanRef(p, kind, ref) {
    const r = ref && typeof ref === 'object' ? { ...ref } : {};
    if (kind === 'file' || kind === 'folder' || kind === 'pipeline') {
      if (typeof r.path !== 'string' || !r.path.trim()) throw new Error('Which file?');
      const full = abs(p)(r.path.trim());
      const rel = path.relative(p.dir, full);
      return { path: rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel.split(path.sep).join('/') : full };
    }
    if (kind === 'url') {
      const u = String(r.url || '').trim();
      if (!/^https?:\/\/\S+$/i.test(u)) throw new Error('A link starts with http:// or https://.');
      return { url: u.slice(0, 2000) };
    }
    if (kind === 'note') return { project: String(r.project ?? p.id), note: String(r.note || '') };
    const out = {};
    for (const [k, v] of Object.entries(r)) if (/^[a-zA-Z][\w-]{0,29}$/.test(k) && (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')) out[k] = typeof v === 'string' ? v.slice(0, 2000) : v;
    if (!Object.keys(out).length) throw new Error('What should be attached?');
    return out;
  }
  const keyOf = (kind, ref) => `${kind}|${JSON.stringify(Object.keys(ref).sort().map((k) => [k, typeof ref[k] === 'string' && (k === 'path' || k === 'url') ? ref[k].toLowerCase() : ref[k]]))}`;
  const whereOf = (p, kind, ref) =>
    kind === 'url' ? hostOf(ref.url) : kind === 'cloud' ? { google: 'Google Drive', microsoft: 'OneDrive', dropbox: 'Dropbox' }[ref.provider] || 'Cloud' : kind === 'file' || kind === 'folder' ? (path.isAbsolute(ref.path) ? path.dirname(ref.path) : `Kea files · ${p.name}`) : kind === 'note' ? 'Note' : kind === 'email' ? 'Email' : kind === 'chat' ? 'Chat' : kind === 'pipeline' ? 'Pipeline' : '';
  const titleOf = (kind, ref) => (ref.path ? path.basename(ref.path) : ref.url ? ref.url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '') : ref.note || ref.title || ref.id || kind);

  function writeText(p, id, text) {
    const t = String(text || '').replace(/\r\n/g, '\n').trim().slice(0, TEXT_MAX);
    if (!t) return false;
    L.write(textFile(p, id), `${t}\n`);
    return true;
  }

  const list = (pid) => {
    const p = vault.project(pid);
    return load(p).map((i) => shown(p, i));
  };

  /** Attach something. The same thing again is the same item (its title, where and text are brought up to date). */
  function attach(pid, a = {}) {
    const p = vault.project(pid);
    const kind = String(a.kind || '').trim();
    if (!KIND.test(kind)) throw new Error('What kind of thing is it? (file, url, cloud, email, note…)');
    const ref = cleanRef(p, kind, a.ref);
    if ((kind === 'file' || kind === 'folder' || kind === 'pipeline') && !fs.existsSync(abs(p)(ref.path))) throw new Error('Kea can’t find that file.');
    if (kind === 'note' && !vault.notes.find(ref.project, ref.note)) throw new Error('That note isn’t there.');
    const items = load(p);
    const at = now().toISOString();
    const have = items.find((i) => keyOf(i.kind, i.ref) === keyOf(kind, ref));
    if (!have && items.length >= MAX_ITEMS) throw new Error('This project has a lot attached already. Remove something first.');
    const item = have || { id: `a${crypto.randomBytes(4).toString('hex')}`, kind, ref, addedAt: at };
    item.title = clip(String(a.title || have?.title || titleOf(kind, ref)).replace(/\s+/g, ' ').trim(), 200);
    item.where = clip(String(a.where || have?.where || whereOf(p, kind, ref)).replace(/\s+/g, ' ').trim(), 200);
    item.linked = a.linked !== undefined ? !!a.linked : have ? have.linked : !ONCE.has(kind);
    if (a.stamp !== undefined) item.stamp = String(a.stamp).slice(0, 200);
    else if (!have && ref.path !== undefined) item.stamp = L.stamp(abs(p)(ref.path));
    if (!item.changedAt) item.changedAt = at;
    if (a.text !== undefined && writeText(p, item.id, a.text)) item.text = true;
    delete item.gone;
    save(p, have ? items : [...items, item], item.id);
    state.set(checkedKey(p, item.id), at);
    return shown(p, item);
  }

  function detach(pid, id) {
    const p = vault.project(pid);
    const items = load(p);
    if (!items.some((i) => i.id === id)) return false;
    fs.rmSync(textFile(p, id), { force: true });
    state.set(checkedKey(p, id), undefined);
    save(p, items.filter((i) => i.id !== id), id);
    return true;
  }

  /** An item with the text Kea keeps for it (a file on this PC: its path, read by whoever needs it). */
  function read(pid, id) {
    const p = vault.project(pid);
    const item = load(p).find((i) => i.id === id);
    if (!item) throw new Error('That isn’t attached any more.');
    if (item.kind === 'note') {
      const n = vault.notes.find(item.ref.project, item.ref.note);
      return { item: shown(p, item), text: n ? n.body : '' };
    }
    return { item: shown(p, item), text: item.text ? L.read(textFile(p, id)) || '' : '' };
  }

  /**
   * Check linked items against their sources: the ones that are due, one item (`id`), or all of them now (`force`).
   * Returns { checked, changed: [id] }. The list is written only when something changed.
   */
  async function refresh(pid, { id, force = false } = {}) {
    const p = vault.project(pid);
    const items = load(p);
    const t = now();
    const out = { checked: 0, changed: [] };
    let dirty = false;
    const ctx = { dir: p.dir, abs: abs(p), fetch: o.fetch, vault };
    for (const item of items) {
      if (id && item.id !== id) continue;
      if (!item.linked && !(id && force)) continue;
      const probe = probes.get(item.kind === 'cloud' && probes.has(`cloud:${item.ref.provider}`) ? `cloud:${item.ref.provider}` : item.kind);
      if (!probe) continue;
      const last = Date.parse(state.get(checkedKey(p, item.id)) || '') || 0;
      if (!force && t.getTime() - last < (DUE_MS[item.kind] ?? DUE_DEFAULT)) continue;
      let r = null;
      try {
        r = await probe(item, ctx);
      } catch {}
      // (When it was checked is only kept for kinds that wait between checks: a file's check writes nothing.)
      if ((DUE_MS[item.kind] ?? DUE_DEFAULT) > 0) state.set(checkedKey(p, item.id), t.toISOString());
      out.checked++;
      if (!r) continue;
      if (r.gone) {
        if (!item.gone) {
          item.gone = true;
          dirty = true;
          out.changed.push(item.id);
        }
        continue;
      }
      const was = JSON.stringify([item.stamp, item.gone, item.title]);
      if (item.gone) delete item.gone;
      if (r.stamp !== undefined && r.stamp !== item.stamp) {
        // (The first fingerprint of something attached without one isn't a change.)
        if (item.stamp) item.changedAt = t.toISOString();
        item.stamp = r.stamp;
      }
      if (r.text !== undefined && writeText(p, item.id, r.text)) item.text = true;
      if (r.title && (!item.title || item.title === titleOf(item.kind, item.ref))) item.title = clip(r.title, 200);
      if (JSON.stringify([item.stamp, item.gone, item.title]) !== was) {
        dirty = true;
        out.changed.push(item.id);
      }
    }
    if (dirty) save(p, items);
    return out;
  }

  /** What search reads of the attached items: their titles, and the text Kea keeps for them. */
  const docs = (p) => load(p).map((i) => ({ kind: 'attached', id: i.id, title: i.title, body: `${i.title}\n${i.where || ''}\n${i.text ? (L.read(textFile(p, i.id)) || '').slice(0, 60_000) : ''}` }));

  return { list, attach, detach, read, refresh, docs };
}

module.exports = { createAttached, probes, pageText, DUE_MS };
