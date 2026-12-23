// Programs Kea starts for the AI: running one hidden, and ending one together with everything it started. Claude Code
// runs Bash, uv and Python under it; killing only claude.exe would leave those running (Windows doesn't end a
// process's children with it).
const { spawn, execFile } = require('child_process');

/** Run a program hidden and collect its output. */
function runHidden(file, args, opts = {}) {
  return new Promise((resolve) => {
    const child = spawn(file, args, { windowsHide: true, ...opts });
    let out = '';
    child.stdout?.on('data', (d) => ((out += d), opts.onLine?.(String(d))));
    child.stderr?.on('data', (d) => ((out += d), opts.onLine?.(String(d))));
    child.on('error', (err) => resolve({ code: -1, out: String(err.message) }));
    child.on('close', (code) => resolve({ code, out }));
  });
}

/** End process `pid` and its whole tree. Resolves true when it was ended (or was already gone). */
function killTree(pid) {
  return new Promise((resolve) => {
    if (!Number.isInteger(pid) || pid <= 0) return resolve(false);
    if (process.platform === 'win32') {
      execFile('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, (err, _out, errText) => {
        // 128: no such process (it had already ended).
        resolve(!err || err.code === 128 || /not found|no running instance/i.test(String(errText || '')));
      });
      return;
    }
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {}
    }
    resolve(true);
  });
}

module.exports = { runHidden, killTree };
