// A pack's manifest, pack.json: read, checked and made whole (docs/contracts/stage4.md, section 2). Everything in it
// is data; the code that goes with an entry is in the pack's own entries, found by id. No Electron in here.
'use strict';
const fs = require('fs');
const path = require('path');

const ID = /^[a-z][a-z0-9-]{0,39}$/;
const PLACES_IN = ['workspace', 'rail', 'rail-end'];
/** Places every workspace has without a pack (the workspace bar's own). */
const CORE_PLACES = ['home', 'files', 'studio', 'sessions'];
/**
 * The core's own places on the left. A pack adds to one (a piece in its slot, a count on it: docs/contracts/stage14.md)
 * and never claims it: each is a tab of its own, so what is open in a pack's screen stays in that pack's place.
 */
const OWN_PLACES = ['calendar', 'alerts', 'notes', 'about-me'];

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** A list of { id, … } records: each an object with a good id, none twice. */
function records(pack, field, v, extra = () => ({})) {
  if (v == null) return [];
  if (!Array.isArray(v)) throw new Error(`${pack}: "${field}" must be a list.`);
  const seen = new Set();
  return v.map((r, i) => {
    if (!isObj(r) || !ID.test(String(r.id || ''))) throw new Error(`${pack}: "${field}" entry ${i + 1} needs an id of small letters, digits and dashes.`);
    if (seen.has(r.id)) throw new Error(`${pack}: "${field}" has "${r.id}" twice.`);
    seen.add(r.id);
    return { id: r.id, ...extra(r, i) };
  });
}

/** A file path inside the pack's folder, with forward slashes; '' when not given. */
function inPack(pack, field, v) {
  if (v == null || v === '') return '';
  const p = String(v).replace(/\\/g, '/');
  if (path.posix.isAbsolute(p) || /^[a-z]:/i.test(p) || path.posix.normalize(p).startsWith('..')) throw new Error(`${pack}: "${field}" must be a path inside the pack's folder.`);
  return path.posix.normalize(p);
}

/**
 * A manifest made whole, or an Error in plain words.
 *   folder   the pack's folder name, which must be its id (optional)
 */
