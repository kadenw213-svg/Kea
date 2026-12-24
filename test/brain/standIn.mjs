// A small Kea for the Stage 11 tests: a real vault, governor, job manager and run log over temp folders, a scripted
// stand-in for the engines (no AI), a fake clock, and Stage 11's parts put together the way electron/core/brain/index.cjs
// does on a PC (open()).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const V = require('../../electron/core/vault/index.cjs');
const { createJobs } = require('../../electron/core/jobs/jobs.cjs');
const { createGovernor } = require('../../electron/core/governor/governor.cjs');
const { createRunLog } = require('../../electron/core/runlog/runlog.cjs');
const { createApprovals } = require('../../electron/core/tools/outbox/approvals/index.cjs');
const { createTracker } = require('../../electron/core/tools/outbox/approvals/userAction.cjs');
const stage11 = require('../../electron/core/brain/index.cjs');

export const T0 = new Date(2026, 11, 1, 9, 0, 0).getTime();
export const MIN = 60000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;
export const settle = async (n = 8) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r));
};

/** The engines' stand-in: each run is scripted by the test (emit events, finish with an outcome). */
export function fakeAdapter() {
  const runs = [];
  let n = 0;
  function make(spec, id, session) {
    const listeners = new Set();
    let resolve;
    const done = new Promise((r) => (resolve = r));
    const r = {
      id,
      spec,
      session: session || `sess-${++n}`,
      sent: [],
      ended: false,
      emit: (ev) => listeners.forEach((l) => l(ev)),
      work(tokens = 1000, tool = 'WebFetch') {
        r.emit({ type: 'usage', id: 'm', input: tokens, output: 0, cached: 0, context: tokens });
        r.emit({ type: 'tool', id: `t${Math.random()}`, name: tool, title: tool, input: {}, own: true });
        r.emit({ type: 'tool-result', id: 't', ok: true, text: 'ok' });
      },
      finish(out = {}) {
        if (r.ended) return;
        r.ended = true;
        if (out.text) r.emit({ type: 'text', id: 'a', delta: out.text });
        resolve({ session: r.session, usage: { input: 0, output: 0, cached: 0 }, turns: 1, steps: 0, ...out });
      }
    };
    runs.push(r);
    queueMicrotask(() => r.emit({ type: 'started', engine: spec.engine, session: r.session }));
    return { id, on: (l) => (listeners.add(l), () => listeners.delete(l)), stop: () => r.finish({ stopped: true }), done };
  }
  return {
    runs,
    last: () => runs.at(-1),
    capabilities(engine) {
      if (!['claude-code', 'codex', 'api', 'kea-account'].includes(engine)) throw new Error(`Kea has no engine called “${engine}”.`);
      return { ownFileTools: engine === 'claude-code' || engine === 'codex', subAgents: engine === 'claude-code' };
    },
    start: (spec, id) => make(spec, id, null),
    resume: (spec, session, id) => make(spec, id, session),
    send(id, content) {
      const r = runs.find((x) => x.id === id && !x.ended);
      if (!r) return false;
      r.sent.push(content[0].text);
      return true;
    },
    stop(id) {
      const r = runs.find((x) => x.id === id && !x.ended);
      if (r) r.finish({ stopped: true });
      return true;
    }
  };
}

/**
 * o.projects   workspace names to make (default ['Media'])
 * o.ai         the brain's AI: async ({ system, prompt, project }) → { text, usage } | null
 * o.engine     the chosen engine (default claude-code)
 * o.dates      the dated items the briefing reads: () => [item]
 * o.run        how the outbox makes an approved call: async (item) → { ok, text }
 */
export function world(o = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-s11-'));
  const root = path.join(dir, 'spaces');
  const profile = path.join(dir, 'profile');
  fs.mkdirSync(profile, { recursive: true });
  for (const name of o.projects || ['Media']) {
    fs.mkdirSync(path.join(root, name), { recursive: true });
    fs.writeFileSync(path.join(root, name, '.kea-space.json'), '{}');
  }
  const s = { dir, root, profile, t: T0, settings: {}, feed: {}, timers: [], events: [], said: {}, sent: [], engine: o.engine || 'claude-code' };
  s.vault = V.open({ root, profile, active: () => '', now: () => new Date(s.t), emit: (ev) => s.events.push(['vault', ev]) });
  s.adapter = fakeAdapter();
  let govState = null;
  s.gov = createGovernor({
    now: () => s.t,
    setTimer(fn, ms) {
      const timer = { at: s.t + ms, fn };
      s.timers.push(timer);
      return () => (s.timers = s.timers.filter((x) => x !== timer));
    },
    setting: (k, d) => (k in s.settings ? s.settings[k] : d),
    reading: (engine) => s.feed[engine] || null,
    load: () => govState,
    save: (v) => (govState = JSON.parse(JSON.stringify(v))),
    onWake: () => s.jobs.tick()
  });
  s.jobs = createJobs({
    file: path.join(profile, 'core', 'jobs.json'),
    now: () => s.t,
    adapter: s.adapter,
    governor: s.gov,
    choice: () => ({ engine: s.engine, model: '', effort: 'medium' }),
    project(chat, name) {
      const p = s.vault.vault.project(s.vault.projectFor({}, name ? { project: name } : {}, chat));
      return { id: p.id, name: p.name, dir: p.dir };
    },
    brief: (project) => s.vault.vault.brief.read(s.vault.vault.project(project)).text,
    bind: (jobChat, project) => void s.vault.op('chat:project', { chat: jobChat, project }),
    said: (chat) => s.said[chat] || '',
    emit: (ev) => s.events.push(['jobs', ev]),
    connectors: false
  });
  s.runlog = createRunLog({ dir: path.join(profile, 'core', 'runs'), now: () => s.t, call: async () => ({ ok: true, text: 'undone' }), price: () => 0 });
  s.user = createTracker({ now: () => s.t });
  s.approvals = createApprovals({ stateFile: path.join(profile, 'phone-approvals.json'), keyFile: path.join(profile, 'approvals-key.bin'), cloudDir: () => null, user: s.user, now: () => s.t, send: () => {} });
  Object.assign(
    s,
    stage11.open({
      profile,
      jobs: s.jobs,
      vault: () => s.vault,
      runlog: () => s.runlog,
      dates: { items: async () => (o.dates ? o.dates() : []) },
      choice: () => ({ engine: s.engine, model: '', effort: 'medium' }),
      setting: (k, d) => (k in s.settings ? s.settings[k] : d),
      ai: o.ai,
      now: () => s.t,
      log: () => {},
      emit: (channel, ev) => s.events.push([channel, ev]),
      key: () => Buffer.alloc(32, 9),
      approvals: () => s.approvals,
      run: o.run || (async (item) => (s.sent.push(item), { ok: true, text: 'Sent.' }))
    })
  );
  s.project = (name) => s.vault.vault.project(name);
  s.notes = (name) => s.vault.vault.notes.list(s.project(name));
  s.note = (name, id) => s.vault.vault.notes.read(s.project(name), id);
  s.brief = (name) => s.vault.vault.brief.read(s.project(name)).text;
  s.close = () => fs.rmSync(dir, { recursive: true, force: true });
  return s;
}
