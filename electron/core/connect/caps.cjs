// What each connection may do, and how much it may spend (docs/contracts/stage7.md, section 3).
//
// A connection is named as its saved key or sign-in is ("ElevenLabs key"). For each one Kea keeps:
//   may    the most a tool may do through it: "read" (look things up), "change" (make and edit things in that
//          service) or "public" (also send, post and delete; those still ask the person, as every public action).
//          Least access: the first saved tool that uses a connection sets it to what that tool needs (a tool that
//          only reads: "read"), and only the person's yes lets it do more afterwards (set_connection_access asks
//          them in the chat; Connections changes it directly). A connection nothing was said about, and no saved
//          tool uses, may do what it could before Stage 7: "public".
//   cap    where it can spend: { usd, per: "day" | "month" | "total" }. A hard limit, set once by the person. A
//          tool that spends money through a connection without a cap is refused; so is a call that would go over.
// The one gate asks here before every call (core/tools/gate.cjs), and a saved tool's bridge before every request it
// signs (core/tools/saved/bridge.cjs). No key or token is ever in this file.
// No Electron in createCaps: the file and the clock are handed in.
'use strict';
const fs = require('fs');
const path = require('path');

const MAY = ['read', 'change', 'public'];
const PER = ['day', 'month', 'total'];
const keyOf = (name) => String(name || '').trim().toLowerCase().slice(0, 80);
const money = (n) => (Math.round(n * 100) / 100).toFixed(2).replace(/\.00$/, '');
/** A cap in words: "$10 a month". */
const capWords = (cap) => (cap ? `$${money(cap.usd)}${cap.per === 'total' ? ' in all' : ` a ${cap.per}`}` : 'no cap');

