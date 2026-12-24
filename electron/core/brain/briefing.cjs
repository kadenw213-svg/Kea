// The daily briefing's data (docs/contracts/stage11.md, section 4): what's due and what ran while the person was
// away, for the new Home. Nothing here calls an AI or the network: what's due comes from the dated-items feed
// (core/dates, which answers from what each pack already keeps), what ran from the run log and the jobs.
//
// No Electron in here: each source is handed in.
'use strict';
const L = require('../vault/layout.cjs');

const DAY_MS = 86400000;
const clip = (s, n) => (String(s ?? '').length > n ? `${String(s).slice(0, n - 1).trimEnd()}…` : String(s ?? ''));
const dayOf = (ms) => L.day(new Date(ms));

/**
 * o.dates       { items({ from, to }) → Promise<[dated item]> }  (core/dates)
 * o.runlog      () => the run log
 * o.jobs        () => the job manager
 * o.research    () => research (research.cjs), optional
 * o.brain       () => the brain (brain.cjs), optional
 * o.outbox      () => [outbox item], optional
 * o.vault       () => the opened vault, optional (stale notes)
 * o.file        where "seen" is kept (a JSON file in the profile)
 * o.now()       ms
 */
/**
 * The briefing as the person wants it on Home. `prefs` is what a pack that is on answers for "briefing.prefs"
 * ({ show, days, ran }; Personal's settings); none: the briefing as it is. `show: false` leaves nothing to say, and
 * `ran: false` leaves out what Kea did in the background. What waits for the person is never left out while shown.
 */
function withPrefs(b, prefs) {
  if (!prefs || typeof prefs !== 'object') return b;
  if (prefs.show === false) return { ...b, due: { overdue: [], today: [], soon: [] }, ran: [], waiting: { questions: [], paused: [], running: 0, outbox: 0 }, research: [], notes: { tidied: [], stale: [] } };
  return prefs.ran === false ? { ...b, ran: [] } : b;
}

