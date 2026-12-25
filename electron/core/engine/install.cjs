// The AI programs Kea runs on (Claude Code, Codex, Gemini CLI, Antigravity CLI), installed by Kea itself: no terminal,
// no administrator rights, nothing for the person to do. Each program is fetched the way its maker publishes it for
// Windows, checked against the maker's own checksum, and kept in a folder of Kea's own for this Windows user:
//
//   %LOCALAPPDATA%\Kea\engines\<engine>\<version>\…     the program
//   %LOCALAPPDATA%\Kea\engines\<engine>\state.json      which version is in use, the one before it, where it came from
//   %LOCALAPPDATA%\Kea\engines\downloads\               a download under way (carried on after a dropped connection)
//
// Where each one comes from (checked 2026-12-24):
//   - Claude Code: Anthropic's own download service, the one its installer script (claude.ai/install.ps1) reads:
//     downloads.claude.ai/claude-code-releases/<version>/manifest.json gives the SHA-256 of claude.exe.
//   - Codex: OpenAI's GitHub releases (github.com/openai/codex): codex-package-<platform>.tar.gz, with the SHA-256
//     from the release's own codex-package_SHA256SUMS.
//   - Gemini CLI: Google publishes it as the npm package @google/gemini-cli only. Its bundle needs nothing else, so
//     Kea takes the package file from registry.npmjs.org (SHA-512 from the registry): no npm, no package scripts run.
//     It is a script, and an installed Kea can't run as Node itself (its RunAsNode fuse is off: scripts/fuses.cjs), so
//     Kea also keeps Node's own node.exe from nodejs.org (SHA-256 from that version's SHASUMS256.txt) to run it with.
//   - Antigravity CLI: Google's own release list, the one its installer script (antigravity.google/cli/install.ps1)
//     reads: <list>/manifests/windows_amd64.json gives the address and the SHA-512 of agy.exe.
// Kea never runs a maker's installer script and never runs the programs' own "install" commands: those change the
// person's PATH and shell profile. Nothing outside Kea's folder is written.
//
// A copy the person installed themselves is never touched: Kea's engines look for Kea's copy first (own()), then
// theirs, and install() does nothing when either is there (the engines decide; see setup.cjs). Updates are for Kea's
// copies only (update()): the new version goes in beside the old one, is tried, and the old one comes back if the new
// one doesn't pass.
//
// Pure Node (no Electron needed), so the tests run it against a stand-in download server: create({ dir, sources,
// allowLocal, fetch, run }).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { spawn } = require('child_process');

const ENGINES = {
  'claude-code': { name: 'Claude Code', maker: 'Anthropic', link: 'https://code.claude.com/docs/en/setup', mb: 340 },
  codex: { name: 'Codex', maker: 'OpenAI', link: 'https://developers.openai.com/codex/cli', mb: 700 },
  'gemini-cli': { name: 'Gemini CLI', maker: 'Google', link: 'https://github.com/google-gemini/gemini-cli#installation', mb: 160 },
  antigravity: { name: 'Antigravity', maker: 'Google', link: 'https://antigravity.google/docs/cli/install', mb: 340 },
  // (Not an engine: what runs Gemini CLI, which is a script. An installed Kea can't run scripts as Node itself.)
  node: { name: 'Node.js', maker: 'the Node.js project', link: 'https://nodejs.org/en/download', mb: 90 }
};
const SOURCES = {
  'claude-code': 'https://downloads.claude.ai/claude-code-releases',
  codex: 'https://github.com/openai/codex/releases',
  'gemini-cli': 'https://registry.npmjs.org/@google/gemini-cli',
  antigravity: 'https://antigravity-cli-auto-updater-974169037036.us-central1.run.app',
  node: 'https://nodejs.org/dist'
};
// The Node.js line Kea takes (a long-term one; Gemini CLI needs 20 or later).
const NODE_LINE = 'latest-v24.x';
// Where a download may end up after the maker's own redirects (the host, or a parent of it).
const HOSTS = {
  'claude-code': ['downloads.claude.ai'],
  codex: ['github.com', 'githubusercontent.com'],
  'gemini-cli': ['registry.npmjs.org'],
  antigravity: ['antigravity-cli-auto-updater-974169037036.us-central1.run.app', 'storage.googleapis.com', 'antigravity.google', 'dl.google.com'],
  node: ['nodejs.org']
};
const VERSION = /^\d+\.\d+\.\d+(?:[-+][\w.]+)?$/;
const UA = 'Kea';

