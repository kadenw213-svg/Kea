// Stage 11 on this PC (docs/contracts/stage11.md): research that saves into the project's vault (research.cjs), the
// project brain (brain.cjs) with what it heard in each project's chats (heard.cjs), the daily briefing's data
// (briefing.cjs), playbooks (core/playbooks) and the outbox (core/tools/outbox/outbox.cjs), joined to the jobs, the
// governor, the run log, the vault, the tools and the window (IPC "research:*", "brain:*", "briefing:*",
// "playbooks:*", "outbox:*").
'use strict';
const path = require('path');
const crypto = require('crypto');
const { createResearch, records: researchTools, rules: researchRules } = require('./research.cjs');
const { createBrain } = require('./brain.cjs');
const { createHeard } = require('./heard.cjs');
const { createBriefing, withPrefs } = require('./briefing.cjs');
const { createPlaybooks, records: playbookTools, RULES: REPLY_RULES } = require('../playbooks/playbooks.cjs');
const { createOutbox } = require('../tools/outbox/outbox.cjs');
const { jobOfChat } = require('../jobs/jobs.cjs');

let deps = { getWindow: () => null, log: () => {} };
let S = null; // { research, brain, heard, briefing, playbooks, outbox() }

const adapter = () => require('../engine/adapter.cjs');
const vault = () => require('../vault/index.cjs').get();
const jobs = () => require('../jobs/index.cjs').get();
const tools = () => require('../tools/index.cjs');
const settings = () => require('../settings.cjs');
const send = (channel, ev) => {
  const w = deps.getWindow();
  if (w && !w.isDestroyed()) w.webContents.send(channel, ev);
};

/** An ordinary chat with the person in it (the same test as the job tools'). */
const forChats = (scope) => !!scope?.tab && !scope.none && !scope.only && !scope.outside && !scope.file && !/^(job|pipeline|grade|brain):/.test(String(scope.tab));
const roleOf = (scope) => {
  const id = jobOfChat(scope?.tab);
  return id ? jobs()?.get(id)?.role || '' : '';
};

/** The brain's one question to the AI: on the chosen engine, as background work the governor may hold. */
async function askAi({ system, prompt, project }) {
  if (settings().get('brain.on', true) === false) return null;
  const governor = require('../governor/index.cjs').get();
  const choice = require('../engine/engineChoice.cjs').chosen();
  const running = jobs() ? jobs().list({}).filter((j) => j.state === 'running').length : 0;
  if (!governor.admit({ engine: choice.engine, priority: 'low', running }).ok) return null;
  // (An easy, mechanical read: on the cheaper model when the person chose that for easy work.)
  const placed = governor.place({ engine: choice.engine, model: choice.model, easy: true, ready: [] });
  const conv = `brain-${crypto.createHash('sha1').update(String(project.id)).digest('hex').slice(0, 10)}`;
  const run = adapter().start({
    engine: placed.engine,
    chat: `brain:${project.id}`,
    content: [{ type: 'text', text: prompt }],
    system,
    ...(placed.model ? { model: placed.model } : {}),
    effort: 'low',
    tools: 'none',
    title: `Tidying the notes: ${project.name}`,
    tags: { feature: 'brain', call: { feature: 'brain', reason: 'project brain', conv, kind: 'brain' } }
  });
  const out = (await run.done) || {};
  const u = out.usage || {};
  governor.spend(placed.engine, (Number(u.input) || 0) + (Number(u.output) || 0));
  if (out.error) {
    if (out.errorKind === 'limit') governor.noteLimit(placed.engine, { message: out.error });
    return { error: out.error };
  }
  governor.noteOk(placed.engine);
  return { text: out.text || '', usage: out.usage, model: placed.model || '', engine: placed.engine };
}

