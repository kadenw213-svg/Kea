// A stand-in for the places the AI programs are downloaded from (electron/core/engine/install.cjs), on 127.0.0.1:
// Anthropic's download service, OpenAI's GitHub releases, the npm registry, Google's Antigravity release list and
// nodejs.org, each in the shape the real one answers in. The "programs" are small stand-in files (Gemini CLI's is a
// real script that answers --version). Never a real download.
//
//   start({ corrupt, dropAfter, failFirst, gone, blocked, broken, agyUrl }) → { base, sources, versions, bodies, hits,
//     release(id, version, { broken }), set(options), close }
//   corrupt    [ids]: the file served isn't the one the checksum is for
//   dropAfter  { id: bytes }: the first download of the file breaks off after that many bytes
//   failFirst  { id: n }: the first n requests for the id's list answer 503
//   gone       [ids]: 404 for everything of the id (the maker moved it)
//   blocked    [ids]: 403 for everything of the id (a filter in the way)
//   broken     { id: [versions] }: those versions "don't start"
'use strict';
const http = require('http');
const zlib = require('zlib');
const crypto = require('crypto');

/** A .tar.gz of [{ name, data }] (ustar; a long name as GNU tar writes it). */
function tgz(entries) {
  const blocks = [];
  const header = (name, size, type) => {
    const h = Buffer.alloc(512);
    h.write(name.slice(0, 100), 0, 'utf8');
    h.write('0000644\0', 100);
    h.write('0000000\0', 108);
    h.write('0000000\0', 116);
    h.write(size.toString(8).padStart(11, '0') + '\0', 124);
    h.write('00000000000\0', 136);
    h.write('        ', 148);
    h.write(type, 156);
    h.write('ustar\0' + '00', 257);
    let sum = 0;
    for (const b of h) sum += b;
    h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
    return h;
  };
  const body = (data) => {
    const d = Buffer.from(data);
    return [d, Buffer.alloc((512 - (d.length % 512)) % 512)];
  };
  for (const e of entries) {
    const data = Buffer.from(e.data ?? '');
    if (Buffer.byteLength(e.name) > 100) {
      const long = Buffer.from(`${e.name}\0`);
      blocks.push(header('././@LongLink', long.length, 'L'), ...body(long));
    }
    blocks.push(header(e.name, data.length, '0'), ...body(data));
  }
  blocks.push(Buffer.alloc(1024));
  return zlib.gzipSync(Buffer.concat(blocks));
}

const IDS = ['claude-code', 'codex', 'gemini-cli', 'antigravity', 'node'];
const pad = (text) => Buffer.from(`${text}\n${'#'.repeat(20000)}\n`);

