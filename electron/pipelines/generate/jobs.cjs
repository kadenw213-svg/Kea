// Pipelines, Generate steps (Kea 0.136): the job book, so a job a provider is still working on survives Kea closing.
// One JSON file in userData (pipeline-gen-jobs.json): each job's provider, its job id and poll state, the folder its
// files go into, and the Connection's NAME (never the key itself). Written atomically (a temp file, then rename).
// Jobs older than 7 days are dropped when the book is read. A job is booked 'submitting' before the provider is asked;
// if Kea closes before the answer, index.cjs turns it 'failed' (interrupted) and a later try sends the same request id.
'use strict';
const fs = require('fs');
const path = require('path');

const KEEP_MS = 7 * 24 * 3600 * 1000;

function makeBook(file) {
  let cache = null;
  const load = () => {
    if (cache) return cache;
    try {
      const v = JSON.parse(fs.readFileSync(file(), 'utf8'));
      cache = Array.isArray(v?.jobs) ? v.jobs.filter((j) => j && j.id && Date.now() - (j.createdAt || 0) < KEEP_MS) : [];
    } catch {
      cache = [];
    }
    return cache;
  };
  const save = () => {
    try {
      fs.mkdirSync(path.dirname(file()), { recursive: true });
      const tmp = `${file()}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ v: 1, jobs: load() }, null, 1));
      fs.renameSync(tmp, file());
    } catch {}
  };
  return {
    all: () => load().slice(),
    get: (id) => load().find((j) => j.id === id) || null,
    /**
     * The newest job for this request that no run has taken yet and that hasn't failed or been stopped. A job still
     * 'submitting' is never handed out: it has no provider job to wait for (audit 2026-12-11 H1).
     */
    unclaimed: (key) =>
      load()
        .filter((j) => j.key === key && !j.claimed && (j.state === 'pending' || j.state === 'done'))
        .sort((a, b) => b.createdAt - a.createdAt)[0] || null,
    /**
     * Jobs still 'submitting' that no request in this Kea is sending any more (Kea closed or crashed between booking a
     * job and the provider's answer) become 'failed', marked interrupted, with `message(job)` as the reason. `isLive(job)`
     * says which are still being sent. Returns the jobs changed.
     */
    expireSubmitting(isLive, message) {
      const changed = [];
      for (const j of load()) {
        if (j.state !== 'submitting' || isLive(j)) continue;
        Object.assign(j, { state: 'failed', interrupted: true, error: message(j), updatedAt: Date.now() });
        changed.push(j);
      }
      if (changed.length) save();
      return changed;
    },
    /** The newest interrupted job for this request that no later try has picked up (its request id is sent again). */
    interrupted: (key) =>
      load()
        .filter((j) => j.key === key && j.interrupted && !j.retried)
        .sort((a, b) => b.createdAt - a.createdAt)[0] || null,
    put(job) {
      const list = load();
      const i = list.findIndex((j) => j.id === job.id);
      if (i >= 0) list[i] = job;
      else list.push(job);
      save();
      return job;
    },
    update(id, patch) {
      const j = load().find((x) => x.id === id);
      if (!j) return null;
      Object.assign(j, patch, { updatedAt: Date.now() });
      save();
      return j;
    },
    /** Forget what's in memory (tests: "Kea restarted"). */
    reload() {
      cache = null;
    }
  };
}

module.exports = { makeBook, KEEP_MS };
