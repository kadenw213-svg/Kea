// Claude Code on this PC (the person's own Claude account): finding it, whether it is signed in, and the environment
// a program Kea starts for the AI may see. Installing it and signing it in are Kea's own work: install.cjs, setup.cjs.
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runHidden } = require('./procTree.cjs');

// ---------- Finding the program ----------
const exists = (f) => {
  try {
    return fs.statSync(f).isFile();
  } catch {
    return false;
  }
};
/** Where Windows finds a program by name (every match, the first one first). */
function where(name) {
  return new Promise((resolve) => execFile('where.exe', [name], { windowsHide: true }, (err, out) => resolve(err ? [] : String(out).split(/\r?\n/).filter(Boolean))));
}
/**
 * Claude Code's real executable (not npm's .cmd wrapper, which can't be started hidden cleanly): the copy Kea
 * installed, else one the person installed themselves.
 */
async function findClaude() {
  const own = require('./install.cjs').own('claude-code');
  if (own) return own.program;
  const home = os.homedir();
  const appdata = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
  const candidates = [path.join(home, '.local', 'bin', 'claude.exe'), path.join(appdata, 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'), path.join(home, '.claude', 'local', 'claude.exe')];
  for (const f of candidates) if (exists(f)) return f;
  for (const f of await where('claude.exe')) if (exists(f)) return f;
  return null;
}

/** Whether Claude Code is signed in, and as whom (from `claude auth status`). */
async function claudeAccount(claude) {
  if (!claude) return { loggedIn: false };
  const r = await runHidden(claude, ['auth', 'status', '--json']);
  try {
    const j = JSON.parse(r.out.slice(r.out.indexOf('{')));
    return { loggedIn: !!j.loggedIn, email: j.email || '', method: j.authMethod || '', plan: j.subscriptionType || j.plan || '' };
  } catch {
    return { loggedIn: false };
  }
}

/** A PowerShell command, hidden (School's set-up of uv uses it). */
const powershell = (command, onLine) => runHidden('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', command], { onLine });

// ---------- The environment a run may see ----------
// What Claude Code, uv and Python need from Kea's own environment to run on Windows (where things are, the network
// proxy, Claude Code's own config folder for its sign-in), and nothing else: Kea's own variables (the Hub owner key's
// path, the worker's job), tokens, keys and secrets never reach a class scan, which reads content anyone in a class
// can write.
const PASS_ENV = new Set(
  [
    'SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATHEXT', 'PATH', 'TEMP', 'TMP', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'HOME',
    'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'CommonProgramFiles',
    'CommonProgramFiles(x86)', 'CommonProgramW6432', 'USERNAME', 'USERDOMAIN', 'COMPUTERNAME', 'OS', 'NUMBER_OF_PROCESSORS',
    'PROCESSOR_ARCHITECTURE', 'PROCESSOR_IDENTIFIER', 'LANG', 'LC_ALL', 'TZ', 'TERM',
    'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'REQUESTS_CA_BUNDLE',
    'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_GIT_BASH_PATH', 'UV_CACHE_DIR', 'UV_PYTHON_INSTALL_DIR', 'UV_TOOL_DIR', 'UV_NATIVE_TLS'
  ].map((k) => k.toUpperCase())
);
// (Belt and braces: even an allowed name is dropped if it looks like a secret.)
const SECRET_ENV = /TOKEN|KEY|SECRET|PASSW|CREDENTIAL|COOKIE|SESSION|^GH_|^GITHUB_|^KEA_|^ANTHROPIC_|^AWS_|^AZURE_|^NPM_/i;

/** Only the PASS_ENV variables of `env`, by any capitalization (Windows names aren't case-sensitive). */
function minimalEnv(env = process.env) {
  const out = {};
  for (const [k, v] of Object.entries(env)) if (v != null && PASS_ENV.has(k.toUpperCase()) && !SECRET_ENV.test(k)) out[k] = v;
  // (A copy of Claude Code that Kea installed: Kea updates it, and its usage reporting is off.)
  return { ...out, ...require('./install.cjs').ownEnv('claude-code') };
}

module.exports = { exists, where, powershell, findClaude, claudeAccount, minimalEnv };
