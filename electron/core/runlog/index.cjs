// The run log on this PC (runlog.cjs; docs/contracts/stage10.md, section 4): it follows every run the adapter starts
// (a chat's answer, a background job's stretch, a pipeline step), keeps each tool call that goes through Kea's gate as
// a step, and offers undo to the window (IPC "runlog:*") and to the AI (the tools runs_list and run_undo).
'use strict';
const path = require('path');
const { createRunLog } = require('./runlog.cjs');
const { summary } = require('../tools/gate.cjs');

let deps = { getWindow: () => null, log: () => {} };
let log = null;
const ending = new Set(); // runs whose end is being written (tests wait for them: settled())

/** A run's kind, from the chat it belongs to. */
const kindOf = (spec) => (spec.kind === 'pipeline' ? 'pipeline' : spec.job ? 'job' : /^pipeline:/.test(String(spec.chat || '')) ? 'pipeline' : 'chat');
/** Runs that do nothing worth a line: a question with no tools (a grade estimate, a pipeline step's one question). */
const skipped = (spec) => !spec || spec.tools === 'none' || /^grade:/.test(String(spec.chat || ''));
/** What the person asked, in a few words: the message's last paragraph (what goes before it is Kea's context). */
function titleOf(spec) {
  if (spec.title) return String(spec.title);
  const last = [...(Array.isArray(spec.content) ? spec.content : [])].reverse().find((b) => b && b.type === 'text' && b.text);
  const t = String(last?.text || '').trim().split(/\n\s*\n/).pop() || '';
  return t.replace(/\s+/g, ' ').slice(0, 120);
}
const price = (model, usage) => {
  const T = require('../governor/usageTally.cjs');
  const p = T.priceOf(model || 'opus');
  // (`input` counts what was written to the cache, at the input price: an estimate, as on the Usage page.)
  return ((Number(usage.input) || 0) * p.input + (Number(usage.output) || 0) * p.output + (Number(usage.cached) || 0) * p.cacheRead) / 1e6;
};

function open(o) {
  const tools = require('../tools/index.cjs');
  log = createRunLog({
    dir: o.dir,
    now: o.now,
    log: deps.log,
    price,
    call: (name, input, { chat }) => tools.call({ tab: chat }, name, input, { chat }),
    onChange: (run) => {
      const w = deps.getWindow();
      if (w && !w.isDestroyed()) w.webContents.send('runlog:event', { type: 'run', run });
    }
  });
  return log;
}
const get = () => log;

/** The hooks that feed the log: the adapter's runs, Kea's tool calls, the engine's own tools at the gate. */
function follow() {
  const adapter = require('../engine/adapter.cjs');
  const tools = require('../tools/index.cjs');
  const off = adapter.hook({
    before(spec, id) {
      if (skipped(spec)) return;
      log.begin({ id, chat: spec.chat, kind: kindOf(spec), job: spec.job, title: titleOf(spec), engine: spec.engine || 'claude-code', model: spec.model, feature: spec.tags && spec.tags.feature, folder: spec.cwd || spec.folder || '' });
    },
    // (The folder's list from before is made before the engine starts: the adapter waits for it, a moment in a chat.)
    ready: (spec, id) => (skipped(spec) || !(spec.cwd || spec.folder) ? null : log.ready(id)),
    event(id, spec, ev) {
      // (An engine that doesn't ask Kea before its own tools: its steps are read from what it says it did.)
      if (ev.type !== 'tool' || !ev.own || skipped(spec)) return;
      let asks = true;
      try {
        asks = !!adapter.capabilities(spec.engine).asksThroughKea;
      } catch {}
      if (asks) return;
      log.step(id, { tool: ev.name, title: ev.title, source: 'engine', host: 'engine', effect: /read|search|list|glob|grep|view|fetch/i.test(String(ev.name)) ? 'read' : 'write-local', summary: summary(ev.input) });
    },
    after(id, spec, out) {
      if (skipped(spec)) return;
      const p = log.end(id, { usage: out.usage, error: out.error, stopped: out.stopped, turns: out.turns }).catch((e) => deps.log('runlog', 'a run’s end couldn’t be written:', String(e?.message || e)));
      ending.add(p);
      p.finally(() => ending.delete(p));
    }
  });
  tools.watch({
    call({ chat, record, input, out, ms, asked, undo }) {
      // (The tools that reach other tools are not steps of their own: what they ran is.)
      if (record.id === tools.FIND || record.id === tools.USE || record.id === 'kea_batch') return;
      log.step(chat, { tool: record.id, title: record.title, source: record.source, host: record.host, effect: record.effect, ok: out.ok, ms, asked, summary: summary(input), result: out.ok ? '' : out.text, undo: undo && undo.input ? undo : null });
    },
    touch: (chat, files) => log.touch(chat, files),
    foreign({ chat, tool, input, effect, ok, asked, files }) {
      // (Its to-do list, its tool search, a file it only read: not worth a line.)
      if (effect === 'read' && !/^mcp__/.test(tool)) return;
      log.step(chat, { tool, source: 'engine', host: 'engine', effect, ok, asked, summary: summary(input), files });
    }
  });
  return off;
}

/** Every run whose end is still being written has been (tests, and before Kea closes). */
const settled = async () => {
  while (ending.size) await Promise.all([...ending]);
};

