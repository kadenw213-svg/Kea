// Pipeline runs waiting for the person (Kea P9), wherever Kea lists what needs you: Studio, Alerts, Work's to-do box
// and Home (only while something waits). Each row says which pipeline and what it asks, with a button that jumps to the
// waiting run (its pipeline's tab, the question in view). Reads the brief store, so it loads no pipeline code.
import { Columns3, FileInput, Hand, MonitorPlay, Workflow } from 'lucide-react';
import { jumpToWaiting, useWaitingStore, type WaitingBrief } from '../../lib/pipelines/waitingStore';
import './studio.css';

const ICON: Record<WaitingBrief['kind'], JSX.Element> = {
  compare: <Columns3 size={16} />,
  record: <MonitorPlay size={16} />,
  form: <FileInput size={16} />,
  files: <FileInput size={16} />,
  text: <FileInput size={16} />,
  done: <Hand size={16} />
};
const VERB: Record<WaitingBrief['kind'], string> = { compare: 'Pick one', record: 'Record', form: 'Fill in', files: 'Attach', text: 'Type it', done: 'Open' };

/** `variant`: 'rows' for Home's compact list; 'cards' elsewhere. */
export function WaitingList({ variant = 'cards', title }: { variant?: 'rows' | 'cards'; title?: string }) {
  const runs = useWaitingStore((s) => s.runs);
  if (!runs.length) return null;
  if (variant === 'rows')
    return (
      <ul className="kh-list" aria-label="Pipelines waiting for you" data-testid="waiting-rows">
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
