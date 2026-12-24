// The Pipelines screen: every pipeline on this PC with what starts it, whether it is on, its last run and what it
// cost (the last run, the last 30 days, in all), and under them the last runs with what each cost. A pipeline is
// made by describing it in the message box under this screen; a row opens its map.
import { useEffect, useState } from 'react';
import { openPaths } from '../../../src/core/packs/api/open';
import { toast } from '../../../src/core/packs/api/store';
import { ago, fileOf, money, pipes, STATE_WORDS, took, usePipelines, whenNext, type Row, type Run } from './api';
import './pipelines.css';

const open = (file: string) => void openPaths([file]);

function Switch({ row }: { row: Row }) {
  if (!row.triggers.length) return <span className="pd-quiet">When asked</span>;
  if (!row.approved)
    return (
      <button className="link-btn" onClick={() => open(row.file)}>
        {row.everApproved ? 'Changed: approve again' : 'Approve'}
      </button>
    );
  return (
    <button
      role="switch"
      aria-checked={row.on}
      aria-label={row.on ? `Turn ${row.name} off` : `Turn ${row.name} on`}
      title={row.on ? 'It starts by itself. Click to turn it off.' : 'Off. Click to let it start by itself.'}
      className={`switch ${row.on ? 'on' : ''}`}
      onClick={() => pipes.setOn(row.dir, !row.on).catch((e) => toast(String(e?.message || e), 'error'))}
    >
      <span />
    </button>
  );
}

function PipelineRow({ row }: { row: Row }) {
  const last = row.last;
  return (
    <tr data-testid="pd-row">
      <td className="pd-name">
        <button className="link-btn" onClick={() => open(row.file)} title={row.dir}>
          {row.name}
        </button>
        <span className="pd-sub">{row.problem || row.about}</span>
      </td>
      <td className="pd-starts">
        {row.starts}
        {row.on && row.nextRun && <span className="pd-sub">Next {whenNext(row.nextRun)}</span>}
        {row.triggerProblem && <span className="pd-sub bad">{row.triggerProblem}</span>}
      </td>
      <td>
        <Switch row={row} />
      </td>
      <td className="pd-last">
        {last ? (
          <>
            <span className={`pd-state ${last.state}`}>{STATE_WORDS[last.state]}</span>
            <span className="pd-sub">{ago(last.startedAt)}</span>
          </>
        ) : (
          <span className="pd-quiet">Never run</span>
        )}
      </td>
      <td className="pd-num">{last ? money(row.cost.last) : '–'}</td>
      <td className="pd-num">{row.runs ? money(row.cost.month) : '–'}</td>
      <td className="pd-num pd-wide">{row.runs ? money(row.cost.all) : '–'}</td>
    </tr>
  );
}

function RunRow({ run }: { run: Run }) {
  const done = run.steps.filter((s) => s.state === 'done').length;
  return (
    <tr data-testid="pd-run">
      <td className="pd-name">
        <button className="link-btn" onClick={() => open(fileOf(run.dir))}>
          {run.name}
        </button>
        {run.error && <span className="pd-sub bad">{run.error}</span>}
      </td>
      <td>
        {run.triggerTitle || 'You ran it'}
        {run.from ? ` · from ${run.from}` : ''}
      </td>
      <td>
        <span className={`pd-state ${run.state}`}>{STATE_WORDS[run.state]}</span>
      </td>
      <td className="pd-wide">
        {done} of {run.steps.length} {run.steps.length === 1 ? 'step' : 'steps'}
        {took(run) ? ` · ${took(run)}` : ''}
      </td>
      <td>{ago(run.startedAt)}</td>
      <td className="pd-num">{money(run.cost)}</td>
    </tr>
  );
}

export function Dashboard() {
  const { rows, error } = usePipelines();
  const [runs, setRuns] = useState<Run[]>([]);
  useEffect(() => {
    let live = true;
    const load = () =>
      pipes
        .runs(25)
        .then((r) => live && setRuns(r))
        .catch(() => {});
    load();
    const off = pipes.on((ev) => ev.type === 'run' && load());
    return () => {
      live = false;
      off();
    };
  }, []);
  const month = (rows || []).reduce((n, r) => n + (r.cost.month || 0), 0);
  const on = (rows || []).filter((r) => r.on).length;
  return (
    <div className="pd" data-testid="pipelines-dashboard">
      <div className="pd-page">
        <header className="pd-head">
          <h1>Pipelines</h1>
          {rows && rows.length > 0 && (
            <p>
              {rows.length} {rows.length === 1 ? 'pipeline' : 'pipelines'} · {on} on · {money(month)} in the last 30 days
            </p>
          )}
        </header>
        {error && <p className="pd-empty bad">{error}</p>}
        {rows && !rows.length && !error && <p className="pd-empty">A pipeline is work Kea does by itself: on a schedule, when something happens, or when you ask. Describe one below and Kea builds it with you.</p>}
        {rows && rows.length > 0 && (
          <div className="pd-scroll">
            <table className="pd-table">
              <thead>
                <tr>
                  <th>Pipeline</th>
                  <th>Starts</th>
                  <th>On</th>
                  <th>Last run</th>
                  <th className="pd-num">Last cost</th>
                  <th className="pd-num">30 days</th>
                  <th className="pd-num pd-wide">In all</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <PipelineRow key={r.dir} row={r} />
                ))}
              </tbody>
            </table>
          </div>
        )}
        {runs.length > 0 && (
          <section>
            <h2 className="pd-h">Last runs</h2>
            <div className="pd-scroll">
              <table className="pd-table">
                <thead>
                  <tr>
                    <th>Pipeline</th>
                    <th>Started by</th>
                    <th>How it went</th>
                    <th className="pd-wide">Steps</th>
                    <th>When</th>
                    <th className="pd-num">Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {runs.map((r) => (
                    <RunRow key={r.id} run={r} />
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