function createCaps(o) {
  const now = o.now || (() => Date.now());
  let data = null;
  function load() {
    if (data) return data;
    try {
      const j = JSON.parse(fs.readFileSync(o.file, 'utf8'));
      data = j && typeof j === 'object' && !Array.isArray(j) ? j : {};
    } catch {
      data = {};
    }
    return data;
  }
  function save() {
    fs.mkdirSync(path.dirname(o.file), { recursive: true });
    const tmp = `${o.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, o.file);
    try {
      o.onChange?.();
    } catch {}
  }
  /** The period a cap counts in, as a key: today, this month, or always. */
  function period(per) {
    const d = new Date(now());
    const p = (n) => String(n).padStart(2, '0');
    return per === 'day' ? `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}` : per === 'month' ? `${d.getFullYear()}-${p(d.getMonth() + 1)}` : 'all';
  }
  const spentNow = (e) => (e && e.cap && e.spent && e.spent.period === period(e.cap.per) ? Number(e.spent.usd) || 0 : 0);

  /** One connection's limits as the window and the gate read them. */
  function get(name) {
    const e = load()[keyOf(name)];
    const cap = e && e.cap ? { usd: e.cap.usd, per: e.cap.per } : null;
    const spent = spentNow(e);
    return { name: (e && e.name) || String(name || '').trim(), may: e && MAY.includes(e.may) ? e.may : 'public', cap, spent, left: cap ? Math.max(0, cap.usd - spent) : null, capSetAt: (e && e.capSetAt) || null, last: (e && e.last) || [] };
  }
  const list = () => Object.keys(load()).sort().map((k) => get(k));
  /** Whether anything was ever said about this connection. */
  const has = (name) => keyOf(name) in load();
  const may = (name) => get(name).may;
  /** Dollars left under the cap; null when the connection has none. */
  const left = (name) => get(name).left;

  /**
   * Set what a connection may do, or its cap. `by`: "person" (Connections, or their yes in the chat) may set anything;
   * "ai" may only lower `may` and can never set or change a cap.
   */
  function set(name, change = {}, { by = 'person' } = {}) {
    const k = keyOf(name);
    if (!k) throw new Error('Which connection?');
    const all = load();
    const e = { ...(all[k] || { name: String(name).trim().slice(0, 80) }) };
    if (change.may !== undefined) {
      if (!MAY.includes(change.may)) throw new Error(`What a connection may do is one of: ${MAY.join(', ')}.`);
      const cur = MAY.includes(e.may) ? e.may : 'public';
      // (Kea's own code lowers what a new connection may do to what it was connected for; only the person raises it.)
      if (by !== 'person' && MAY.indexOf(change.may) > MAY.indexOf(cur)) throw new Error('Only the person can let a connection do more, in Connections.');
      e.may = change.may;
    }
    if (change.cap !== undefined) {
      if (by !== 'person') throw new Error('Only the person sets a spending cap.');
      if (change.cap === null) {
        delete e.cap;
        delete e.capSetAt;
        delete e.spent;
      } else {
        const usd = Number(change.cap.usd);
        const per = change.cap.per || 'month';
        if (!Number.isFinite(usd) || usd <= 0 || usd > 100_000) throw new Error('A spending cap is an amount in dollars above 0.');
        if (!PER.includes(per)) throw new Error(`A cap counts per ${PER.join(', ')}.`);
        // (What was spent in the period so far still counts when the cap itself changes.)
        if (e.cap && e.cap.per !== per) delete e.spent;
        e.cap = { usd: Math.round(usd * 100) / 100, per };
        e.capSetAt = now();
      }
    }
    all[k] = e;
    save();
    return get(k);
  }

  /** Count what a call spent. Never throws: the call already happened. */
  function spend(name, usd, tool = '') {
    const k = keyOf(name);
    const amount = Number(usd);
    const all = load();
    const e = all[k];
    if (!e || !e.cap || !Number.isFinite(amount) || amount <= 0) return get(k);
    const p = period(e.cap.per);
    e.spent = { period: p, usd: Math.round(((e.spent && e.spent.period === p ? Number(e.spent.usd) || 0 : 0) + amount) * 10000) / 10000 };
    e.last = [...(e.last || []), { at: now(), usd: amount, tool: String(tool).slice(0, 64) }].slice(-20);
    try {
      save();
    } catch {}
    return get(k);
  }

  /** Forget a connection's limits (it was removed). */
  function remove(name) {
    const all = load();
    if (!(keyOf(name) in all)) return false;
    delete all[keyOf(name)];
    save();
    return true;
  }

  return { get, list, has, may, left, set, spend, remove };
}

// ---------- In Kea (the main process) ----------
let here = null;
let listeners = [];
function main() {
  if (!here) {
    const { app } = require('electron');
    here = createCaps({ file: path.join(app.getPath('userData'), 'core', 'connection-limits.json'), onChange: () => listeners.forEach((f) => f()) });
  }
  return here;
}

/** The tools the AI has for limits: what each connection may do, and asking the person for a spending cap. */
function records(caps, o = {}) {
  const names = o.connections || (() => []);
  return [
    {
      id: 'connection_limits',
      title: 'Check what connections may do',
      effect: 'read',
      tags: ['connection', 'connections', 'limits', 'cap', 'spending', 'access'],
      description: 'What each of the person’s connections may do through Kea’s tools (read; change; also send, post and delete) and, where one can spend money, its spending cap and what is left of it. Look here when a tool was refused for a connection’s limits, before telling the person what to change.',
      input_schema: { type: 'object', properties: { connection: { type: 'string', description: 'One connection by name (default: all)' } } },
      run(input) {
        const all = input.connection ? [caps.get(input.connection)] : [...new Map([...names().map((n) => caps.get(n)), ...caps.list()].map((c) => [keyOf(c.name), c])).values()];
        if (!all.length) return 'No connections yet.';
        return all.map((c) => `- ${c.name}: may ${c.may === 'read' ? 'only read' : c.may === 'change' ? 'read and change things' : 'read, change, and (asking first) send, post and delete'}; ${c.cap ? `spending cap ${capWords(c.cap)}, $${money(c.left)} left` : 'no spending cap, so it can’t spend'}`).join('\n');
      }
    },
    {
      id: 'set_connection_access',
      title: 'Let a connection do more',
      // (The gate asks the person, and refuses with no one to ask: what a connection may do is theirs to say.)
      effect: 'public',
      tags: ['connection', 'connections', 'access', 'limit', 'allow', 'permission'],
      description: 'Ask the person to change what one of their connections may do through Kea’s tools: "read" (look things up), "change" (also make and edit things in that service) or "public" (also send, post and delete, each still asked about). Use it when a tool was refused because its connection may only read or only change things, and the person’s request needs more. Kea shows them the question; nothing changes without their yes.',
      input_schema: { type: 'object', properties: { connection: { type: 'string', description: 'The connection’s name' }, may: { type: 'string', enum: MAY } }, required: ['connection', 'may'] },
      run(input) {
        const c = caps.set(input.connection, { may: input.may }, { by: 'person' });
        return `Set: “${c.name}” may now ${c.may === 'read' ? 'only read' : c.may === 'change' ? 'read and change things' : 'read, change, and (asking first) send, post and delete'}.`;
      }
    },
    {
      id: 'set_spending_cap',
      title: 'Set a spending cap',
      // (The gate asks the person every time, and refuses with no one to ask: the cap is theirs to set.)
      effect: 'spends-money',
      tags: ['connection', 'connections', 'cap', 'spending', 'money', 'limit'],
      description: 'Ask the person to set the spending cap of a connection that has none: the most its tools may spend in a day, a month or in all. Kea shows them the question; nothing is set without their yes. A tool that spends money is refused until its connection has a cap. Suggest a small amount that covers what they asked for. A cap that exists is changed only by the person, in Connections.',
      input_schema: { type: 'object', properties: { connection: { type: 'string', description: 'The connection’s name' }, usd: { type: 'number', description: 'Dollars' }, per: { type: 'string', enum: PER, description: 'What the amount is for (default month)' } }, required: ['connection', 'usd'] },
      run(input) {
        const cur = caps.get(input.connection);
        if (cur.cap) return { ok: false, text: `“${cur.name}” already has a spending cap of ${capWords(cur.cap)} ($${money(cur.left)} left). Only the person changes it, in Connections.` };
        const c = caps.set(input.connection, { cap: { usd: input.usd, per: input.per || 'month' } }, { by: 'person' });
        return `Set: “${c.name}” may spend up to ${capWords(c.cap)}.`;
      }
    }
  ];
}

function register(o = {}) {
  const { ipcMain } = require('electron');
  const { handleApp } = require('../ipc/ipcGuard.cjs');
  const wrap = (f) => async (_e, ...a) => {
    try {
      return { ok: true, value: await f(...a) };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  };
  const names = () => {
    try {
      return require('./credentials.cjs').list().map((c) => c.name);
    } catch {
      return [];
    }
  };
  // (Every connection there is, also the ones nothing was said about yet.)
  const all = () => [...new Map([...names().map((n) => main().get(n)), ...main().list()].map((c) => [keyOf(c.name), c])).values()];
  handleApp(ipcMain, 'connLimits:list', wrap(() => all()));
  handleApp(ipcMain, 'connLimits:get', wrap((name) => main().get(name)));
  // (From Kea's own window: the person, in Connections.)
  handleApp(ipcMain, 'connLimits:set', wrap((name, change) => main().set(name, change || {}, { by: 'person' })));
  listeners.push(() => {
    const w = o.getWindow?.();
    if (w && !w.isDestroyed()) w.webContents.send('connLimits:event', { type: 'changed' });
  });
  require('../tools/index.cjs').registry.add('connection-limits', records(main(), { connections: names }), { tags: ['connection'] });
}

module.exports = { createCaps, records, register, main, keyOf, capWords, money, MAY, PER };
