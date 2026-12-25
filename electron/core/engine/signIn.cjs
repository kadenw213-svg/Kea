// Each AI program's own sign-in, started by Kea in the background (no terminal): Kea gets the sign-in page's address
// from the program, the sign-in itself happens in a browser (Kea's, where Kea signs in for the person: setup.cjs; or
// the person's own), and the program keeps what it is given, as it always does. Kea never reads or keeps a program's
// token: it only asks the program afterwards whether it is signed in.
//
//   - Claude Code: `claude auth login`. It opens its page with the program named in BROWSER, so Kea names one that does
//     nothing and takes the address Claude Code prints. That page ends by showing a code for Claude Code, which Kea
//     reads from the page and hands to the program's input (the AI never sees it). `ownBrowser`: BROWSER is left
//     alone, Claude Code opens the person's own browser, and the answer comes back to it by itself.
//   - Codex: its app server's `account/login/start`, which gives the address and waits for the answer on this PC
//     (127.0.0.1:1455). Checked with Codex 0.180.
//   - Antigravity CLI: `agy login`. Google refuses a sign-in inside an app, so it is always the person's own browser.
//   - Gemini CLI: it has no sign-in command; its first request signs in with Google, in the person's own browser.
//
// begin(id, { cmd, env }, { email, ownBrowser, home }) →
//   { url: Promise<string>   the page to open in Kea's browser ('' when the program opened the person's own browser)
//     back                    the address on this PC the sign-in comes back to ('' when it doesn't)
//     onPage({ url, text })   show it each page Kea reads; → true when the page holds the program's own code (Kea
//                             hands it to the program, once, and the page is not passed on to an AI)
//     done: Promise<{ ok, error?, needsPlan? }>
//     cancel() }
// Pure Node, so the tests run it with stand-in programs.
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const MAX_MS = 15 * 60_000;
const kill = (child) => {
  try {
    if (child.pid && process.platform === 'win32') spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill());
    else child.kill();
  } catch {}
};
/** A program that does nothing with the address it is given (so nothing opens). */
const noBrowser = () => (process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'where.exe') : '/usr/bin/true');
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
};
const lastLine = (t) =>
  String(t || '')
    .replace(/\x1b\][^\x07]*\x07|\x1b\[[0-9;]*[A-Za-z]/g, '')
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .pop() || '';

function claude(program, o) {
  const url = deferred();
  const done = deferred();
  let out = '';
  let fed = false;
  let over = false;
  const env = { ...process.env, ...program.env, ...(o.ownBrowser ? {} : { BROWSER: noBrowser() }) };
  const child = spawn(program.cmd[0], [...program.cmd.slice(1), 'auth', 'login', ...(o.email ? ['--email', o.email] : [])], { env, windowsHide: true });
  const timer = setTimeout(() => kill(child), MAX_MS);
  const see = (d) => {
    out = (out + d).slice(-20000);
    // (The address is printed inside a terminal link: up to the bell or escape that ends it.)
    const m = /https:\/\/[^\s\x07\x1b]+/.exec(out) || (o.allowLocal ? /http:\/\/127\.0\.0\.1:\d+\/[^\s\x07\x1b]+/.exec(out) : null);
    if (m) url.resolve(o.ownBrowser ? '' : m[0]);
  };
  child.stdout.on('data', see);
  child.stderr.on('data', see);
  child.stdin.on('error', () => {});
  const end = (code, err) => {
    if (over) return;
    over = true;
    clearTimeout(timer);
    url.resolve('');
    done.resolve(code === 0 ? { ok: true } : { ok: false, error: err || lastLine(out).slice(0, 300) || 'Claude Code’s sign-in ended without finishing.' });
  };
  child.on('error', (e) => end(-1, `Claude Code couldn’t start: ${e.message}`));
  child.on('close', (code) => end(code));
  return {
    url: url.promise,
    back: '',
    /** The page that ends the sign-in shows a code for Claude Code (also in its address): hand it to the program. */
    onPage(p) {
      if (!p) return false;
      let code = '';
      try {
        const u = new URL(String(p.url || ''));
        if (/\/oauth\/code\/callback/.test(u.pathname) && u.searchParams.get('code')) code = `${u.searchParams.get('code')}${u.searchParams.get('state') ? `#${u.searchParams.get('state')}` : ''}`;
      } catch {}
      if (!code) code = (/(?:^|\s)([A-Za-z0-9_-]{16,}#[A-Za-z0-9_-]{16,})(?:\s|$)/.exec(String(p.text || '')) || [])[1] || '';
      if (!code) return false;
      if (fed || over) return true;
      fed = true;
      try {
        child.stdin.write(`${code}\n`);
      } catch {}
      return true;
    },
    done: done.promise,
    cancel: () => kill(child)
  };
}

function codex(program, o) {
  const url = deferred();
  const done = deferred();
  let over = false;
  let loginId = '';
  let errText = '';
  const child = spawn(program.cmd[0], [...program.cmd.slice(1), 'app-server'], { env: { ...process.env, ...program.env }, windowsHide: true });
  const timer = setTimeout(() => kill(child), MAX_MS);
  const send = (m) => {
    try {
      child.stdin.write(`${JSON.stringify(m)}\n`);
    } catch {}
  };
  const handle = {
    url: url.promise,
    back: '',
    onPage: () => false,
    done: done.promise,
    cancel() {
      if (loginId && !over) send({ id: 3, method: 'account/login/cancel', params: { loginId } });
      setTimeout(() => kill(child), 200);
    }
  };
  const end = (r) => {
    if (over) return;
    over = true;
    clearTimeout(timer);
    url.resolve('');
    done.resolve(r);
    setTimeout(() => kill(child), 300);
  };
  let buf = '';
  child.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const l = buf.slice(0, i);
      buf = buf.slice(i + 1);
      let m;
      try {
        m = JSON.parse(l);
      } catch {
        continue;
      }
      if (m.id === 1) {
        if (m.error) return end({ ok: false, error: String(m.error.message || 'Codex wouldn’t start its sign-in.') });
        send({ method: 'initialized' });
        send({ id: 2, method: 'account/login/start', params: { type: 'chatgpt' } });
      } else if (m.id === 2) {
        const r = m.result || {};
        if (m.error || !r.authUrl) return end({ ok: false, error: String((m.error && m.error.message) || 'Codex gave no sign-in page.') });
        loginId = String(r.loginId || '');
        try {
          const b = new URL(new URL(r.authUrl).searchParams.get('redirect_uri') || '');
          if (/^(127\.0\.0\.1|localhost)$/.test(b.hostname)) handle.back = `${b.origin}/`;
        } catch {}
        url.resolve(String(r.authUrl));
      } else if (m.method === 'account/login/completed' && (!loginId || !m.params || m.params.loginId === loginId)) {
        const p = m.params || {};
        end(p.success ? { ok: true } : { ok: false, error: String(p.error || 'Codex’s sign-in didn’t finish.').slice(0, 300) });
      }
    }
  });
  child.stderr.on('data', (d) => (errText = (errText + d).slice(-2000)));
  child.stdin.on('error', () => {});
  child.on('error', (e) => end({ ok: false, error: `Codex couldn’t start: ${e.message}` }));
  child.on('close', () => end({ ok: false, error: lastLine(errText).slice(0, 300) || 'Codex’s sign-in ended without finishing.' }));
  send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'kea', title: 'Kea', version: String(o.version || '0') }, capabilities: null } });
  return handle;
}

