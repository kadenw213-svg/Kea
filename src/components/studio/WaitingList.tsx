// Pipeline runs waiting for the person (Kea P9), wherever Kea lists what needs you: Studio, Alerts, Work's to-do box
// and Home (only while something waits). Each row says which pipeline and what it asks, with a button that jumps to the
// waiting run (its pipeline's tab, the question in view). Reads the brief store, so it loads no pipeline code.
import { CircleAlert, Columns3, FileInput, Hand, ListChecks, MonitorPlay, Wand2, Workflow, X } from 'lucide-react';
import { dismissFailed, fixFailed, jumpToWaiting, useWaitingStore, type WaitingBrief } from '../../../packs/pipelines/lib/waitingStore';
import '../../../packs/pipelines/ui/studio/studio.css';

const ICON: Record<WaitingBrief['kind'], JSX.Element> = {
  compare: <Columns3 size={16} />,
  record: <MonitorPlay size={16} />,
  form: <FileInput size={16} />,
  files: <FileInput size={16} />,
  text: <FileInput size={16} />,
  done: <Hand size={16} />,
  approve: <ListChecks size={16} />
};
const VERB: Record<WaitingBrief['kind'], string> = { compare: 'Pick one', record: 'Record', form: 'Fill in', files: 'Attach', text: 'Type it', done: 'Open', approve: 'Review' };

/** `variant`: 'rows' for Home's compact list; 'cards' elsewhere. */
/** How many pipeline runs are waiting for the person (the badge on the rail's Home). */
export const useWaitingCount = () => useWaitingStore((s) => s.runs.length);

export function WaitingList({ variant = 'cards', title }: { variant?: 'rows' | 'cards'; title?: string }) {
  const runs = useWaitingStore((s) => s.runs);
  const failed = useWaitingStore((s) => s.failed);
  if (!runs.length && !failed.length) return null;
  if (variant === 'rows')
    return (
      <ul className="kh-list" aria-label="Pipelines waiting for you" data-testid="waiting-rows">
        {failed.slice(0, 2).map((f, i) => (
          <li key={f.id}>
            <button className="kh-row" data-nav tabIndex={i === 0 ? 0 : -1} onClick={() => fixFailed(f)} title={f.message}>
              <span className="kh-ic">
                <CircleAlert size={16} />
              </span>
              <span className="kh-name">
                {f.title}: {f.message}
              </span>
              <span className="kh-meta">Fix it</span>
            </button>
          </li>
        ))}
        {runs.slice(0, 3).map((r, i) => (
          <li key={r.key}>
            <button className="kh-row" data-nav tabIndex={i === 0 ? 0 : -1} onClick={() => jumpToWaiting(r.key)} title={r.message}>
              <span className="kh-ic">
                <Workflow size={16} />
              </span>
              <span className="kh-name">
                {r.name}: {r.message}
              </span>
              <span className="kh-meta">{VERB[r.kind]}</span>
            </button>
          </li>
        ))}
      </ul>
    );
  return (
    <div className="sd-waiting" data-testid="waiting-list">
      {title && <h3 className="sd-h">{title}</h3>}
      {failed.map((f) => (
        <div key={f.id} className="sd-wait failed" data-testid="pipeline-failed">
          <span className="sd-wait-ic">
            <CircleAlert size={16} />
          </span>
          <span className="sd-wait-text">
            <b>{f.title}</b>
            <span>{f.message}</span>
          </span>
          {f.fix && (
            <button className="btn sm primary" onClick={() => fixFailed(f)} title="Open the pipeline and ask the AI to fix this step" data-testid="failed-fix">
              <Wand2 size={13} /> Fix it
            </button>
          )}
          <button className="icon-btn sm" title="Dismiss" onClick={() => dismissFailed(f.id)}>
            <X size={13} />
          </button>
        </div>
      ))}
      {runs.map((r) => (
        <div key={r.key} className="sd-wait">
          <span className="sd-wait-ic">{ICON[r.kind]}</span>
          <span className="sd-wait-text">
            <b>{r.name}</b>
            <span>{r.message}</span>
          </span>
          <button className="btn sm primary" onClick={() => jumpToWaiting(r.key)} data-testid="waiting-open">
            {VERB[r.kind]}
          </button>
        </div>
      ))}
    </div>
  );
}
