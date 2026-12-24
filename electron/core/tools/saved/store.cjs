// Saved tools on disk (docs/contracts/stage7.md, section 1): tools the AI wrote, one folder each in the vault's
// _tools, so every chat in every project has them and they travel with the vault.
//
//   <vault root>/_tools/<id>/
//     tool.json    what the tool is: { id, title, description, input_schema, effect, hosts, connections, cost?, tags,
//                  version, savedAt }
//     index.mjs    the code:  export default async function (input, kea) { … }
//     test.mjs     its test:  export default async function ({ run, assert, mock, kea }) { … }
//     README.md    the same in words, written by Kea, for a person who opens the folder
//     data/        what the tool keeps between calls (the only place its code can write)
//     previous/    the version before the last edit
//
// A tool is used only after its test passed in the sandbox ON THIS PC: which version passed is kept in the profile
// (tested.json: id → the hash of tool.json, index.mjs and test.mjs), never in the folder, so a folder that arrived
// by sync or was changed by hand is tested again before any chat gets it.
// No Electron in here.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { hostRules } = require('./bridge.cjs');

const DIR = '_tools';
const ID = /^[a-z][a-z0-9_]{2,47}$/;
const EFFECTS = ['read', 'write-local', 'write-external', 'public', 'spends-money'];
const MAX_CODE = 200_000;
const FILES = ['tool.json', 'index.mjs', 'test.mjs'];

const text = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
const readJson = (f) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
};

/**
 * What the AI gave for a tool, checked: → { manifest, code, test }, or an Error that says what to change.
 * `old`: the saved tool an edit starts from (what the edit leaves out stays as it was).
 */