function start(options = {}) {
  let o = { corrupt: [], dropAfter: {}, failFirst: {}, gone: [], blocked: [], broken: {}, ...options };
  const versions = Object.fromEntries(IDS.map((id) => [id, id === 'node' ? '24.1.0' : '1.0.0']));
  const bodies = {};
  const files = {}; // id -> version -> Buffer
  const hits = [];
  const dropped = new Set();
  const failed = {};
  let base = '';
  const build = (id, version) => {
    const bad = (o.broken[id] || []).includes(version) ? ' BROKEN' : '';
    let buf;
    if (id === 'codex')
      buf = tgz([
        { name: 'bin/codex.exe', data: pad(`stand-in codex version=${version}${bad}`) },
        { name: 'bin/codex-code-mode-host.exe', data: 'stand-in' },
        { name: 'codex-path/rg.exe', data: 'stand-in' },
        { name: 'codex-package.json', data: JSON.stringify({ version }) }
      ]);
    else if (id === 'gemini-cli')
      buf = tgz([
        { name: 'package/package.json', data: JSON.stringify({ name: '@google/gemini-cli', version }) },
        { name: 'package/bundle/gemini.js', data: bad ? 'process.exit(1);\n' : `if (process.argv.includes('--version')) console.log(${JSON.stringify(version)});\n` }
      ]);
    else buf = pad(`stand-in ${id} version=${version}${bad}`);
    (files[id] ||= {})[version] = buf;
    bodies[id] = buf;
    return buf;
  };
  for (const id of IDS) build(id, versions[id]);
  const hash = (buf, alg, enc = 'hex') => crypto.createHash(alg).update(buf).digest(enc);

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, base);
    const p = url.pathname;
    const id = { claude: 'claude-code', codex: 'codex', gemini: 'gemini-cli', agy: 'antigravity', node: 'node' }[p.split('/')[1]];
    hits.push({ url: p, range: String(req.headers.range || ''), agent: String(req.headers['user-agent'] || '') });
    const text = (status, body, type = 'text/plain') => res.writeHead(status, { 'content-type': type }).end(body);
    if (!id) return text(404, 'no');
    if (o.gone.includes(id)) return text(404, 'gone');
    if (o.blocked.includes(id)) return text(403, 'blocked');
    const v = versions[id];
    /** Serve one of the stand-in files, with ranges, and the faults asked for. */
    const file = (buf) => {
      const body = o.corrupt.includes(id) ? Buffer.concat([buf.subarray(0, buf.length - 6), Buffer.from('WRONG!')]) : buf;
      const m = /^bytes=(\d+)-$/.exec(String(req.headers.range || ''));
      const from = m ? Math.min(Number(m[1]), body.length) : 0;
      if (m && from >= body.length) return res.writeHead(416).end();
      const part = body.subarray(from);
      res.writeHead(m ? 206 : 200, { 'content-type': 'application/octet-stream', 'content-length': part.length, 'accept-ranges': 'bytes', ...(m ? { 'content-range': `bytes ${from}-${body.length - 1}/${body.length}` } : {}) });
      const stop = o.dropAfter[id];
      if (stop && !dropped.has(id) && !m) {
        dropped.add(id);
        res.write(part.subarray(0, stop), () => setTimeout(() => res.destroy(), 30));
        return;
      }
      res.end(part);
    };
    const list = () => {
      failed[id] = (failed[id] || 0) + 1;
      return failed[id] <= (o.failFirst[id] || 0);
    };
    if (id === 'claude-code') {
      if (p === '/claude/latest') return list() ? text(503, 'busy') : text(200, `${v}\n`);
      if (p === `/claude/${v}/manifest.json`) return text(200, JSON.stringify({ version: v, platforms: { 'win32-x64': { binary: 'claude.exe', checksum: hash(files[id][v], 'sha256'), size: files[id][v].length }, 'win32-arm64': { binary: 'claude.exe', checksum: hash(files[id][v], 'sha256'), size: files[id][v].length } } }), 'application/json');
      if (p === `/claude/${v}/win32-x64/claude.exe`) return file(files[id][v]);
    }
    if (id === 'codex') {
      const tag = `rust-v${v}`;
      const name = 'codex-package-x86_64-pc-windows-msvc.tar.gz';
      if (p === '/codex/releases/latest') return list() ? text(503, 'busy') : res.writeHead(302, { location: `/codex/releases/tag/${tag}` }).end();
      if (p === `/codex/releases/tag/${tag}`) return text(200, `<html><title>${v}</title></html>`, 'text/html');
      if (p === `/codex/releases/download/${tag}/codex-package_SHA256SUMS`) return text(200, `${'0'.repeat(64)}  codex-package-aarch64-apple-darwin.tar.gz\n${hash(files[id][v], 'sha256')}  ${name}\n`);
      if (p === `/codex/releases/download/${tag}/${name}`) return file(files[id][v]);
    }
    if (id === 'gemini-cli') {
      if (p === '/gemini/latest') return list() ? text(503, 'busy') : text(200, JSON.stringify({ name: '@google/gemini-cli', version: v, dist: { tarball: `${base}/gemini/-/gemini-cli-${v}.tgz`, integrity: `sha512-${hash(files[id][v], 'sha512', 'base64')}` } }), 'application/json');
      if (p === `/gemini/-/gemini-cli-${v}.tgz`) return file(files[id][v]);
    }
    if (id === 'antigravity') {
      if (p === '/agy/manifests/windows_amd64.json') return list() ? text(503, 'busy') : text(200, JSON.stringify({ version: v, url: o.agyUrl || `${base}/agy/files/${v}/agy.exe`, sha512: hash(files[id][v], 'sha512') }), 'application/json');
      if (p === `/agy/files/${v}/agy.exe`) return file(files[id][v]);
    }
    if (id === 'node') {
      if (p === '/node/latest-v24.x/SHASUMS256.txt') return list() ? text(503, 'busy') : text(200, `${'1'.repeat(64)}  node-v${v}-win-x64.zip\n${hash(files[id][v], 'sha256')}  win-arm64/node.exe\n${hash(files[id][v], 'sha256')}  win-x64/node.exe\n`);
      if (p === `/node/v${v}/win-x64/node.exe`) return file(files[id][v]);
    }
    return text(404, 'no such file');
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      base = `http://127.0.0.1:${server.address().port}`;
      resolve({
        base,
        sources: { 'claude-code': `${base}/claude`, codex: `${base}/codex/releases`, 'gemini-cli': `${base}/gemini`, antigravity: `${base}/agy`, node: `${base}/node` },
        versions,
        bodies,
        hits,
        /** The maker publishes a new version. */
        release(id, version, { broken = false } = {}) {
          if (broken) o.broken = { ...o.broken, [id]: [...(o.broken[id] || []), version] };
          versions[id] = version;
          build(id, version);
        },
        set: (more) => (o = { ...o, ...more }),
        close: () => server.close()
      });
    });
  });
}

module.exports = { start, tgz };
