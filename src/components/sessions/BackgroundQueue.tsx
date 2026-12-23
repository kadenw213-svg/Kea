// Background agents: silent Claude Code or Codex sessions from a queue, a few at a time (Settings → AI & tools →
// Advanced → "Background sessions at once"). Each shows where it is (the tool it's using now and its last lines), its
// permission prompts, and a report when done; pipeline steps ("Ask Claude Code") show here too while they run.
import { useState } from 'react';
import { Plus } from 'lucide-react';
import { useSessions, RUN_LABEL, CLI_NAME, runEnded, whenText, type Run } from '../../lib/sessions';
import { useSetting } from '../../core/settings';
import { NewSession } from './NewSession';
import { PromptCard } from './PromptCard';
import { usageLine } from './RunView';

function JobRow({ r, on }: { r: Run; on: boolean }) {
  // (What it's doing now, then its latest words: the tool now running isn't repeated.)
  const last = r.items.filter((i) => i.t === 'text').slice(-1);
  return (
    <div className={`ss-job ${on ? 'on' : ''}`} data-testid="job-row">
      <button className="ss-job-main" onClick={() => useSessions.setState({ selected: { run: r.id } })}>
        <div className="ss-item-top">
          <span className={`ss-dot ${r.cli} ${runEnded(r) || r.status === 'queued' ? '' : 'pulse'}`} />
          <span className="ss-item-name" title={r.name || r.task}>{r.name || r.task}</span>
          <span className={`ss-status ${r.status}`}>{RUN_LABEL[r.status]}</span>
        </div>
        <div className="muted ss-small ss-ellipsis">
          {CLI_NAME[r.cli]}
          {r.kind === 'pipeline' ? ' · pipeline step' : ''} · {r.folder} · {whenText(r.ended || r.started || r.created)}
        </div>
        {!runEnded(r) && r.status !== 'queued' && (
          <div className="ss-progress">
            <div className="ss-now ss-ellipsis">{r.status === 'asking' ? `Waiting for you: ${r.prompts[0]?.tool || 'permission'}` : r.currentTool || (r.status === 'starting' ? 'Starting…' : 'Thinking…')}</div>
            {last.map((i, n) => (
              <div key={n} className="ss-ellipsis ss-small muted">
                {i.text}
              </div>
            ))}
          </div>
        )}
        {runEnded(r) && <div className="ss-small ss-ellipsis">{r.error && r.status !== 'done' ? r.error : r.text ? r.text.replace(/\s+/g, ' ').slice(0, 160) : ''}</div>}
        {runEnded(r) && <div className="muted ss-small">{[r.files.length ? `${r.files.length} file${r.files.length === 1 ? '' : 's'} changed` : '', usageLine(r)].filter(Boolean).join(' · ')}</div>}
      </button>
      {r.prompts.map((p) => (
        <PromptCard key={p.requestId} run={r} prompt={p} compact />
      ))}
    </div>
  );
}

export function BackgroundQueue() {
  const runs = useSessions((s) => s.runs);
  const selected = useSessions((s) => s.selected);
  const limit = useSetting('sessions.concurrent') || 2;
  const [adding, setAdding] = useState(false);
  const jobs = Object.values(runs)
    .filter((r) => r.kind !== 'chat')
    .sort((a, b) => Number(runEnded(a)) - Number(runEnded(b)) || b.created - a.created);
  const active = jobs.filter((r) => !runEnded(r) && r.status !== 'queued').length;
  const queued = jobs.filter((r) => r.status === 'queued').length;
  return (
    <div className="ss-list" data-testid="background-queue">
      <div className="ss-list-head">
        <div className="ss-filters">
          <span className="ss-small">
            {active} running{queued ? `, ${queued} waiting` : ''} · up to {limit} at once
          </span>
          <span className="ss-fill" />
          <button className="btn sm primary" onClick={() => setAdding(!adding)}>
            <Plus size={14} /> New task
          </button>
        </div>
      </div>
      <div className="ss-list-body">
        {(adding || !jobs.length) && <NewSession kind="background" onDone={jobs.length ? () => setAdding(false) : undefined} />}
        {jobs.map((r) => (
          <JobRow key={r.id} r={r} on={selected?.run === r.id} />
        ))}
      </div>
    </div>
  );
}