function check(input, old = null) {
  const a = input && typeof input === 'object' ? input : {};
  const pick = (k, alt) => (a[k] !== undefined ? a[k] : alt !== undefined && a[alt] !== undefined ? a[alt] : old ? (k === 'code' ? old.code : k === 'test' ? old.test : old.manifest[k]) : undefined);
  const id = text(old ? old.manifest.id : a.name || a.id, 80).toLowerCase();
  if (!ID.test(id)) throw new Error(`“${id}” isn’t a tool name: lower-case letters, digits and _, starting with a letter, 3 to 48 long (like “weather_forecast”).`);
  const description = text(pick('description'), 4000);
  if (description.length < 20) throw new Error('Give a description: what the tool does and when to use it, in a sentence or two. Every later chat finds the tool by it.');
  const schema = pick('input_schema', 'inputSchema') || { type: 'object', properties: {} };
  if (!schema || typeof schema !== 'object' || schema.type !== 'object' || (schema.properties && typeof schema.properties !== 'object')) throw new Error('input_schema must be a JSON schema of type "object" with its properties.');
  const effect = text(pick('effect'), 20);
  if (!EFFECTS.includes(effect)) throw new Error(`Say what the tool does at its worst, as “effect”: ${EFFECTS.join(', ')}. (read: only looks things up. write-external: changes something in a service. public: sends, posts or deletes. spends-money: costs money.)`);
  const hosts = [...new Set((Array.isArray(pick('hosts')) ? pick('hosts') : []).map((h) => text(h, 200).toLowerCase()).filter(Boolean))].slice(0, 20);
  hostRules(hosts);
  const connections = [...new Set((Array.isArray(pick('connections')) ? pick('connections') : []).map((c) => text(c, 80)).filter(Boolean))].slice(0, 8);
  if (connections.length && !hosts.length) throw new Error('A tool that uses a connection names the hosts it calls in “hosts”.');
  if (effect === 'write-local' && hosts.length) throw new Error('A tool that calls a site isn’t "write-local": its effect is read, write-external, public or spends-money.');
  if ((effect === 'write-external' || effect === 'public' || effect === 'spends-money') && !hosts.length) throw new Error(`A tool whose effect is "${effect}" names the hosts it calls in “hosts”.`);
  let cost;
  const c = pick('cost');
  if (effect === 'spends-money') {
    cost = Number(c && typeof c === 'object' ? c.usd : c);
    if (!Number.isFinite(cost) || cost <= 0 || cost > 10_000) throw new Error('A tool that spends money says the most one call can cost, in dollars, as “cost” (like 0.05). Kea checks it against the connection’s spending cap before each call.');
    if (!connections.length) throw new Error('A tool that spends money names the connection it spends through in “connections”: the spending cap is that connection’s.');
  }
  const code = String(pick('code') ?? '');
  const test = String(pick('test') ?? '');
  if (!/export\s+default\b/.test(code)) throw new Error('“code” is the tool’s index.mjs: export default async function (input, kea) { … }. It returns text, or anything JSON can hold.');
  if (!/export\s+default\b/.test(test)) throw new Error('“test” is the tool’s test.mjs: export default async function ({ run, assert, mock }) { … }. It calls run(input) and checks what comes back; mock(match, answer) answers the tool’s requests without the real site.');
  if (code.length > MAX_CODE || test.length > MAX_CODE) throw new Error('The code or the test is over 200,000 characters.');
  for (const [what, src] of [['code', code], ['test', test]]) {
    if (/^\s*import\s[^(]/m.test(src) || /\bimport\s*\(/.test(src) || /\brequire\s*\(/.test(src)) throw new Error(`The ${what} can’t import or require anything: a tool is one file, with what the web gives every page (URL, JSON, TextEncoder, crypto.subtle…) and kea.fetch, kea.files, kea.log, kea.spent.`);
  }
  const title = text(pick('title'), 80) || id.replace(/_+/g, ' ').replace(/^./, (ch) => ch.toUpperCase());
  const tags = [...new Set((Array.isArray(pick('tags')) ? pick('tags') : []).map((t) => text(t, 40).toLowerCase()).filter(Boolean))].slice(0, 8);
  const manifest = { id, title, description, input_schema: schema, effect, hosts, connections, ...(cost ? { cost } : {}), tags };
  return { manifest, code, test };
}

/** The hash a tested version is known by: everything that decides what the tool does and may reach. */
function hashOf({ manifest, code, test }) {
  const { version, savedAt, ...m } = manifest;
  return crypto.createHash('sha256').update(JSON.stringify(m)).update('\0').update(code).update('\0').update(test).digest('hex');
}

function readme(m) {
  const props = Object.entries(m.input_schema.properties || {});
  return [
    `# ${m.title}`,
    '',
    m.description,
    '',
    `- What it does at its worst: ${m.effect}${m.cost ? ` (at most $${m.cost} a call)` : ''}`,
    `- Sites it may call: ${m.hosts.length ? m.hosts.join(', ') : 'none'}`,
    `- Connections it uses: ${m.connections.length ? m.connections.join(', ') : 'none'}`,
    ...(props.length ? ['', '## Input', '', ...props.map(([k, v]) => `- \`${k}\`${v && v.type ? ` (${v.type})` : ''}${v && v.description ? `: ${v.description}` : ''}`)] : []),
    '',
    'Kea’s AI wrote this tool and Kea tested it in a sandbox before any chat could use it. It runs with no access to',
    'this computer’s files, and reaches only the sites above. Change it by asking Kea, or edit index.mjs and test.mjs:',
    'Kea tests a changed tool again before using it.',
    ''
  ].join('\n');
}

/**
 * o.root      () => the vault's root
 * o.profile   the profile folder (which versions passed their test on this PC)
 * o.now
 */
function createStore(o) {
  const now = o.now || (() => Date.now());
  const home = () => path.join(o.root(), DIR);
  const dirOf = (id) => path.join(home(), String(id));
  const testedFile = () => path.join(o.profile, 'core', 'saved-tools', 'tested.json');
  let tested = null;
  const passed = () => (tested ||= readJson(testedFile()) || {});
  function keepTested() {
    fs.mkdirSync(path.dirname(testedFile()), { recursive: true });
    const tmp = `${testedFile()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(tested));
    fs.renameSync(tmp, testedFile());
  }

  /** One tool's folder as it is on disk: { manifest, code, test, hash, dir } or { id, problem }. */
  function read(id) {
    const dir = dirOf(id);
    const manifest = readJson(path.join(dir, 'tool.json'));
    if (!manifest) return { id, dir, problem: 'Its tool.json can’t be read.' };
    let code, test;
    try {
      code = fs.readFileSync(path.join(dir, 'index.mjs'), 'utf8');
      test = fs.readFileSync(path.join(dir, 'test.mjs'), 'utf8');
    } catch {
      return { id, dir, problem: 'It needs both index.mjs and test.mjs.' };
    }
    try {
      // (The folder's name is the tool's name, whatever the file says.)
      const c = check({ ...manifest, name: id, code, test });
      const m = { ...c.manifest, version: Number(manifest.version) || 1, savedAt: Number(manifest.savedAt) || 0 };
      return { id, dir, manifest: m, code, test, hash: hashOf(c) };
    } catch (e) {
      return { id, dir, problem: String(e.message || e) };
    }
  }

  /** Every tool folder there is, with whether this PC has tested the version that is there. */
  function all() {
    let names = [];
    try {
      names = fs.readdirSync(home(), { withFileTypes: true }).filter((e) => e.isDirectory() && ID.test(e.name)).map((e) => e.name);
    } catch {}
    return names.sort().map((id) => {
      const t = read(id);
      const p = passed()[id];
      return { ...t, state: t.problem ? 'broken' : p && p.hash === t.hash ? 'ready' : p && p.failed === t.hash ? 'failed' : 'untested', ...(p && p.failed === t.hash ? { problem: p.why } : {}) };
    });
  }
  const get = (id) => all().find((t) => t.id === String(id)) || null;

  /** What changes on disk without a save_tool: any file's time or size. Cheap, for "is the list still right". */
  function stamp() {
    let s = '';
    try {
      for (const e of fs.readdirSync(home(), { withFileTypes: true })) {
        if (!e.isDirectory()) continue;
        for (const f of FILES) {
          try {
            const st = fs.statSync(path.join(home(), e.name, f));
            s += `${e.name}/${f}:${st.mtimeMs}:${st.size};`;
          } catch {
            s += `${e.name}/${f}:none;`;
          }
        }
      }
    } catch {}
    return s;
  }

  /** A checked tool in a folder of its own outside the vault, to be tested before it is kept: → that folder. */
  function stage(checked) {
    const staging = path.join(o.profile, 'core', 'saved-tools', 'staging');
    fs.mkdirSync(staging, { recursive: true });
    const dir = fs.mkdtempSync(path.join(staging, `${checked.manifest.id}-`));
    fs.writeFileSync(path.join(dir, 'tool.json'), JSON.stringify(checked.manifest, null, 2));
    fs.writeFileSync(path.join(dir, 'index.mjs'), checked.code);
    fs.writeFileSync(path.join(dir, 'test.mjs'), checked.test);
    return dir;
  }

  /** Keep a tool whose test passed: its folder in the vault (the version before goes to previous/), marked tested here. */
  function keep(checked) {
    const id = checked.manifest.id;
    const dir = dirOf(id);
    const old = readJson(path.join(dir, 'tool.json'));
    fs.mkdirSync(dir, { recursive: true });
    if (old) {
      const prev = path.join(dir, 'previous');
      fs.mkdirSync(prev, { recursive: true });
      for (const f of FILES) {
        try {
          fs.copyFileSync(path.join(dir, f), path.join(prev, f));
        } catch {}
      }
    }
    const manifest = { ...checked.manifest, version: (Number(old && old.version) || 0) + 1, savedAt: now() };
    fs.writeFileSync(path.join(dir, 'index.mjs'), checked.code);
    fs.writeFileSync(path.join(dir, 'test.mjs'), checked.test);
    fs.writeFileSync(path.join(dir, 'README.md'), readme(manifest));
    // (tool.json last: a folder is a tool once it is there.)
    fs.writeFileSync(path.join(dir, 'tool.json'), JSON.stringify(manifest, null, 2));
    mark(id, hashOf(checked), true);
    return { ...checked, manifest, dir, hash: hashOf(checked) };
  }

  /** Note what this PC's test of a version said. */
  function mark(id, hash, ok, why = '') {
    passed();
    tested[id] = ok ? { hash, at: now() } : { failed: hash, why: String(why).slice(0, 600), at: now() };
    keepTested();
  }

  /** Remove a tool: its folder and this PC's record of it. */
  function remove(id) {
    const dir = dirOf(id);
    if (!ID.test(String(id)) || !fs.existsSync(dir)) return false;
    fs.rmSync(dir, { recursive: true, force: true });
    passed();
    delete tested[id];
    keepTested();
    return true;
  }

  return { home, dirOf, read, all, get, stamp, stage, keep, mark, remove };
}

module.exports = { createStore, check, hashOf, readme, DIR, ID, EFFECTS };