/** What went wrong, in words for the person. `kind`: offline, blocked, changed, checksum, disk, broken, unsupported. */
class InstallError extends Error {
  constructor(kind, id, detail = '') {
    const e = ENGINES[id] || { name: 'The program', maker: 'its maker', link: '' };
    const words = {
      offline: `Kea couldn’t reach ${e.maker} to get ${e.name}. Check the internet connection, then try again.`,
      blocked: `This PC or its network stopped Kea from getting ${e.name} (a firewall, an antivirus or a work policy can do that). Try again on another network, or ask whoever looks after this PC.`,
      changed: `${e.maker} changed how ${e.name} is downloaded, and this Kea doesn’t know the new way yet. Update Kea and try again.`,
      checksum: `The download of ${e.name} didn’t match ${e.maker}’s own checksum, so Kea threw it away. Try again.`,
      disk: `There isn’t enough room on this PC for ${e.name}. ${detail}`.trim(),
      broken: `${e.name} was downloaded but wouldn’t start on this PC. An antivirus may have blocked it.`,
      unsupported: `Kea can only install ${e.name} by itself on Windows for now.`
    };
    super(words[kind] || words.broken);
    this.kind = kind;
    this.engine = id;
    this.link = e.link;
    this.detail = String(detail || '');
  }
}

// Which version is newer: -1, 0 or 1. The numbers first ("1.10.0" is above "1.9.9"). With the same numbers, a
// release is above its own pre-release ("1.2.3" is above "1.2.3-beta"), and two pre-releases go by their parts.
// What follows a "+" is a build's label and never counts.
const cmp = (a, b) => {
  const parts = (v) => {
    const [core, ...pre] = String(v).trim().replace(/^v/i, '').split('+')[0].split('-');
    const each = (s) => s.split('.').filter((x) => x !== '').map((x) => (/^\d+$/.test(x) ? Number(x) : x));
    return { core: each(core), pre: each(pre.join('-')) };
  };
  const run = (pa, pb, missing) => {
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const x = pa[i] ?? missing;
      const y = pb[i] ?? missing;
      if (x === y) continue;
      if (x === undefined) return -1;
      if (y === undefined) return 1;
      if (typeof x === 'number' && typeof y === 'number') return x < y ? -1 : 1;
      // (A number is below a word, as in "1.0.0-1" and "1.0.0-rc".)
      if (typeof x !== typeof y) return typeof x === 'number' ? -1 : 1;
      return String(x) < String(y) ? -1 : 1;
    }
    return 0;
  };
  const x = parts(a);
  const y = parts(b);
  const core = run(x.core, y.core, 0);
  if (core) return core;
  if (!x.pre.length || !y.pre.length) return x.pre.length ? -1 : y.pre.length ? 1 : 0;
  return run(x.pre, y.pre, undefined);
};
const isFile = (f) => {
  try {
    return fs.statSync(f).isFile();
  } catch {
    return false;
  }
};
const sizeOf = (f) => {
  try {
    return fs.statSync(f).size;
  } catch {
    return 0;
  }
};
const rm = (f) => {
  try {
    fs.rmSync(f, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
    return !fs.existsSync(f);
  } catch {
    return false;
  }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A file's hash, read in pieces. */
function hashFile(file, alg) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash(alg);
    fs.createReadStream(file)
      .on('data', (d) => h.update(d))
      .on('error', reject)
      .on('end', () => resolve(h.digest('hex')));
  });
}

/**
 * Unpack a .tar.gz into `dest` (regular files and folders only; links and anything that would land outside `dest`
 * are left out). `strip`: how many leading folders of each name to drop (an npm package file has "package/").
 */
