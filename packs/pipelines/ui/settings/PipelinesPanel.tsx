// Settings → Pipelines, under its settings: the PCs that run pipelines (and take runs sent from another PC), the
// trigger log, and with Advanced the models on this PC. Which pipelines are on is on the Pipelines screen.
import { useEffect, useState } from 'react';
import { api } from '../../../../src/core/packs/api/api';
import { useSettings } from '../../../../src/core/packs/api/settings';
import { RunnerPcs } from '../../../../src/core/packs/api/RunnerPcs';
import { LocalModels } from './LocalModels';

interface LogEntry {
  at: string;
  name?: string;
  /** on, off, fired, done, failed, skipped, paused, error */
  what: string;
  text: string;
}
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function TriggerLog() {
  const [log, setLog] = useState<LogEntry[]>([]);
  useEffect(() => {
    const t = api.pipelineTriggers;
    if (!t) return;
    const load = () => t.log(100).then((l: LogEntry[]) => setLog(l || []));
    load();
    return t.onChanged(load);
  }, []);
  return (
    <section>
      <h3>Trigger log</h3>
      {!log.length ? (
        <p className="pl-sub">Nothing yet. Each time a trigger starts a run, skips one or hits a problem, it’s listed here.</p>
      ) : (
        <div className="pl-log" data-testid="pl-log">
          {log.map((e, i) => (
            <div key={i} className={`pl-log-row what-${e.what}`}>
              <time>{when(e.at)}</time>
              <span>
                <b>{e.name || 'Pipeline'}</b> · {e.text}
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

export function PipelinesPanel() {
  const advanced = useSettings((s) => !!s.values['ui.showAdvanced']);
  return (
    <div className="pl-panel">
      <RunnerPcs />
      <TriggerLog />
      {advanced && <LocalModels />}
    </div>
  );
}