/** A program whose sign-in is its own from start to end, in the person's browser (Google's): run it and wait. */
function outside(name, program, args, { env = {}, input = null, cwd, ok } = {}) {
  const done = deferred();
  let out = '';
  let over = false;
  const child = spawn(program.cmd[0], [...program.cmd.slice(1), ...args], { env: { ...process.env, ...program.env, ...env }, cwd, windowsHide: true });
  const timer = setTimeout(() => kill(child), MAX_MS);
  const end = (code, err) => {
    if (over) return;
    over = true;
    clearTimeout(timer);
    const good = ok ? ok(code, out) : code === 0;
    if (good === true) return done.resolve({ ok: true });
    done.resolve({ ok: false, error: err || lastLine(out).slice(0, 300) || `${name}’s sign-in ended without finishing.`, ...(good && good.needsPlan ? { needsPlan: true } : {}) });
  };
  child.stdout.on('data', (d) => (out = (out + d).slice(-20000)));
  child.stderr.on('data', (d) => (out = (out + d).slice(-20000)));
  child.stdin.on('error', () => {});
  child.on('error', (e) => end(-1, `${name} couldn’t start: ${e.message}`));
  child.on('close', (code) => end(code));
  try {
    if (input == null) child.stdin.end();
    else child.stdin.end(input);
  } catch {}
  return { url: Promise.resolve(''), back: '', onPage: () => false, done: done.promise, cancel: () => kill(child) };
}

const antigravity = (program) => outside('Antigravity', program, ['login']);

/**
 * Gemini CLI signs in with Google on its first request. `home`: the folder its own settings and sign-in are kept in
 * (GEMINI_CLI_HOME; Kea's own for a copy Kea installed). Signed in but turned away: the account has no plan that
 * Gemini CLI serves (Google moved free accounts to Antigravity in June 2026).
 */
function gemini(program, o) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-gemini-signin-'));
  const creds = () => fs.existsSync(path.join(o.home || os.homedir(), '.gemini', 'oauth_creds.json'));
  const h = outside('Gemini CLI', program, ['-p', '', '-o', 'json'], {
    env: { GOOGLE_GENAI_USE_GCA: 'true', GEMINI_CLI_TRUST_WORKSPACE: 'true', ...(o.home ? { GEMINI_CLI_HOME: o.home } : {}) },
    input: 'Reply with the one word OK.',
    cwd: dir,
    ok: (code) => (code === 0 ? true : creds() ? { needsPlan: true } : false)
  });
  h.done.finally(() => fs.rm(dir, { recursive: true, force: true }, () => {}));
  return h;
}

const BEGIN = { 'claude-code': claude, codex, antigravity, 'gemini-cli': gemini };
/** Engines whose sign-in is Google's: always the person's own browser. */
const GOOGLE = ['antigravity', 'gemini-cli'];

function begin(id, program, o = {}) {
  if (!BEGIN[id]) throw new Error(`Kea has no sign-in for “${id}”.`);
  return BEGIN[id](program, o);
}

module.exports = { begin, GOOGLE, noBrowser };
