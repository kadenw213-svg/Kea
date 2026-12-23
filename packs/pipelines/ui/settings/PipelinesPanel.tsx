// Settings → Pipelines (Kea 0.133): the pipelines whose triggers are on (each with its switch), the PCs that run them,
// and the trigger log. Connections (keys, sign-ins, web addresses) were here too; since the 2026-12-11 audit they're
// only in Settings → Connections (connections/PipeConnections.tsx), and this panel points there.
import { useEffect, useState } from 'react';
import { Trash2, Workflow } from 'lucide-react';
import { toast } from '../../../../src/core/packs/api/store';
import { ago, must, triggers, type ActivePipeline, type TriggerLogEntry } from '../../lib/triggerApi';
import { openSettings, useSettings } from '../../../../src/core/packs/api/settings';
import '../flow/triggers.css';
import { RunnerPcs } from '../../../../src/core/packs/api/RunnerPcs';
import { LocalModels } from './LocalModels';

const TYPE_WORDS: Record<string, string> = { schedule: 'Schedule', folder: 'File in folder', gform: 'Google Form', gsheet: 'Google Sheet', school: 'School', calendar: 'Calendar', webhook: 'Webhook', keaform: 'Kea form', 'work-trigger': 'Work', 'pipeline-failed': 'When another pipeline fails' };
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function ActiveList() {
  const [list, setList] = useState<ActivePipeline[] | null>(null);
  const load = () => triggers.list().then((l) => setList(l || [])).catch(() => setList([]));
  useEffect(() => {
    load();
    const off = triggers.onChanged(load);
    return off;
  }, []);
  if (!list) return null;
  return (
    <section>
      <h3>Pipelines with triggers</h3>
      {!list.length && <p className="pl-sub">None yet. Open a pipeline with a Schedule, File in folder, Google Form, Google Sheet, School, Calendar, Webhook or Kea form step and turn on “Active” in its toolbar.</p>}
      <div className="pl-list" data-testid="pl-active-list">
        {list.map((p) => (
          <div key={p.path} className="pl-row">
            <Workflow size={16} />
            <div className="pl-main">
              <button className="link-btn pl-name" title={p.path} onClick={() => import('../../../../src/core/packs/api/open').then((m) => m.openPaths([p.path]))}>
                {p.name}
              </button>
              {p.triggers.map((t) => (
                <span key={t.node} className={`pl-sub ${t.lastError ? 'bad' : ''}`}>
                  {TYPE_WORDS[t.type] || t.type}
                  {t.note ? `: ${t.note}` : ''}
                  {t.lastFired ? ` · ran ${ago(t.lastFired)}` : ''}
                  {p.active && t.nextRun ? ` · next ${ago(t.nextRun)}` : ''}
                  {t.lastError ? ` · ${t.lastError}` : ''}
                </span>
              ))}
              {p.missing && <span className="pl-sub bad">Kea can’t find this file any more.</span>}
            </div>
            <button
              role="switch"
              aria-checked={p.active}
              title={p.active ? 'Turn its triggers off' : 'Turn its triggers on'}
              className={`switch ${p.active ? 'on' : ''}`}
              onClick={async () => {
                try {
                  await must(triggers.setActive(p.path, !p.active));
                } catch (e: any) {
                  toast(String(e?.message || e), 'error');
                }
                load();
              }}
            >
              <span />
            </button>
            {!p.active && (
              <button className="icon-btn sm" title="Remove from this list" onClick={() => must(triggers.forget(p.path)).then(load)}>
                <Trash2 size={14} />
              </button>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

function TriggerLog() {
  const [log, setLog] = useState<TriggerLogEntry[]>([]);
  useEffect(() => {
    const load = () => triggers.log(100).then((l) => setLog(l || []));
    load();
    return triggers.onChanged(load);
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
      <ActiveList />
      <RunnerPcs />
      <TriggerLog />
      {/* (Audit 2026-12-11 M2: connections are only in Settings → Connections now.) */}
      <section>
        <h3>Connections</h3>
        <p className="pl-sub">
          Keys, sign-ins and web addresses for pipeline steps are in{' '}
          <button className="link-btn" data-testid="pl-goto-connections" onClick={() => openSettings('connections')}>
            Settings → Connections
          </button>
          .
        </p>
      </section>
      {/* (Models on this PC: Advanced, Kea 0.137.) */}
      {advanced && <LocalModels />}
    </div>
  );
}
