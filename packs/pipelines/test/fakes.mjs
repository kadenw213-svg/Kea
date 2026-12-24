// Stand-ins for the Pipelines pack's tests: the core's background jobs (as the pack sees them, ctx.jobs) and a
// pipeline design as the AI would save it.

/**
 * Jobs that do nothing by themselves: a test ends each one (finish, fail), or `auto(job)` → the result, a moment
 * after it starts. `started`: every job as it was asked for ({ goal, engine, model, priority, ref, dir, more, said… }).
 */
export function fakeJobs({ auto = null } = {}) {
  const all = new Map();
  const listeners = new Set();
  let n = 0;
  const emit = (type, job, text = '') => {
    for (const f of [...listeners]) f({ type, job, text });
  };
  const jobs = {
    started: [],
    start(input, more = {}) {
      const job = { id: `j${++n}`, ...input, ref: more.ref || '', dir: more.dir || '', more: more.more || '', said: more.said || '', kind: more.kind || '', engine: input.engine || 'claude-code', model: input.model || '', state: 'running', runs: [`log-${n}`], used: 1200 };
      all.set(job.id, job);
      jobs.started.push(job);
      if (auto) setTimeout(() => job.state === 'running' && jobs.finish(job.id, auto(job)), 5);
      return job;
    },
    get: (id) => all.get(id) || null,
    on(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    stop(id) {
      const j = all.get(id);
      if (!j || j.state !== 'running') return '';
      j.state = 'stopped';
      emit('stopped', j);
      return id;
    },
    send(id, message) {
      const j = all.get(id);
      if (!j) return '';
      (j.sent ||= []).push(message);
      if (j.state === 'paused') {
        j.state = 'running';
        emit('resumed', j);
      }
      return id;
    },
    finish(id, result = 'Finished.') {
      const j = all.get(id);
      Object.assign(j, { state: 'done', result });
      emit('done', j, result);
    },
    fail(id, error = 'It failed.') {
      const j = all.get(id);
      Object.assign(j, { state: 'failed', error });
      emit('failed', j, error);
    },
    pause(id, pause = { why: 'Claude Code is at its 5-hour limit.', resumeAt: Date.now() + 3600000 }) {
      const j = all.get(id);
      Object.assign(j, { state: 'paused', pause });
      emit('paused', j);
    },
    say: (id, type, text) => emit(type, all.get(id), text)
  };
  return jobs;
}

const LONG = (what) => `${what} Use the sources named here and nothing else; when one of them can’t be reached, say which and stop.`;

/** A design as pipeline_save takes it. */
export const design = (more = {}) => ({
  name: 'Weekly ideas',
  about: 'Finds this week’s video ideas and writes them into a note.',
  instructions: LONG('This pipeline finds video ideas for the channel and keeps only the ones with a clear hook.'),
  steps: [
    { id: 'find', title: 'Find ideas', about: 'Looks for ideas', instructions: LONG('Search the three named sites for ideas from the last seven days.'), engine: 'gemini-cli' },
    { id: 'write', title: 'Write the note', about: 'Writes the note', instructions: LONG('Write the five best ideas into Ideas.md in the project, newest first.'), engine: 'claude-code', model: 'opus' }
  ],
  ...more
});