/** Everything of Stage 11 over a profile folder (tests open it the same way with their own parts). */
function open(o) {
  const dir = path.join(o.profile, 'core');
  const J = o.jobs || jobs();
  const V = o.vault || vault;
  const research = createResearch({ file: path.join(dir, 'research.json'), vault: V, jobs: J, now: o.now, choice: o.choice, setting: o.setting, emit: (ev) => o.emit?.('research:event', ev) });
  J.role('research', { system: (job, caps) => researchRules(job, caps) });
  J.role('reply', { system: () => REPLY_RULES });
  const heard = createHeard({ dir: path.join(dir, 'brain', 'heard'), now: o.now });
  const brain = createBrain({ vault: V, runlog: o.runlog, heard, ai: o.ai, file: path.join(dir, 'brain', 'state.json'), now: o.now, setting: o.setting, log: o.log, emit: (ev) => o.emit?.('brain:event', ev) });
  const playbooks = createPlaybooks({ vault: V, file: path.join(dir, 'playbooks.json'), jobs: () => J, now: o.now, emit: (ev) => o.emit?.('playbooks:event', ev) });
  let box = null;
  const outbox = () =>
    (box ||= createOutbox({
      file: path.join(dir, 'outbox.json'),
      key: o.key(),
      approvals: o.approvals(),
      now: o.now,
      run: o.run,
      allowed: (item) => (item.playbook ? playbooks.blocked(item.playbook) : ''),
      emit: (ev) => o.emit?.('outbox:event', ev)
    }));
  const briefing = createBriefing({ dates: o.dates, runlog: o.runlog, jobs: () => J, research: () => research, brain: () => brain, outbox: () => outboxList({ status: 'waiting' }, outbox()), vault: V, file: path.join(dir, 'briefing.json'), now: o.now });

  /** What the gate asks for a call that reaches other people (tools/index.cjs setRouting). */
  const route = (a) => playbooks.route(a, (item) => outbox().add(item));
  /** Nobody was there to say yes to a background job's send or post: it waits in the outbox. */
  function park(a) {
    const id = jobOfChat(a.chat);
    const j = id ? J.get(id) : null;
    if (!j) return null;
    const item = outbox().add({ tool: a.tool, input: a.input, scope: a.scope, project: j.project, job: j.id, chat: j.chat, why: `From the background job “${j.title}”.` });
    return `Not done yet: nobody was there to say yes, so it waits in the outbox for the person’s approval and goes out when they give it (outbox id ${item.id}). Don’t try another way; carry on with the rest and say in your result that it is waiting.`;
  }
  return { research, heard, brain, playbooks, outbox, briefing, route, park };
}

/** The outbox as the window sees it: its own items, each folder's post queue and other approvals that wait, in one list. */
function outboxList(q = {}, box = S.outbox()) {
  const own = box.list(q).map((x) => ({ ...x, from: 'outbox' }));
  const out = [...own];
  if (q.status && q.status !== 'waiting') return out;
  try {
    const social = require('../tools/builtin/social/index.cjs');
    for (const folder of social.folders()) {
      for (const it of social.queue.list(folder)) {
        if (q.status ? it.status !== 'waiting' : !['waiting', 'approved', 'failed'].includes(it.status)) continue;
        out.push({ id: `social:${it.id}`, from: 'social', folder, kind: it.kind === 'reply' ? 'reply' : 'post', title: it.title || `${it.platform} ${it.format || 'post'}`, to: [it.platform, it.account].filter(Boolean).join(' · '), text: it.caption || '', media: it.media || [], when: it.scheduledAt || '', status: it.status, createdAt: Date.parse(it.createdAt) || 0, canEdit: it.status === 'waiting', ...(it.problem ? { problem: it.problem } : {}), ...(it.madeBy?.name ? { why: `Made by ${it.madeBy.name}.` } : {}), ...(it.madeBy?.kind === 'pipeline' && it.madeBy.name ? { pipeline: it.madeBy.name, platform: it.platform } : {}) });
      }
    }
  } catch {}
  try {
    for (const r of require('../tools/outbox/approvals/index.cjs').list()) {
      if (r.status !== 'waiting' || ['social', 'outbox'].includes(r.source?.type)) continue;
      out.push({ id: `approval:${r.id}`, from: 'approval', kind: r.kind, title: r.title, to: '', text: [r.message, ...(r.rows || []).map((row) => `${row.title}${(row.fields || []).map((f) => `\n${f.label}: ${f.value}`).join('')}`)].filter(Boolean).join('\n\n'), status: 'waiting', createdAt: r.createdAt, canEdit: false });
    }
  } catch {}
  return out.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}
/** The person's yes or no, from the window's own button: each kind keeps its own check that it was a real click. */
async function outboxDecide(id, d = {}) {
  const yes = d.decision === 'approve';
  const s = String(id || '');
  // (A post queue's item is approved on its own channel, social:approve, which the window's outbox calls for it:
  // src/lib/api/brain.ts. The queue's module has no approve for anything in the main process to reach.)
  if (s.startsWith('social:')) throw new Error('A queued post is approved through the post queue (social.approve).');
  const approvals = require('../tools/outbox/approvals/index.cjs');
  const request = s.startsWith('approval:') ? s.slice(9) : S.outbox().requestOf(s);
  const res = approvals.decideFromPc(request, { decision: yes ? 'approve' : 'reject', reply: d.reply });
  if (!res.ok) throw new Error(res.why === 'decided' ? 'That was already decided.' : 'That isn’t waiting any more.');
  return s.startsWith('approval:') ? res.request : S.outbox().get(s);
}

