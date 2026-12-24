// Tools the AI builds and saves (docs/contracts/stage7.md): the owner's reason for Kea. When no tool does what a
// request needs, the AI writes one with save_tool; Kea tests it in the sandbox; from then on every chat, on every
// engine, has it like any other tool, behind the same gate.
//
// Two registry families come from here:
//   "saved-tools"   save_tool, list_saved_tools, edit_tool, remove_tool
//   "saved"         one record per saved tool that passed its test on this PC and whose connections are there
//                   (source "saved", host "sandbox")
// No Electron in here: the sandbox, the network and the keys are handed in, so the tests use it as it is.
//   createSaved({ store, sandbox, request, applyAuth, connection, connected, caps, scratch, log })
'use strict';
const fs = require('fs');
const path = require('path');
const { check, hashOf, EFFECTS } = require('./store.cjs');
const { createBridge } = require('./bridge.cjs');

const MAX_TEXT = 30_000;
const clip = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 1).trimEnd()}…` : String(s));
/** An ordinary chat or a background job's own chat: not a chat limited to its own tools, a session's allow-list, an outside app. */
const when = (scope) => !!scope?.tab && !scope.none && !scope.only && !scope.outside && !scope.file && !scope.refs && !/^(pipeline|grade|connect):/.test(String(scope.tab));

const WRITING = [
  'The tool is one file, index.mjs: `export default async function (input, kea) { … }`. It returns text (keep it short: what the caller needs), or anything JSON can hold. Throw an Error with what went wrong.',
  'It runs in a sandbox: plain JavaScript and what the web gives every page (URL, JSON, TextEncoder, crypto.subtle, Intl…). No import, no require, no Node, no files of the person’s, no network of its own. What it has instead:',
  '- `await kea.fetch(url, { method, headers, body, connection })` → `{ ok, status, headers, body, text(), json() }`. Only to the hosts in `hosts`. With `connection: "<name>"` (one named in `connections`) Kea signs the request with that connection’s saved key; the code never sees the key, so never ask for one as input.',
  '- `kea.files.read/write/list/remove(path)`: its own small files, under `data/` (kept between calls) or `scratch/` (emptied after each call).',
  '- `kea.log(…)` (shown when the call fails) and, for a tool that spends money, `kea.spent(dollars)` with what the call really cost.',
  'The test is test.mjs: `export default async function ({ run, assert, mock }) { … }`. It calls `await run(input)` and checks the answer with `assert(ok, message)`, `assert.equal(a, b)` or `assert.match(text, /re/)`. `mock(match, answer)` answers the tool’s requests whose address contains `match` (a string or a regular expression) without the real site: `answer` is the JSON to give back, `{ status, body }`, or a function of the request; it returns `{ calls }` to check what was sent. A tool whose effect is "read" may be tested against the real site; any other effect is tested with mock() only, so saving a tool never sends, changes or spends anything.',
  'Kea runs the test before the tool is kept. If it fails you get the reason: fix the code or the test and save again.'
].join('\n');

function createSaved(o) {
  const { store } = o;
  const log = o.log || (() => {});
  const connected = o.connected || (() => true);
  const testing = new Map(); // id -> the test that is running for the version on disk
  let seen = '';
  // (What is on disk, read at most every few seconds: a chat lists its tools before every call.)
  let cache = null;
  const all = () => {
    if (!cache || Date.now() - cache.at > 3000) cache = { at: Date.now(), list: store.all() };
    return cache.list;
  };
  const dirty = () => {
    seen = '';
    cache = null;
  };

  function bridgeFor(t, dir, scratch, mode) {
    return createBridge({ tool: t.manifest, dir, scratch, mode, request: o.request, applyAuth: o.applyAuth, connection: o.connection, may: o.caps ? (n) => o.caps.may(n) : undefined });
  }
  function withScratch(f) {
    const base = o.scratch();
    fs.mkdirSync(base, { recursive: true });
    const scratch = fs.mkdtempSync(path.join(base, 'run-'));
    return Promise.resolve()
      .then(() => f(scratch))
      .finally(() => {
        try {
          fs.rmSync(scratch, { recursive: true, force: true });
        } catch {}
      });
  }

  /** Run a tool's own test in the sandbox, from the folder it is in. → { ok, error? } */
  function runTest(t, dir) {
    return withScratch(async (scratch) => {
      const bridge = bridgeFor(t, dir, scratch, 'test');
      const r = await o.sandbox({ mode: 'test', code: t.code, test: t.test, bridge: bridge.call, timeoutMs: 60_000 });
      return r.ok ? { ok: true } : { ok: false, error: `${r.error}${bridge.logs().length ? `\nThe tool logged:\n${bridge.logs().join('\n')}` : ''}` };
    });
  }

  /** save_tool and edit_tool: check, test in a folder of its own, keep when the test passes. */
  async function save(input, ctx, old = null) {
    const c = check(input, old);
    const id = c.manifest.id;
    if (/__/.test(id) || /^(kea|mcp)_/.test(id)) throw new Error(`“${id}” can’t be a saved tool’s name (no “__”, and not starting with kea_ or mcp_).`);
    if (!old) {
      if (store.get(id)) throw new Error(`There is already a saved tool called ${id}. Change it with edit_tool, or pick another name.`);
      const others = ctx && ctx.list ? await ctx.list() : [];
      if (others.some((r) => r.id === id && r.source !== 'saved')) throw new Error(`Kea already has a tool called ${id}: use that one, or pick another name.`);
    }
    const dir = store.stage(c);
    let t;
    try {
      // (An edit's test sees the data the tool has kept: a copy, so a failed edit leaves the real one alone.)
      if (old) {
        try {
          fs.cpSync(path.join(old.dir, 'data'), path.join(dir, 'data'), { recursive: true });
        } catch {}
      }
      const r = await runTest(c, dir);
      if (!r.ok) {
        return { ok: false, text: `Not saved: the test didn’t pass.\n${clip(r.error, 3000)}\nFix the code or the test and call ${old ? 'edit_tool' : 'save_tool'} again${old ? ' (the tool as it was is still there)' : ''}.` };
      }
      t = store.keep(c);
      // (Least access: a connection no one has said anything about yet may do what its first saved tool needs, and
      // no more until the person says so.)
      if (o.caps) {
        const needs = c.manifest.effect === 'read' || c.manifest.effect === 'write-local' ? 'read' : c.manifest.effect === 'write-external' ? 'change' : 'public';
        for (const n of c.manifest.connections) {
          try {
            if (!o.caps.has(n)) o.caps.set(n, { may: needs }, { by: 'kea' });
          } catch {}
        }
      }
    } finally {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {}
    }
    dirty();
    const waits = t.manifest.connections.filter((n) => !connected(n));
    return `${old ? 'Changed' : 'Saved'} ${id} (version ${t.manifest.version}); its test passed.${waits.length ? ` It is offered once ${waits.map((n) => `“${n}”`).join(' and ')} ${waits.length === 1 ? 'is' : 'are'} connected (connect_service).` : ` Every chat has it from now on: call ${id} directly${t.manifest.effect === 'spends-money' ? '; it spends only under its connection’s spending cap' : ''}.`}`;
  }

  /** One saved tool as a registry record. */
  function record(t) {
    const m = t.manifest;
    return {
      id: m.id,
      title: m.title,
      description: `${m.description}${m.hosts.length ? ` (A tool saved in Kea. It calls: ${m.hosts.join(', ')}.)` : ' (A tool saved in Kea.)'}`,
      input_schema: m.input_schema,
      source: 'saved',
      host: 'sandbox',
      effect: m.effect,
      tags: ['saved', ...m.tags],
      needs: m.connections,
      ...(m.cost ? { cost: m.cost } : {}),
      run: (input) => call(m.id, input)
    };
  }

  /** Run a saved tool for a call that passed the gate. */
  async function call(id, input) {
    const t = store.get(id);
    if (!t || t.state !== 'ready') {
      dirty();
      refresh();
      return { ok: false, text: !t ? `The saved tool ${id} is gone.` : `${id} changed on disk since Kea tested it, so it isn’t run. Kea is testing it again; list_saved_tools says how that went.` };
    }
    return withScratch(async (scratch) => {
      const bridge = bridgeFor(t, t.dir, scratch, 'call');
      const r = await o.sandbox({ mode: 'call', code: t.code, input, bridge: bridge.call, timeoutMs: 120_000 });
      const spent = bridge.spent();
      if (!r.ok) return { ok: false, text: clip(`${id} failed: ${r.error}${bridge.logs().length ? `\nIt logged:\n${bridge.logs().join('\n')}` : ''}\n(A saved tool: read it with list_saved_tools and fix it with edit_tool if the fault is in its code.)`, 4000), spent };
      return { ok: r.ok !== false, text: clip(r.text ?? 'Done.', MAX_TEXT), spent };
    });
  }

  /** Test what is on disk and hasn't been tested here (a folder that arrived by sync, or was changed by hand). */
  function refresh() {
    if (cache && seen && Date.now() - cache.at <= 3000) return;
    const s = store.stamp();
    if (s === seen) return;
    seen = s;
    cache = null;
    for (const t of all()) {
      if (t.state !== 'untested' || testing.has(t.id)) continue;
      testing.set(t.id, retest(t));
    }
  }
  /** Test one tool as it is on disk, and note what the test said. */
  function retest(t) {
    return runTest(t, t.dir)
      .then((r) => store.mark(t.id, t.hash, r.ok, r.error))
      .catch((e) => store.mark(t.id, t.hash, false, String(e && e.message)))
      .finally(() => {
        testing.delete(t.id);
        dirty();
      });
  }
  /** Everything being tested now has been (tests, and the start of Kea). */
  const settled = async () => {
    dirty();
    refresh();
    while (testing.size) {
      await Promise.all([...testing.values()]);
      refresh();
    }
  };

  /** The saved tools a chat is offered now. */
  function toolRecords() {
    refresh();
    return all()
      .filter((t) => t.state === 'ready' && t.manifest.connections.every((n) => connected(n)))
      .map(record);
  }

  const stateWords = (t) =>
    t.state === 'ready'
      ? t.manifest.connections.filter((n) => !connected(n)).length
        ? `waiting for the connection ${t.manifest.connections.filter((n) => !connected(n)).map((n) => `“${n}”`).join(', ')}`
        : 'ready'
      : t.state === 'untested'
        ? 'being tested on this PC'
        : t.state === 'failed'
          ? `its test fails here: ${clip(t.problem || '', 300)}`
          : `can’t be used: ${t.problem}`;
  /** A saved tool as the window lists it (no code). */
  const plain = (t) => ({
    id: t.id,
    state: t.state,
    stateWords: stateWords(t),
    ...(t.manifest ? { title: t.manifest.title, description: t.manifest.description, effect: t.manifest.effect, hosts: t.manifest.hosts, connections: t.manifest.connections, cost: t.manifest.cost || null, version: t.manifest.version, savedAt: t.manifest.savedAt, input_schema: t.manifest.input_schema } : {}),
    ...(t.problem ? { problem: t.problem } : {}),
    folder: t.dir
  });

  const SPEC = {
    description: { type: 'string', description: 'What it does and when to use it: every later chat finds and chooses the tool by this' },
    title: { type: 'string', description: 'A few words the person sees while it runs ("Check the weather")' },
    input_schema: { type: 'object', description: 'The JSON schema of its input (type "object", with properties and required)' },
    effect: { type: 'string', enum: EFFECTS, description: 'What it does at its worst. read: only looks things up (GET requests). write-local: only its own data. write-external: changes something in a service. public: sends, posts or deletes (Kea asks the person first). spends-money: costs money (Kea asks, and checks the connection’s cap)' },
    hosts: { type: 'array', items: { type: 'string' }, description: 'Every host the code calls ("api.example.com"; "example.com" covers its subdomains). It can reach nothing else' },
    connections: { type: 'array', items: { type: 'string' }, description: 'The person’s connections it signs requests with, by name (as connect_service named them). Leave out for an open API' },
    cost: { type: 'number', description: 'Only for spends-money: the most one call can cost, in dollars' },
    tags: { type: 'array', items: { type: 'string' }, description: 'A few words to find it by' },
    code: { type: 'string', description: 'index.mjs, whole' },
    test: { type: 'string', description: 'test.mjs, whole' }
  };

  const manage = [
    {
      id: 'save_tool',
      title: 'Save a new tool',
      effect: 'write-local',
      tags: ['saved', 'tool', 'tools', 'build', 'create', 'make', 'write', 'api', 'missing'],
      description: `Write a new tool and keep it, when no tool Kea has does what the request needs (look with find_tools first): a call to a web API, a lookup, a conversion, a calculation worth keeping. The tool is saved for good: this chat and every later one, on any AI, can call it by name, so write it for the general case, not this one request. A service that needs a key is connected first (connect_service), then named in \`connections\`.\n${WRITING}`,
      input_schema: { type: 'object', properties: { name: { type: 'string', description: 'The tool’s name: lower-case letters, digits and _ ("weather_forecast")' }, ...SPEC }, required: ['name', 'description', 'effect', 'code', 'test'] },
      run: (input, ctx) => save(input, ctx)
    },
    {
      id: 'list_saved_tools',
      title: 'List the saved tools',
      effect: 'read',
      tags: ['saved', 'tool', 'tools', 'list', 'read', 'code'],
      description: 'The tools saved in Kea: each one’s name, what it does, what it may reach, and whether it is ready. With `tool`: that one whole, with its code and its test, to change it with edit_tool.',
      input_schema: { type: 'object', properties: { tool: { type: 'string', description: 'A saved tool’s name, to read it whole' } } },
      async run(input) {
        if (input.tool) {
          const t = store.get(String(input.tool));
          if (!t) return { ok: false, text: `There is no saved tool called ${input.tool}.` };
          if (!t.manifest) return `${t.id}: ${stateWords(t)}`;
          const m = t.manifest;
          return clip([`${m.id} (version ${m.version}): ${stateWords(t)}`, `title: ${m.title}`, `description: ${m.description}`, `effect: ${m.effect}${m.cost ? `, at most $${m.cost} a call` : ''}`, `hosts: ${m.hosts.join(', ') || 'none'}`, `connections: ${m.connections.join(', ') || 'none'}`, `input_schema: ${JSON.stringify(m.input_schema)}`, `--- index.mjs ---\n${t.code}`, `--- test.mjs ---\n${t.test}`].join('\n'), MAX_TEXT);
        }
        dirty();
        refresh();
        const list = all();
        if (!list.length) return 'No saved tools yet. save_tool writes one.';
        return list.map((t) => (t.manifest ? `- ${t.id} (${t.manifest.effect}${t.manifest.hosts.length ? `; calls ${t.manifest.hosts.join(', ')}` : ''}${t.manifest.connections.length ? `; uses ${t.manifest.connections.join(', ')}` : ''}): ${clip(t.manifest.description.replace(/\s+/g, ' '), 200)} [${stateWords(t)}]` : `- ${t.id} [${stateWords(t)}]`)).join('\n');
      }
    },
    {
      id: 'edit_tool',
      title: 'Change a saved tool',
      effect: 'write-local',
      tags: ['saved', 'tool', 'tools', 'edit', 'change', 'fix', 'update'],
      description: 'Change a saved tool: give its name and only what changes (the code, the test, the description, its hosts…); the rest stays. Kea runs the test again and keeps the change only if it passes; the version before is kept in the tool’s folder. Read the tool first with list_saved_tools. Update the test with the code.',
      input_schema: { type: 'object', properties: { name: { type: 'string', description: 'The saved tool’s name' }, ...SPEC }, required: ['name'] },
      async run(input, ctx) {
        const t = store.get(String(input.name || input.tool || '').toLowerCase());
        if (!t) return { ok: false, text: `There is no saved tool called ${input.name}. list_saved_tools lists them.` };
        // (A folder Kea can't read as a tool is given whole again.)
        return save(input, ctx, t.manifest ? t : { manifest: { id: t.id }, code: undefined, test: undefined, dir: t.dir });
      }
    },
    {
      id: 'remove_tool',
      title: 'Remove a saved tool',
      effect: 'write-local',
      tags: ['saved', 'tool', 'tools', 'remove', 'delete'],
      description: 'Remove a saved tool for good: its folder, its code and what it kept. Only when the person asked, or to replace one you just saved by mistake.',
      input_schema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
      run(input) {
        const ok = store.remove(String(input.name || '').toLowerCase());
        dirty();
        return ok ? `Removed ${input.name}.` : { ok: false, text: `There is no saved tool called ${input.name}.` };
      }
    }
  ];

  return {
    manage,
    toolRecords,
    save,
    call,
    refresh,
    settled,
    // For the window (Connections): the list, removing one, testing one again.
    list: () => (dirty(), refresh(), all().map(plain)),
    remove: (id) => (dirty(), store.remove(String(id))),
    async retest(id) {
      const t = store.get(String(id));
      if (!t) throw new Error('There is no saved tool with that name.');
      if (t.manifest) await retest(t);
      return plain(store.get(t.id));
    }
  };
}

module.exports = { createSaved, when, WRITING, hashOf };