function untar(file, dest, strip = 0) {
  return new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0);
    let cur = null; // { fd, left, pad }
    let longName = '';
    let meta = null; // { left, pad, chunks, kind }
    let ended = false;
    const root = path.resolve(dest);
    const fail = (e) => {
      if (ended) return;
      ended = true;
      try {
        if (cur && cur.fd != null) fs.closeSync(cur.fd);
      } catch {}
      reject(e);
    };
    const target = (name) => {
      const parts = String(name).replace(/\\/g, '/').split('/').filter((p) => p && p !== '.');
      const kept = parts.slice(strip);
      // (No way up, and no drive or stream name.)
      if (!kept.length || kept.some((p) => p === '..' || p.includes(':'))) return '';
      const out = path.resolve(root, ...kept);
      return out === root || out.startsWith(root + path.sep) ? out : '';
    };
    const str = (b, from, len) => {
      const s = b.subarray(from, from + len);
      const z = s.indexOf(0);
      return s.subarray(0, z < 0 ? len : z).toString('utf8');
    };
    const step = () => {
      for (;;) {
        if (meta) {
          const take = Math.min(meta.left, buf.length);
          if (take) {
            meta.chunks.push(buf.subarray(0, take));
            buf = buf.subarray(take);
            meta.left -= take;
          }
          if (meta.left) return;
          if (buf.length < meta.pad) return;
          buf = buf.subarray(meta.pad);
          const text = Buffer.concat(meta.chunks).toString('utf8');
          if (meta.kind === 'L') longName = text.replace(/\0+$/, '');
          else {
            const m = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(text);
            if (m && meta.kind === 'x') longName = m[1];
          }
          meta = null;
          continue;
        }
        if (cur) {
          const take = Math.min(cur.left, buf.length);
          if (take) {
            if (cur.fd != null) fs.writeSync(cur.fd, buf, 0, take);
            buf = buf.subarray(take);
            cur.left -= take;
          }
          if (cur.left) return;
          if (buf.length < cur.pad) return;
          buf = buf.subarray(cur.pad);
          if (cur.fd != null) fs.closeSync(cur.fd);
          cur = null;
          continue;
        }
        if (buf.length < 512) return;
        const h = buf.subarray(0, 512);
        buf = buf.subarray(512);
        if (h.every((b) => b === 0)) continue;
        const size = parseInt(str(h, 124, 12).trim() || '0', 8) || 0;
        const pad = (512 - (size % 512)) % 512;
        const type = String.fromCharCode(h[156] || 48);
        if (type === 'L' || type === 'x' || type === 'g') {
          meta = { left: size, pad, chunks: [], kind: type };
          continue;
        }
        const prefix = str(h, 345, 155);
        const name = longName || (prefix ? `${prefix}/` : '') + str(h, 0, 100);
        longName = '';
        const out = target(name);
        if (type === '5') {
          if (out) fs.mkdirSync(out, { recursive: true });
          cur = { fd: null, left: size, pad };
        } else if ((type === '0' || type === '\0' || type === '7') && out) {
          fs.mkdirSync(path.dirname(out), { recursive: true });
          cur = { fd: fs.openSync(out, 'w'), left: size, pad };
        } else cur = { fd: null, left: size, pad };
      }
    };
    fs.createReadStream(file)
      .on('error', fail)
      .pipe(zlib.createGunzip())
      .on('error', fail)
      .on('data', (d) => {
        if (ended) return;
        buf = buf.length ? Buffer.concat([buf, d]) : d;
        try {
          step();
        } catch (e) {
          fail(e);
        }
      })
      .on('end', () => {
        if (ended) return;
        ended = true;
        if (cur || meta) return reject(new Error('The archive ends early.'));
        resolve();
      });
  });
}

/** Run a program for a moment and collect what it says: { code, out }. Never throws. */
function runShort(cmd, args, { env, ms = 30000, cwd } = {}) {
  return new Promise((resolve) => {
    let out = '';
    let child;
    try {
      child = spawn(cmd[0], [...cmd.slice(1), ...args], { windowsHide: true, env: env || process.env, cwd });
    } catch (e) {
      return resolve({ code: -1, out: String(e.message), error: e });
    }
    const t = setTimeout(() => child.kill(), ms);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('error', (e) => {
      clearTimeout(t);
      resolve({ code: -1, out: String(e.message), error: e });
    });
    child.on('close', (code) => {
      clearTimeout(t);
      resolve({ code, out });
    });
    try {
      child.stdin.end();
    } catch {}
  });
}

function defaultDir() {
  let packaged = false;
  try {
    packaged = !!require('electron').app?.isPackaged;
  } catch {}
  // (KEA_ENGINES_DIR: Kea's own checks and development copies put the programs somewhere else. Never an installed Kea.)
  if (!packaged && process.env.KEA_ENGINES_DIR) return path.resolve(process.env.KEA_ENGINES_DIR);
  return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Kea', 'engines');
}
function defaultFetch() {
  // Electron's own fetch goes through Windows' proxy and certificate settings (a work PC); Node's doesn't.
  try {
    const e = require('electron');
    if (e.app && e.app.isReady() && e.net && typeof e.net.fetch === 'function') return (u, o) => e.net.fetch(u, o);
  } catch {}
  return (u, o) => fetch(u, o);
}