function register(ipcMain, o = {}) {
  deps = { ...deps, ...o };
  const { handleApp } = require('../ipc/ipcGuard.cjs');
  const { app, safeStorage } = require('electron');
  const ud = app.getPath('userData');
  const T = tools();
  S = open({
    profile: ud,
    runlog: () => require('../runlog/index.cjs').get(),
    dates: require('../dates/index.cjs'),
    choice: () => require('../engine/engineChoice.cjs').chosen(),
    setting: (k, d) => settings().get(k, d),
    ai: askAi,
    log: deps.log,
    emit: send,
    key: () => require('../tools/outbox/approvals/key.cjs').loadKey(path.join(ud, 'outbox-key.bin'), safeStorage),
    approvals: () => require('../tools/outbox/approvals/index.cjs'),
    // (What the person approved goes through the gate with a pass: its other checks, limits and caps, still hold.)
    run: (item) => T.call(item.scope || {}, item.tool, item.input, { chat: '', pass: T.passFor() })
  });
  T.setRouting({ route: S.route, park: S.park });

  // ----- The tools -----
  const R = researchTools(S.research, { vault });
  T.registry.add('research', R.chat, { when: forChats, tags: ['research'] });
  T.registry.add('research-self', R.self, { when: (scope) => !scope?.none && roleOf(scope) === 'research' });
  T.registry.add(
    'playbooks',
    playbookTools(S.playbooks, { vault, saidOn: (chat) => /\b(on|back on|resume|restart|enable|turn\w*|switch\w*|start)\b/i.test(T.said(chat) || '') }),
    { when: forChats, tags: ['playbook'] }
  );
  T.registry.add(
    'briefing',
    [
      {
        id: 'briefing_today',
        title: 'Today’s briefing',
        effect: 'read',
        tags: ['briefing', 'today', 'due', 'overnight', 'what ran', 'agenda'],
        description: 'What is due (overdue, today, the next days) and what Kea did in the background since the person last looked: jobs, research, the notes it tidied, what waits for their answer or approval. For “what’s on today?” and “what happened overnight?”.',
        input_schema: { type: 'object', properties: { days: { type: 'integer', description: 'How many days ahead (default 7)' } } },
        run: (input) => S.briefing.text({ days: input.days })
      },
      {
        id: 'outbox_list',
        title: 'What waits in the outbox',
        effect: 'read',
        tags: ['outbox', 'approval', 'waiting', 'replies', 'posts'],
        description: 'What waits for the person’s approval before it goes out (replies, posts, sends), and what was sent or rejected lately. Only the person approves: on this PC or on their phone.',
        input_schema: { type: 'object', properties: {} },
        run() {
          const list = outboxList({}).slice(0, 30);
          return list.length ? list.map((x) => `- ${x.id} ${x.kind}${x.to ? ` to ${x.to}` : ''}: ${x.status}. ${String(x.text).replace(/\s+/g, ' ').slice(0, 160)}`).join('\n') : 'Nothing is in the outbox.';
        }
      }
    ],
    { when: forChats }
  );

  // ----- What was said, for the brain's next pass (heard.cjs): never an AI call of its own -----
  const typed = new Map(); // run id -> what the person typed themselves
  adapter().hook({
    before(spec, id) {
      const chat = String(spec?.chat || '');
      if (!chat || spec.job || spec.tools === 'none' || spec.tools === 'own' || /^(job|pipeline|grade|brain):/.test(chat)) return;
      const you = T.said(chat);
      if (you) typed.set(id, you);
      if (typed.size > 200) typed.delete(typed.keys().next().value);
    },
    after(id, spec, out) {
      const you = typed.get(id);
      typed.delete(id);
      if (!you || !out || out.error || settings().get('brain.on', true) === false) return;
      const v = vault();
      const pid = v.projectFor({}, {}, String(spec.chat));
      if (v.fold.captureOff(pid)) return;
      S.heard.note(v.vault.project(pid).id, { chat: String(spec.chat), you, kea: out.text || '' });
    }
  });

  // ----- The brain's passes: a look every 20 minutes at which projects are due (most looks do nothing) -----
  if (!process.env.KEA_WORKER_JOB) {
    let going = false;
    const look = async () => {
      if (going || settings().get('brain.on', true) === false) return;
      going = true;
      try {
        await S.brain.tick();
      } catch (e) {
        deps.log('brain', 'the look at the projects failed:', String(e?.message || e));
      } finally {
        going = false;
      }
    };
    setTimeout(look, 10 * 60000).unref?.();
    setInterval(look, 20 * 60000).unref?.();
  }

  // ----- The window -----
  const answer = async (fn) => {
    try {
      return { ok: true, value: await fn() };
    } catch (e) {
      return { ok: false, error: String(e?.message || e), ...(e?.notUser ? { notUser: true } : {}) };
    }
  };
  const obj = (x) => (x && typeof x === 'object' ? x : {});
  const str = (x) => String(x ?? '');
  const pidOf = (a) => (typeof obj(a).project === 'string' ? obj(a).project : vault().projectFor({}, {}, str(obj(a).chat)));
  handleApp(ipcMain, 'research:list', (_e, a) => answer(() => S.research.list(typeof obj(a).project === 'string' || obj(a).chat ? { project: pidOf(a) } : {})));
  handleApp(ipcMain, 'research:get', (_e, id) => answer(() => S.research.get(str(id))));
  handleApp(ipcMain, 'research:start', (_e, input, chat) => answer(() => S.research.start(obj(input), { chat: str(chat) })));
  handleApp(ipcMain, 'brain:status', (_e, a) => answer(() => (a === undefined || a === null ? S.brain.status() : S.brain.status(pidOf(a)))));
  handleApp(ipcMain, 'brain:tidy', (_e, a) => answer(() => S.brain.tidy(pidOf(a), { force: true })));
  // (Home's briefing, as the person wants it: a pack that is on may say how, asked by name. The AI's own
  // briefing_today is always the whole of it.)
  handleApp(ipcMain, 'briefing:get', (_e, q) =>
    answer(async () => {
      let prefs = null;
      try {
        prefs = require('../packs/loader.cjs').ask('briefing.prefs');
      } catch {}
      return withPrefs(await S.briefing.briefing({ ...(prefs && Number(prefs.days) > 0 ? { days: Number(prefs.days) } : {}), ...obj(q) }), prefs);
    })
  );
  handleApp(ipcMain, 'briefing:seen', () => answer(() => S.briefing.seen()));
  handleApp(ipcMain, 'playbooks:list', (_e, a) => answer(() => S.playbooks.list(a === undefined || a === null ? undefined : pidOf(a))));
  handleApp(ipcMain, 'playbooks:get', (_e, a) => answer(() => S.playbooks.get(pidOf(a), str(obj(a).name))));
  handleApp(ipcMain, 'playbooks:save', (_e, a) => answer(() => S.playbooks.save(pidOf(a), obj(a))));
  handleApp(ipcMain, 'playbooks:switch', (_e, a) => answer(() => (obj(a).all === true ? S.playbooks.setOn(undefined, undefined, obj(a).on === true) : S.playbooks.setOn(pidOf(a), str(obj(a).name), obj(a).on === true))));
  handleApp(ipcMain, 'outbox:list', (_e, q) => answer(() => outboxList(obj(q))));
  handleApp(ipcMain, 'outbox:decide', (_e, id, d) => answer(() => outboxDecide(str(id), obj(d))));
  handleApp(ipcMain, 'outbox:edit', (_e, id, text) =>
    answer(() => {
      const s = str(id);
      if (s.startsWith('social:')) throw new Error('A queued post is changed through the post queue (social.editCaption).');
      return S.outbox().edit(s, str(text));
    })
  );
  handleApp(ipcMain, 'outbox:retry', (_e, id) => answer(() => S.outbox().retry(str(id))));
  handleApp(ipcMain, 'outbox:remove', (_e, id) => answer(() => S.outbox().remove(str(id))));
  // (The post queues and the other approvals change on their own channels: the one list is told here too.)
  if (!process.env.KEA_WORKER_JOB)
    setTimeout(() => {
      try {
        require('../tools/outbox/approvals/index.cjs').onDecided(() => send('outbox:event', { type: 'changed' }));
        require('../tools/builtin/social/index.cjs').queue.watch(() => send('outbox:event', { type: 'changed' }));
        S.outbox();
      } catch (e) {
        deps.log('outbox', 'couldn’t follow the post queue:', String(e?.message || e));
      }
    }, 6000).unref?.();
}

module.exports = { register, open, vault, jobs, research: () => S.research, brain: () => S.brain, playbooks: () => S.playbooks, outbox: () => S.outbox(), briefing: () => S.briefing, forChats, _test: { askAi, outboxList } };
