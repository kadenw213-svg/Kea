// Own-AI choices that travel between PCs (Kea 0.155). A choice of one of the person's own AI connections is a "brain"
// string, "own:<connection>:<model>" (lib/brains.ts). Before 0.155 <connection> was the connection's id, which exists
// only on the PC it was made on, so a choice synced or carried to another PC named nothing there. Now it is
// PC-independent: the provider, and the connection's own name when it isn't just the provider's:
//
//   own:openai:gpt-6.2-sol                    the OpenAI connection here (any, the one with that model first)
//   own:openai@Work%20key:gpt-6.2-sol         the OpenAI connection named "Work key" first, else any OpenAI one
//
// (The name is percent-encoded, so it never holds ":".) On each PC a choice resolves to a connection of the same
// provider, preferring the same name and one that lists the model; with none, the choice shows "not connected here"
// with Connect, and never runs anywhere else (0.148's rule). Old id choices still resolve by id on the PC that made
// them, and are rewritten to the portable form there (migrate). No key is ever part of a choice.
// Pure (no Electron), so tests load it directly; lib/brains.ts has the same rules for the window.
'use strict';

/** "openai@Work%20key" → { provider: 'openai', label: 'Work key' }; "3f9a…" → { provider: '3f9a…', label: '' }. */
function splitRef(ref) {
  const s = String(ref || '');
  const at = s.indexOf('@');
  if (at < 1) return { provider: s, label: '' };
  let label = s.slice(at + 1);
  try {
    label = decodeURIComponent(label);
  } catch {}
  return { provider: s.slice(0, at), label };
}

/** The portable reference for a connection: its provider, plus its name when that isn't the provider's own label. */
function portableRef(conn, providerLabel = '') {
  const name = String(conn?.name || '').trim();
  const provider = String(conn?.provider || '');
  if (!provider) return '';
  return name && name !== providerLabel && name.toLowerCase() !== provider.toLowerCase() ? `${provider}@${encodeURIComponent(name).slice(0, 160)}` : provider;
}

/** "own:<ref>:<model>" → { ref, model }, or null. (A model may hold ":", like "llama3.2:3b".) */
function parseOwn(raw) {
  const s = String(raw || '').trim();
  if (!s.startsWith('own:')) return null;
  const rest = s.slice(4);
  const i = rest.indexOf(':');
  if (i < 1 || i === rest.length - 1) return null;
  return { ref: rest.slice(0, i), model: rest.slice(i + 1) };
}

const listsModel = (c, model) => !!model && (c.model === model || (c.customModels || []).includes(model) || (c.models || []).some((m) => (typeof m === 'string' ? m : m?.id) === model));

/**
 * The connection a reference means on this PC, or null. `list`: connections ({ id, provider, name, model?,
 * customModels?, models? }). `known(provider)`: whether a provider id is one Kea has (so an id is never read as one).
 */
function findConn(list, ref, model, known = () => true) {
  const all = Array.isArray(list) ? list : [];
  const r = String(ref || '');
  const byId = all.find((c) => c.id === r);
  if (byId) return byId;
  const { provider, label } = splitRef(r);
  if (!provider || !known(provider)) return null;
  const same = all.filter((c) => c.provider === provider);
  if (!same.length) return null;
  const named = label ? same.filter((c) => String(c.name || '').trim().toLowerCase() === label.toLowerCase()) : [];
  const pool = named.length ? named : same;
  return pool.find((c) => listsModel(c, model)) || pool[0];
}

/**
 * A brain string in the portable form: an own choice naming a connection id that's here becomes provider (+ name);
 * everything else is left as it is (Claude, Kea's AI, local models, choices already portable, ids not here).
 */
function portableBrain(raw, list, labelOf = () => '') {
  const p = parseOwn(raw);
  if (!p) return raw;
  const c = (Array.isArray(list) ? list : []).find((x) => x.id === p.ref);
  if (!c) return raw;
  return `own:${portableRef(c, labelOf(c.provider))}:${p.model}`;
}

/** Whether a value is a brain string a choice may hold (and so may be synced): short, one line, nothing like a key. */
function validBrain(v) {
  if (typeof v !== 'string') return false;
  const s = v.trim();
  if (!s || s.length > 300 || /[\x00-\x1f]/.test(s)) return false;
  if (/^(default|auto|kea)$/.test(s) || /^claude-[a-z0-9.-]+$/.test(s) || /^plan:claude-[a-z0-9.-]+$/.test(s) || /^local:[\w./-]+$/.test(s)) return true;
  const p = parseOwn(s);
  return !!p && /^[a-z0-9]+(@[^:\s]*)?$|^[\w-]{4,64}$/i.test(p.ref) && p.model.length <= 200;
}

module.exports = { splitRef, portableRef, parseOwn, findConn, portableBrain, validBrain };