function check(json, folder = '') {
  if (!isObj(json)) throw new Error(`${folder || 'A pack'}: pack.json must be an object.`);
  const id = String(json.id || '');
  if (!ID.test(id)) throw new Error(`${folder || 'A pack'}: pack.json needs an "id" of small letters, digits and dashes.`);
  if (folder && folder !== id) throw new Error(`${folder}: the folder's name must be the pack's id ("${id}").`);
  const name = str(json.name, 60);
  if (!name) throw new Error(`${id}: pack.json needs a "name".`);
  const needsCore = str(json.needsCore, 40);
  if (needsCore && !/^>=\s*\d+(\.\d+){0,2}$/.test(needsCore)) throw new Error(`${id}: "needsCore" must look like ">=0.201.0".`);

  const places = records(id, 'places', json.places, (r) => {
    const where = String(r.in || '');
    if (!PLACES_IN.includes(where)) throw new Error(`${id}: place "${r.id}" needs "in": ${PLACES_IN.join(', ')}.`);
    if (CORE_PLACES.includes(r.id)) throw new Error(`${id}: "${r.id}" is one of Kea's own places.`);
    if (OWN_PLACES.includes(r.id)) throw new Error(`${id}: "${r.id}" is one of Kea's own places. A pack adds to it through its slots; it can't be the pack's place.`);
    const key = str(r.key, 1);
    if (key && !/^[0-9]$/.test(key)) throw new Error(`${id}: place "${r.id}" has a "key" that isn't a digit.`);
    return { label: str(r.label, 40) || r.id, in: where, icon: str(r.icon, 40), title: str(r.title), key };
  });

  let workspace = null;
  if (json.workspace != null) {
    const w = json.workspace;
    if (!isObj(w) || !str(w.name, 60)) throw new Error(`${id}: "workspace" needs a "name".`);
    const tabs = Array.isArray(w.tabs) && w.tabs.length ? w.tabs.map(String) : ['home', 'files'];
    for (const t of tabs) if (!CORE_PLACES.includes(t) && !places.some((p) => p.id === t && p.in === 'workspace')) throw new Error(`${id}: the workspace tab "${t}" is neither one of Kea's places nor one of this pack's places in its workspace.`);
    workspace = { name: str(w.name, 60), icon: str(w.icon, 40) || 'Folder', title: str(w.title), tabs, plain: w.plain === true };
  }

  let settings = { sections: [], keys: [] };
  if (json.settings != null) {
    if (!isObj(json.settings)) throw new Error(`${id}: "settings" must be an object with "sections" and "keys".`);
    const list = (k) => (Array.isArray(json.settings[k]) ? json.settings[k].map((x) => str(x, 80)).filter(Boolean) : []);
    settings = { sections: list('sections'), keys: list('keys') };
    for (const k of settings.keys) if (!/^[a-zA-Z][\w-]*\.$/.test(k)) throw new Error(`${id}: the settings prefix "${k}" must be one word and a dot ("study.").`);
  }

  return {
    id,
    name,
    version: str(json.version, 40) || '1.0.0',
    needsCore,
    about: str(json.about, 300),
    // (Its name where the person chooses what they use Kea for, when that is longer than its name.)
    label: str(json.label, 60),
    defaultOn: json.defaultOn === true,
    main: inPack(id, 'main', json.main),
    ui: inPack(id, 'ui', json.ui),
    workspace,
    screens: records(id, 'screens', json.screens),
    editors: records(id, 'editors', json.editors),
    places,
    homeCards: records(id, 'homeCards', json.homeCards, (r) => ({ slot: str(r.slot, 40) || 'cards' })),
    tools: Array.isArray(json.tools) ? json.tools.map((t) => str(t, 60)).filter(Boolean) : [],
    prompts: records(id, 'prompts', json.prompts, (r) => ({ file: inPack(id, `prompts.${r.id}.file`, r.file), when: str(r.when, 300) })),
    settings,
    jobs: records(id, 'jobs', json.jobs, (r) => ({ about: str(r.about) })),
    connectors: records(id, 'connectors', json.connectors, (r) => ({ kind: str(r.kind, 40) || 'login', label: str(r.label, 80) || r.id, optional: r.optional !== false })),
    contextKinds: records(id, 'contextKinds', json.contextKinds, (r) => ({ label: str(r.label, 60) || r.id })),
    dates: json.dates === true,
    modes: Array.isArray(json.modes) ? json.modes.map((m) => str(m, 40)).filter(Boolean) : [],
    data: { machine: isObj(json.data) && json.data.machine === true }
  };
}

/** The manifest in a pack's folder. Throws when it is missing, unreadable or wrong. */
function read(dir) {
  const file = path.join(dir, 'pack.json');
  let json;
  try {
    json = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`${path.basename(dir)}: pack.json can't be read (${String(e?.message || e)}).`);
  }
  return check(json, path.basename(dir));
}

/**
 * What two packs may not both claim, as an Error for the second one, or null. `list`: manifests in loading order.
 * (Screens and editors are tab kinds; a place, a home card, a context kind and a connector are each found by id.)
 */
function clash(list) {
  const taken = new Map();
  for (const m of list) {
    for (const [what, ids] of [
      ['screen', [...m.screens, ...m.editors].map((s) => s.id)],
      ['place', m.places.map((p) => p.id)],
      ['home card', m.homeCards.map((c) => c.id)],
      ['context kind', m.contextKinds.map((c) => c.id)],
      ['connector', m.connectors.map((c) => c.id)],
      ['way to start', m.modes]
    ]) {
      for (const x of ids) {
        const k = `${what}:${x}`;
        if (taken.has(k) && taken.get(k) !== m.id) return { pack: m.id, error: `${m.id}: the ${what} "${x}" is already ${taken.get(k)}'s.` };
        taken.set(k, m.id);
      }
    }
  }
  return null;
}

/** Whether this Kea is new enough for a manifest's "needsCore" (">=0.201.0"). */
function coreOk(needsCore, version) {
  if (!needsCore) return true;
  const want = needsCore.replace(/^>=\s*/, '').split('.').map(Number);
  const have = String(version || '0').split(/[.+-]/).map((n) => Number(n) || 0);
  for (let i = 0; i < 3; i++) {
    const a = have[i] || 0;
    const b = want[i] || 0;
    if (a !== b) return a > b;
  }
  return true;
}

module.exports = { check, read, clash, coreOk, CORE_PLACES, PLACES_IN };
