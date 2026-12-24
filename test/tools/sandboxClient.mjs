// Kea's real sandbox for saved tools, for tests that run in plain Node: starts one Electron (fixtures/sandboxHost.cjs)
// and gives back the same call the app uses, sandbox(run) → result. The tool's bridge calls come back to this
// process, so the store, the bridge, the registry and the gate under test are the test's own.
//   const box = await startSandbox();  const r = await box.run({ mode, code, test, input, bridge });  await box.close();
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
export const electronExe = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
/** Why the sandbox can't be started here, or false. */
export const noSandbox = !fs.existsSync(electronExe) ? 'Electron isn’t installed here' : process.env.KEA_SKIP_ELECTRON ? 'KEA_SKIP_ELECTRON is set' : false;

export async function startSandbox() {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-sandbox-host-'));
  const runs = new Map(); // id -> { resolve, bridge }
  let sock = null;
  let n = 0;
  const server = net.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const ready = new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('The sandbox host didn’t start in time.')), 60_000);
    server.once('connection', (s) => {
      sock = s;
      let buf = '';
      s.on('data', async (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i);
          buf = buf.slice(i + 1);
          if (!line.trim()) continue;
          const m = JSON.parse(line);
          if (m.ready) {
            clearTimeout(t);
            resolve();
          } else if (m.result) {
            runs.get(m.id)?.resolve(m.result);
            runs.delete(m.id);
          } else if (m.bridge) {
            const run = runs.get(m.id);
            let answer;
            try {
              answer = { ok: true, value: (await run.bridge(m.op, m.args)) ?? null };
            } catch (e) {
              answer = { ok: false, error: String(e?.message || e) };
            }
            s.write(`${JSON.stringify({ id: m.id, bridge: m.bridge, ...answer })}\n`);
          }
        }
      });
    });
  });
  const env = { ...process.env, KEA_SANDBOX_HOST_PORT: String(server.address().port), KEA_SANDBOX_HOST_DATA: data };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(electronExe, [path.join(here, 'fixtures', 'sandboxHost.cjs')], { cwd: root, env, stdio: 'ignore' });
  await ready;
  return {
    run({ bridge, ...run }) {
      const id = ++n;
      return new Promise((resolve) => {
        runs.set(id, { resolve, bridge });
        sock.write(`${JSON.stringify({ id, run })}\n`);
      });
    },
    async close() {
      sock?.destroy();
      server.close();
      await new Promise((r) => (child.exitCode !== null ? r() : (child.once('exit', r), setTimeout(() => (child.kill(), r()), 5000))));
      try {
        fs.rmSync(data, { recursive: true, force: true });
      } catch {}
    }
  };
}
