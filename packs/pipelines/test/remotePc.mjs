// One of the person's PCs, for remoteRun.test.mjs: Kea's main-process side of pipelines in a process of its own, with
// its own profile, workspaces and Documents (never the person's). The real Pipelines pack through the real pack
// loader, the real trigger service and the real remote runs (electron/core/account/pipelineRemote.cjs), signed in to
// a Kea account server on this PC. Stand-ins: Electron, and the background jobs (each step's job ends by itself, on
// the AI the step names). The test asks for things with messages: { id, cmd, … } → { id, ok, value | error }.
//   env: PC_DIR (its folder), KEAC_URL, KEAC_TOKEN
import fs from 'node:fs';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { fakeJobs } from './fakes.mjs';

const require = createRequire(import.meta.url);
const dir = process.env.PC_DIR;
const electron = require('../../../test/worker/electronStub.cjs');
Object.assign(electron._paths, { userData: path.join(dir, 'profile'), appData: path.join(dir, 'profile'), documents: path.join(dir, 'Documents'), temp: path.join(dir, 'temp') });
for (const p of Object.values(electron._paths)) fs.mkdirSync(p, { recursive: true });
process.env.KEA_SPACES_HOME = path.join(dir, 'spaces');
electron.app.getVersion = () => '0.209.0';
const handlers = {};
electron.ipcMain.handle = (name, fn) => (handlers[name] = fn);
electron.ipcMain.removeHandler = (name) => delete handlers[name];
electron.powerMonitor = { on() {} };
electron.Notification.isSupported = () => false;

// Each step's job says which AI ran it, and ends.
const jobs = fakeJobs({ auto: (job) => `Done by ${job.engine}${job.model ? ` (${job.model})` : ''}.` });
jobs.list = () => jobs.started;
const load = Module._load;
Module._load = function (req, parent, ...rest) {
  if (req === '../jobs/index.cjs' && /[\\/]packs[\\/]loader\.cjs$/.test(parent?.filename || '')) return { get: () => jobs };
  return load.call(this, req, parent, ...rest);
};

const triggers = require('../../../electron/core/jobs/pipelineTriggers.cjs');
const R = require('../../../electron/core/account/pipelineRemote.cjs');
const loader = require('../../../electron/core/packs/loader.cjs');
const { tracker } = require('../../../electron/core/tools/outbox/approvals/userAction.cjs');
const entry = require('../main/index.cjs');

let n = 0;
const base = process.env.KEAC_URL;
/** The Kea account server, as hub.cjs asks it: the answer's JSON, or an Error with its words, .status and .data. */
async function req(method, p, body) {
  let res;
  try {
    res = await fetch(base + p, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.KEAC_TOKEN}`, 'x-test-ip': `10.77.${process.pid % 250}.${++n % 250}` }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch (e) {
    throw Object.assign(new Error('The Kea account server can’t be reached.'), { status: 0 });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `The Kea account server answered ${res.status}.`), { status: res.status, data });
  return data;
}
R._test.setServer({ signedIn: () => true, url: () => base, req, features: async () => (await req('GET', '/v1/health')).features || [] });

triggers.register({ getWindow: () => null, wakeWindow: () => {} });
R.register({});
loader.load('pipelines');
R.start();

const page = { senderFrame: { url: 'app://kea/index.html', parent: null }, sender: { send() {}, isDestroyed: () => false } };
const op = async (name, args) => {
  const r = await handlers['pipelines:op'](page, name, args);
  if (!r.ok) throw new Error(r.error);
  return r.value;
};
const CMDS = {
  /** The AI's pipeline_save, in a chat. */
  save: (m) => {
    const r = entry._test.save(m.design, { chat: 'tab-1' });
    for (const [rel, text] of Object.entries(m.files || {})) {
      fs.mkdirSync(path.dirname(path.join(r.pipeline.dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(r.pipeline.dir, rel), text);
    }
    return { dir: r.pipeline.dir, id: r.pipeline.id };
  },
  /** The person's click on Approve (a real press, then the window's call). */
  approve: (m) => (tracker._press(), op('approve', { dir: m.dir })),
  /** Without a press: what any code in the window could try. */
  approveNoClick: (m) => handlers['pipelines:op'](page, 'approve', { dir: m.dir }),
  run: (m) => op('run', { dir: m.dir }),
  list: () => op('list'),
  get: (m) => op('get', { dir: m.dir }),
  /** "Run on: <PC>". */
  send: (m) => R._test.sendRun({ to: m.to, path: m.dir, name: m.name }),
  sent: async () => (await req('GET', `/v1/pipelines/jobs?runner=${encodeURIComponent(R.runnerId())}&limit=30`)).jobs,
  jobs: () => jobs.started.map((j) => ({ title: j.title, engine: j.engine, model: j.model, feature: j.feature, priority: j.priority, dir: j.dir })),
  read: (m) => fs.readFileSync(m.file, 'utf8'),
  exists: (m) => fs.existsSync(m.file),
  runnerId: () => R.runnerId()
};
process.on('message', async (m) => {
  if (m.cmd === 'quit') {
    R.stop();
    triggers.shutdown();
    process.exit(0);
  }
  try {
    process.send({ id: m.id, ok: true, value: await CMDS[m.cmd](m) });
  } catch (e) {
    process.send({ id: m.id, ok: false, error: String(e?.message || e) });
  }
});
process.send({ ready: true });