/**
 * An installer. `o` (all optional; the tests set them):
 *   dir          the engines folder
 *   sources      { <engine>: base address } in place of the makers' own
 *   allowLocal   take http://127.0.0.1 addresses (a stand-in server)
 *   fetch        (url, init) → Response
 *   run          (cmd, args, { env }) → { code, out }
 *   platform, arch
 *   tries        how many times a dropped download is carried on (4)
 */
function create(o = {}) {
  const dir = () => o.dir || defaultDir();
  const platform = o.platform || process.platform;
  const arch = o.arch || process.arch;
  const run = o.run || runShort;
  const base = (id) => String((o.sources && o.sources[id]) || SOURCES[id]).replace(/\/+$/, '');
  const tries = o.tries || 4;
  const wait = o.wait || sleep;

  // ---------- The network ----------
  const okUrl = (id, url) => {
    let u;
    try {
      u = new URL(url);
    } catch {
      return false;
    }
    if (o.allowLocal && u.protocol === 'http:' && u.hostname === '127.0.0.1') return true;
    if (u.protocol !== 'https:') return false;
    return HOSTS[id].some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`));
  };
  /** One request. Throws an InstallError that says whether it is worth trying again (`again`). */
  async function get(id, url, headers = {}) {
    if (!okUrl(id, url)) throw new InstallError('changed', id, `not an address of the maker’s: ${url}`);
    let res;
    try {
      res = await (o.fetch || defaultFetch())(url, { headers: { 'user-agent': UA, accept: '*/*', ...headers }, redirect: 'follow' });
    } catch (e) {
      const t = `${e && e.message} ${e && e.cause && (e.cause.code || e.cause.message)}`;
      // (A certificate the PC doesn't trust is a filter in the way, not a dead connection.)
      throw Object.assign(new InstallError(/CERT|SSL|TLS|self.signed|ERR_PROXY|ERR_TUNNEL|ERR_BLOCKED|ECONNREFUSED/i.test(t) ? 'blocked' : 'offline', id, t), { again: true });
    }
    if (res.url && !okUrl(id, res.url)) throw new InstallError('changed', id, `sent on to ${res.url}`);
    if (res.status === 404 || res.status === 410) throw new InstallError('changed', id, `${res.status} for ${url}`);
    if ([401, 403, 407, 451].includes(res.status)) throw new InstallError('blocked', id, `${res.status} for ${url}`);
    if (res.status >= 500 || res.status === 429) throw Object.assign(new InstallError('offline', id, `${res.status} for ${url}`), { again: true });
    return res;
  }
  /** A small answer (a version, a manifest), tried a few times. `as`: 'text' or 'json'. */
  async function small(id, url, as = 'json') {
    let last;
    for (let i = 0; i < tries; i++) {
      try {
        const res = await get(id, url);
        if (!res.ok) throw new InstallError('changed', id, `${res.status} for ${url}`);
        const text = await res.text();
        if (as === 'text') return { text, url: res.url || url };
        try {
          return { json: JSON.parse(text), url: res.url || url };
        } catch {
          // (A sign-in page of the network's own, or an error page, where a list was expected.)
          throw new InstallError(/<html|<!doctype/i.test(text) ? 'blocked' : 'changed', id, `not a list: ${url}`);
        }
      } catch (e) {
        last = e;
        if (!e.again) throw e;
        await wait(500 * (i + 1));
      }
    }
    throw last;
  }
  /**
   * Download `url` to `dest`, checked against the maker's hash. A download that drops is carried on from where it
   * stopped; one whose hash is wrong is thrown away and fetched once more from the start.
   */
  async function download(id, url, dest, { alg, hex, size = 0, onProgress = () => {} }) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const part = `${dest}.part`;
    const want = String(hex || '').toLowerCase();
    if (!/^[0-9a-f]{40,128}$/.test(want)) throw new InstallError('changed', id, 'no checksum from the maker');
    for (let whole = 0; whole < 2; whole++) {
      let last = null;
      let done = false;
      for (let i = 0; i < tries && !done; i++) {
        let have = sizeOf(part);
        if (size && have > size) {
          rm(part);
          have = 0;
        }
        if (size && have === size) {
          done = true;
          break;
        }
        try {
          const res = await get(id, url, have ? { range: `bytes=${have}-` } : {});
          if (res.status === 416 && have) {
            done = true;
            break;
          }
          if (!res.ok) throw new InstallError('changed', id, `${res.status} for ${url}`);
          // (A server that ignores the range sends the whole file again.)
          if (have && res.status !== 206) have = 0;
          const total = size || have + (Number(res.headers.get('content-length')) || 0);
          const fh = await fs.promises.open(part, have ? 'a' : 'w');
          try {
            let got = have;
            let said = 0;
            for await (const chunk of res.body) {
              await fh.write(chunk);
              got += chunk.length;
              if (Date.now() - said > 250) {
                said = Date.now();
                onProgress({ step: 'download', got, total });
              }
            }
            onProgress({ step: 'download', got, total });
          } finally {
            await fh.close();
          }
          if (size && sizeOf(part) < size) throw Object.assign(new InstallError('offline', id, 'the download stopped early'), { again: true });
          done = true;
        } catch (e) {
          if (e instanceof InstallError && !e.again) throw e;
          if (e && (e.code === 'ENOSPC' || /no space/i.test(String(e.message)))) throw new InstallError('disk', id);
          if (e && ['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw new InstallError('blocked', id, String(e.message));
          last = e instanceof InstallError ? e : Object.assign(new InstallError('offline', id, String((e && e.message) || e)), { again: true });
          await wait(600 * (i + 1));
        }
      }
      if (!done) throw last || new InstallError('offline', id);
      onProgress({ step: 'check' });
      if ((await hashFile(part, alg)) === want) {
        rm(dest);
        fs.renameSync(part, dest);
        return dest;
      }
      rm(part);
    }
    throw new InstallError('checksum', id);
  }

  // ---------- What each maker publishes ----------
  // → { version, source, file: { url, alg, hex, size }, kind: 'file' | 'tgz', as?, strip? }
  const winOnly = (id) => {
    if (platform !== 'win32') throw new InstallError('unsupported', id);
  };
  const LATEST = {
    async 'claude-code'() {
      winOnly('claude-code');
      const b = base('claude-code');
      const version = (await small('claude-code', `${b}/latest`, 'text')).text.trim();
      if (!VERSION.test(version)) throw new InstallError(/<html|<!doctype/i.test(version) ? 'blocked' : 'changed', 'claude-code', 'no version');
      const m = (await small('claude-code', `${b}/${version}/manifest.json`)).json;
      const plat = arch === 'arm64' ? 'win32-arm64' : 'win32-x64';
      const p = m && m.platforms && m.platforms[plat];
      if (!p || !p.checksum) throw new InstallError('changed', 'claude-code', `no ${plat} in the manifest`);
      return { version, source: `${b}/${version}/${plat}/claude.exe`, kind: 'file', as: 'claude.exe', file: { url: `${b}/${version}/${plat}/claude.exe`, alg: 'sha256', hex: p.checksum, size: Number(p.size) || 0 } };
    },
    async codex() {
      winOnly('codex');
      const b = base('codex');
      // (github.com/<repo>/releases/latest sends on to the newest release's own page: its tag is the version.)
      const latest = await small('codex', `${b}/latest`, 'text');
      const tag = (/\/releases\/tag\/([^/?#]+)/.exec(latest.url) || /\/releases\/tag\/([\w.-]+)/.exec(latest.text) || [])[1] || '';
      const version = tag.replace(/^rust-v/, '');
      if (!/^rust-v/.test(tag) || !VERSION.test(version)) throw new InstallError('changed', 'codex', `the newest release is “${tag}”`);
      const name = `codex-package-${arch === 'arm64' ? 'aarch64' : 'x86_64'}-pc-windows-msvc.tar.gz`;
      const sums = (await small('codex', `${b}/download/${tag}/codex-package_SHA256SUMS`, 'text')).text;
      const line = sums.split(/\r?\n/).map((l) => /^([0-9a-f]{64})\s+\*?(\S+)$/i.exec(l.trim())).find((m) => m && m[2] === name);
      if (!line) throw new InstallError('changed', 'codex', `no ${name} in the release’s checksums`);
      return { version, source: `${b}/download/${tag}/${name}`, kind: 'tgz', strip: 0, file: { url: `${b}/download/${tag}/${name}`, alg: 'sha256', hex: line[1], size: 0 } };
    },
    async 'gemini-cli'() {
      const b = base('gemini-cli');
      const j = (await small('gemini-cli', `${b}/latest`)).json;
      const version = String((j && j.version) || '');
      const d = (j && j.dist) || {};
      const m = /^sha512-([A-Za-z0-9+/=]+)$/.exec(String(d.integrity || ''));
      if (!VERSION.test(version) || !d.tarball || !m) throw new InstallError('changed', 'gemini-cli', 'no package file in the registry’s answer');
      return { version, source: String(d.tarball), kind: 'tgz', strip: 1, file: { url: String(d.tarball), alg: 'sha512', hex: Buffer.from(m[1], 'base64').toString('hex'), size: 0 } };
    },
    async node() {
      winOnly('node');
      const b = base('node');
      const sums = (await small('node', `${b}/${NODE_LINE}/SHASUMS256.txt`, 'text')).text;
      const lines = sums.split(/\r?\n/).map((l) => /^([0-9a-f]{64})\s+\*?(\S+)$/i.exec(l.trim())).filter(Boolean);
      const version = (lines.map((m) => /^node-v(\d+\.\d+\.\d+)-/.exec(m[2])).find(Boolean) || [])[1] || '';
      const name = `win-${arch === 'arm64' ? 'arm64' : 'x64'}/node.exe`;
      const line = lines.find((m) => m[2] === name);
      if (!VERSION.test(version) || !line) throw new InstallError(/<html|<!doctype/i.test(sums) ? 'blocked' : 'changed', 'node', 'no node.exe in the checksums');
      return { version, source: `${b}/v${version}/${name}`, kind: 'file', as: 'node.exe', file: { url: `${b}/v${version}/${name}`, alg: 'sha256', hex: line[1], size: 0 } };
    },
    async antigravity() {
      winOnly('antigravity');
      const b = base('antigravity');
      const m = (await small('antigravity', `${b}/manifests/windows_${arch === 'arm64' ? 'arm64' : 'amd64'}.json`)).json;
      const version = String((m && m.version) || '');
      if (!VERSION.test(version) || !m.url || !m.sha512) throw new InstallError('changed', 'antigravity', 'no program in the release list');
      return { version, source: String(m.url), kind: 'file', as: 'agy.exe', file: { url: String(m.url), alg: 'sha512', hex: String(m.sha512), size: 0 } };
    }
  };
  /** The program inside a version's folder, as a command. */
  const PROGRAM = {
    'claude-code': (d) => [path.join(d, 'claude.exe')],
    codex: (d) => [path.join(d, 'bin', 'codex.exe')],
    'gemini-cli': (d) => [path.join(d, 'bundle', 'gemini.js')],
    antigravity: (d) => [path.join(d, 'agy.exe')],
    node: (d) => [path.join(d, 'node.exe')]
  };

  // ---------- Kea's own copies ----------
  const home = (id) => path.join(dir(), id);
  const stateFile = (id) => path.join(home(id), 'state.json');
  function state(id) {
    try {
      const j = JSON.parse(fs.readFileSync(stateFile(id), 'utf8'));
      if (j && typeof j === 'object') return { current: '', previous: '', bad: [], checkedAt: 0, ...j };
    } catch {}
    return { current: '', previous: '', bad: [], checkedAt: 0 };
  }
  function save(id, st) {
    fs.mkdirSync(home(id), { recursive: true });
    const tmp = `${stateFile(id)}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(st, null, 1));
    fs.renameSync(tmp, stateFile(id));
  }
  /**
   * Kea's own copy of an engine's program, or null: { program (the file), version, dir, script (run it with Node) }.
   */
  function own(id) {
    if (!ENGINES[id]) return null;
    const st = state(id);
    if (!st.current || !VERSION.test(st.current)) return null;
    const d = path.join(home(id), st.current);
    const program = PROGRAM[id](d)[0];
    if (!isFile(program)) return null;
    return { program, version: st.current, dir: d, script: id === 'gemini-cli', source: st.source || '' };
  }
  /**
   * Node, to run a program that is a script: the tests' own, else Kea's copy of node.exe, else (a development copy,
   * or plain Node) the program this is running in. null: an installed Kea with no node.exe yet.
   */
  function node() {
    if (o.node) return o.node();
    const mine = own('node');
    if (mine) return { cmd: [mine.program], env: {} };
    let packaged = false;
    try {
      packaged = !!require('electron').app?.isPackaged;
    } catch {}
    if (packaged) return null;
    return { cmd: [process.execPath], env: process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {} };
  }
  /** The command that starts a copy of Kea's, and the environment it needs. */
  function command(id, o2 = own(id)) {
    if (!o2) return null;
    if (!o2.script) return { cmd: [o2.program], env: {} };
    const n = node();
    return n ? { cmd: [...n.cmd, o2.program], env: n.env } : null;
  }
  /** Whether a copy starts and says a version (`--version`). */
  async function starts(id, o2) {
    const c = command(id, o2);
    if (!c) return false;
    const r = await run(c.cmd, ['--version'], { env: { ...process.env, ...c.env }, ms: 60000 });
    return r.code === 0 && /\d+\.\d+\.\d+/.test(String(r.out));
  }

  async function room(id, need) {
    try {
      fs.mkdirSync(dir(), { recursive: true });
      const s = await fs.promises.statfs(dir());
      const free = Number(s.bavail) * Number(s.bsize);
      if (free && free < need) throw new InstallError('disk', id, `It needs about ${(need / 1e9).toFixed(1)} GB free; there is ${(free / 1e9).toFixed(1)} GB.`);
    } catch (e) {
      if (e instanceof InstallError) throw e;
    }
  }

  /** Fetch one version into its own folder and try it. → { program, version, dir }. The state isn't changed. */
  async function fetchVersion(id, rel, onProgress) {
    const final = path.join(home(id), rel.version);
    if (isFile(PROGRAM[id](final)[0])) return { dir: final, version: rel.version };
    await room(id, ENGINES[id].mb * 1e6 * 2);
    const dl = path.join(dir(), 'downloads', `${id}-${rel.version}${rel.kind === 'tgz' ? '.tgz' : '.bin'}`);
    await download(id, rel.file.url, dl, { ...rel.file, onProgress });
    onProgress({ step: 'unpack' });
    const tmp = path.join(home(id), `.new-${crypto.randomBytes(4).toString('hex')}`);
    try {
      fs.mkdirSync(tmp, { recursive: true });
      if (rel.kind === 'tgz') await untar(dl, tmp, rel.strip || 0);
      else fs.copyFileSync(dl, path.join(tmp, rel.as));
      if (!isFile(PROGRAM[id](tmp)[0])) throw new InstallError('changed', id, 'the download doesn’t hold the program where it used to be');
      rm(final);
      fs.renameSync(tmp, final);
    } catch (e) {
      rm(tmp);
      if (e instanceof InstallError) throw e;
      if (e && e.code === 'ENOSPC') throw new InstallError('disk', id);
      if (e && ['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw new InstallError('blocked', id, String(e.message));
      throw new InstallError('changed', id, String((e && e.message) || e));
    } finally {
      rm(dl);
    }
    return { dir: final, version: rel.version };
  }
  /** Remove version folders that are neither in use nor the one before (a folder a running program holds stays). */
  function prune(id, st = state(id)) {
    let names = [];
    try {
      names = fs.readdirSync(home(id));
    } catch {}
    for (const n of names) {
      if (n === 'state.json' || n === 'home' || n === st.current || n === st.previous) continue;
      if (VERSION.test(n) || n.startsWith('.new-')) rm(path.join(home(id), n));
    }
  }

  const busy = new Map(); // engine -> the install or update under way
  const once = (id, fn) => {
    if (busy.has(id)) return busy.get(id);
    const p = fn().finally(() => busy.delete(id));
    busy.set(id, p);
    return p;
  };

  /**
   * Install an engine's program into Kea's folder. Does nothing when Kea's copy is already there.
   * `onProgress({ step: 'find' | 'download' | 'check' | 'unpack' | 'try', got?, total? })`.
   * → { program, version, dir, already? }. Throws an InstallError.
   */
  function install(id, { onProgress = () => {} } = {}) {
    if (!ENGINES[id]) return Promise.reject(new Error(`Kea has no engine called “${id}”.`));
    return once(id, async () => {
      const have = own(id);
      // (Gemini CLI is a script: Node's own node.exe comes with it, unless there is one to run it with already.)
      if (id === 'gemini-cli' && !node()) await install('node', { onProgress });
      if (have) return { ...have, already: true };
      onProgress({ step: 'find' });
      const rel = await LATEST[id]();
      const got = await fetchVersion(id, rel, onProgress);
      onProgress({ step: 'try' });
      const copy = { program: PROGRAM[id](got.dir)[0], version: rel.version, dir: got.dir, script: id === 'gemini-cli' };
      if (!(await starts(id, copy))) {
        rm(got.dir);
        throw new InstallError('broken', id);
      }
      const st = state(id);
      save(id, { ...st, current: rel.version, previous: '', source: rel.source, hash: `${rel.file.alg}:${String(rel.file.hex).toLowerCase()}`, installedAt: Date.now(), checkedAt: Date.now() });
      prune(id);
      return copy;
    });
  }

  /**
   * Bring Kea's copy of an engine up to date. Only a copy Kea installed; a version that failed before isn't tried
   * again. `check(copy)` → whether the engine still works on the new version (the engine's own status check); when
   * it doesn't, the version before is put back. `force`: look now, whenever the last look was.
   * → { updated, version, rolledBack?, skipped? }. Never throws.
   */
  function update(id, { check = async () => true, force = false, every = 24 * 3600_000, onProgress = () => {} } = {}) {
    return once(id, async () => {
      const have = own(id);
      if (!have) return { updated: false, version: '', skipped: 'not Kea’s copy' };
      const st = state(id);
      if (!force && Date.now() - (st.checkedAt || 0) < every) return { updated: false, version: have.version, skipped: 'checked lately' };
      try {
        const rel = await LATEST[id]();
        save(id, { ...state(id), checkedAt: Date.now() });
        if (cmp(rel.version, have.version) <= 0 || (st.bad || []).includes(rel.version)) return { updated: false, version: have.version };
        const got = await fetchVersion(id, rel, onProgress);
        const copy = { program: PROGRAM[id](got.dir)[0], version: rel.version, dir: got.dir, script: id === 'gemini-cli' };
        const before = state(id);
        const giveUp = (why) => {
          save(id, { ...before, bad: [...new Set([...(before.bad || []), rel.version])].slice(-20), checkedAt: Date.now(), lastRollback: { version: rel.version, at: Date.now(), why } });
          rm(got.dir);
          return { updated: false, version: have.version, rolledBack: rel.version };
        };
        if (!(await starts(id, copy))) return giveUp('it didn’t start');
        // In use from here; the engine's own check decides whether it stays.
        save(id, { ...before, current: rel.version, previous: have.version, source: rel.source, hash: `${rel.file.alg}:${String(rel.file.hex).toLowerCase()}`, installedAt: Date.now(), checkedAt: Date.now() });
        let ok = false;
        try {
          ok = !!(await check(copy));
        } catch {}
        if (!ok) return giveUp('the engine’s check failed on it');
        prune(id);
        return { updated: true, version: rel.version, from: have.version };
      } catch (e) {
        return { updated: false, version: have.version, error: String((e && e.message) || e), kind: e && e.kind };
      }
    });
  }

  /** Remove Kea's copy of an engine (its sign-in, kept by the program in the person's own folder, is not touched). */
  function remove(id) {
    if (!ENGINES[id]) return false;
    return rm(home(id));
  }

  return { dir, own, command, node, install, update, remove, state, starts, latest: (id) => LATEST[id](), _download: download };
}

/** What an engine says when its program isn't there, or isn't signed in: Kea does both itself (setup.cjs). */
const LABELS = { 'claude-code': 'Claude Code', codex: 'Codex', 'gemini-cli': 'Gemini CLI', antigravity: 'Antigravity' };
const notSetUp = (id) => `${LABELS[id] || 'This AI'} isn’t set up on this PC yet. Open a chat and Kea sets it up for you.`;
const notSignedIn = (id) => `${LABELS[id] || 'This AI'} isn’t signed in. Open a chat and Kea signs it in for you.`;

const main = create();
/**
 * What a copy Kea installed is started with, beside what the engine sets (nothing for a copy the person installed:
 * theirs runs as they set it up). Kea keeps its own copies up to date itself, so their own updaters are off, and so
 * is the usage reporting each maker lets a program switch off.
 */
function ownEnv(id, program) {
  const mine = main.own(id);
  if (!mine || (program && path.resolve(String(program)) !== path.resolve(mine.program))) return {};
  if (id === 'claude-code') return { DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1' };
  if (id === 'gemini-cli') return { GEMINI_CLI_HOME: geminiHome(), GEMINI_TELEMETRY_ENABLED: 'false' };
  return {};
}
/**
 * Gemini CLI's own folder for a copy Kea installed (GEMINI_CLI_HOME): its sign-in and Kea's settings for it, so the
 * person's own ~/.gemini is never written. The settings: sign in with Google, no usage statistics, no updater.
 */
function geminiHome() {
  const home = path.join(main.dir(), 'gemini-cli', 'home');
  const file = path.join(home, '.gemini', 'settings.json');
  const want = JSON.stringify({ security: { auth: { selectedType: 'oauth-personal' } }, privacy: { usageStatisticsEnabled: false }, telemetry: { enabled: false }, general: { disableAutoUpdate: true, disableUpdateNag: true } }, null, 1);
  try {
    if (fs.readFileSync(file, 'utf8') !== want) throw new Error('differs');
  } catch {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, want);
    } catch {}
  }
  return home;
}
module.exports = { ...main, create, InstallError, ENGINES, SOURCES, untar, hashFile, cmp, runShort, ownEnv, geminiHome, notSetUp, notSignedIn, LABELS };