function createBriefing(o) {
  const now = o.now || (() => Date.now());
  const get = (f) => {
    try {
      return typeof f === 'function' ? f() : f || null;
    } catch {
      return null;
    }
  };
  const seenAt = () => Number((L.readJson(o.file, null) || {}).seenAt) || 0;

  /** "Overnight" when nothing says since when: from 6 PM the day before. */
  function defaultSince() {
    const d = new Date(now());
    const evening = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1, 18, 0, 0, 0).getTime();
    // (Since the briefing was last looked at, but never further back than three days or nearer than last evening.)
    return Math.max(now() - 3 * DAY_MS, Math.min(evening, seenAt() || evening));
  }

  /**
   * The briefing. q: { since? (ms), days? (how far ahead "soon" looks, default 7) }.
   * → { day, since, due: { overdue, today, soon }, ran, waiting: { questions, paused, outbox }, research, notes: { tidied, stale } }
   */
  async function briefing(q = {}) {
    const t = now();
    const today = dayOf(t);
    const since = Number(q.since) > 0 ? Number(q.since) : defaultSince();
    const ahead = Math.max(1, Math.min(60, Number(q.days) || 7));

    // ----- What's due -----
    let items = [];
    try {
      items = (await o.dates.items({ from: dayOf(t - 30 * DAY_MS), to: dayOf(t + ahead * DAY_MS) })) || [];
    } catch {}
    const open = items.filter((i) => !i.done).sort((a, b) => String(a.start || a.date).localeCompare(String(b.start || b.date)));
    const slim = (i) => ({ id: i.id, pack: i.pack, kind: i.kind, title: i.title, start: i.start, date: i.date, allDay: !!i.allDay, ...(i.end ? { end: i.end } : {}), ...(i.group ? { group: i.group } : {}), ...(i.open ? { open: i.open } : {}) });
    // (Overdue: only what is handed in or done by a day; an event that passed is just over.)
    const owed = (i) => /^(due|exam|task|deadline)$/.test(i.kind);
    const due = {
      overdue: open.filter((i) => (i.dateEnd || i.date) < today && owed(i)).map(slim),
      today: open.filter((i) => i.date <= today && (i.dateEnd || i.date) >= today).map(slim),
      soon: open.filter((i) => i.date > today).map(slim)
    };

    // ----- What ran -----
    const R = get(o.runlog);
    const J = get(o.jobs);
    const jobs = J ? J.list({ all: true }) : [];
    const jobOf = new Map(jobs.map((j) => [j.id, j]));
    const headers = R ? R.list({ since, limit: 500 }) : [];
    // (Background work only: what the person did in a chat they were in is not news to them. A job's stretches are
    // one line, its last.)
    const ran = [];
    const seenJobs = new Set();
    for (const h of headers) {
      if (h.kind === 'chat') continue;
      if ((h.kind === 'job' || h.kind === 'pipeline') && h.job) {
        if (seenJobs.has(h.job)) continue;
        seenJobs.add(h.job);
      }
      const j = h.job ? jobOf.get(h.job) : null;
      ran.push({
        run: h.id,
        kind: h.kind,
        title: j ? j.title : h.title,
        state: j ? j.state : h.state,
        startedAt: h.startedAt,
        endedAt: h.endedAt || null,
        changed: h.changed || 0,
        steps: h.steps || 0,
        cost: h.cost || 0,
        undone: !!h.undone,
        ...(h.job ? { job: h.job } : {}),
        ...(j && j.project !== undefined ? { project: j.project } : /^brain:/.test(h.chat) ? { project: h.chat.slice(6) } : {}),
        ...(j && j.result ? { result: clip(j.result, 400) } : {}),
        ...(j && j.error ? { error: clip(j.error, 300) } : h.error ? { error: clip(h.error, 300) } : {}),
        ...(j && j.feature ? { feature: j.feature } : h.feature ? { feature: h.feature } : {})
      });
    }

    // ----- What waits for the person -----
    const live = jobs.filter((j) => ['queued', 'running', 'paused'].includes(j.state));
    const box = (get(o.outbox) || []).filter((x) => x.status === 'waiting');
    const waiting = {
      questions: live.filter((j) => j.waiting && j.question).map((j) => ({ job: j.id, title: j.title, chat: j.chat, question: j.question.text, options: j.question.options || [] })),
      paused: live.filter((j) => j.state === 'paused').map((j) => ({ job: j.id, title: j.title, chat: j.chat, why: j.pause?.why || '', resumeAt: j.pause?.resumeAt || null })),
      running: live.filter((j) => j.state === 'running').length,
      outbox: box.length
    };

    // ----- Research that finished, and the notes -----
    const Rs = get(o.research);
    const research = Rs
      ? Rs.list()
          .filter((r) => r.endedAt && r.endedAt >= since)
          .map((r) => ({ id: r.id, job: r.job, project: r.project, topic: r.topic, state: r.state, note: r.note, findings: r.findings }))
      : [];
    const B = get(o.brain);
    const tidied = B ? B.status().filter((s) => s.last && s.last.at >= since).map((s) => ({ project: s.project, run: s.last.run, at: s.last.at, changes: s.last.changes })) : [];
    const stale = [];
    const V = get(o.vault);
    if (V) {
      for (const p of V.vault.projects()) {
        for (const n of V.vault.notes.list(p)) if (n.stale) stale.push({ project: p.id, note: n.id, title: n.title, why: String(n.stale).replace(/^\d{4}-\d{2}-\d{2}\s*/, '') });
      }
    }

    return { day: today, since, due, ran, waiting, research, notes: { tidied, stale: stale.slice(0, 40) } };
  }

  /** The person has looked: the next briefing starts from now. */
  function seen() {
    L.writeJson(o.file, { v: 1, seenAt: now() });
    return true;
  }

  /** The briefing in a few lines, for the AI (the tool briefing_today). */
  async function text(q) {
    const b = await briefing(q);
    const parts = [];
    const line = (i) => `- ${i.title}${i.group ? ` (${i.group})` : ''}${i.allDay ? '' : `, ${new Date(i.start).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`}${i.date !== b.day ? `, ${i.date}` : ''}`;
    if (b.due.overdue.length) parts.push(`Overdue:\n${b.due.overdue.slice(0, 15).map(line).join('\n')}`);
    if (b.due.today.length) parts.push(`Today:\n${b.due.today.slice(0, 20).map(line).join('\n')}`);
    if (b.due.soon.length) parts.push(`Coming up:\n${b.due.soon.slice(0, 20).map(line).join('\n')}`);
    if (b.ran.length) parts.push(`Ran since ${new Date(b.since).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}:\n${b.ran.slice(0, 20).map((r) => `- ${r.title}: ${r.state}${r.changed ? `, ${r.changed} file${r.changed === 1 ? '' : 's'} changed` : ''}${r.error ? ` (${r.error})` : ''}${r.undone ? ', undone' : ''} [run ${r.run}]`).join('\n')}`);
    if (b.waiting.questions.length) parts.push(`Waiting for an answer:\n${b.waiting.questions.map((x) => `- ${x.job} “${x.title}”: ${x.question}`).join('\n')}`);
    if (b.waiting.paused.length) parts.push(`Paused:\n${b.waiting.paused.map((x) => `- ${x.job} “${x.title}”: ${x.why}`).join('\n')}`);
    if (b.waiting.outbox) parts.push(`${b.waiting.outbox} thing${b.waiting.outbox === 1 ? '' : 's'} in the outbox wait${b.waiting.outbox === 1 ? 's' : ''} for the person’s approval.`);
    if (b.notes.stale.length) parts.push(`Notes that may be out of date:\n${b.notes.stale.slice(0, 10).map((s) => `- ${s.note} (${s.project || 'Home'}): ${s.why}`).join('\n')}`);
    return parts.join('\n\n') || 'Nothing is due and nothing ran.';
  }

  return { briefing, seen, text };
}

module.exports = { createBriefing, withPrefs };
