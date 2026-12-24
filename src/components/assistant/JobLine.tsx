// A background job's line in the chat (lib/jobLines.ts; docs/contracts/stage10.md): its title and where it stands,
// with its question or its result under it, and a small stop while it is going.
import { Check, AlertCircle, Square, Pause } from 'lucide-react';
import type { ChatItem } from './assistantStore';
import { stopJob } from '../../lib/jobLines';

const at = (ms?: number | null) => (ms ? new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '');

export function JobLine({ it }: { it: ChatItem }) {
  const j = it.job;
  if (!j) return null;
  const going = j.state === 'running' || j.state === 'queued' || j.state === 'paused';
  const note =
    j.state === 'running'
      ? j.waiting
        ? 'Waiting for your answer'
        : j.line
      : j.state === 'queued'
        ? `Waiting to start${j.why ? `: ${j.why}` : ''}`
        : j.state === 'paused'
          ? `Paused: ${j.why || ''}${j.resumeAt ? ` Carries on about ${at(j.resumeAt)}.` : ''}`
          : j.state === 'failed'
            ? j.error || 'It failed.'
            : j.state === 'stopped'
              ? 'Stopped'
              : '';
  return (
    <div className={`as-step as-job ${j.state === 'done' ? 'ok' : j.state === 'failed' ? 'bad' : ''}`}>
      <div className="as-step-head as-job-head" title={note}>
        {j.state === 'running' ? <span className="dot-pulse" /> : j.state === 'done' ? <Check size={13} /> : j.state === 'failed' ? <AlertCircle size={13} /> : j.state === 'stopped' ? <Square size={11} /> : <Pause size={12} />}
        <span className="as-step-name">{it.text}</span>
        {note && <span className={j.state === 'failed' ? 'as-step-err' : 'as-job-note'}>{note}</span>}
        {going && (
          <button className="icon-btn sm as-job-stop" title="Stop this job" onClick={() => void stopJob(j.id)}>
            <Square size={10} />
          </button>
        )}
      </div>
      {j.state === 'running' && j.waiting && j.question && (
        <div className="as-job-say">
          {j.question}
          {!!j.options?.length && <span className="as-job-options"> ({j.options.join(' / ')})</span>}
        </div>
      )}
      {j.state === 'done' && j.result && <div className="as-job-say">{j.result}</div>}
    </div>
  );
}