const when = (scope) => !!scope?.tab && !scope.none && !scope.only && !scope.outside && !scope.file && !/^(pipeline|grade):/.test(String(scope.tab));
const ago = (ms) => {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  return s < 90 ? `${s} s ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 172800 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`;
};
/** The chats a chat may see the runs of: its own, and its background jobs'. */
function chatsOf(chat) {
  const out = new Set([String(chat || '')]);
  try {
    for (const j of require('../jobs/index.cjs').get().list({ chat: String(chat || ''), all: true })) out.add(`job:${j.id}`);
  } catch {}
  return out;
}
const records = [
  {
    id: 'runs_list',
    title: 'List the runs',
    effect: 'read',
    tags: ['runs', 'undo', 'history', 'log'],
    description: 'What this chat and its background jobs did lately: each run with its id, how many steps it took, which files it changed and whether it was undone. With `run`, that run’s steps and files, each with whether it can be undone.',
    input_schema: { type: 'object', properties: { run: { type: 'string', description: 'A run id, for its steps and files' } } },
    run(input, ctx) {
      const mine = chatsOf(ctx?.chat || ctx?.scope?.tab);
      if (input.run) {
        const r = log.get(String(input.run));
        if (!r || !mine.has(r.chat)) return { ok: false, text: 'No run with that id in this chat.' };
        const steps = r.steps.map((s) => `- ${s.id} ${s.title}${s.summary ? ` (${s.summary.slice(0, 80)})` : ''}: ${s.ok ? '' : 'failed; '}${s.how === 'undone' ? 'undone' : s.undoable ? 'can be undone' : s.why || 'nothing to undo'}`);
        const files = r.changes.map((c) => `- ${c.change} ${path.basename(c.path)}${c.undoable ? '' : ' (too large to put back)'}`);
        return [`Run ${r.id} “${r.title}” (${r.state}${r.undone ? ', undone' : ''})`, steps.length ? `Steps:\n${steps.join('\n')}` : 'No steps.', files.length ? `Files:\n${files.join('\n')}` : 'No files changed.'].join('\n');
      }
      const list = log.list({ limit: 200 }).filter((h) => mine.has(h.chat)).slice(0, 15);
      if (!list.length) return 'No runs yet in this chat.';
      return list.map((h) => `- ${h.id} ${h.kind === 'job' ? 'job' : 'chat'} “${h.title.slice(0, 60)}” ${ago(h.startedAt)}: ${h.state}, ${h.steps} step${h.steps === 1 ? '' : 's'}, ${h.changed} file${h.changed === 1 ? '' : 's'} changed${h.undone ? ', undone' : ''}`).join('\n');
    }
  },
  {
    id: 'run_undo',
    title: 'Undo a run',
    effect: 'write-local',
    tags: ['runs', 'undo', 'revert', 'restore'],
    description: 'Undo what a run did, when the person asks to take it back: its files go back exactly as they were (a file changed again since is left alone and named), and each action with an undo of its own is taken back. `step`: only that step. What can’t be undone (something sent or posted) is named in the answer: tell the person. Run ids are in runs_list.',
    input_schema: { type: 'object', properties: { run: { type: 'string' }, step: { type: 'string', description: 'A step id (s3) to undo only that step' } }, required: ['run'] },
    async run(input, ctx) {
      const r = log.get(String(input.run));
      if (!r || !chatsOf(ctx?.chat || ctx?.scope?.tab).has(r.chat)) return { ok: false, text: 'No run with that id in this chat.' };
      const out = await log.undo(r.id, { step: input.step ? String(input.step) : undefined });
      const more = [...out.skipped.map((s) => `${path.basename(s.path)}: ${s.why}`), ...out.notUndone.map((s) => `${s.title}: ${s.why}`)];
      return { ok: true, text: `${out.text}${more.length ? `\n${more.slice(0, 12).join('\n')}` : ''}` };
    }
  }
];

function register(ipcMain, o = {}) {
  deps = { ...deps, ...o };
  const { handleApp } = require('../ipc/ipcGuard.cjs');
  const { app } = require('electron');
  open({ dir: path.join(app.getPath('userData'), 'core', 'runs') });
  follow();
  require('../tools/index.cjs').registry.add('runlog', records, { when, tags: ['runs'] });
  const answer = async (fn) => {
    try {
      return { ok: true, value: await fn() };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  };
  handleApp(ipcMain, 'runlog:list', (_e, a) => answer(() => log.list(a && typeof a === 'object' ? a : {})));
  handleApp(ipcMain, 'runlog:get', (_e, id) => answer(() => log.get(String(id || ''))));
  handleApp(ipcMain, 'runlog:undo', (_e, id, a) => answer(() => log.undo(String(id || ''), { step: a && a.step ? String(a.step) : undefined, force: !!(a && a.force) })));
  // (Old runs and the copies only they named go, a little after start: never in the way of opening Kea.)
  if (!process.env.KEA_WORKER_JOB)
    setTimeout(() => {
      try {
        log.sweep();
      } catch (e) {
        deps.log('runlog', 'clearing old runs failed:', String(e?.message || e));
      }
    }, 20000).unref?.();
}

module.exports = { register, open, get, follow, settled, records, when, _test: { titleOf, kindOf, skipped, price } };
