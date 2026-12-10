// Claude Code and Codex sessions: Kea's own notes on each session (a name, a description, tags and a linked folder),
// kept in Kea's profile (sessions\meta.json), never inside the tools' own folders. Pure Node, so tests use a scratch
// folder. Keys are "<cli>:<session id>" ("claude:…", "codex:…").
const fs = require('fs');
const path = require('path');

const KEY = /^(claude|codex):[\w.-]{1,120}$/;
const LIMITS = { name: 120, description: 4000, tag: 40, tags: 20, folder: 1000 };

function fileOf(dir) {
  return path.join(dir, 'meta.json');
}

function load(dir) {
  try {
    const j = JSON.parse(fs.readFileSync(fileOf(dir), 'utf8'));
    return j && typeof j.items === 'object' && j.items ? j.items : {};
  } catch {
    return {};
  }
}

function save(dir, items) {
  fs.mkdirSync(dir, { recursive: true });
  const f = fileOf(dir);
  const tmp = `${f}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ v: 1, items }, null, 1));
  fs.renameSync(tmp, f);
}

/** A cleaned patch: only the four fields, trimmed and limited. Throws on what can't be kept (a relative folder). */
function clean(patch) {
  const out = {};
  if (!patch || typeof patch !== 'object') return out;
  if ('name' in patch) out.name = String(patch.name || '').replace(/\s+/g, ' ').trim().slice(0, LIMITS.name);
  if ('description' in patch) out.description = String(patch.description || '').trim().slice(0, LIMITS.description);
  if ('tags' in patch) {
    const list = Array.isArray(patch.tags) ? patch.tags : String(patch.tags || '').split(',');
    const seen = new Set();
    out.tags = [];
    for (const t of list) {
      const v = String(t || '').replace(/\s+/g, ' ').trim().slice(0, LIMITS.tag);
      if (v && !seen.has(v.toLowerCase()) && out.tags.length < LIMITS.tags) {
        seen.add(v.toLowerCase());
        out.tags.push(v);
      }
    }
  }
  if ('folder' in patch) {
    const f = String(patch.folder || '').trim();
    if (f && !path.isAbsolute(f)) throw new Error('Link the session to a whole folder path (for example C:\\Users\\you\\Projects\\Site).');
    out.folder = f.slice(0, LIMITS.folder);
  }
  return out;
}

/** Change one session's notes; empty values are dropped, and a session with nothing left is forgotten. */
function update(dir, key, patch) {
  if (!KEY.test(String(key || ''))) throw new Error('That isn’t a session Kea knows.');
  const items = load(dir);
  const next = { ...(items[key] || {}), ...clean(patch) };
  for (const k of Object.keys(next)) if (next[k] === '' || (Array.isArray(next[k]) && !next[k].length)) delete next[k];
  delete next.updated;
  if (Object.keys(next).length) items[key] = { ...next, updated: Date.now() };
  else delete items[key];
  save(dir, items);
  return items[key] || null;
}

function remove(dir, key) {
  const items = load(dir);
  if (!(key in items)) return false;
  delete items[key];
  save(dir, items);
  return true;
}

/** Every tag used, most used first (for the tag suggestions). */
function allTags(items) {
  const n = {};
  for (const m of Object.values(items)) for (const t of m.tags || []) n[t] = (n[t] || 0) + 1;
  return Object.entries(n)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([t]) => t);
}

module.exports = { load, save, update, remove, clean, allTags, KEY };
