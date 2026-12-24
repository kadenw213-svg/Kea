// The governor on this PC (governor.cjs; docs/contracts/stage10.md, section 3): it reads each engine's limits from
// the adapter, the person's numbers from Settings → AI → Advanced, keeps what it learned in the profile
// (core\governor.json), wakes the jobs when a limit lifts, and gives the window the budget for the chat and the
// Usage page's data (IPC "governor:*").
'use strict';
const fs = require('fs');
const path = require('path');
const { createGovernor } = require('./governor.cjs');

let deps = { getWindow: () => null, log: () => {} };
let gov = null;
let wake = () => {};

const adapter = () => require('../engine/adapter.cjs');

function open(o) {
  const file = o.file;
  gov = createGovernor({
    now: o.now,
    setTimer: o.setTimer,
    setting: o.setting,
    reading: o.reading || ((engine) => adapter().usage(engine)),
    // (An engine that can read its plan's windows without a conversation, or with the smallest one: Codex, Claude
    // Code. The new reading is looked at like any other: what runs may pause, what waited may start.)
    refresh:
      o.refresh ||
      ((engine) => {
        if (!adapter().capabilities(engine).usageWindows) return;
        adapter()
          .refreshUsage(engine)
          .then((did) => did && gov.noteReading(adapter().engines()))
          .catch(() => {});
      }),
    load: () => JSON.parse(fs.readFileSync(file, 'utf8')),
    save(state) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(state));
      fs.renameSync(`${file}.tmp`, file);
    },
    onWake: () => wake(),
    onChange: () => {
      const w = deps.getWindow();
      if (w && !w.isDestroyed()) w.webContents.send('governor:event', state());
    }
  });
  return gov;
}
const get = () => gov;
/** What runs when a limit may have lifted (the jobs' tick). */
const onWake = (fn) => (wake = fn);

/** The budget as the chat shows it: every engine's level and windows, the chosen engine, and how many jobs there are. */
function state() {
  const engines = adapter().engines();
  let chosen = 'kea-account';
  try {
    chosen = require('../engine/engineChoice.cjs').chosen().engine;
  } catch {}
  let jobs = { running: 0, queued: 0, paused: 0 };
  try {
    for (const j of require('../jobs/index.cjs').get().list({})) if (j.state in jobs) jobs[j.state]++;
  } catch {}
  return { ...gov.state(engines), engine: chosen, jobs };
}

/**
 * The Usage page's data: the day's and the period's totals by feature and model (the tally), each engine's limits,
 * what background work used, and the runs with what each cost.
 */
function usage(days = 30) {
  const T = require('./usageTally.cjs');
  const since = Date.now() - Math.max(1, days) * 86400000;
  let runs = [];
  let jobs = [];
  try {
    runs = require('../runlog/index.cjs').get().list({ since, limit: 200 });
  } catch {}
  try {
    jobs = require('../jobs/index.cjs').get().list({ all: true }).filter((j) => j.createdAt >= since);
  } catch {}
  return { summary: T.summary(days), governor: state(), runs, jobs };
}

function register(ipcMain, o = {}) {
  deps = { ...deps, ...o };
  const { handleApp } = require('../ipc/ipcGuard.cjs');
  const { app } = require('electron');
  const settings = require('../settings.cjs');
  open({ file: path.join(app.getPath('userData'), 'core', 'governor.json'), setting: (k, d) => settings.get(k, d) });
  // (An engine's windows moved: the levels are looked at again, and what waited may start.)
  adapter().hook({
    event(_id, _spec, ev) {
      if (ev.type === 'limits') gov.noteReading(adapter().engines());
    }
  });
  settings.onChange?.(() => gov.noteReading(adapter().engines()));
  handleApp(ipcMain, 'governor:state', () => state());
  handleApp(ipcMain, 'governor:usage', (_e, days) => usage(Number(days) || 30));
}

module.exports = { register, open, get, onWake, state, usage };
