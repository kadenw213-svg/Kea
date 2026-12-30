// The local channel between the service and the MCP servers Claude Code starts (plugin/server/bridge.cjs).
// - A named pipe on this PC, one line of JSON per message: { id, method, params } asks, { id, result } or
//   { id, error } answers. Either side may ask: the service asks the bridge to put an approval in front of the person.
// - The first message must be `hello` with the per-user secret (service.json, readable by this Windows user only).
//   A connection that says anything else first, or the wrong secret, is closed.
'use strict';
const net = require('net');
const crypto = require('crypto');

const PROTOCOL = 1;

/** Line-delimited JSON over a socket, asks and answers in both directions. `handle(method, params)` answers asks. */
function wire(socket, handle) {
  let buf = '';
  let nextId = 1;
  const waiting = new Map();
  const closed = [];
  let dead = false;
  const write = (m) => {
    if (!dead) socket.write(`${JSON.stringify(m)}\n`);
  };
  socket.setEncoding('utf8');
  socket.on('data', (chunk) => {
    buf += chunk;
    for (let i = buf.indexOf('\n'); i !== -1; i = buf.indexOf('\n')) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      let m = null;
      try {
        m = JSON.parse(line);
      } catch {}
      if (!m) continue;
      if (m.method) {
        Promise.resolve()
          .then(() => handle(m.method, m.params || {}))
          .then(
            (result) => m.id !== undefined && write({ id: m.id, result: result === undefined ? null : result }),
            (e) => m.id !== undefined && write({ id: m.id, error: { message: String((e && e.message) || e) } })
          );
      } else if (waiting.has(m.id)) {
        const w = waiting.get(m.id);
        waiting.delete(m.id);
        clearTimeout(w.timer);
        if (m.error) w.reject(new Error(String(m.error.message || 'failed')));
        else w.resolve(m.result);
      }
    }
  });
  const end = () => {
    if (dead) return;
    dead = true;
    for (const w of waiting.values()) {
      clearTimeout(w.timer);
      w.reject(new Error('The connection to Kea closed.'));
    }
    waiting.clear();
    for (const f of closed) f();
  };
  socket.on('close', end);
  socket.on('error', end);
  return {
    request(method, params = {}, ms = 0) {
      if (dead) return Promise.reject(new Error('The connection to Kea closed.'));
      return new Promise((resolve, reject) => {
        const id = nextId++;
        const timer = ms ? setTimeout(() => waiting.delete(id) && reject(new Error('No answer in time.')), ms) : null;
        waiting.set(id, { resolve, reject, timer });
        write({ id, method, params });
      });
    },
    onClose: (f) => closed.push(f),
    close: () => socket.destroy(),
    get closed() {
      return dead;
    }
  };
}

const sameSecret = (a, b) => {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
};

/**
 * Listen on `pipe`. `hello(params)` → what the bridge is told back. `handle(method, params, conn)` answers its asks;
 * `conn` is { request, caps, client, onClose }. → { close() }.
 */
function serve({ pipe, token, hello, handle }) {
  const conns = new Set();
  const server = net.createServer((socket) => {
    let conn = null;
    const w = wire(socket, async (method, params) => {
      if (!conn) {
        if (method !== 'hello' || !sameSecret(params.token, token)) {
          setImmediate(() => socket.destroy());
          throw new Error('Kea didn’t recognise this program.');
        }
        conn = { request: w.request, onClose: w.onClose, close: w.close, caps: params.caps || {}, client: String(params.client || '') };
        conns.add(conn);
        w.onClose(() => conns.delete(conn));
        return { protocol: PROTOCOL, ...(await hello(params, conn)) };
      }
      return handle(method, params, conn);
    });
    // (A program that connects and says nothing is dropped.)
    const t = setTimeout(() => !conn && socket.destroy(), 5000);
    w.onClose(() => clearTimeout(t));
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(pipe, () =>
      resolve({
        conns,
        close: () =>
          new Promise((r) => {
            server.close(() => r());
            for (const c of [...conns]) c.close();
          })
      })
    );
  });
}

module.exports = { serve, wire, PROTOCOL };
